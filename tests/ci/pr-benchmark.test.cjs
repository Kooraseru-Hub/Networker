"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const B = require("../../.github/components/quality/benchmark/paired.cjs");

const settings = {version:1,destination:{universeId:"101",placeId:"202"},placeVersion:"3",
    source:"source/Example.luau",harness:"tests/benchmark/Pair.luau",pairs:4,metrics:["encode.ns"]};
const context = {repository:"owner/repo",head:"a".repeat(40),base:"b".repeat(40),pr:"25",run:"40"};
const wire = (index,engine="0.749") => ({
    trial:index,engine,samples:B.order(index).map(side => ({side,metrics:{"encode.ns":side === "base" ? 10 : index % 2 ? 8 : 12}})),
});
const lines = row => ["normal log", "SCAFFOLD_PAIRED "+JSON.stringify(row)];

test("configuration is explicit, bounded and accepted-source-relative", () => {
    assert.deepEqual(B.config(settings),settings);
    for(const bad of [{pairs:5},{harness:"tests/../trusted.luau"},{source:"config/tool"},{metrics:["<img>"]},
        {metrics:["duplicate","duplicate"]},{allowForks:true},{destination:{universeId:101,placeId:"202"}}]) {
        assert.throws(()=>B.config({...settings,...bad}), /Invalid trusted/);
    }
});

test("each cloud task contains both revisions and order alternates", async () => {
    const calls=[];
    const bytes=Buffer.from("one combined fixture");
    const session={runTask:async (model,script)=>{
        assert.equal(model,bytes);
        calls.push(script);
        return lines(wire(calls.length));
    }, statistics:()=>({tasks:calls.length})};
    const result=await B.paired(session,bytes,settings);
    assert.equal(calls.length,4);
    assert.match(calls[0],/in \{"base", "head"\}/);
    assert.match(calls[1],/in \{"head", "base"\}/);
    assert.deepEqual(result.metrics,[{metric:"encode.ns",ratio:1,baseFirst:0.8,headFirst:1.2,orderSensitive:true}]);
    assert.match(B.report({...result,...context}), /Order flips result/);
});

test("reject missing, duplicate, out-of-order, and cross-engine pairs", async () => {
    assert.throws(()=>B.parse([],1,settings.metrics),/exactly one/);
    assert.throws(()=>B.parse([...lines(wire(1)),...lines(wire(1))],1,settings.metrics),/exactly one/);
    assert.throws(()=>B.parse(lines(wire(2)),1,settings.metrics),/Invalid or incomplete/);
    const inverted=wire(1); inverted.samples.reverse();
    assert.throws(()=>B.parse(lines(inverted),1,settings.metrics),/Invalid or incomplete/);
    const invalid=wire(1); invalid.samples[0].metrics["encode.ns"]=0;
    assert.throws(()=>B.parse(lines(invalid),1,settings.metrics),/Invalid or incomplete/);
    let tasks=0;
    const session={runTask:async ()=>lines(wire(++tasks, tasks === 1 ? "0.749" : "0.750")),statistics:()=>({tasks})};
    await assert.rejects(B.paired(session,Buffer.alloc(0),settings),/engine version changed/);
    assert.equal(tasks,2);
});

test("accepted workflow rechecks the role and current pair before building the Studio fixture", () => {
    const bench=fs.readFileSync(".github/workflows/pr-benchmark.yml","utf8");
    const manual=fs.readFileSync(".github/workflows/manual.yml","utf8");
    const review=fs.readFileSync(".github/workflows/review.yml","utf8");
    assert.match(manual,/needs: benchmark-access[\s\S]*needs\.benchmark-access\.outputs\.allowed == 'true'/);
    assert.match(review,/uses: \.\/\.github\/workflows\/benchmark-access\.yml/);
    assert.match(review,/if: needs\.benchmark-access\.outputs\.allowed == 'true'/);
    assert.doesNotMatch(review,/queue-benchmark|auto\.cjs dispatch/);
    const measure=bench.split("\n  fixture:")[1];
    assert.doesNotMatch(measure,/environment:|git (checkout|switch)|APP_PRIVATE_KEY/);
    assert.match(measure,/access\.cjs require[\s\S]*current\.sh[\s\S]*git fetch --no-tags origin "refs\/pull\/\$BENCHMARK_PR\/head"/);
    assert.match(measure,/env -u GH_TOKEN node tests\/studio\/transport\.cjs/);
    assert.doesNotMatch(measure,/ROBLOX(?:_TEST)?_API_KEY|RCLONE_OAUTH/);
    assert.doesNotMatch(bench + manual + review, /codec-benchmark|lane: codec|CODEC_ARTIFACT/);
    assert.match(review,/STUDIO_FIXTURE_ARTIFACT: \$\{\{ needs\.pr-benchmark\.outputs\.fixture \}\}/);
    const gates=fs.readFileSync(".github/components/quality/benchmark/current.sh","utf8");
    assert.match(gates,/\.head\.repo\.full_name == \$repo/);
    assert.match(gates,/git\/ref\/heads\/\$CI_DEFAULT_BRANCH/);
    assert.match(gates,/\.draft == false/);
    assert.match(gates,/\.head\.sha == \$head/);
    assert.doesNotMatch(gates,/\.base\.sha/);
});

