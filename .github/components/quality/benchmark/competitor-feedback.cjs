"use strict";

const fs = require("node:fs");
const Badge = require("../reporting/badges.cjs");
const {prReport} = require("./competitor-report.cjs");
const mark = /<!-- networker-competitors:v1 ([a-f0-9]{40}) ([a-f0-9]{40}) ([1-9]\d*) -->[\s\S]*?<!-- \/networker-competitors -->/;
const pairedMark = /<!-- scaffold-pr-benchmark:v1 ([a-f0-9]{40}) ([a-f0-9]{40}) ([1-9][0-9]*) -->[\s\S]*?<!-- \/scaffold-pr-benchmark -->/;
const previousNotice = "**Previous verified result.** This chart is from an earlier measurement. See Validation for the current checks.";
const sha = /^[a-f0-9]{40}$/;
const id = /^[1-9]\d*$/;

function insert(body, section) {
    const clean = (body || "").replace(new RegExp(mark.source + "\n{0,2}"), "").trimEnd();
    const at = /^### Validation$/m.exec(clean);
    return !section || !at ? clean : clean.slice(0,at.index).trimEnd() + "\n\n" + section + "\n\n" + clean.slice(at.index);
}

function restore(body, old, head, base) {
    const current = mark.exec(old || "");
    const paired = current && body.includes("<!-- scaffold-pr-benchmark:v1 " + head + " " + base + " " + current[3] + " -->");
    return insert(body,paired && current[1] === head && current[2] === base && current[0].length <= 38000 ? current[0] : "");
}

function retainPrevious(body, prior) {
    const old = pairedMark.exec(prior || "");
    if (!old || old[0].length > 16000) return body;
    const paired = old[0].replace(previousNotice + "\n\n", "").replace(
        "### Benchmark Results\n\n", "### Benchmark Results\n\n" + previousNotice + "\n\n");
    const clean = insert(body.replace(new RegExp(pairedMark.source + "\n{0,2}"), ""),"");
    const boundary = /^### Validation$/m.exec(clean);
    if (!boundary) return body;
    const withPaired = [clean.slice(0,boundary.index).trimEnd(),paired,clean.slice(boundary.index)].filter(Boolean).join("\n\n");
    return restore(withPaired, prior, old[1], old[2]);
}

async function publish(primary, extra, env, api, owned, theme) {
    const {base,head,pr,repository,run,attempt,engine}=primary;
    if (!sha.test(base || "") || !sha.test(head || "") || !id.test(pr || "") ||
        !id.test(run || "") || !id.test(attempt || "") || !/^[\w.-]+\/[\w.-]+$/.test(repository || "") ||
        primary.version !== 1 || primary.scope !== "pr" || (extra && extra.version !== 1) ||
        repository !== env.GITHUB_REPOSITORY || run !== env.GITHUB_RUN_ID || attempt !== env.GITHUB_RUN_ATTEMPT ||
        base !== env.BENCHMARK_BASE || head !== env.BENCHMARK_HEAD || pr !== env.BENCHMARK_PR ||
        (extra && !["base","head","pr","repository","run","attempt","engine"].every(k => primary[k] === extra[k])))
        throw Error("Competitor report does not match the paired Roblox run");
    const prefix = "/repos/" + repository;
    const current = async () => {
        const p = await api("GET",prefix + "/pulls/" + pr,undefined,false,env.GH_READ_TOKEN);
        if (p?.state !== "open" || p.draft !== false || p.head?.sha !== head ||
            p.base?.ref !== env.CI_DEFAULT_BRANCH || p.base?.repo?.full_name !== repository ||
            p.head?.repo?.full_name !== repository) return false;
        const ref = await api("GET",prefix + "/git/ref/heads/" + encodeURIComponent(p.base.ref),undefined,false,env.GH_READ_TOKEN);
        return ref?.object?.sha === base;
    };
    if (!await current()) return;
    const pairedMarker = "<!-- scaffold-pr-benchmark:v1 " + head + " " + base + " " + run + " -->";
    const comments = await api("GET",prefix + "/issues/" + pr + "/comments?per_page=100",undefined,true,env.GH_READ_TOKEN);
    const match = comments.find(c => owned(c,env.BENCHMARK_APP) && c.body.includes(pairedMarker));
    if (!match || !await current()) return;
    const section = extra ? await renderSection(extra, env, theme) : "";
    const origin = primary.reusedFrom;
    const validOrigin = origin && id.test(origin.run || "") && id.test(origin.attempt || "") &&
        sha.test(origin.base || "") && sha.test(origin.head || "") && origin.engine === engine;
    const latest = validOrigin ? match.body.replace("### Benchmark Results\n\n",
        "### Benchmark Results\n\n**Reused verified result.** [Run " + origin.run + ", attempt " + origin.attempt +
        "](https://github.com/" + repository + "/actions/runs/" + origin.run + "/attempts/" + origin.attempt +
        ") measured base `" + origin.base.slice(0,12) + "` and candidate `" + origin.head.slice(0,12) +
        "` with identical benchmark inputs.\n\n") : match.body;
    const body = insert(latest,section);
    if (body !== match.body) await api("PATCH",prefix + "/issues/comments/" + match.id,{body});
}

async function renderSection(extra, env, theme) {
    const {head,base,repository,pr,run,attempt,engine,comparisons,imports,importTrials,failures} = extra;
    const runUrl = "https://github.com/" + repository + "/actions/runs/" + run;
    const artifactUrl = id.test(env.BENCHMARK_ARTIFACT || "") ? runUrl + "/artifacts/" + env.BENCHMARK_ARTIFACT : undefined;
    const pattern = /^https:\/\/r([1-9]\d*)-bench-pr-([1-9]\d*)\.[a-z0-9-]+\.pages\.dev\//;
    const preview = env.BENCHMARK_EXTRA_IMAGE || "";
    const host = pattern.exec(preview);
    const suffix = "/" + repository + "/" + head + "/" + run + "-" + attempt + "/comparison-extra.svg";
    const image = host && host[1] === env.GITHUB_REPOSITORY_ID && host[2] === pr &&
        preview.slice(host[0].length - 1) === suffix ? preview : undefined;
    const body = prReport(comparisons, {engine, theme:theme ?? await Badge.load(repository),
        runUrl, artifactUrl, image, imports, importTrials, head, failures});
    return ["<!-- networker-competitors:v1 " + head + " " + base + " " + run + " -->",
        "### Competitor Benchmarks", "", body, "", "<!-- /networker-competitors -->"].join("\n");
}

module.exports = {restore,retainPrevious,publish,renderSection};
if (require.main === module) {
    const {api,owned} = require("../code-review/summary.cjs");
    const read = name => JSON.parse(fs.readFileSync("build/pr-benchmark/" + name + ".json","utf8"));
    const extra = fs.existsSync("build/pr-benchmark/competitors.json") ? read("competitors") : null;
    publish(read("result"),extra,process.env,api,owned).catch(error => {
        console.error(error.message); process.exitCode = 1;
    });
}
