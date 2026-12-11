"use strict";

const {createHash,randomBytes} = require("node:crypto");
const fs = require("node:fs");
const {setTimeout: delay} = require("node:timers/promises");
const {execFileSync} = require("node:child_process");
const path = require("node:path");
const {fetchPackage,moduleTree} = require("../../../../tests/network/benchmarks/imports.cjs");
const {comparisonCompetitors: competitors,parseCodec,engine} = require("../../../../tests/network/benchmarks/codec-results.cjs");
const {measureOnEngine} = require("../../../../tests/network/benchmarks/cloud.cjs");
const ImportMatrix = require("../../../../tests/network/benchmarks/import-matrix.cjs");
const {competitors: pins} = require("../../../../tests/network/benchmarks/competitors.json");
const {chartSpec, prReport} = require("./competitor-report.cjs");
const Badge = require("../reporting/badges.cjs");
const {config} = require("./paired.cjs");

const build = "build/pr-competitors";
const output = "build/pr-benchmark";
const packages = path.resolve("dependencies/managed/packages/ci-packages");
const benchmarkRoot = "tests/network/benchmarks";
const sha = /^[a-f0-9]{40}$/;
const importTrials = 1;
const pinnedImports = pins.filter(spec => spec.import);
const node = (name, source, children = new Map()) => ({name,source,children});

function packageNode(name, tree) {
    const children = new Map([...tree.children].map(([key,value]) => [key,packageNode(key,value)]));
    return node(name,tree.head === null ? undefined : tree.head,children);
}