test("artifact retirement runs only after trusted closure resolution", () => {
    const review = fs.readFileSync(".github/workflows/review.yml", "utf8");
    const job = review.split("\n  retire-benchmark-artifacts:\n")[1].split(/\n  [a-z][a-z-]*:/)[0];
    assert.equal(fs.existsSync(".github/workflows/retire-benchmark.yml"), false);
    assert.doesNotMatch(review, /pull_request_target/);
    assert.match(job, /needs: resolve-closure\s+if: needs\.resolve-closure\.outputs\.pr != ''/);
    assert.match(job, /group: pr-benchmark-\$\{\{ needs\.resolve-closure\.outputs\.pr \}\}/);
    assert.match(job, /actions: write/);
    assert.match(job, /ref: \$\{\{ github\.sha \}\}/);
    assert.doesNotMatch(job, /repository: Kooraseru-Hub\/Template/);
    assert.match(job, /BENCHMARK_PR: \$\{\{ needs\.resolve-closure\.outputs\.pr \}\}/);
    assert.match(job, /benchmark\/retire\.cjs/);
    assert.doesNotMatch(job, /secrets\.|head_sha|pull_request\.head/);
    assert.match(review, /needs: \[[^\n]*retire-benchmark-artifacts\]/);
});

test("a single PR pair reports absolute measurements and leaves unobserved order unavailable", async () => {
    const one = B.config({...settings,pairs:1});
    const result = await B.paired({
        runTask:async ()=>lines(wire(1)), statistics:()=>({tasks:1}),
    },Buffer.alloc(0),one);
    assert.equal(result.metrics[0].headFirst,null);
    assert.equal(result.metrics[0].orderSensitive,null);
    assert.match(B.report({...context,...result}),/10\.00 \| 8\.000 .* N\/A \| N\/A/);
});

const Candidate = require("../../.github/components/quality/benchmark/candidate.cjs");
test("candidate settings reuse the accepted paired benchmark configuration, never environment destination overrides",()=>{
    const expected={source:settings.source,harness:settings.harness,trials:4,
        destination:settings.destination,version:settings.placeVersion};
    assert.deepEqual(Candidate.settings(settings,{}),expected);
    assert.deepEqual(Candidate.settings(settings,{BENCHMARK_UNIVERSE:"9",BENCHMARK_PLACE:"8",BENCHMARK_VERSION:"7"}),expected);
    assert.equal(Candidate.settings(settings,{BENCHMARK_HARNESS:"tests/new.luau"}).harness,"tests/new.luau");
    assert.throws(()=>Candidate.settings(settings,{BENCHMARK_HARNESS:"tests/../.github/run.luau"}),/Invalid/);
    assert.throws(()=>Candidate.settings({...settings,placeVersion:""},{}),/Invalid/);
    assert.throws(()=>Candidate.settings({...settings,pairs:1},{}),/Invalid/);
});
test("candidate-only results require bounded finite consistent metrics and one engine",async()=>{
    const sample=(trial,engine="0.750",metrics={"encode.ns":12,"compat.changed":0})=>
        ["ignored output","SCAFFOLD_CANDIDATE "+JSON.stringify({trial,engine,metrics})];
    let calls=0;
    const session={runTask:async (bytes,script)=>{
        assert.match(script,/fixture.Harness\).Run\(fixture.Subject/);
        return sample(++calls);
    },statistics:()=>({tasks:calls})};
    const data=await Candidate.measure(session,Buffer.alloc(0),{trials:4});
    assert.equal(data.trials.length,4);
    assert.equal(data.trials[0].metrics["compat.changed"],0);
    assert.throws(()=>Candidate.parse([...sample(1),...sample(1)],1),/one bounded/);
    assert.throws(()=>Candidate.parse(sample(1,"0.750",{"bad<key":1}),1),/Invalid/);
    assert.throws(()=>Candidate.parse(sample(1,"0.750",{"encode.ns":-1}),1),/Invalid/);
    assert.throws(()=>Candidate.parse(sample(1,"0.750",{"encode.ns":1}),1,["other"]),/inconsistent/);
    calls=0;
    await assert.rejects(Candidate.measure({runTask:async()=>sample(++calls,calls===1?"0.750":"0.751"),
        statistics:()=>({tasks:calls})},Buffer.alloc(0),{trials:4}),/engine changed/);
});
test("candidate executor stays separate from the existing automatic paired workflow",()=>{
    const manual=fs.readFileSync(".github/workflows/manual.yml","utf8");
    const job=manual.split("\n  candidate-benchmark:\n")[1].split("\n  preview-pr-summary:")[0];
    assert.match(job,/environment: roblox-test/);
    assert.match(job,/confirm_external/);
    assert.match(job,/ref: \$\{\{ github\.sha \}\}/);
    assert.match(job,/access\.cjs require[\s\S]*current\.sh[\s\S]*candidate\.cjs prepare[\s\S]*access\.cjs require[\s\S]*current\.sh[\s\S]*ROBLOX_TEST_API_KEY: \$\{\{ secrets\.ROBLOX_API_KEY \}\}[\s\S]*candidate\.cjs measure/);
    assert.equal((job.match(/secrets\.ROBLOX_API_KEY/g)||[]).length,1);
    assert.doesNotMatch(job,/ROBLOX_PR_BENCHMARK|BENCHMARK_(?:UNIVERSE|PLACE|VERSION):|candidate\.cjs approval|git (checkout|switch)|secrets: inherit/);
});

