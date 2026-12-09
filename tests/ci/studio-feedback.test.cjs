"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {publish, render, restore, stats} = require("../../.github/components/quality/benchmark/studio-feedback.cjs");

const base = "a".repeat(40);
const head = "b".repeat(40);
const repository = "Kooraseru-Hub/Networker";
const summary = "<!-- summary -->\n(/commit/" + head + ")\n\n### Documentation\n\nKept.\n\n### Validation";
const env = {GITHUB_REPOSITORY: repository, BENCHMARK_BASE: base, BENCHMARK_HEAD: head,
    BENCHMARK_PR: "29", CI_DEFAULT_BRANCH: "source", BENCHMARK_APP: "example", GH_READ_TOKEN: "read", GITHUB_SHA:base};
const helpers = {
    badge: (_, text, state, _slot, _icon, url) => "[" + text + " " + state + "](" + url + ")",
    centered: items => items.join(" "),
    esc: s => s,
    table: (headers, rows) => [headers.join(" | "), ...rows.map(row => row.map(([,value]) => value).join(" | "))].join("\n"),
};
const samples = values => [{trial: 1, values}];
const receipt = () => ({
    version: 1, provenance: "reviewer-submitted-studio", executionAttestedBy: "reviewer", repository,
    pr: 29, base, head, fixture: "f".repeat(64), scope: "studio-reliable-round-trip",
    engine: "0.749.0.7491426", complete: true,
    submission: {actor: "reviewer", permission: "triage", run: 1234, attempt: 2,
        workflowSha: base, rawSha256: "f".repeat(64)},
    cases: [
        {id: "NetworkerBase", unit: "us", status: "measured", trials: samples([12, 8, 10, 9, 11])},
        {id: "NetworkerCandidate", unit: "us", status: "measured", trials: samples([9, 5, 7, 6, 8])},
        {id: "RobloxRemoteEvent", unit: "us", status: "measured", trials: samples([8, 4, 6, 5, 7])},
    ],
});
const owned = (row, slug) => row?.user === slug && row.body.includes("<!-- summary -->");

function fake(body = summary, staleOn = 0, own = true) {
    let reads = 0;
    const patches = [];
    const api = async (method, endpoint, payload) => {
        if (method === "PATCH") { patches.push(payload.body); return; }
        if (endpoint.endsWith("/git/ref/heads/source")) return {object:{sha:base}};
        if (endpoint.endsWith("/pulls/29")) {
            reads++;
            return {state: "open", base: {sha: base, repo: {full_name: repository}, ref: "source"},
                head: {sha: reads === staleOn ? base : head, repo: {full_name: repository}}};
        }
        return [{id: 1, user: "untrusted", body}, {id: 2, user: own ? "example" : "other", body}];
    };
    return {api, patches};
}

