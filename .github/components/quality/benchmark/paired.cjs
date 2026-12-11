"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {protectedPath} = require("./access.cjs");
const SHA = /^[a-f0-9]{40}$/;
const NUMBER = /^[1-9][0-9]{0,19}$/;
const METRIC = /^[a-z][a-z0-9_.-]{0,39}$/;
const CONFIG = "config/pr-benchmark.json";
const OUTPUT = "build/pr-benchmark";
const PREFIX = "SCAFFOLD_PAIRED ";
const git = (...args) => execFileSync("git", args, {maxBuffer: 16 * 1024 * 1024});
const object = v => v && typeof v === "object" && !Array.isArray(v);
const match = (pattern, v) => typeof v === "string" && pattern.test(v);
const exact = (v, keys) => object(v) && Object.keys(v).sort().join(",") === [...keys].sort().join(",");
const relative = (v, root) => match(new RegExp("^" + root + "/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$"), v)
    && v.split("/").every(part => part !== "." && part !== "..");

function config(data) {
    if (!exact(data, ["version","destination","placeVersion","source","harness","pairs","metrics"]) || data.version !== 1
        || !exact(data.destination, ["universeId","placeId"]) || !Object.values(data.destination).every(v => match(NUMBER,v))
        || !match(NUMBER, data.placeVersion) || !relative(data.source,"source") || !relative(data.harness,"tests")
        || !data.harness.endsWith(".luau") || !Number.isInteger(data.pairs) || data.pairs < 1 || data.pairs > 16 || (data.pairs !== 1 && data.pairs % 2)
        || !Array.isArray(data.metrics) || !data.metrics.length || data.metrics.length > 40
        || data.metrics.some(v => !match(METRIC,v)) || new Set(data.metrics).size !== data.metrics.length)
        throw Error("Invalid trusted PR benchmark configuration");
    return data;
}

function order(index) { return index % 2 === 1 ? ["base","head"] : ["head","base"]; }

function script(index) {
    if (!Number.isInteger(index) || index < 1 || index > 16) throw Error("Invalid paired trial");
    const [first,second] = order(index);
    return [
        'local input = (...)',
        'local roots = game:GetService("SerializationService"):DeserializeInstancesAsync(input.BinaryInput)',
        'assert(#roots == 1 and roots[1].Name == "ScaffoldPairedBenchmark")',
        'local root = roots[1]',
        'local storage = game:GetService("ServerStorage")',
        'local result = {trial = '+index+', engine = version(), samples = {}}',
        'for _, side in {"'+first+'", "'+second+'"} do',
        '  local fixture = root:FindFirstChild(side)',
        '  assert(fixture and fixture:IsA("Folder"))',
        '  fixture.Parent = storage',
        '  result.samples[#result.samples + 1] = {side = side, metrics = require(fixture.Harness).Run(fixture.Subject, '+index+')}',
        '  fixture:Destroy()',
        'end',
        'print("'+PREFIX+'" .. game:GetService("HttpService"):JSONEncode(result))',
        'root:Destroy()',
    ].join("\n");
}

function parse(lines, index, metrics) {
    const records = lines.filter(line => typeof line === "string" && line.startsWith(PREFIX));
    if (records.length !== 1 || records[0].length > 16384) throw Error("Expected exactly one paired result for trial "+index);
    const v = JSON.parse(records[0].slice(PREFIX.length));
    if (!exact(v, ["trial","engine","samples"]) || v.trial !== index || !match(/^[0-9A-Za-z._-]{1,100}$/,v.engine)
        || !Array.isArray(v.samples) || v.samples.length !== 2 || v.samples.some((row,i) =>
            !exact(row,["side","metrics"]) || row.side !== order(index)[i] || !exact(row.metrics,metrics)
            || Object.values(row.metrics).some(x => typeof x !== "number" || !Number.isFinite(x) || x <= 0)))
        throw Error("Invalid or incomplete paired result for trial "+index);
    return v;
}

