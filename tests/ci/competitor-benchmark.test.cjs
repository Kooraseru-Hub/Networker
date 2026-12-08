"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {fixture,script,measureImports} = require("../../.github/components/quality/benchmark/competitors-pr.cjs");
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
    const chart = chartSpec(data);
    assert.equal(chart.unit, "ns/record");
    assert.equal(chart.reference, "Networker");
    const [encode, decode] = chart.panels.map(panel => panel.rows.map(row => Number((row.value / row.reference).toFixed(4))));
    assert.deepEqual(encode, [2, 1]);
    assert.deepEqual(decode, [1, 3]);
    assert.equal(chart.panels[0].rows[0].reference, 0.001 * 1e9 / 2048);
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
    assert.deepEqual(chartSpec(comparisons).panels[0].rows.map(row => row.name), prCompetitors.map(name => name === "ByteNetMax" ? "ByteNet Max" : name));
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
    let currentHead = head, currentBase = base;
    const writes = [];
    const api = async (method,route,data) => {
        if (method === "PATCH") { writes.push(data.body); prior.body = data.body; return; }
        if (route.includes("/pulls/")) return {state:"open",draft:false,head:{sha:currentHead,repo:{full_name:repository}},
            base:{sha:"d".repeat(40),ref:"source",repo:{full_name:repository}}};
        if (route.endsWith("/git/ref/heads/source")) return {object:{sha:currentBase}};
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
    currentHead = head;
    currentBase = "d".repeat(40);
    prior.body = old;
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
    assert.ok(chartSpec(comparisons).panels.every(panel => panel.rows.every(row => row.name !== "Jolt")));
    assert.throws(() => prReport(comparisons, {engine:engineId, theme, imports, head}), /Incomplete import/);
});

test("PR cache distinguishes fixture and engine changes from unchanged revisions", () => {
    const {identity,reissue} = require("../../.github/components/quality/benchmark/pr-cache.cjs");
    const {caseKey} = require("../../.github/components/quality/benchmark/competitors-pr.cjs");
    const settings = {source:"source/Networker",harness:"tests/Pair.luau",placeVersion:"5",destination:{placeId:"1",universeId:"2"}};
    const transport = "e".repeat(40), sameTree = () => "a".repeat(40);
    const newer = "d".repeat(40);
    const key = identity(base,head,settings,sameTree,transport);
    assert.equal(identity(base,newer,settings,sameTree,transport),key);
    assert.notEqual(identity(base,newer,settings,(commit,file) =>
        file.endsWith("competitors.json") ? "c".repeat(40) : sameTree(),transport),key);
    const bytes = Buffer.from("package and runtime dependencies");
    const fixture = caseKey("import",bytes,"require",engineId,settings,transport);
    assert.notEqual(caseKey("import",bytes,"require","0.750",settings,transport),fixture);
    assert.notEqual(caseKey("import",Buffer.from("new pin"),"require",engineId,settings,transport),fixture);
    assert.notEqual(caseKey("import",bytes,"require",engineId,settings,transport,{revision:"old"}),
        caseKey("import",bytes,"require",engineId,settings,transport,{revision:"new"}));

    const {comparisonCompetitors} = require("../network/benchmarks/codec-results.cjs");
    const started = "2026-12-06T04:00:00Z";
    const result = {version:1,scope:"pr",base,head,pr,repository,run,attempt,engine:engineId,started};
    const extra = {...result,comparisons:comparisonCompetitors.map(make),imports:[{name:"Networker",revision:head}]};
    const current = {base,head:newer,pr,repository,run:"999",attempt:"1"};
    const cached = reissue({key,result,competitors:extra},current,key,Date.parse(started)+1000);
    assert.equal(cached.result.head,newer);
    assert.equal(cached.result.reusedFrom.head,head);
    assert.equal(cached.result.reusedFrom.run,run);
    assert.equal(cached.competitors.imports[0].revision,newer);
    assert.equal(reissue({key,result,competitors:extra},current,key,Date.parse(started)+86400001),null);
    assert.throws(() => reissue({key,result,competitors:extra},{...current,pr:"999"},key),/mismatched/);
});

