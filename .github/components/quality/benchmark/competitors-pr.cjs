"use strict";

const {randomBytes} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {fetchPackage,moduleTree} = require("../../../../tests/network/benchmarks/imports.cjs");
const {prCompetitors: competitors,parseCodec,engine} = require("../../../../tests/network/benchmarks/codec-results.cjs");
const ImportMatrix = require("../../../../tests/network/benchmarks/import-matrix.cjs");
const {competitors: pins} = require("../../../../tests/network/benchmarks/competitors.json");
const {chartSpec, prReport} = require("./competitor-report.cjs");
const Badge = require("../reporting/badges.cjs");
const {config} = require("./paired.cjs");

const build = "build/pr-competitors";
const output = "build/pr-benchmark";
const packages = path.resolve("build/ci-packages/packages");
const benchmarkRoot = "tests/network/benchmarks";
const sha = /^[a-f0-9]{40}$/;
const pinnedImports = pins.filter(spec => spec.import);
const node = (name, source, children = new Map()) => ({name,source,children});

function packageNode(name, tree) {
    const children = new Map([...tree.children].map(([key,value]) => [key,packageNode(key,value)]));
    return node(name,tree.head === null ? undefined : tree.head,children);
}

function fixture(name, settings, head, { encode, readTree }, imported) {
    const trusted = module => fs.readFileSync(path.join(benchmarkRoot,module + ".luau"));
    const children = [
        ["Networker",readTree(head,settings.source,"Networker")],
        [name,packageNode(name,moduleTree(imported.sources))],
        ["CodecComparison",node("CodecComparison",trusted("CodecComparison"))],
        ["Workloads",node("Workloads",trusted("Workloads"))],
        ["License",node("License","return " + JSON.stringify([imported.license,...(imported.dependencies ?? []).map(dep => dep.license)].join("\n\n")))],
        ...(imported.dependencies ?? []).map(dep => [dep.name,packageNode(dep.name,moduleTree(dep.sources))]),
    ];
    return encode(node("NetworkerCompetitorFixture",undefined,new Map(children)));
}

function prepare(settings, head) {
    const model = require(path.join(packages,"roblox/model.cjs"));
    fs.mkdirSync(build,{recursive:true});
    fs.writeFileSync(path.join(build,"Networker.rbxm"),model.encode(node("NetworkerCompetitorFixture",undefined,new Map([
        ["Networker",model.readTree(head,settings.source,"Networker")],
    ]))),{flag:"wx"});
    for (const spec of pinnedImports) {
        const {name} = spec;
        const depot = path.join(build,"git-" + name);
        try {
            const imported = fetchPackage(spec,depot);
            fs.writeFileSync(path.join(build,name + ".rbxm"),fixture(name,settings,head,model,imported),{flag:"wx"});
        } finally {
            fs.rmSync(depot,{recursive:true,force:true});
        }
    }
}

const preamble = [
    'local input = (...)',
    'local roots = game:GetService("SerializationService"):DeserializeInstancesAsync(input.BinaryInput)',
    'assert(#roots == 1 and roots[1].Name == "NetworkerCompetitorFixture")',
    'local root = roots[1]',
];

function script(name) {
    if (!competitors.includes(name)) throw Error("Unknown competitor fixture");
    return [
        ...preamble,
        'root.Parent = game:GetService("ServerStorage")',
        'print("BENCHMARK_ENGINE " .. version())',
        'assert(require(root.CodecComparison).Run("' + name + '", root))',
        'root:Destroy()',
    ].join("\n");
}

async function measureImports(session, fixture, engineId, head) {
    const rows = [];
    const imports = [{name:"Networker",revision:head}, ...pinnedImports];
    for (let trial = 1; trial <= ImportMatrix.trials; trial++) {
        const shift = (trial - 1) % imports.length;
        for (const spec of [...imports.slice(shift), ...imports.slice(0, shift)]) {
            const nonce = randomBytes(16).toString("hex");
            const run = [...preamble,
                'root.Parent = game:GetService("ReplicatedStorage")',
                'print("BENCHMARK_ENGINE " .. version())',
                ImportMatrix.script(spec.name, nonce, true),
            ].join("\n");
            const lines = await session.runTask(fixture(spec.name), run);
            if (engine(lines) !== engineId) throw Error("Roblox engine changed before import measurement");
            rows.push({name: spec.name, revision: spec.revision, trial, ...ImportMatrix.parse(lines, nonce)});
        }
    }
    return rows;
}

async function measure(settings,env) {
    const paired = JSON.parse(fs.readFileSync(output + "/result.json","utf8"));
    const {base,head,pr,repository,run,attempt} = paired;
    if (paired.scope !== "pr" || base !== env.BENCHMARK_BASE || head !== env.BENCHMARK_HEAD ||
        pr !== env.BENCHMARK_PR || repository !== env.GITHUB_REPOSITORY ||
        run !== env.GITHUB_RUN_ID || attempt !== env.GITHUB_RUN_ATTEMPT) throw Error("Unexpected paired receipt");
    const {openBinary} = require(path.join(packages,"benchmark/binary.cjs"));
    const session = await openBinary({env:{...env,GITHUB_EVENT_NAME:"workflow_dispatch"},
        destination:settings.destination,version:settings.placeVersion,maxTasks:competitors.length + (pinnedImports.length + 1) * ImportMatrix.trials,timeoutMs:45*60000});
    const readFixture = name => fs.readFileSync(path.join(build,name + ".rbxm"));
    const comparisons = [];
    for (const name of competitors) {
        const lines = await session.runTask(readFixture(name),script(name));
        if (engine(lines) !== paired.engine) throw Error("Roblox engine changed before competitor comparison");
        comparisons.push(parseCodec(lines,name));
    }
    const imports = await measureImports(session, readFixture, paired.engine, head);
    const theme = await Badge.load(repository);
    const runUrl = "https://github.com/" + repository + "/actions/runs/" + run;
    const creditsUrl = "https://github.com/" + repository + "/blob/" + base + "/content/images/competitor-marks/README.md";
    const contents = prReport(comparisons, {engine: paired.engine, theme, runUrl, creditsUrl, imports, head});
    fs.writeFileSync(output + "/competitors.json",JSON.stringify({version:1,base,head,pr,repository,run,attempt,
        engine:paired.engine,comparisons,imports},null,2) + "\n",{flag:"wx"});
    fs.writeFileSync(output + "/comparison-extra.json",JSON.stringify(chartSpec(comparisons)) + "\n",{flag:"wx"});
    fs.writeFileSync(output + "/competitors.md","# Competitor Benchmarks\n\n" + contents + "\n",{flag:"wx"});
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,"\n## Competitor Benchmarks\n\n" + contents + "\n");
}

async function main(env) {
    const {BENCHMARK_HEAD:head,BENCHMARK_BASE:base,CI_DEFAULT_BRANCH:branch}=env;
    if (!sha.test(head || "") || !sha.test(base || "") || base !== env.GITHUB_SHA ||
        env.GITHUB_REF !== "refs/heads/" + branch || !["workflow_run","workflow_dispatch"].includes(env.GITHUB_EVENT_NAME))
        throw Error("Competitors require an approved benchmark pair on accepted source");
    const settings = config(JSON.parse(fs.readFileSync("config/pr-benchmark.json","utf8")));
    const mode = process.argv[2];
    if (mode === "prepare") prepare(settings,head);
    else if (mode === "measure") await measure(settings,env);
    else throw Error("Expected prepare or measure");
}

module.exports = {fixture,packageNode,script,engine};
if (require.main === module) main(process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
