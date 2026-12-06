"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {fixture,script} = require("../../.github/components/quality/benchmark/competitors-pr.cjs");
const {summarize,report,chartSpec,prReport} = require("../../.github/components/quality/benchmark/competitor-report.cjs");
const {restore,publish} = require("../../.github/components/quality/benchmark/competitor-feedback.cjs");
const {parseCodec,engine,competitors,prCompetitors} = require("../network/benchmarks/codec-results.cjs");

const theme = require("./fixtures/badge-theme.json");

const base = "a".repeat(40), head = "b".repeat(40), pr = "29", repository = "Kooraseru-Hub/Networker";
const run = "140", attempt = "1", engineId = "0.749.0.7491426";
const make = name => parseCodec([
    ...["repetitive","mixed"].flatMap(workload => [256,2048,8192].flatMap(count =>
        Array.from({length:8},(_,i) => ["Networker","Rival"].map(side =>
            ["NETWORKER_CODEC",name,workload,count,i+1,side,side === "Networker" ? "0.001" : "0.002","0.001",count*21].join(" ")
        )).flat()
    )),
    "NETWORKER_CODEC COMPLETE " + name,
],name);

test("mean is normalized per payload cell, never pooled across workload sizes or rivals", () => {
    const data = competitors.map(make);
    const rows = summarize(data);
    assert.equal(rows.length,12);
    assert.equal(rows[0].encode[0],0.001*1e9/256);
    assert.equal(rows[0].encode[1],2*rows[0].encode[0]);
    for (const row of data[1].rows) {
        if (row.name === "Networker") row.encodeSeconds *= 2;
        else row.decodeSeconds *= 3;
    }
    assert.deepEqual(chartSpec(data).panels[0].values.map(pair => pair.map(value => Number(value.toFixed(4)))), [[1, 1], [2, 1], [1, 3]]);
    const html = prReport(data, {engine:engineId, theme});
    assert.match(html, /Warp: imezx[^"]*" src="[^"]+logo=data%3Aimage%2Fsvg/);
    assert.match(html, /Jolt: ToriumSlurs[^"]*" src="[^"]+logo=false/);
    assert.match(html, /Jolt\/tree\/7b0b46ffbb314eb478d3c3711714c89395a6fb26\/src/);
    assert.equal((html.match(/alt="run: measured"/g) || []).length, 2);
    assert.doesNotMatch(html, /height=|iconSize=|fontSize=|padX=|statusDot=/);
    assert.match(report(data,engineId),/mean ns\/record.*not network throughput/);
    assert.throws(() => report(data,"unknown engine"),/Invalid competitor engine/);
    data[0].rows.pop();
    assert.throws(() => summarize(data),/Invalid competitor suite/);
    assert.equal(engine(["BENCHMARK_ENGINE "+engineId]),engineId);
    assert.throws(() => engine(["BENCHMARK_ENGINE "+engineId,"BENCHMARK_ENGINE "+engineId]));
});

test("added codec adapters and pinned import trials appear as separate evidence", () => {
    const comparisons = prCompetitors.map(make);
    assert.deepEqual(chartSpec(comparisons).series, ["Networker",...prCompetitors.map(name => name === "ByteNetMax" ? "ByteNet Max" : name)]);
    const pins = require("../network/benchmarks/competitors.json").competitors.filter(spec => spec.import);
    const imports = [{name:"Networker",revision:head}, ...pins].flatMap(spec => Array.from({length:4}, (_, i) => ({
        name: spec.name, revision: spec.revision, trial: i + 1,
        ...(["Jolt", "VirtualNet"].includes(spec.name) ? {status:"require-failed"} : {status:"measured",coldSeconds:0.001}),
    })));
    const html = prReport(comparisons,{engine:engineId,theme,imports,head});
    assert.match(html, /Mixed payload<br>2,048 records<br>Roblox <code>0\.749\.0\.7491426<\/code><br>8 paired trials/);
    assert.match(html, /Networker<\/td><td align="right">4 \/ 4/);
    assert.match(html, /Relative to Networker/);
    assert.match(html,/ByteNet Max: Elitriare/);
    assert.match(html,/Root module imports/);
    assert.match(html,/Jolt<\/td><td align="right">0 \/ 4/);
    assert.match(html, /VirtualNet: Virtualdesign0[^\n]*<br>Import failed<\/td><td align="center">[^\n]*alt="run: measured"/);
    assert.doesNotMatch(html, /Project mark credits/);
    assert.equal((html.match(/alt="run: import only"/g) || []).length, pins.length - prCompetitors.length - 1);
    assert.throws(() => prReport(comparisons,{engine:engineId,theme,head,imports:imports.slice(1)}),/Incomplete import/);
});