test("failed or missing measurements retain a labelled previous chart", () => {
    const {retainPrevious} = require("../../.github/components/quality/benchmark/competitor-feedback.cjs");
    const old = [
        "<!-- scaffold-pr-benchmark:v1 " + head + " " + base + " " + run + " -->",
        "### Benchmark Results", "", "<img src=\"https://example.test/chart.svg\">",
        "<!-- /scaffold-pr-benchmark -->",
        "<!-- networker-competitors:v1 " + head + " " + base + " " + run + " -->",
        "### Competitor Benchmarks", "<!-- /networker-competitors -->",
    ].join("\n");
    const failure = "### Validation\n\nFailed";
    const retained = retainPrevious(failure,old);
    assert.match(retained,/Previous verified result[\s\S]*chart\.svg[\s\S]*Competitor Benchmarks[\s\S]*Validation\n\nFailed/);
    assert.equal(retainPrevious(retained,retained),retained);
    assert.equal(retainPrevious(failure,""),failure);
});

test("partial competitor reports retain successful codecs when a previously required rival fails", () => {
    const comparisons = [make("RoExpress")];
    assert.throws(() => chartSpec(comparisons), /Incomplete competitor suite/);
    assert.deepEqual(chartSpec(comparisons, {partial:true}).panels[0].rows.map(row => row.name), ["RoExpress"]);
    assert.equal(chartSpec([], {partial:true}), null);
    const html = prReport(comparisons,{engine:engineId,theme,head,failures:[{name:"Warp",scope:"codec"}]});
    assert.match(html, /Failed case/);
    assert.match(html, /Warp/);
    assert.match(html, /RoExpress/);
});

test("accepted-source codec runs keep measuring after an isolated provider failure", async () => {
    const {measureCodecs} = require("../network/benchmarks/cloud.cjs");
    const {comparisonCompetitors} = require("../network/benchmarks/codec-results.cjs");
    const executed = [];
    const result = await measureCodecs(name => {
        executed.push(name);
        if (name === "Warp") throw Error("fixture did not load");
        const rows = make(name).rows.map(row => ["NETWORKER_CODEC",name,row.workload,row.count,row.trial,
            row.name === "Networker" ? "Networker" : "Rival","0.001","0.001",row.bytes].join(" "));
        return ["BENCHMARK_ENGINE "+engineId, ...rows, "NETWORKER_CODEC COMPLETE " + name];
    }, engineId);
    assert.deepEqual(executed.sort(), [...comparisonCompetitors].sort());
    assert.equal(result.cases.length, 21);
    assert.equal(result.cases.find(row => row.name === "Warp").status, "failed");
    assert.equal(result.cases.find(row => row.name === "BridgeNet2").status, "unavailable");
    assert.equal(result.comparisons.length, comparisonCompetitors.length - 1);
});

test("PR imports retry only a mismatched engine and validate the fresh task nonce", async () => {
    const calls = [];
    const session = {
        async runTask(bytes, code) {
            const nonce = /[a-f0-9]{32}/.exec(code)[0];
            calls.push({name: bytes, nonce});
            if (bytes === "ByteNet-import" && calls.filter(call => call.name === bytes).length === 1)
                return ["BENCHMARK_ENGINE older.1"];
            const matrix = require("../network/benchmarks/import-matrix.cjs");
            const prefix = "IMPORT_" + nonce + " ";
            const rows = ["COLD 0.001", ...matrix.counts.map(count => "WARM " + count + " 0.001"), "COMPLETE"];
            return ["BENCHMARK_ENGINE " + engineId, ...rows.map(row => prefix + row)];
        },
    };
    const rows = await measureImports(session, name => name, engineId, head, {destination:{},placeVersion:"17"}, base);
    const bytenet = calls.filter(call => call.name === "ByteNet-import");
    assert.equal(bytenet.length, 2);
    assert.notEqual(bytenet[0].nonce, bytenet[1].nonce);
    assert.equal(calls.length, rows.length + 1);
    assert.equal(rows.find(row => row.name === "ByteNet").status, "measured");
});