function model(settings,base,head,{encode,readTree}) {
    if (!match(SHA,base) || !match(SHA,head) || base === head) throw Error("Expected distinct exact source revisions");
    for (const revision of [base,head]) {
        const files = git("ls-tree","-r","-z",revision,"--",settings.source).toString().split("\0").filter(Boolean);
        if (!files.length || files.some(file => !/^100(?:644|755) blob [a-f0-9]{40}\t[A-Za-z0-9._/-]+$/.test(file)))
            throw Error("Benchmark source must contain regular tracked files");
    }
    const harnessEntry = git("ls-tree","-z",base,"--",settings.harness).toString();
    if (!/^100(?:644|755) blob [a-f0-9]{40}\t[^\0]+\0$/.test(harnessEntry)) throw Error("Benchmark harness must be a tracked file on accepted source");
    const source = git("show",base+":"+settings.harness);
    const harness = () => ({name:"Harness",source,children:new Map()});
    const fixture = (name,revision) => ({name,children:new Map([
        ["Harness",harness()],["Subject",readTree(revision,settings.source,"Subject")],
    ])});
    return encode({name:"ScaffoldPairedBenchmark",children:new Map([["base",fixture("base",base)],["head",fixture("head",head)]])});
}

const median = values => {
    const sorted = [...values].sort((a,b) => a-b), middle = Math.floor(sorted.length/2);
    if (!sorted.length) return null;
    return sorted.length % 2 ? sorted[middle] : sorted[middle-1]/2+sorted[middle]/2;
};

function summarize(trials, metrics) {
    if (new Set(trials.map(v => v.engine)).size !== 1) throw Error("Roblox engine version changed between paired tasks");
    return metrics.map(metric => {
        const ratios = trials.map(t => {
            const base = t.samples.find(x => x.side === "base").metrics[metric];
            const head = t.samples.find(x => x.side === "head").metrics[metric];
            const ratio = head / base;
            if (!Number.isFinite(ratio) || ratio <= 0) throw Error("Invalid paired ratio");
            return ratio;
        });
        const baseFirst = median(ratios.filter((_,i) => i%2 === 0));
        const headFirst = median(ratios.filter((_,i) => i%2 === 1));
        return {metric,ratio:median(ratios),baseFirst,headFirst,orderSensitive: headFirst === null ? null : (baseFirst < 1 && headFirst > 1) || (baseFirst > 1 && headFirst < 1)};
    });
}

async function paired(session, bytes, settings) {
    const trials = [];
    for (let i=1; i<=settings.pairs; i++) {
        const result = parse(await session.runTask(bytes,script(i)),i,settings.metrics);
        if (trials.length && result.engine !== trials[0].engine) throw Error("Roblox engine version changed between paired tasks");
        trials.push(result);
    }
    if (session.statistics().tasks !== settings.pairs) throw Error("Unexpected task count");
    return {trials,metrics:summarize(trials,settings.metrics),engine:trials[0].engine};
}

function report(result) {
    const ratio = v => v === null ? "N/A" : v.toPrecision(4)+"×";
    return [
        "## Paired PR benchmark",
        "",
        "Base `"+result.base.slice(0,12)+"` → candidate `"+result.head.slice(0,12)+"`.",
        "Roblox engine `"+result.engine+"`. Both revisions ran in each task. Tasks: "+result.trials.length+".",
        "",
        "| Metric | Source median | Candidate median | Median head/base | Base first | Head first | Order flips result |",
        "| --- | ---: | ---: | ---: | ---: | ---: | :---: |",
        ...result.metrics.map(m => {
            const absolute = side => median(result.trials.map(trial => trial.samples.find(row => row.side === side).metrics[m.metric])).toPrecision(4);
            return "| "+m.metric+" | "+absolute("base")+" | "+absolute("head")+" | "+ratio(m.ratio)+" | "+
                ratio(m.baseFirst)+" | "+ratio(m.headFirst)+" | "+(m.orderSensitive === null ? "N/A" : m.orderSensitive ? "Yes" : "No")+" |";
        }),
        "",
        "Preliminary regression evidence. Differences are descriptive and do not establish statistical significance.",
        "",
    ].join("\n");
}

function eligiblePair(settings,base,head) {
    const files = git("diff","--name-only","--no-renames","-z",base+"..."+head,"--").toString().split("\0");
    if (files.some(name => protectedPath(name) || name === settings.harness))
        throw Error("Accept CI or benchmark harness changes on source before benchmarking");
    return git("diff","--name-only","-z",base,head,"--",settings.source).length > 0;
}