function fixture(name, settings, head, { encode, readTree }, imported, importOnly = false) {
    const trusted = module => fs.readFileSync(path.join(benchmarkRoot,module + ".luau"));
    const children = [
        [name,packageNode(name,moduleTree(imported.sources))],
        ["License",node("License","return " + JSON.stringify([imported.license,...(imported.dependencies ?? []).map(dep => dep.license)].join("\n\n")))],
        ...(imported.dependencies ?? []).map(dep => [dep.name,packageNode(dep.name,moduleTree(dep.sources))]),
    ];
    if (!importOnly) children.push(
        ["Networker",readTree(head,settings.source,"Networker")],
        ["CodecComparison",node("CodecComparison",trusted("CodecComparison"))],
        ["Workloads",node("Workloads",trusted("Workloads"))]
    );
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
            fs.writeFileSync(path.join(build,name + "-import.rbxm"),fixture(name,settings,head,model,imported,true),{flag:"wx"});
            if (competitors.includes(name))
                fs.writeFileSync(path.join(build,name + ".rbxm"),fixture(name,settings,head,model,imported),{flag:"wx"});
        } catch (error) {
            console.warn(name + " fixture failed: " + error.message);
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

function script(name, trials) {
    if (!competitors.includes(name)) throw Error("Unknown competitor fixture");
    if (trials !== undefined && (!Number.isInteger(trials) || trials < 1 || trials > 16)) throw Error("Invalid codec trial count");
    return [
        ...preamble,
        'root.Parent = game:GetService("ServerStorage")',
        'print("BENCHMARK_ENGINE " .. version())',
        'assert(require(root.CodecComparison).Run("' + name + '", root' + (trials === undefined ? "" : ", " + trials) + "))",
        'root:Destroy()',
    ].join("\n");
}

function caseKey(kind, fixtureBytes, script, engineId, settings, transport, pin) {
    return createHash("sha256")
        .update(JSON.stringify({kind,script,engineId,destination:settings.destination,version:settings.placeVersion,transport,pin}))
        .update(fixtureBytes).digest("hex");
}

function caseOrigin(previous, row) {
    return row.reusedFrom ?? {base:previous.base,head:previous.head,run:previous.run,attempt:previous.attempt,engine:previous.engine};
}

function importScript(name, nonce) {
    return [...preamble,
        'root.Parent = game:GetService("ReplicatedStorage")',
        'print("BENCHMARK_ENGINE " .. version())',
        ImportMatrix.script(name, nonce, true),
    ].join("\n");
}

async function measureImports(session, readFixture, engineId, head, settings, transport, previous) {
    const rows = [];
    const imports = [{name:"Networker",revision:head}, ...pinnedImports];
    for (const spec of imports) {
        try {
            const bytes = readFixture(spec.name === "Networker" ? spec.name : spec.name + "-import");
            const pin = spec.name === "Networker" ? undefined : spec;
            const fingerprint = caseKey("import",bytes,importScript(spec.name,"0".repeat(32)),engineId,settings,transport,pin);
            const prior = previous?.imports?.find(row => row.name === spec.name && row.fingerprint === fingerprint &&
                row.status === "measured" && Number.isFinite(row.coldSeconds) && row.coldSeconds >= 0);
            if (prior) {
                rows.push({...prior,revision:spec.revision,reusedFrom:caseOrigin(previous,prior)});
                continue;
            }
            let nonce;
            const lines = await measureOnEngine(() => {
                nonce = randomBytes(16).toString("hex");
                return session.runTask(bytes, importScript(spec.name, nonce));
            }, engineId, "Root import " + spec.name);
            rows.push({name: spec.name, revision: spec.revision, trial: 1, fingerprint, ...ImportMatrix.parse(lines, nonce)});
        } catch (error) {
            rows.push({name:spec.name,revision:spec.revision,trial:1,status:"task-failed",detail:error.message});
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
    const deadline = Date.now() + 45 * 60000;
    let active;
    const session = {
        async runTask(bytes, code) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) throw Error("Competitor benchmark deadline reached");
            active ??= await openBinary({env:{...env,GITHUB_EVENT_NAME:"workflow_dispatch"},
                destination:settings.destination,version:settings.placeVersion,
                // The shared engine check allows up to three attempts for a mismatched case.
                maxTasks:3 * (competitors.length + (pinnedImports.length + 1) * importTrials),timeoutMs:remaining});
            try {
                return await active.runTask(bytes, code);
            } catch (error) {
                // An unsuccessful task closes this session. Preserve the task-start spacing on recovery.
                active = undefined;
                await delay(Math.min(15000, Math.max(0, deadline - Date.now())));
                throw error;
            }
        },
    };
    const readFixture = name => fs.readFileSync(path.join(build,name + ".rbxm"));
    const priorFile = "build/previous-pr-competitors.json";
    const previous = fs.existsSync(priorFile) ? JSON.parse(fs.readFileSync(priorFile,"utf8")) : undefined;
    const transport = JSON.parse(fs.readFileSync("dependencies/dependencies.lock","utf8")).entries["tools.ciPackages"].resolution.commit;
    const comparisons = [], failures = [];
    for (const name of competitors) {
        try {
            const bytes = readFixture(name);
            const runScript = script(name, settings.pairs);
            const fingerprint = caseKey("codec",bytes,runScript,paired.engine,settings,transport,pinnedImports.find(spec => spec.name === name));
            const prior = previous?.comparisons?.find(row => row.competitor === name && row.fingerprint === fingerprint);
            if (prior) {
                comparisons.push({...prior,reusedFrom:caseOrigin(previous,prior)});
                continue;
            }
            const lines = await measureOnEngine(() => session.runTask(bytes,runScript), paired.engine, "Codec comparison " + name);
            comparisons.push({...parseCodec(lines,name,settings.pairs),fingerprint});
        } catch (error) {
            failures.push({name,scope:"codec",detail:error.message});
        }
    }
    const imports = await measureImports(session, readFixture, paired.engine, head, settings, transport, previous);
    console.log("Reused competitor comparisons: " + comparisons.filter(row => row.reusedFrom).length + "/" + comparisons.length +
        "; reused imports: " + imports.filter(row => row.reusedFrom).length + "/" + imports.length);
    for (const row of imports) {
        if (row.status !== "measured")
            failures.push({name:row.name,scope:"root import",detail:row.detail ?? "require failed"});
    }
    const theme = await Badge.load(repository);
    const runUrl = "https://github.com/" + repository + "/actions/runs/" + run;
    const contents = prReport(comparisons, {engine: paired.engine, theme, runUrl, imports, importTrials, head, failures});
    fs.writeFileSync(output + "/competitors.json",JSON.stringify({version:1,base,head,pr,repository,run,attempt,
        engine:paired.engine,comparisons,imports,importTrials,failures},null,2) + "\n",{flag:"wx"});
    const chart = chartSpec(comparisons, {partial:true});
    if (chart) fs.writeFileSync(output + "/comparison-extra.json",JSON.stringify(chart) + "\n",{flag:"wx"});
    fs.writeFileSync(output + "/competitors.md","# Competitor Benchmarks\n\n" + contents + "\n",{flag:"wx"});
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,"\n## Competitor Benchmarks\n\n" + contents + "\n");
    if (failures.length) throw Error(failures.length + " competitor benchmark cases failed; completed measurements were saved");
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

module.exports = {fixture,packageNode,script,engine,caseKey,measureImports};
if (require.main === module) main(process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
