"use strict";

const fs = require("node:fs");
const Badge = require("../reporting/badges.cjs");
const {prReport} = require("./competitor-report.cjs");
const mark = /<!-- networker-competitors:v1 ([a-f0-9]{40}) ([a-f0-9]{40}) ([1-9]\d*) -->[\s\S]*?<!-- \/networker-competitors -->/;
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
        return p?.state === "open" && p.head?.sha === head && p.base?.sha === base &&
            p.base?.ref === env.CI_DEFAULT_BRANCH && p.base?.repo?.full_name === repository && p.head?.repo?.full_name === repository;
    };
    if (!await current()) return;
    const pairedMarker = "<!-- scaffold-pr-benchmark:v1 " + head + " " + base + " " + run + " -->";
    const comments = await api("GET",prefix + "/issues/" + pr + "/comments?per_page=100",undefined,true,env.GH_READ_TOKEN);
    const match = comments.find(c => owned(c,env.BENCHMARK_APP) && c.body.includes(pairedMarker));
    if (!match || !await current()) return;
    const section = extra ? await renderSection(extra, env, theme) : "";
    const body = insert(match.body,section);
    if (body !== match.body) await api("PATCH",prefix + "/issues/comments/" + match.id,{body});
}

async function renderSection(extra, env, theme) {
    const {head,base,repository,pr,run,attempt,engine,comparisons,imports,importTrials} = extra;
    const runUrl = "https://github.com/" + repository + "/actions/runs/" + run;
    const artifactUrl = id.test(env.BENCHMARK_ARTIFACT || "") ? runUrl + "/artifacts/" + env.BENCHMARK_ARTIFACT : undefined;
    const pattern = /^https:\/\/r([1-9]\d*)-bench-pr-([1-9]\d*)\.[a-z0-9-]+\.pages\.dev\//;
    const preview = env.BENCHMARK_EXTRA_IMAGE || "";
    const host = pattern.exec(preview);
    const suffix = "/" + repository + "/" + head + "/" + run + "-" + attempt + "/comparison-extra.svg";
    const image = host && host[1] === env.GITHUB_REPOSITORY_ID && host[2] === pr &&
        preview.slice(host[0].length - 1) === suffix ? preview : undefined;
    const creditsUrl = "https://github.com/" + repository + "/blob/" + base + "/content/images/competitor-marks/README.md";
    const body = prReport(comparisons, {engine, theme:theme ?? await Badge.load(repository),
        runUrl, artifactUrl, image, creditsUrl, imports, importTrials, head});
    return ["<!-- networker-competitors:v1 " + head + " " + base + " " + run + " -->",
        "### Competitor Benchmarks", "", body, "", "<!-- /networker-competitors -->"].join("\n");
}

module.exports = {restore,publish,renderSection};
if (require.main === module) {
    const {api,owned} = require("../code-review/summary.cjs");
    const read = name => JSON.parse(fs.readFileSync("build/pr-benchmark/" + name + ".json","utf8"));
    const extra = fs.existsSync("build/pr-benchmark/competitors.json") ? read("competitors") : null;
    publish(read("result"),extra,process.env,api,owned).catch(error => {
        console.error(error.message); process.exitCode = 1;
    });
}
