"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {chartSpec} = require("../../../quality/benchmark/studio-chart.cjs");

const staging = "build/benchmark-publication/main/benchmarks";
const template = "build/studio-template/.github/components/quality/benchmark/render.sh";
const sha = /^[a-f0-9]{40}$/;

function lookup(pulls, repository, branch, revision) {
    const matches = pulls.filter(pr => pr.merged_at && pr.merge_commit_sha === revision &&
        pr.base?.ref === branch && pr.base.repo?.full_name === repository &&
        pr.head?.repo?.full_name === repository && sha.test(pr.head.sha) && Number.isSafeInteger(pr.number));
    if (matches.length > 1) throw Error("Ambiguous merged benchmark pull request");
    return matches[0];
}

function attempts(entries, prefix) {
    return entries.flatMap(entry => {
        if (!entry.key.startsWith(prefix + "/") || entry.bytes <= 0 || entry.bytes > 1024 * 1024) return [];
        const match = /^(\d{1,16})-(\d{1,16})\/([a-f0-9]{64})\/studio-evidence\.json$/.exec(entry.key.slice(prefix.length + 1));
        if (!match) return [];
        const [, run, attempt, digest] = match;
        if (![run, attempt].every(id => Number.isSafeInteger(Number(id)) && Number(id) > 0)) return [];
        return [{key:entry.key, run:Number(run), attempt:Number(attempt), digest}];
    }).sort((a,b) => b.run - a.run || b.attempt - a.attempt);
}

function combine(evidence) {
    const eligible = evidence.filter(row => row.spec && row.receipt.session);
    const first = eligible.find(row => row.receipt.complete) ?? eligible[0];
    if (!first) return null;
    const {receipt, spec} = first;
    const cohort = receipt.complete ? eligible.filter(row => row.receipt.complete &&
        row.receipt.fixture === receipt.fixture && row.receipt.engine === receipt.engine) : [first];
    const names = spec.series.map(row => row.name);
    const series = names.map(name => ({name,samples:[]}));
    const sessions = new Set();
    const included = [];
    let sampleCount = 0;

    for (const row of cohort) {
        if (sessions.has(row.receipt.session)) continue;
        const byName = new Map(row.spec.series.map(entry => [entry.name,entry.samples]));
        if (byName.size !== names.length || names.some(name => !byName.has(name))) {
            throw Error("Studio session inventory disagrees with its fixture");
        }
        const size = names.reduce((sum,name) => sum + byName.get(name).length, 0);
        if (sampleCount + size > 65536 || series.some(item => item.samples.length + byName.get(item.name).length > 16384))
            break;
        for (const item of series) item.samples.push(...byName.get(item.name));
        sampleCount += size;
        sessions.add(row.receipt.session);
        included.push({session:row.receipt.session,run:row.entry.run,attempt:row.entry.attempt,digest:row.entry.digest});
    }
    if (!included.length) throw Error("Studio evidence exceeds chart capacity");
    return {receipt, spec:{...spec,series}, included, cohortSize:new Set(cohort.map(row=>row.receipt.session)).size};
}

async function stage(store, pair, revision) {
    const {repository, pr, base, head} = pair;
    const prefix = ["benchmarks","studio","pr",pr,base,head].join("/");
    const entries = attempts(await store.list(prefix), prefix);
    if (!entries.length) return false;
    const temp = await fs.mkdtemp(path.join(os.tmpdir(),"networker-studio-publication-"));
    try {
        const evidence = [];
        for (const entry of entries) {
            const file = path.join(temp, "evidence.json");
            await store.get(entry.key,file,entry.digest);
            const {receipt} = JSON.parse(await fs.readFile(file,"utf8"));
            await fs.unlink(file);
            if (receipt?.repository !== repository || receipt.pr !== pr || receipt.base !== base || receipt.head !== head ||
                receipt.submission?.run !== entry.run || receipt.submission?.attempt !== entry.attempt)
                throw Error("Studio archive receipt does not match the merged benchmark pair");
            evidence.push({entry, receipt, spec:chartSpec(receipt)});
        }
        const combined = combine(evidence);
        if (!combined) return false;
        const {receipt,spec,included,cohortSize} = combined;
        await fs.writeFile(path.join(temp,"comparison-extra.json"),JSON.stringify(spec)+"\n",{flag:"wx"});
        execFileSync("bash",[template,temp,"extra"],{stdio:"inherit"});
        await fs.copyFile(path.join(temp,"comparison-extra.svg"),path.join(staging,"studio.svg"));
        await fs.writeFile(path.join(staging,"studio.json"),JSON.stringify({
            revision, pr, base, head, engine:receipt.engine, run:receipt.submission.run, attempt:receipt.submission.attempt,
            scope:receipt.scope, series:spec.series.map(row => row.name), complete:receipt.complete,
            fixture:receipt.fixture, sessions:included, comparableSessions:cohortSize,
        },null,2)+"\n",{flag:"wx"});
        return true;
    } finally {
        await fs.rm(temp,{recursive:true,force:true});
    }
}

async function main(env) {
    const {GITHUB_REPOSITORY:repository,GITHUB_SHA:revision,CI_DEFAULT_BRANCH:branch} = env;
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "push" ||
        !/^[\w.-]+\/[\w.-]+$/.test(repository || "") || !sha.test(revision || "") ||
        !branch || env.GITHUB_REF !== "refs/heads/" + branch)
        throw Error("Studio publication requires the accepted source push");
    const git = args => execFileSync("git",args,{encoding:"utf8"}).trim();
    const read = endpoint => JSON.parse(execFileSync("gh",["api",endpoint],{encoding:"utf8",timeout:45000}));
    if (git(["rev-parse","HEAD"]) !== revision) throw Error("Unexpected accepted checkout");
    const pull = lookup(read("repos/"+repository+"/commits/"+revision+"/pulls"),repository,branch,revision);
    if (!pull) return;
    const base = git(["rev-parse",revision+"^1"]);
    const head = pull.head.sha;
    const tree = commit => read("repos/"+repository+"/git/trees/"+commit).tree?.find(entry =>
        entry.path === "source" && entry.type === "tree")?.sha;
    // Squash and merge commits can share evidence only when the published source tree matches.
    if (tree(head) !== git(["rev-parse",revision+":source"])) return;
    const storage = require(path.resolve("build/ci-packages/packages/storage/storage.cjs"));
    const published = await storage.withDrive(await storage.load(repository),repository,
        store => stage(store,{repository,pr:pull.number,base,head},revision),env);
    console.log(published ? "Staged verified Studio chart for generated main" :
        "No chartable Studio evidence for this accepted pair");
}

module.exports = {lookup, attempts, combine};
if (require.main === module) main(process.env).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
