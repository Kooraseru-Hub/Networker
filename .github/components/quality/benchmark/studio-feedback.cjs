"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {display, libraryListing, projects} = require("./library-listing.cjs");
const {makeModel, reportTables, summarize}=require("./studio-report.cjs");
const maxSectionLength = 60000;

const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const repo = /^[\w.-]+\/[\w.-]+$/;
const login = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const mark = /<!-- networker-studio:v1 ([a-f0-9]{40}) ([a-f0-9]{40}) (0|[1-9][0-9]{0,15}) (0|[1-9][0-9]{0,15}) -->[\s\S]*?<!-- \/networker-studio -->/;
const validId = value => Number.isSafeInteger(value) && value > 0;
const safeName = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value);
const labels = {
    NetworkerBase: "Networker (source)",
    NetworkerCandidate: "Networker (candidate)",
    NetworkerBaseSchema: "Networker (source, schema)",
    NetworkerCandidateSchema: "Networker (candidate, schema)",
    RobloxRemoteEvent: "Roblox RemoteEvent",
};

function insert(body, section) {
    const clean = (body || "").replace(new RegExp(mark.source + "\n{0,2}", "g"), "").trimEnd();
    const at = /^### Validation$/m.exec(clean);
    return !section || !at ? clean :
        clean.slice(0, at.index).trimEnd() + "\n\n" + section.replace(codecMark, "").replace(/(#{2,3} Competitor Benchmarks\n)\n+/, "$1\n") + "\n\n" + clean.slice(at.index);
}
function block(head, base, run, attempt, contents, heading="## Competitor Benchmarks") {
    return ["<!-- networker-studio:v1 " + head + " " + base + " " + run + " " + attempt + " -->",
        heading, "", contents, "", "<!-- /networker-studio -->"].join("\n");
}
const codecMark = /<!-- networker-codec:v1 -->[\s\S]*?<!-- \/networker-codec -->/;
const historicalNotice = "> Source advanced after this Studio report was published. The measurements below remain available with their original comparison; current eligibility needs revalidation.";
function pending(info, helpers, base) {
    const warning = ["> [!WARNING]", "> **BENCHMARK NOT YET RUN**"];
    if (!info || !repo.test(info.repository || "") || !validId(info.run) || !validId(info.artifact))
        return [...warning, "> The Studio fixture is not available for this revision yet."].join("\n");
    const {badge,centered}=helpers ?? require("../reporting/summary-ui.cjs");
    const url="https://github.com/"+info.repository+"/actions/runs/"+info.run+"/artifacts/"+info.artifact;
    const filename = "Networker-Studio-" + (Number(info.pr) || "PR") + "-SESSION_ID.txt";
    const values = {
        fixtureBadge: centered([badge(info.theme, "download", "Studio fixture", "workflow.2", "lu:Package", url)]),
        filename,
        base,
        pr: String(info.pr),
        run: String(info.run),
        artifact: String(info.artifact),
    };
    return fs.readFileSync(path.join(__dirname, "studio-pending.md"), "utf8").trimEnd()
        .replace(/\{\{(fixtureBadge|filename|pr|run|artifact|base)\}\}/g, (_, key) => values[key]);
}

function restore(body, old, head, base, info, helpers) {
    if (!sha.test(head || "") || !sha.test(base || "")) return insert(body, "");
    const current = mark.exec(old || "");
    const same = current && current[1] === head && current[2] === base && current[0].length <= maxSectionLength;
    if (current && current[1] === head && current[2] !== base && current[3] !== "0" &&
        current[0].length + historicalNotice.length + 2 <= maxSectionLength) {
        const historical = current[0].includes(historicalNotice) ? current[0] : current[0].replace(
            /(## (?:Competitor Benchmarks|Benchmarks)\n)\n/,(_, heading) => heading+"\n"+historicalNotice+"\n\n");
        return insert(body,historical);
    }
    const section = same && (current[3] !== "0" || !info) ? current[0] :
        block(head, base, 0, 0, pending(info,helpers,base));
    return insert(body, section);
}

function stats(trials) {
    const samples = trials.flatMap(trial => trial.values ?? []).sort((a, b) => a - b);
    if (!samples.length) return null;
    const mid = Math.floor(samples.length / 2);
    const percentile = fraction => samples[Math.ceil(fraction * samples.length) - 1];
    return {
        count: samples.length,
        median: samples.length % 2 ? samples[mid] : samples[mid - 1] / 2 + samples[mid] / 2,
        p95: percentile(0.95),
        p99: percentile(0.99),
        iqr: percentile(0.75) - percentile(0.25),
    };
}

function verifyReceipt(receipt) {
    const measurements = receipt?.cases;
    const s = receipt?.submission;
    if (receipt?.version !== 1 || receipt.provenance !== "reviewer-submitted-studio" ||
        !repo.test(receipt.repository || "") || !validId(receipt.pr) || !sha.test(receipt.base || "") ||
        !sha.test(receipt.head || "") || receipt.base === receipt.head ||
        receipt.scope !== "studio-reliable-round-trip" || !digest.test(receipt.fixture || "") ||
        !/^\d+\.\d+\.\d+\.\d+$/.test(receipt.engine || "") ||
        !login.test(s?.actor || "") || s.actor !== receipt.executionAttestedBy ||
        !["triage", "write", "maintain", "admin"].includes(s.permission) ||
        !validId(s.run) || !validId(s.attempt) || !sha.test(s.workflowSha || "") ||
        !digest.test(s.rawSha256 || "") || !Array.isArray(measurements) ||
        measurements.length < 1 || measurements.length > 64 ||
        new Set(measurements.map(row => row?.id)).size !== measurements.length ||
        !measurements.every(validCase) ||
        receipt.complete !== measurements.every(row => row.status === "measured"))
        throw Error("Invalid validated Studio benchmark receipt");
}
function validCase(row) {
    return safeName(row?.id) && row.unit === "us" && ["failed", "measured"].includes(row.status) &&
        Array.isArray(row.trials) && row.trials.length > 0 &&
        row.trials.every((trial, i) => trial?.trial === i + 1 && (
            row.status === "failed" && i === row.trials.length - 1 ?
                typeof trial.error === "string" && !!trial.error.trim() && trial.values === undefined :
                trial.error === undefined && Array.isArray(trial.values) && trial.values.length > 0 &&
                    trial.values.every(n => typeof n === "number" && Number.isFinite(n) && n > 0)));
}

function chartAddress(url,receipt,repositoryId) {
    if (typeof url!=="string" || !/^[1-9]\d{0,19}$/.test(repositoryId || "")) return null;
    const {repository,pr,head,submission}=receipt;
    const prefix="https://r"+repositoryId+"-bench-pr-"+pr+".";
    const suffix=".pages.dev/"+repository+"/"+head+"/"+submission.run+"-"+submission.attempt+"/comparison.svg";
    return url.startsWith(prefix) && url.endsWith(suffix) &&
        /^[a-z0-9-]+$/.test(url.slice(prefix.length,-suffix.length)) ? url : null;
}

function render(receipt, theme, helpers = require("../reporting/summary-ui.cjs"), delivery = {}) {
    verifyReceipt(receipt);
    const {base, head, repository, engine, complete, cases, submission} = receipt;
    const {badge, centered, esc, table} = helpers;
    const runUrl = "https://github.com/" + repository + "/actions/runs/" + submission.run +
        "/attempts/" + submission.attempt;
    const model=makeModel(receipt,delivery.session);
    const tables=reportTables(model,delivery.compact);
    const asset=validId(delivery.artifact) ? "https://github.com/"+repository+"/actions/runs/"+
        submission.run+"/artifacts/"+delivery.artifact : null;
    const image=chartAddress(delivery.image,receipt,delivery.repositoryId);
    const deliveryImage=image && delivery.hasDelivery ? image.replace(/comparison\.svg$/,"comparison-extra.svg") : null;
    const comparison=delivery.comparison ?? {base,head,status:"comparable"};
    const historical=base!==comparison.base || head!==comparison.head;
    const measured=new Set(cases.filter(row=>row.status==="measured").map(row=>row.id));
    const measuredCompetitors=projects.filter(project=>measured.has(project.name)).length;
    const imageTag=(url,alt)=>'<p align="center"><img width="100%" src="'+esc(url)+'" alt="'+alt+'"></p>';
    const actions=[
        badge(theme,"actions","benchmark run","workflow.1","githubactions",runUrl),
        ...(asset?[badge(theme,"download","benchmarks","workflow.2","lu:Package",asset)]:[]),
    ];
    const contents=[
        centered(actions),"",
        ...(comparison.status==="stale"?["**Historical Studio evidence. Benchmark inputs changed on this PR.**",""]:
            comparison.status==="unverified"?["**Historical Studio evidence. Current comparability could not be verified.**",""]:
            historical?["Benchmark inputs match the current PR. The original revisions are listed below.",""]:[]),
        ...(historical?["Fixture base `"+base+"` and candidate `"+head+"`",""]:[]),
        centered([badge(theme,"studio",complete?"submitted":"partial",complete?"success.1":"warning.1",complete?"lu:Check":"lu:Clock",runUrl)]),"",
        '<p align="center">Roblox Studio <code>'+esc(engine)+'</code><br>'+measuredCompetitors+'/'+projects.length+' competitors measured</p>',"",
        ...(complete?[]:["Partial evidence. Timings from failed cases cover completed trials only.",""]),
        "### Networker Benchmarks","",summarize(model),"",tables.headline,"",
        ...(image?[imageTag(image,"Networker source and candidate RTT distributions and paired change"),""]:[]),
        tables.self,"",
        "### Competitor Benchmarks","",
        ...(deliveryImage?[imageTag(deliveryImage,"Candidate and competitor RTT distributions, percentiles and echo rates"),""]:[]),
        ...(delivery.pacing?["Reliable sends use groups of "+delivery.pacing.reliableGroup+" with "+(delivery.pacing.reliableSpacing*1000)+" ms between groups. Echo rates describe the measured workloads, not maximum throughput.",""]:[]),
        tables.competitors,"",
        ...(delivery.compact?["Full descriptive tables and individual charts are in the benchmark artifact.",""]:[]),
        "Submitted by `"+submission.actor+"`. Not independently executed by CI.","",
        libraryListing(theme,helpers,{measured,failed:new Set(cases.filter(row=>row.status==="failed").map(row=>row.id)),resultUrl:asset||runUrl,studio:true}),
    ].join("\n");
    const section=block(comparison.head,comparison.base,submission.run,submission.attempt,contents,"## Benchmarks");
    if (section.length>maxSectionLength && !delivery.compact) return render(receipt,theme,helpers,{...delivery,compact:true});
    if (section.length>maxSectionLength) throw Error("Studio benchmark section is too large");
    return section;
}

async function publish(receipt, env, api, owned, theme, helpers,
    comparison={base:receipt.base,head:receipt.head,status:"comparable"}, diagnostics={}) {
    verifyReceipt(receipt);
    const {pr, repository, submission} = receipt;
    const {base, head, status} = comparison;
    if (env.GITHUB_REPOSITORY !== repository || env.BENCHMARK_BASE !== base ||
        env.BENCHMARK_HEAD !== head || env.BENCHMARK_PR !== String(pr) ||
        env.GITHUB_SHA !== submission.workflowSha || env.GITHUB_SHA !== base ||
        !["comparable","stale","unverified"].includes(status) || !sha.test(head || "") ||
        !env.CI_DEFAULT_BRANCH || !/^[a-z0-9][a-z0-9-]*$/i.test(env.BENCHMARK_APP || ""))
        throw Error("Studio benchmark receipt does not match the publication context");
    const prefix = "/repos/" + repository;
    const current = async () => {
        const p = await api("GET", prefix + "/pulls/" + pr, undefined, false, env.GH_READ_TOKEN);
        if (!(p?.state === "open" && !p.draft && p.head?.sha === head &&
            p.base.ref === env.CI_DEFAULT_BRANCH && p.base.repo?.full_name === repository &&
            p.head.repo?.full_name === repository)) return false;
        const reference=await api("GET",prefix+"/git/ref/heads/"+encodeURIComponent(env.CI_DEFAULT_BRANCH),
            undefined,false,env.GH_READ_TOKEN);
        return reference?.object?.sha===base;
    };
    if (!await current()) return "stale";
    const badgeTheme=theme ?? await require("../reporting/badges.cjs").load(repository);
    const options={...diagnostics,comparison,image:env.STUDIO_CHART_IMAGE,repositoryId:env.GITHUB_REPOSITORY_ID,artifact:Number(env.STUDIO_EVIDENCE_ARTIFACT)};
    const section=render(receipt,badgeTheme,helpers,options);
    const comments = await api("GET", prefix + "/issues/" + pr + "/comments?per_page=100",
        undefined, true, env.GH_READ_TOKEN);
    const exact = "/commit/" + head + ")";
    const match = comments.find(comment => owned(comment, env.BENCHMARK_APP) && comment.body.includes(exact));
    if (!match || !/^### Validation$/m.test(match.body))
        throw Error("The current bot-owned pull request summary is not available");
    if (!await current()) return "stale";
    const previous = mark.exec(match.body);
    if (previous && previous[1] === head && previous[2] === base &&
        (Number(previous[3]) > submission.run ||
            (Number(previous[3]) === submission.run && Number(previous[4]) > submission.attempt))) return "superseded";
    let body = insert(match.body, section);
    if (body.length>65000) body=insert(match.body,render(receipt,badgeTheme,helpers,{...options,compact:true}));
    if (body === match.body) return "unchanged";
    if (body.length > 65000) throw Error("Refusing to exceed the pull request comment size limit");
    await api("PATCH", prefix + "/issues/comments/" + match.id, {body});
    return "published";
}

module.exports = {publish, render, restore, stats, pending, verifyReceipt, labels, chartAddress};
if (require.main === module) {
    Promise.resolve().then(() => {
        const file = process.argv[2];
        if (!file) throw Error("Expected validated Studio benchmark receipt path");
        const {api, owned} = require("../code-review/summary.cjs");
        const comparison=JSON.parse(fs.readFileSync(path.join(path.dirname(file),"comparison.json"),"utf8"));
        const directory = path.dirname(file);
        const sessionPath = path.join(directory,"studio-session.json");
        const session = fs.existsSync(sessionPath) ? JSON.parse(fs.readFileSync(sessionPath,"utf8")) : null;
        const evidence = JSON.parse(fs.readFileSync(path.join(directory,"studio-evidence.json"),"utf8"));
        const execution = evidence.manifest.execution;
        const pacing = execution?.reliableGroup && execution?.reliableSpacing ? execution : undefined;
        return publish(JSON.parse(fs.readFileSync(file,"utf8")),process.env,api,owned,undefined,undefined,comparison,
            {session,pacing,hasDelivery:fs.existsSync(path.join(directory,"delivery.svg"))});
    }).then(result => console.log("Studio benchmark feedback: " + result))
        .catch(error => { console.error(error.message); process.exitCode = 1; });
}