test("fixture reads only the candidate module tree and embeds unmodified pinned package data", () => {
    const settings = {source:"source/Networker"};
    const provided = {sources:new Map([["init.luau","return 1"],["Child.luau","return 2"]]),license:"MIT contents"};
    const result = fixture("Warp",settings,head,{encode:x=>x,readTree:(revision,path,name)=>{
        assert.deepEqual([revision,path,name],[head,settings.source,"Networker"]);
        return {name,children:new Map()};
    }},provided);
    assert.equal(result.children.get("Warp").source,"return 1");
    assert.equal(result.children.get("Warp").children.get("Child").source,"return 2");
    assert.equal(result.children.get("License").source,'return "MIT contents"');
    assert.match(script("Warp"),/CodecComparison\)\.Run\("Warp", root\)/);
    assert.throws(() => script('untrusted package'));
});

test("competitor feedback is separate, idempotent, and bound to the exact paired receipt", async () => {
    const meta = {version:1,scope:"pr",base,head,pr,repository,run,attempt,engine:engineId};
    const extra = {...meta,comparisons:competitors.map(make)};
    const env = {GITHUB_REPOSITORY:repository,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,
        BENCHMARK_BASE:base,BENCHMARK_HEAD:head,BENCHMARK_PR:pr,CI_DEFAULT_BRANCH:"source"};
    const old = ["<!-- scaffold-pr-benchmark:v1 "+head+" "+base+" "+run+" -->","### Benchmark Results",
        "<!-- /scaffold-pr-benchmark -->","","### Validation","CI"].join("\n");
    const prior = {id:5,body:old};
    let currentHead = head;
    const writes = [];
    const api = async (method,route,data) => {
        if (method === "PATCH") { writes.push(data.body); prior.body = data.body; return; }
        if (route.includes("/pulls/")) return {state:"open",head:{sha:currentHead,repo:{full_name:repository}},
            base:{sha:base,ref:"source",repo:{full_name:repository}}};
        return [prior];
    };
    await publish(meta,extra,env,api,()=>true,theme);
    assert.match(prior.body,/### Benchmark Results[\s\S]*### Competitor Benchmarks[\s\S]*### Validation/);
    await publish(meta,extra,env,api,()=>true,theme);
    assert.equal(writes.length,1);
    assert.equal(restore(old,prior.body,head,base),prior.body);
    assert.equal(restore(prior.body,prior.body,"c".repeat(40),base),old);
    currentHead = "c".repeat(40);
    await publish(meta,extra,env,api,()=>true,theme);
    assert.equal(writes.length,1);
    await assert.rejects(publish(meta,{...extra,engine:"another-engine"},env,api,()=>true,theme),/does not match/);
});

test("PR import evidence accepts one fresh task per pin and keeps dynamic codec bytes separate", () => {
    const comparisons = [...competitors, "Jolt"].map(make);
    const jolt = comparisons.find(result => result.competitor === "Jolt");
    for (const row of jolt.rows)
        row.bytes = row.count * (row.name === "Jolt" ? 45 : 55);
    const pins = require("../network/benchmarks/competitors.json").competitors.filter(spec => spec.import);
    const imports = [{name:"Networker",revision:head}, ...pins].map(spec => ({
        name:spec.name, revision:spec.revision, trial:1, status:"measured", coldSeconds:0.001,
    }));
    const html = prReport(comparisons, {engine:engineId, theme, imports, importTrials:1, head});
    assert.match(html, /One fresh Roblox task per library on PRs/);
    assert.match(html, /Dynamic codec measurements/);
    assert.match(html, /55 \/ 45/);
    assert.ok(!chartSpec(comparisons).series.includes("Jolt"));
    assert.throws(() => prReport(comparisons, {engine:engineId, theme, imports, head}), /Incomplete import/);
});