function status(env) {
    const {GITHUB_REPOSITORY:repo,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,BENCHMARK_HEAD:head,BENCHMARK_BASE:base,BENCHMARK_PR:pr}=env;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "") || !match(NUMBER,run) || !match(NUMBER,attempt))
        throw Error("Invalid PR benchmark status context");
    const receipt = fs.existsSync(OUTPUT+"/result.json") ? JSON.parse(fs.readFileSync(OUTPUT+"/result.json","utf8")) : null;
    const measured = receipt?.version === 1 && receipt.scope === "pr" && receipt.repository === repo &&
        receipt.run === run && receipt.attempt === attempt && receipt.head === head && receipt.base === base && receipt.pr === pr;
    const extraFile = OUTPUT+"/competitors.json";
    const extra = measured && fs.existsSync(extraFile) ? JSON.parse(fs.readFileSync(extraFile,"utf8")) : null;
    const caseFailures = extra?.run === run && extra?.attempt === attempt && extra?.head === head &&
        extra?.base === base && Array.isArray(extra.failures) && extra.failures.length > 0;
    execFileSync("gh",["api","--method","POST","repos/"+repo+"/statuses/"+head,"--input","-"], {
        input: JSON.stringify({state:measured&&!caseFailures?"success":"failure",context:"Paired Benchmark",
            target_url:"https://github.com/"+repo+"/actions/runs/"+run,
            description:caseFailures?"Some benchmark cases failed; partial results available":measured?(receipt.reusedFrom?"Verified Roblox measurement reused":"Roblox measurement complete"):"No verified Roblox measurement"}),
        encoding:"utf8",timeout:45000,maxBuffer:1024*1024,
    });
}

async function main(env = process.env) {
    if (process.argv[2] === "configured") {
        if (!fs.existsSync(CONFIG)) {
            console.log("No PR benchmark configured; ordinary pull request validation remains available.");
            return;
        }
        config(JSON.parse(fs.readFileSync(CONFIG,"utf8")));
        fs.appendFileSync(env.GITHUB_OUTPUT,"enabled=true\n");
        return;
    }
    const {BENCHMARK_BASE:base,BENCHMARK_HEAD:head,BENCHMARK_PR:pr} = env;
    const manual = env.GITHUB_EVENT_NAME === "workflow_dispatch";
    const automatic = env.GITHUB_EVENT_NAME === "workflow_run" && match(NUMBER,env.BENCHMARK_CI_RUN);
    if ((!manual && !automatic) || env.GITHUB_REF !== "refs/heads/"+env.CI_DEFAULT_BRANCH
        || env.GITHUB_SHA !== base || git("rev-parse","HEAD").toString().trim() !== base
        || !match(NUMBER,pr) || !match(SHA,base) || !match(SHA,head) || base === head)
        throw Error("Expected authorized benchmark from accepted source");
    if (process.argv[2] === "status") return status(env);
    const settings = config(JSON.parse(fs.readFileSync(CONFIG,"utf8")));
    const relevant = eligiblePair(settings,base,head);
    if (process.argv[2] === "prepare") {
        if (relevant) fs.appendFileSync(env.GITHUB_OUTPUT,"relevant=true\n");
        else fs.appendFileSync(env.GITHUB_STEP_SUMMARY,"No change to the Networker benchmark workload.\n");
        return;
    }
    if (!relevant) throw Error("No change to the Networker benchmark workload");
    const root = path.resolve("dependencies/managed/packages/ci-packages");
    const bytes = model(settings,base,head,require(path.join(root,"roblox/model.cjs")));
    const {openBinary} = require(path.join(root,"benchmark/binary.cjs"));
    // The pinned transport accepts dispatches. The real event and exact pair were
    // already role-checked by the accepted workflow before this private call.
    const transportEnv = {...env,GITHUB_EVENT_NAME:"workflow_dispatch"};
    const session = await openBinary({env:transportEnv,destination:settings.destination,version:settings.placeVersion,maxTasks:settings.pairs,timeoutMs:51*60000});
    const result = {
        version: 1, methodology: 2, scope: "pr", base, head, pr, repository: env.GITHUB_REPOSITORY,
        run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT, started: session.started,
        verdict: { state: "inconclusive", reason: "measurement-only" },
        ...await paired(session,bytes,settings),
    };
    fs.mkdirSync(OUTPUT,{recursive:true});
    fs.writeFileSync(path.join(OUTPUT,"result.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx"});
    fs.writeFileSync(path.join(OUTPUT,"comparison.md"),report(result),{flag:"wx"});
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,report(result));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {config,order,script,parse,model,paired,summarize,report};
