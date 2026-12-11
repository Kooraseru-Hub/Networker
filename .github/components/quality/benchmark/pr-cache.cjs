"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const paired = require("./paired.cjs");
const {chartSpec} = require("./competitor-report.cjs");
const {comparisonCompetitors} = require("../../../../tests/network/benchmarks/codec-results.cjs");

const sha = /^[a-f0-9]{40}$/;
const id = /^[1-9][0-9]{0,19}$/;
const output = "build/pr-benchmark";
const ciPackages = "dependencies/managed/packages/ci-packages";
const maxBytes = 4 * 1024 * 1024;
const maxAge = 24 * 60 * 60 * 1000;
const paths = [
    ".github/components/quality/benchmark/paired.cjs",
    ".github/components/quality/benchmark/competitors-pr.cjs",
    "config/pr-benchmark.json",
    "tests/network/benchmarks/CodecComparison.luau",
    "tests/network/benchmarks/Workloads.luau",
    "tests/network/benchmarks/competitors.json",
    "tests/network/benchmarks/codec-results.cjs",
    "tests/network/benchmarks/cloud.cjs",
    "tests/network/benchmarks/import-matrix.cjs",
    "tests/network/benchmarks/imports.cjs",
];

function identity(base, head, settings, resolve, transport) {
    const inputs = [...paths, settings.harness].map(file => [file, resolve(base, file)]);
    const sources = [base, head].map(commit => resolve(commit, settings.source));
    if (![transport, ...sources, ...inputs.map(([, object]) => object)].every(value => sha.test(value)))
        throw Error("Invalid benchmark input revision");
    return createHash("sha256").update(JSON.stringify({methodology:2, transport, sources, inputs})).digest("hex");
}

function context(env) {
    const {GITHUB_REPOSITORY:repository,GITHUB_SHA:accepted,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,
        BENCHMARK_PR:pr,BENCHMARK_BASE:base,BENCHMARK_HEAD:head} = env;
    if (env.GITHUB_ACTIONS !== "true" || env.ACT === "true" ||
        !/^[\w.-]+\/[\w.-]+$/.test(repository) || ![pr,run,attempt].every(value => id.test(value)) ||
        ![base,head].every(value => sha.test(value)) || base !== accepted || !env.CI_DEFAULT_BRANCH ||
        env.GITHUB_REF !== "refs/heads/" + env.CI_DEFAULT_BRANCH ||
        !["workflow_run","workflow_dispatch"].includes(env.GITHUB_EVENT_NAME))
        throw Error("PR benchmark storage requires the authorized accepted-source workflow");
    return {repository,pr,base,head,run,attempt};
}

function check(bundle, expected, key) {
    const {result, competitors} = bundle;
    if (bundle.key !== key || result?.version !== 1 || result.scope !== "pr" || result.reusedFrom ||
        !Object.entries(expected).every(([name,value]) => result[name] === value) ||
        ![result.base,result.head].every(value => sha.test(value)) ||
        ![result.run,result.attempt].every(value => id.test(value)) ||
        !/^[0-9A-Za-z._-]{1,100}$/.test(result.engine) || !Number.isFinite(Date.parse(result.started)) ||
        !competitors || competitors.version !== 1 ||
        !["base","head","repository","pr","run","attempt","engine"].every(name => competitors[name] === result[name]) ||
        competitors.comparisons?.length !== comparisonCompetitors.length ||
        comparisonCompetitors.some(name => !competitors.comparisons.some(row => row.competitor === name)))
        throw Error("Incomplete or mismatched PR benchmark archive");
    return chartSpec(competitors.comparisons);
}

function reissue(bundle, current, key, now = Date.now()) {
    const chart = check(bundle, {repository:current.repository,pr:current.pr}, key);
    const measured = Date.parse(bundle.result.started);
    if (measured > now || now - measured > maxAge) return null;
    const {base,head,run,attempt,engine,started} = bundle.result;
    const reusedFrom = {base,head,run,attempt,engine,started};
    return {
        result:{...bundle.result,...current,reusedFrom},
        competitors:{...bundle.competitors,...current,reusedFrom,
            imports:bundle.competitors.imports.map(row => row.name === "Networker" ? {...row,revision:current.head} : row)},
        chart,
    };
}

