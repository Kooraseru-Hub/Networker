"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {display, libraryListing, projects} = require("./library-listing.cjs");
const maxSectionLength = 38000;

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
    RobloxRemoteEvent: "Roblox RemoteEvent",
};

function insert(body, section) {
    const clean = (body || "").replace(new RegExp(mark.source + "\n{0,2}", "g"), "").trimEnd();
    const at = /^### Validation$/m.exec(clean);
    return !section || !at ? clean :
        clean.slice(0, at.index).trimEnd() + "\n\n" + section + "\n\n" + clean.slice(at.index);
}
function block(head, base, run, attempt, contents) {
    return ["<!-- networker-studio:v1 " + head + " " + base + " " + run + " " + attempt + " -->",
        "### Competitor Benchmarks", "", contents, "", "<!-- /networker-studio -->"].join("\n");
}
const codecMark = /<!-- networker-codec:v1 -->[\s\S]*?<!-- \/networker-codec -->/;
const historicalNotice = "> Source advanced after this Studio report was published. The measurements below remain available with their original comparison; current eligibility needs revalidation.";
function codec(section, evidence, helpers) {
    if (evidence === undefined) return section;
    const clean = section.replace(new RegExp(codecMark.source + "\n{0,2}"), "");
    if (!evidence || !repo.test(evidence.repository) || !validId(evidence.run) ||
        !["success", "failure"].includes(evidence.result)) return clean;
    const {badge, centered, esc} = helpers ?? require("../reporting/summary-ui.cjs");
    const run = "https://github.com/" + evidence.repository + "/actions/runs/" + evidence.run;
    const url = validId(evidence.artifact) ? run + "/artifacts/" + evidence.artifact : run;
    const success = evidence.result === "success" && validId(evidence.artifact);
    const label = success ? "codec evidence" : validId(evidence.artifact) ? "partial codec evidence" : "codec run failed";
    const link = centered([badge(evidence.theme,"download",label,success ? "workflow.2" : "warning.1",
        success ? "lu:Package" : "lu:Clock",url)]);
    const host = /^https:\/\/r([1-9]\d*)-bench-pr-([1-9]\d*)\.[a-z0-9-]+\.pages\.dev/.exec(evidence.image ?? "");
    const imagePath = "/" + evidence.repository + "/" + evidence.head + "/" + evidence.run + "-" +
        evidence.attempt + "/comparison-extra.svg";
    const showImage = success && host && host[1] === evidence.repositoryId && host[2] === evidence.pr &&
        sha.test(evidence.head ?? "") && /^[1-9]\d*$/.test(evidence.attempt ?? "") &&
        evidence.image === host[0] + imagePath;
    const image = showImage ? '<p align="center"><img width="100%" src="' + esc(evidence.image) +
        '" alt="Absolute encode timings for each competitor and its matched Networker sample"></p>' : "";
    return clean.replace("### Competitor Benchmarks\n\n", "### Competitor Benchmarks\n\n" +
        ["<!-- networker-codec:v1 -->",link,image,"<!-- /networker-codec -->","",""].join("\n"));
}
function pending(info, helpers) {
    const warning = ["> [!WARNING]", "> **BENCHMARK NOT YET RUN**"];
    if (!info || !repo.test(info.repository || "") || !validId(info.run) || !validId(info.artifact))
        return [...warning, "> The Studio fixture is not available for this revision yet."].join("\n");
    const {badge,centered}=helpers ?? require("../reporting/summary-ui.cjs");
    const url="https://github.com/"+info.repository+"/actions/runs/"+info.run+"/artifacts/"+info.artifact;
    const filename = "Networker-Studio-" + (Number(info.pr) || "PR") + "-SESSION_ID.txt";
    return [...warning, "> A reviewer needs to run this fixture in Roblox Studio and submit the client output.",
        "", centered([badge(info.theme,"download","Studio fixture","workflow.2","lu:Package",url)]), "",
        "Open `Transport.rbxlx`, start **Test (F5)**, and leave the **Client** tab selected.",
        "",
        "From a terminal in the extracted folder, run `node studio-log.cjs Transport.rbxlx.json`.",
        "In the **Client** Studio Command Bar, run:",
        "", "```luau", "require(game.ReplicatedStorage.NetworkerTests.TransportBenchmark).start()", "```",
        "",
        "The collector automatically saves `" + filename + "` and prints its absolute path. Run the same command after a completed session to recover it from the Studio client log. If several sessions match, choose the session ID shown in Studio.",
        "",
        "In a new PR comment, paste the command and replace `[file here]` by dragging in the saved file. GitHub inserts the attachment link.",
        "", "```text", "/benchmark studio submit "+info.run+" "+info.artifact+" file", "[file here]", "```"].join("\n");
}