const SerializerReport=require("../../.github/components/quality/benchmark/serializer-report.cjs");
test("serializer evidence retains all eight trials and never fabricates native data",()=>{
    const c={repository:"owner/repo",repositoryId:"10",pr:"25",head:"a".repeat(40),base:"b".repeat(40),run:"40",attempt:"1",lane:"serializer"};
    const rows=[1,2].map(trial=>{
        const metrics={"native.available":0,"native.probe_stage":3,"native.probe_category":1};
        for(const w of ["repetitive","mixed"])for(const n of [256,2048,8192])for(const m of ["dynamic","explicit"])
            for(let i=1;i<=4;i++)for(const u of ["encode_ns","decode_ns","bytes"])
                metrics[[w,n,m,"t"+i,u].join(".")]=u==="bytes"?(m==="explicit"?21:55):trial*100+i;
        return {trial,engine:"0.751",metrics};
    });
    const result={version:1,scope:"candidate",...c,engine:"0.751",trials:rows};
    const model=SerializerReport.validate(result,c);
    assert.equal(model.rows.length,96);
    const groups=SerializerReport.groups(model);
    assert.equal(groups[0].stats.encode_ns.n,8);
    assert.equal(groups[0].stats.encode_ns.median,152.5);
    assert.equal(groups.find(g=>g.mode==="native").stats.encode_ns,null);
    assert.throws(()=>SerializerReport.validate({...result,head:"c".repeat(40)},c),/exact-pair/);
    delete rows[0].metrics["mixed.8192.dynamic.t4.encode_ns"];
    assert.throws(()=>SerializerReport.validate(result,c),/measurement/);
});
test("serializer section precedes competitor evidence and only exact-pair results persist",()=>{
    const head="a".repeat(40),base="b".repeat(40);
    const body="### Summary\n\n<!-- networker-studio:v1 "+head+" "+base+" 0 0 -->\n## Competitor Benchmarks\n<!-- /networker-studio -->\n\n### Validation";
    const pending=SerializerReport.restore(body,"",head,base);
    assert.ok(pending.indexOf("## Serializer Benchmarks")<pending.indexOf("## Competitor Benchmarks"));
    const measured=pending.replace("0 0 -->\n## Serializer Benchmarks","40 1 -->\n## Serializer Benchmarks").replace("**BENCHMARK NOT YET RUN**","actual serializer evidence");
    assert.match(SerializerReport.restore(body,measured,head,base),/actual serializer evidence/);
    assert.doesNotMatch(SerializerReport.restore(body,measured,head,"c".repeat(40)),/actual serializer evidence/);
});

test("serializer previews fit the Pages alias limit and do not overwrite Studio charts",async()=>{
    const {imageAddress,publishValidated}=require("../../.github/components/quality/benchmark/preview-image.cjs");
    const c={repository:"owner/repo",repositoryId:"1480201707",pr:"95",head:"a".repeat(40),base:"b".repeat(40),run:"40",attempt:"1",lane:"serializer"};
    const suffix=".example.pages.dev/"+c.repository+"/"+c.head+"/40-1/comparison.svg";
    const svg='<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const expected="https://r1480201707-s95"+suffix;
    assert.equal(imageAddress(expected,c),true);
    assert.equal(imageAddress("https://r1480201707-bench-pr-95"+suffix,c),false);
    assert.equal(imageAddress("https://r1480201707-bench-pr-95-serializer"+suffix,c),false);
    assert.equal(imageAddress(expected,{...c,lane:undefined}),false);
    const url=await publishValidated(c,{"comparison.svg":svg},async(alias,staging)=>{
        assert.equal(alias,"r1480201707-s95");
        assert.ok(alias.length<=28);
        assert.equal(fs.readFileSync(staging+"/"+c.head+"/40-1/comparison.svg","utf8"),svg);
        return "https://"+alias+".example.pages.dev/"+c.repository+"/";
    },async url=>{
        assert.equal(url,expected);
        return {ok:true,headers:new Headers({"content-type":"image/svg+xml"}),text:async()=>svg};
    });
    assert.equal(url,expected);
});