async function main(mode, env) {
    const current = context(env);
    const read = async file => JSON.parse(await fs.readFile(file, "utf8"));
    const settings = paired.config(await read("config/pr-benchmark.json"));
    const git = args => execFileSync("git",args,{encoding:"utf8"}).trim();
    if (git(["rev-parse","HEAD"]) !== current.base) throw Error("Benchmark checkout changed before storage");
    const key = identity(current.base,current.head,settings,(commit,file) => git(["rev-parse",commit+":"+file]),
        JSON.parse(fs.readFileSync("dependencies/dependencies.lock","utf8")).entries["tools.ciPackages"].resolution.commit);
    const storage = require(path.resolve(ciPackages,"storage/storage.cjs"));
    const snapshot = await storage.load(current.repository);
    const archive = "benchmarks/pr/" + current.pr;
    const prefix = archive + "/" + key;
    const temp = await fs.mkdtemp(path.join(os.tmpdir(),"pr-benchmark-cache-"));
    try {
        const file = path.join(temp,"comparison.json");
        await storage.withDrive(snapshot,current.repository,async store => {
            if (mode === "save") {
                const result = await read(path.join(output,"result.json"));
                if (result.reusedFrom) return;
                const bundle = {key,result,competitors:await read(path.join(output,"competitors.json"))};
                check(bundle,current,key);
                const bytes = Buffer.from(JSON.stringify(bundle) + "\n");
                if (bytes.length > maxBytes) throw Error("PR benchmark archive exceeds maximum size");
                await fs.writeFile(file,bytes);
                const receipt = await store.put(prefix + "/" + current.run + "-" + current.attempt,file);
                console.log("Verified PR benchmark attempt: " + receipt.key);
                return;
            }
            if (mode !== "load") throw Error("Expected load or save");
            const entries = (await store.list(archive)).flatMap(item => {
                const match = /^([a-f0-9]{64})\/([1-9][0-9]{0,19})-([1-9][0-9]{0,19})\/([a-f0-9]{64})\/comparison\.json$/.exec(item.key.slice(archive.length + 1));
                return item.key.startsWith(archive + "/") && match && item.bytes > 0 && item.bytes <= maxBytes ?
                    [{key:item.key,identity:match[1],run:BigInt(match[2]),attempt:BigInt(match[3]),digest:match[4]}] : [];
            }).sort((a,b) => a.run === b.run ? a.attempt === b.attempt ? 0 : a.attempt > b.attempt ? -1 : 1 : a.run > b.run ? -1 : 1);
            const latest = entries.find(entry => entry.identity === key) ?? entries[0];
            if (!latest) return;
            await store.get(latest.key,file,latest.digest);
            const bundle = await read(file);
            if (bundle.result?.run !== String(latest.run) || bundle.result?.attempt !== String(latest.attempt))
                throw Error("PR benchmark archive does not match its attempt");
            const cached = latest.identity === key ? reissue(bundle,current,key) : null;
            if (!cached) {
                if (bundle.key !== latest.identity || bundle.result.repository !== current.repository ||
                    bundle.result.pr !== current.pr || !bundle.competitors)
                    throw Error("Mismatched previous PR benchmark");
                await fs.writeFile("build/previous-pr-competitors.json",JSON.stringify(bundle.competitors),{flag:"wx"});
                return;
            }
            const staging = await fs.mkdtemp("build/pr-benchmark-cache-");
            try {
                for (const [name,data] of Object.entries({"result.json":cached.result,"competitors.json":cached.competitors,"comparison-extra.json":cached.chart}))
                    await fs.writeFile(path.join(staging,name),JSON.stringify(data) + "\n",{flag:"wx"});
                await fs.rename(staging,output);
            } finally {
                await fs.rm(staging,{recursive:true,force:true});
            }
            await fs.appendFile(env.GITHUB_OUTPUT,"hit=true\n");
            console.log("Reused verified PR benchmark run " + latest.run + ", attempt " + latest.attempt);
        },env);
    } finally {
        await fs.rm(temp,{recursive:true,force:true});
    }
}

module.exports = {identity,context,reissue};
if (require.main === module) main(process.argv[2],process.env).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