function restore(body, old, head, base, info, helpers, codecEvidence) {
    if (!sha.test(head || "") || !sha.test(base || "")) return insert(body, "");
    const current = mark.exec(old || "");
    const same = current && current[1] === head && current[2] === base && current[0].length <= maxSectionLength;
    if (current && current[1] === head && current[2] !== base && current[3] !== "0" &&
        current[0].length + historicalNotice.length + 2 <= maxSectionLength) {
        const historical = current[0].includes(historicalNotice) ? current[0] : current[0].replace(
            "### Competitor Benchmarks\n\n","### Competitor Benchmarks\n\n"+historicalNotice+"\n\n");
        return insert(body,codec(historical,codecEvidence,helpers));
    }
    const section = same && (current[3] !== "0" || !info) ? current[0] :
        block(head, base, 0, 0, pending(info,helpers));
    const preserved = same && codecMark.exec(current[0])?.[0];
    return insert(body, codec(codecEvidence === undefined && preserved && !codecMark.test(section) ?
        section.replace("### Competitor Benchmarks\n\n","### Competitor Benchmarks\n\n"+preserved+"\n\n") :
        section, codecEvidence, helpers));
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
    const format = n => n.toLocaleString("en-US", {maximumSignificantDigits: 3});
    const rows = cases.map(row => {
        const result = stats(row.trials);
        return [
            ["left", esc(Object.hasOwn(labels, row.id) ? labels[row.id] : display(row.id))],
            ["right", result ? format(result.count) : ""],
            ["right", result ? format(result.median / 1000) : ""],
            ["right", result ? format(result.p95 / 1000) : ""],
            ["right", result ? format(result.p99 / 1000) : ""],
            ["right", result ? format(result.iqr / 1000) : ""],
            ["left", row.status === "failed" ? "Stopped at trial " + row.trials.length : "Measured"],
        ];
    });
    const original = cases.find(row => row.id === "NetworkerBase" && row.status === "measured");
    const proposed = cases.find(row => row.id === "NetworkerCandidate" && row.status === "measured");
    const ratio = original && proposed ? stats(proposed.trials).median / stats(original.trials).median : null;
    const asset=validId(delivery.artifact) ? "https://github.com/"+repository+"/actions/runs/"+
        submission.run+"/artifacts/"+delivery.artifact : null;
    const image=chartAddress(delivery.image,receipt,delivery.repositoryId);
    const comparison=delivery.comparison ?? {base,head,status:"comparable"};
    const historical=base!==comparison.base || head!==comparison.head;
    const measured = new Set(cases.filter(row => row.status === "measured").map(row => row.id));
    const measuredCompetitors = projects.filter(project => measured.has(project.name)).length;
    const actions=[
        badge(theme,"actions","benchmark run","workflow.1","githubactions",runUrl),
        ...(asset?[badge(theme,"download","benchmarks","workflow.2","lu:Package",asset)]:[]),
    ];
    const contents = [
        centered(actions),
        "",
        ...(comparison.status==="stale" ? ["**Historical Studio evidence. Benchmark inputs changed on this PR.**",""] :
            comparison.status==="unverified" ? ["**Historical Studio evidence. Current comparability could not be verified.**",""] :
            historical ? ["Benchmark inputs match the current PR. The original revisions are listed below.",""] : []),
        ...(historical ? ["Fixture base `"+base+"` · candidate `"+head+"`",""] : []),
        ...(image ? ['<p align="center"><img width="100%" src="'+esc(image)+
            '" alt="Studio round-trip latency distribution in milliseconds"></p>',"",
        ] : []),
        '<p align="center">Reliable client-server round trip<br>Roblox Studio <code>'+esc(engine)+
            '</code></p>',
        ...(image ? ['<p align="center">The preview shows Networker and the native control. Open report.html from the benchmark bundle to inspect every measured library.</p>'] : []),
        "",
        centered([
            badge(theme, "studio", complete ? "submitted" : "partial", complete ? "success.1" : "warning.1",
                complete ? "lu:Check" : "lu:Clock", runUrl),
        ]),
        "",
        "<details>", "<summary>All measured workloads</summary>", "",
        `Studio RTT coverage: ${measuredCompetitors} of ${projects.length} competitors measured.`, "",
        ...(complete ? [] : ["Partial evidence. Timings from failed cases cover completed trials only.", ""]),
        table(["Case", "Samples", "Median (ms)", "P95 (ms)", "P99 (ms)", "IQR (ms)", "Result"], rows),
        ...(ratio && Number.isFinite(ratio) ? ["", "Candidate / source median: **" + format(ratio) + "×**. Descriptive result from one Studio session."] : []),
        "",
        "Submitted by `" + submission.actor + "`. Not independently executed by CI.",
        "", "</details>", "",
        libraryListing(theme, helpers, {
            measured,
            failed: new Set(cases.filter(row => row.status === "failed").map(row => row.id)),
            resultUrl: asset || runUrl,
            studio: true,
        }),
    ].join("\n");
    const section = block(comparison.head, comparison.base, submission.run, submission.attempt, contents);
    if (section.length > maxSectionLength) throw Error("Studio benchmark section is too large");
    return section;
}

async function publish(receipt, env, api, owned, theme, helpers,
    comparison={base:receipt.base,head:receipt.head,status:"comparable"}) {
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
    const section = render(receipt, theme ?? await require("../reporting/badges.cjs").load(repository), helpers,
        {comparison,image:env.STUDIO_CHART_IMAGE,repositoryId:env.GITHUB_REPOSITORY_ID,artifact:Number(env.STUDIO_EVIDENCE_ARTIFACT)});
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
    const sameCodecPair = previous && previous[1] === head &&
        (previous[2] === base || (previous[2] === receipt.base && previous[1] === receipt.head));
    const priorCodec = sameCodecPair && codecMark.exec(previous[0])?.[0];
    const body = insert(match.body, priorCodec ?
        section.replace("### Competitor Benchmarks\n\n","### Competitor Benchmarks\n\n"+priorCodec+"\n\n") : section);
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
        return publish(JSON.parse(fs.readFileSync(file,"utf8")),process.env,api,owned,undefined,undefined,comparison);
    }).then(result => console.log("Studio benchmark feedback: " + result))
        .catch(error => { console.error(error.message); process.exitCode = 1; });
}