test("renders a pending section and never carries old evidence onto a new pair", () => {
    const waiting = restore(summary, "", head, base, {repository,pr:29,run:47,artifact:59,theme:{}}, helpers);
    assert.ok(waiting.includes("studio-launch.cjs?ref=" + base));
    assert.ok(waiting.includes("node networker-studio-launch.cjs 29"));
    assert.match(waiting, /## Competitor Benchmarks\n\nThe Studio fixture is ready for this revision\./);
    assert.ok(waiting.indexOf("### Documentation") < waiting.indexOf("## Competitor Benchmarks"));
    assert.ok(waiting.indexOf("## Competitor Benchmarks") < waiting.indexOf("### Validation"));
    assert.match(waiting, /\[download Studio fixture\]\(https:\/\/github.com\/Kooraseru-Hub\/Networker\/actions\/runs\/47\/artifacts\/59\)/);
    assert.match(waiting, /\/benchmark studio submit 47 59/);
    const prior = summary.replace("### Validation", render(receipt(), {}, helpers) + "\n\n### Validation");
    assert.equal(restore(summary, prior, head, base), prior);
    assert.equal(restore(summary, prior, "c".repeat(40), base).includes("Submitted by"), false);
    const historical = restore(summary, prior, head, "c".repeat(40));
    assert.match(historical, /current eligibility needs revalidation/);
    assert.match(historical, /Submitted by/);
    assert.equal(restore(summary,historical,head,"c".repeat(40)),historical);
});

test("computes median and nearest-rank p95 from raw observations", () => {
    assert.deepEqual(stats(samples([2, 100, 4, 1])), {count: 4, median: 3, p95: 100, p99: 100, iqr: 3});
    assert.equal(stats([{trial: 1, error: "unavailable"}]), null);
    const body = render(receipt(), {}, helpers);
    assert.match(body, /<th>Source<\/th><th>Candidate<\/th><th>Change<\/th>/);
    assert.match(body, /<td align="left">Median<\/td><td>0\.010<\/td><td>0\.007<\/td><td>-0\.003<\/td>/);
    assert.match(body, /Candidate median RTT was lower in 1\/1 paired trials/);
    assert.match(body, /Not independently executed by CI/);
});

test("retains successful trials in partial evidence, without exposing reviewer-supplied failure strings", () => {
    const r = receipt();
    r.complete = false;
    r.cases[1].status = "failed";
    r.cases[1].trials.push({trial: 2, error: "<img src='anywhere'> @everyone"});
    r.cases[2].status = "failed";
    r.cases[2].trials = [{trial: 1, error: "no client"}];
    const body = render(r, {}, helpers);
    assert.match(body, /Partial evidence/);
    assert.match(body, /Partial \(stopped at trial 2\)/);
    assert.match(body, /Partial \(stopped at trial 1\)/);
    assert.doesNotMatch(body, /<img src=\x27anywhere|everyone/);
});

test("patches the existing App summary once and preserves unrelated sections", async () => {
    const f = fake(restore(summary,"",head,base));
    assert.equal(await publish(receipt(), env, f.api, owned, {}, helpers), "published");
    assert.equal(f.patches.length, 1);
    assert.doesNotMatch(f.patches[0], /BENCHMARK NOT YET RUN/);
    assert.equal((f.patches[0].match(/^### Competitor Benchmarks$/gm)||[]).length,1);
    assert.match(f.patches[0], /### Documentation\n\nKept\./);
    const again = fake(f.patches[0]);
    assert.equal(await publish(receipt(), env, again.api, owned, {}, helpers), "unchanged");
    assert.equal(again.patches.length, 0);
});

test("rejects stale pairs, mismatched receipts, unowned comments, and out-of-order runs", async () => {
    for (const when of [1, 2]) {
        const f = fake(summary, when);
        assert.equal(await publish(receipt(), env, f.api, owned, {}, helpers), "stale");
        assert.equal(f.patches.length, 0);
    }
    const f = fake(summary, 0, false);
    await assert.rejects(publish(receipt(), env, f.api, owned, {}, helpers), /bot-owned/);
    await assert.rejects(publish(receipt(), {...env, BENCHMARK_PR: "30"}, f.api, owned, {}, helpers), /context/);
    const bad = receipt();
    bad.cases[1].trials[0].values = [0];
    await assert.rejects(publish(bad, env, f.api, owned, {}, helpers), /Invalid validated/);
    assert.equal(f.patches.length, 0);
    const newer = receipt();
    newer.submission.run++;
    const prior = summary.replace("### Validation", render(newer, {}, helpers) + "\n\n### Validation");
    const g = fake(prior);
    assert.equal(await publish(receipt(), env, g.api, owned, {}, helpers), "superseded");
    assert.equal(g.patches.length, 0);
});

test("RTT chart retains absolute observations and excludes failed cases",()=>{
    const {chartSpec}=require("../../.github/components/quality/benchmark/studio-chart.cjs");
    const r=receipt();
    const data=chartSpec(r);
    assert.equal(data.kind,"ecdf");
    assert.equal(data.unit,"ms");
    assert.equal(data.baseline,"Networker (source)");
    assert.deepEqual(data.series.map(row=>row.name),["Networker (candidate)","Networker (source)","Roblox RemoteEvent"]);
    assert.deepEqual(data.series[0].samples,r.cases[1].trials.flatMap(row=>row.values.map(value=>value / 1000)));
    r.complete=false;
    r.cases[2].status="failed";
    r.cases[2].trials=[{trial:1,error:"case failed"}];
    assert.equal(chartSpec(r).series.length,2);
    r.cases[0].status="failed";
    r.cases[0].trials=[{trial:1,error:"source missing"}];
    assert.equal(chartSpec(r),null);
});

test("chart-first rendering uses an exact hosted chart and bundle link only",()=>{
    const r=receipt();
    const image="https://r88-bench-pr-29.example.pages.dev/"+repository+"/"+head+"/1234-2/comparison.svg";
    const session={bursts:[{id:"NetworkerBase",workloads:[{attempted:8,completed:8},{attempted:8,completed:7}]}],
        unreliable:[{id:"NetworkerBase",workloads:[{sent:128,echoed:128}]}]};
    const body=render(r,{},helpers,{image,repositoryId:"88",artifact:508,session,hasDelivery:true});
    assert.match(body,/comparison-extra\.svg/);
    assert.match(body,/Reliable 64/);
    assert.match(body,/7\/8/);
    assert.match(body,/128\/128/);
    assert.ok(body.indexOf('<img width="100%"')<body.indexOf("RTT statistics (ms)"));
    assert.match(body,/artifacts\/508/);
    assert.match(body,/Networker source and candidate RTT distributions/);
    assert.doesNotMatch(render(r,{},helpers,{image,repositoryId:"89"}),/<img width=/);
});

test("restores the shared Libraries dropdown without claiming unrun Studio competitors", () => {
    const r = receipt();
    for (const id of ["Red", "Remo", "Comm", "RoExpress"])
        r.cases.push({id, unit:"us", status:"measured", trials:samples([9, 10])});
    const theme = require("./fixtures/badge-theme.json");
    const body = render(r, theme);
    assert.ok(body.indexOf("### Competitor Benchmarks") < body.indexOf("<summary>Libraries</summary>"));
    const libraries = body.split("<summary>Libraries</summary>")[1].split("</details>")[0];
    assert.equal((libraries.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr>/g) || []).length, 21);
    assert.equal((libraries.match(/alt="run: measured"/g) || []).length, 4);
    assert.equal((libraries.match(/Not measured in Studio/g) || []).length, 17);
    assert.match(libraries, /<a href="https:\/\/github\.com\/ToriumSlurs\/Jolt"><img alt="Jolt:/);
    assert.match(libraries, /data%3Aimage%2Fsvg%2Bxml%3Bbase64/);
    assert.doesNotMatch(body, / \| |Dynamic codec measurements|Root module imports/);
    assert.match(body, /Submitted by `reviewer`/);
    assert.equal(restore(summary, body, head, base), summary.replace("### Validation", body + "\n\n### Validation"));
});

test("drops a legacy codec chart when restoring the Studio fixture", () => {
    const body = "### Summary\n\n### Validation";
    const pending = restore(body, "", head, base);
    const old = pending.replace("## Competitor Benchmarks\n\n",
        "## Competitor Benchmarks\n\n<!-- networker-codec:v1 -->\ncodec chart\n<!-- /networker-codec -->\n\n");
    assert.equal(restore(body, old, head, base), pending);
});


test("descriptive report retains real observations and stable roster colors",()=>{
    const {describe,makeModel,histogram,palette,chartOptions,reportTables}=require("../../.github/components/quality/benchmark/studio-report.cjs");
    const sample=describe([1,2,2,5]);
    assert.equal(sample.mean,2.5);
    assert.equal(sample.median,2);
    assert.deepEqual(sample.mode,[2]);
    assert.equal(sample.modeCount,2);
    assert.equal(sample.p95,5);
    assert.equal(sample.mad,0.5);
    assert.equal(describe([3]).sd,null);
    assert.equal(describe([]),null);
    const r=receipt();
    const model=makeModel(r,{bursts:[{id:"NetworkerBase",workloads:[{attempted:2,completed:2,medianEchoesPerSecond:3,rates:[2,4]}]}]});
    assert.equal(model.source.rates[0].stats.mean,3);
    assert.deepEqual(model.competitors.map(row=>row.id).sort(),["NetworkerCandidate","RobloxRemoteEvent"]);
    assert.equal(histogram([0,1,2,3],0,3,1).counts.reduce((a,b)=>a+b,0),4);
    const theme={base:"#58a6ff",candidate:"#d2a8ff",threshold:"#e3b341",width:960,fontFamily:"Arial",foreground:"#e6edf3",muted:"#9da7b3",border:"#30363d",seriesPalette:{hueStart:43,hueStep:137.50776405003785,saturation:74,lightness:[66,72,61]}};
    const colors=palette(theme,["Warp","Jolt","RobloxRemoteEvent"],{Warp:"#fe9934"});
    assert.equal(colors.Warp,"#fe9934");
    assert.equal(new Set(Object.values(colors)).size,5);
    const charts=chartOptions(model,theme,colors);
    assert.ok(Object.values(charts).every(({option})=>option.backgroundColor==="transparent"));
    assert.ok(charts["competitor-histograms"].option.series.every(s=>s.showSymbol===false));
    assert.equal(charts["competitor-histograms"].option.series.length,4);
    const tables=reportTables(model);
    assert.match(tables.self,/Mean AD/);
    assert.match(tables.self,/Median AD/);
    assert.doesNotMatch(tables.competitors,/Networker \(source\)/);
});
