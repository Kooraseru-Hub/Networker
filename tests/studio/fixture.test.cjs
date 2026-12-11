const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {build}=require("./build.cjs");
const {validate}=require("../../.github/components/source/build/archive.cjs");
test("builds local Studio fixtures",()=>{const out=path.resolve("build/artifacts/tests/studio");build(out);assert.match(fs.readFileSync(path.join(out,"Project.rbxlx"),"utf8"),/class="ModuleScript"/);});
test("rejects unsafe model source",()=>{assert.throws(()=>validate({name:"Example",sources:["../bad"]}));});

const {mountedSources}=require("../../dependencies/packages/checks/preflightChecker/robloxSources.cjs");
test("Roblox analyzer membership follows generated mounted module paths",()=>{
    const root=path.resolve(".");
    const map={className:"DataModel",children:[{className:"ReplicatedStorage",children:[
        {className:"ModuleScript",filePaths:["source/Independent/init.luau"],children:[{className:"ModuleScript",filePaths:["source/Independent/Child.luau"]}]},
        {className:"Folder",children:[{className:"ModuleScript",filePaths:["tests/probes/Test.luau"]}]}
    ]}]};
    const files=mountedSources(map,root);
    assert.deepEqual([...files],[path.join(root,"source/Independent/init.luau"),path.join(root,"source/Independent/Child.luau"),path.join(root,"tests/probes/Test.luau")]);
    assert.equal(files.has(path.join(root,"dependencies/packages/tool.luau")),false);
    assert.throws(()=>mountedSources({className:"DataModel",children:[{className:"ModuleScript",filePaths:["../escape.luau"]}]},root));
});


test("Roblox analyzer diagnostics retain physical source paths for changed-file matching", () => {
    const { diagnosticSource } = require("../../dependencies/packages/checks/preflightChecker/robloxSources.cjs");
    const file = "tests/network/benchmarks/Matrix.luau";
    assert.equal(diagnosticSource(file + " [game/ReplicatedStorage/NetworkerTests/Matrix]"), file);
    assert.equal(diagnosticSource("C:\\workspace\\source\\Module.luau [game/ReplicatedStorage/Module]"), "C:\\workspace\\source\\Module.luau");
    assert.equal(diagnosticSource(file), file);
    assert.equal(diagnosticSource(file + " [unrelated]"), file + " [unrelated]");
    assert.equal(new Set([file]).has(diagnosticSource(file + " [game/ReplicatedStorage/NetworkerTests/Matrix]")), true);
});

test("builds an exact pair with raw case contracts and distinct Roblox entry points", () => {
    const os = require("node:os");
    const {execFileSync} = require("node:child_process");
    const {createHash} = require("node:crypto");
    const {transport} = require("./transport.cjs");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-test-"));
    const git = (...args) => execFileSync("git",args,{cwd:dir,encoding:"utf8"}).trim();
    try {
        git("init","-q");
        git("config","user.name","Fixture Test");
        git("config","user.email","fixture@example.invalid");
        git("config","commit.gpgsign","false");
        const root = path.join(dir,"source/Networker");
        fs.mkdirSync(root,{recursive:true});
        fs.writeFileSync(path.join(root,"init.luau"),"return 'BASE_PINNED_SOURCE'");
        fs.writeFileSync(path.join(root,".config.luau"),'return {luau = {aliases = {NetworkerInternal = "./BasePrivate"}}}');
        git("add",".");
        git("commit","-qm","base");
        const base = git("rev-parse","HEAD");
        fs.writeFileSync(path.join(root,"init.luau"),"return 'CANDIDATE_PINNED_SOURCE'");
        fs.writeFileSync(path.join(root,".config.luau"),'return {luau = {aliases = {NetworkerInternal = "./CandidatePrivate"}}}');
        git("commit","-qam","head");
        const head = git("rev-parse","HEAD");
        fs.writeFileSync(path.join(root,"init.luau"),"error('UNCOMMITTED_SOURCE')");
        const output = path.join(dir,"Transport.rbxlx");
        const names = [];
        const env = {BENCHMARK_REPOSITORY:"Kooraseru-Hub/Networker",BENCHMARK_PR:"29",BENCHMARK_BASE:base,
            BENCHMARK_HEAD:head,BENCHMARK_BUILDER:head};
        const mock = spec => {
            names.push(spec.name);
            return {sources:new Map([["init.luau","return {}"],...spec.name === "ByteNetMax" ? [["replicated/values.luau", 'return "BytenetStorage", "BytenetStorage"']] : []]),license:"fixture notice",
                dependencies:[{name:"Dependency",sources:new Map([["init.luau","return {}"]]),license:"dependency notice"}]};
        };
        const manifest = transport(output,mock,env,dir);
        const xml = fs.readFileSync(output,"utf8");
        assert.deepEqual(names.sort(),["BitNet","Blink","BlinkBlox","BridgeNet2","ByteNet","ByteNetMax","Comm","FlameworkNetworking","Jolt","NetRay","Netty","Packet","QuickNet","RbxNet","Red","Remo","RoExpress","Satset","VirtualNet","Warp","Zap"]);
        assert.equal(manifest.base,base);
        assert.equal(manifest.head,head);
        assert.equal(manifest.placeSha256,createHash("sha256").update(xml).digest("hex"));
        assert.deepEqual(manifest.cases.slice(0,3).map(spec => spec.id),["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"]);
        assert.match(manifest.fixture,/^[a-f0-9]{64}$/);
        assert.match(xml,new RegExp(manifest.fixture));
        assert.match(xml,/NetworkerBase[\s\S]*BASE_PINNED_SOURCE[\s\S]*NetworkerCandidate[\s\S]*CANDIDATE_PINNED_SOURCE/);
        assert.doesNotMatch(xml,/UNCOMMITTED_SOURCE/);
        assert.equal((xml.match(/<string name="Name">\.config<\/string>/g) ?? []).length, 2);
        assert.match(xml,/NetworkerBase[\s\S]*BasePrivate[\s\S]*NetworkerCandidate[\s\S]*CandidatePrivate/);
        assert.match(xml,/class="ServerScriptService"[\s\S]*class="Script"[\s\S]*\.server\(\)/);
        assert.match(xml,/class="StarterPlayerScripts"[\s\S]*class="LocalScript"[\s\S]*\.client\(\)/);
        assert.match(xml,/RedFixture/);
        assert.match(xml,/RemoFixture/);
        assert.match(xml,/CommFixture/);
        assert.match(xml,/dependency notice/);
        assert.match(xml,/ByteMaxStorage/);
        assert.ok(fs.statSync(path.join(dir,"studio-log.cjs")).isFile());
        assert.ok(fs.statSync(path.join(dir,"transport-results.cjs")).isFile());
        assert.ok(fs.statSync(path.join(dir,"session-summary.cjs")).isFile());
        assert.deepEqual(transport(output,mock,env,dir),manifest);
        assert.equal(manifest.fixtureVersion,7);
        assert.match(xml, /class="Players"><Properties>[\s\S]*?<bool name="CharacterAutoLoads">false<\/bool>/);
        assert.match(xml, /class="Lighting"><Properties>[\s\S]*?<token name="Technology">5<\/token><token name="LightingStyle">1<\/token><bool name="PrioritizeLightingQuality">false<\/bool>/);
        assert.match(xml, /NETWORKER_TRANSPORT_CHUNK/);
        const adapterIndex = require("./transport/adapters.json");
        assert.deepEqual(Object.keys(adapterIndex).sort(),manifest.cases.map(row=>row.id).sort());
        const modes = ["NetworkerBase","NetworkerCandidate","NetworkerBaseSchema","NetworkerCandidateSchema"];
        for (const [index, block] of manifest.execution.blocks.entries()) {
            const order = index % 2 ? [...modes].reverse() : modes;
            assert.deepEqual(block.slice(block.indexOf(order[0]),block.indexOf(order[0])+4),order);
        }
        assert.deepEqual(manifest.execution.unreliable,["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"]);
        assert.deepEqual(manifest.execution.mixed,manifest.cases.map(row=>row.id));
        for (const name of new Set(Object.values(adapterIndex).map(row=>row.module)))
            assert.ok(xml.includes('<string name="Name">'+name+'</string>'));
        assert.match(xml, /<string name="Name">TransportAdapterContext<\/string>/);
        assert.match(xml, /<string name="Name">TransportWorkloadTypes<\/string>/);
        function assertWorkloadInventory(place, group) {
            const names = fs.readdirSync(path.join(__dirname,"transport",group))
                .filter(file=>file.endsWith(".bench.luau")).sort().map(file=>file.slice(0,-5));
            const inventory = '<string name="Name">BenchmarkInventory</string>';
            const lua = "return {"+names.map(name=>"&quot;"+name+"&quot;").join(",")+"}";
            const start = place.indexOf(inventory);
            assert.ok(start >= 0, group+" must include a replicated workload inventory");
            assert.ok(place.slice(start,place.indexOf("</Item>",start)).includes(lua));
            for (const name of names)
                assert.ok(place.includes('<string name="Name">'+name+'</string>'));
        }
        assertWorkloadInventory(xml,"Benchmarks");
        assert.doesNotMatch(fs.readFileSync(path.join(__dirname,"transport","Driver.luau"),"utf8"),/if name == "Jolt"/);
        assert.equal(manifest.execution.blocks.length,2);
        assert.ok(manifest.cases.every(row=>row.trials===2));
        assert.doesNotMatch(xml,/reliableSpacing|reliableGroup/);
        const accepted = transport(output,mock,{...env,BENCHMARK_STUDIO_PROFILE:"source"},dir);
        assert.equal(accepted.execution.blocks.length,8);
        assert.deepEqual(accepted.execution.loadRates,[120,480,960,1920]);
        assert.equal(accepted.execution.loadSeconds,4);
        const fanout = fs.readFileSync(path.join(dir,"Fanout.rbxlx"),"utf8");
        const fanoutManifest = JSON.parse(fs.readFileSync(path.join(dir,"Fanout.rbxlx.json"),"utf8"));
        assert.equal(fanoutManifest.placeSha256,createHash("sha256").update(fanout).digest("hex"));
        assert.match(fanout,/NETWORKER_FANOUT_COMPLETE/);
        assert.match(fanout,/<string name="Name">BenchmarkRunner<\/string>/);
        assertWorkloadInventory(fanout,"FanoutBenchmarks");
        const profiled = JSON.parse(fs.readFileSync(path.join(dir,"FanoutProfiled.rbxlx.json"),"utf8"));
        assert.notEqual(profiled.fixture,fanoutManifest.fixture);
        const diagnosticDir = path.join(dir,"diagnostics");
        const diagnosticFile = path.join(diagnosticDir,"Jolt.rbxlx");
        const diagnostic = JSON.parse(fs.readFileSync(diagnosticFile+".json","utf8"));
        assert.equal(diagnostic.diagnostic,true);
        assert.equal(diagnostic.subject,"Jolt");
        assert.equal(diagnostic.placeSha256,createHash("sha256").update(fs.readFileSync(diagnosticFile)).digest("hex"));
        assert.equal(fs.readdirSync(diagnosticDir).filter(name=>name.endsWith(".rbxlx")).length,manifest.cases.length);
        const schemaDiagnostic = fs.readFileSync(path.join(diagnosticDir,"NetworkerCandidateSchema.rbxlx"),"utf8");
        assert.match(schemaDiagnostic,/<string name="Name">NetworkerCandidate<\/string>/);
        assert.doesNotMatch(schemaDiagnostic,/<string name="Name">NetworkerCandidateSchema<\/string>/);
        assert.notEqual(diagnostic.fixture,accepted.fixture);
        assert.equal(fanoutManifest.profiled.NetworkerBase,false);
        assert.doesNotMatch(fanout,/UNCOMMITTED_SOURCE/);
        const narrowed = transport(output,mock,{...env,BENCHMARK_STUDIO_PROFILE:"source",BENCHMARK_STUDIO_BOUNDS:"960,1920"},dir);
        assert.deepEqual(narrowed.execution.loadRates,[960,1280,1600,1920]);
        assert.notEqual(narrowed.fixture,accepted.fixture);
        assert.throws(()=>transport(output,mock,{...env,BENCHMARK_STUDIO_BOUNDS:"960,1920"},dir),/bounds/);
        assert.match(fs.readFileSync(output,"utf8"),/NetworkerTransportDownstream/);
        assert.notEqual(accepted.fixture,manifest.fixture);
        const single = transport(output,mock,{...env,BENCHMARK_STUDIO_TRIALS:"1"},dir);
        assert.equal(single.execution.blocks.length,1);
        assert.throws(()=>transport(output,mock,{...env,BENCHMARK_STUDIO_TRIALS:"9"},dir),/Studio trials/);
        const partial = transport(output,spec => {
            if (spec.name === "Red") throw Error("test failed import");
            return mock(spec);
        },env,dir);
        assert.notEqual(partial.fixture,manifest.fixture);
        assert.match(fs.readFileSync(output,"utf8"),/RedFixtureError/);
        assert.throws(() => transport(output,mock,{...env,BENCHMARK_BUILDER:base},dir),/trusted builder/);
        assert.throws(() => transport(output,mock,{...env,BENCHMARK_HEAD:"c".repeat(40)},dir),/bad object|Needed a single revision/i);
    } finally {
        fs.rmSync(dir,{recursive:true,force:true});
    }
});

test("transport result parser retains raw observations and explicit failures, not missing cases", () => {
    const {parse} = require("./transport-results.cjs");
    const manifest = {version:1,schemaVersion:1,fixtureVersion:1,scope:"studio-reliable-round-trip",
        fixture:"a".repeat(64),cases:["NetworkerBase","RobloxRemoteEvent"].map(id => ({id,trials:8,samples:32,unit:"us"}))};
    const meta = {fixture:manifest.fixture,session:"00000000-0000-0000-0000-000000000001",engine:"0.749.0.7491426"};
    const rows = Array.from({length:8},(_,i) => ({...meta,id:"NetworkerBase",trial:i+1,
        values:Array.from({length:32},(_,j) => 200+i*32-j)}));
    const failed = {...meta,id:"RobloxRemoteEvent",trial:1,error:"echo timed out"};
    const log = values => values.map(row => "19:20:03 NETWORKER_TRANSPORT " + JSON.stringify(row) + "  -  Client - Driver:1").join("\n");
    const parsed = parse(log([...rows,failed]),manifest);
    assert.deepEqual(parsed.cases.map(row => row.id),["NetworkerBase","RobloxRemoteEvent"]);
    assert.deepEqual(parsed.cases[0].trials[0].values,rows[0].values);
    assert.equal(parsed.cases[1].trials[0].error,failed.error);
    assert.throws(() => parse(log(rows),manifest),/Incomplete transport case/);
    assert.throws(() => parse(log([...rows.slice(0,-1),failed]),manifest),/Incomplete transport case/);
    assert.throws(() => parse(log([...rows,{...failed,engine:"0.750.0.7500000"}]),manifest),/mixes playtests/);
    assert.throws(() => parse(log([{...rows[0],fixture:"c".repeat(64)}]),manifest),/does not match/);
    assert.throws(() => parse(log([{...rows[0],values:Array(31).fill(1)}]),manifest),/Invalid transport trial/);
    assert.throws(() => parse(log([...rows,failed,{...failed,trial:2}]),manifest),/Invalid transport trial/);
});


test("exports only the completed session from the Studio client log",()=>{
    const {result}=require("./studio-log.cjs");
    const fixture="a".repeat(64), session="11111111-2222-3333-4444-555555555555";
    const manifest={version:1,schemaVersion:1,fixtureVersion:1, scope:"studio-reliable-round-trip",
        fixture,cases:[{id:"Warp",trials:8,samples:32,unit:"us"}]};
    const row="NETWORKER_TRANSPORT "+JSON.stringify({fixture,session,id:"Warp",trial:1,
        engine:"0.749.0.7491426",error:"timeout"});
    const start="NETWORKER_TRANSPORT_START "+fixture+" "+session;
    assert.equal(result(row,manifest),null);
    assert.equal(result(start+"\n"+row,manifest),null);
    assert.equal(result("irrelevant\n"+start+"\n[Output] "+row+"  -  Client\nNETWORKER_TRANSPORT_COMPLETE "+session,manifest),row+"\n");
});

test("blocked Studio evidence preserves native controls, paired order and environment records", () => {
    const {schedule, samples, trials} = require("./transport/schedule.cjs");
    const {parse} = require("./transport-results.cjs");
    const {summarizeSession} = require("./session-summary.cjs");
    const ids = ["NetworkerBase", "NetworkerCandidate", "RobloxRemoteEvent", ...Array.from({length:21}, (_,i) => "Rival"+i)];
    const execution = schedule(ids, "owner/repo/1/exact-pair");
    assert.deepEqual(execution, schedule(ids, "owner/repo/1/exact-pair"));
    const manifest = {version:1, schemaVersion:1, fixtureVersion:2, scope:"studio-reliable-round-trip",
        fixture:"a".repeat(64), execution, cases:ids.map(id => ({id, trials, samples, unit:"us"}))};
    const records = execution.blocks.flatMap((block, round) => {
        const base = block.indexOf("NetworkerBase");
        assert.equal(block.indexOf("NetworkerCandidate") - base, round % 2 ? -1 : 1);
        assert.equal(new Set(block).size, ids.length);
        assert.ok(block.indexOf("RobloxRemoteEvent") >= 10 && block.indexOf("RobloxRemoteEvent") <= 12);
        return block.map((id, i) => ({id, trial:round+1, fixture:manifest.fixture,
            engine:"0.749.0.7491426",session:"00000000-0000-0000-0000-000000000001",
            values:Array(samples).fill(id === "NetworkerCandidate" ? 49000 : 50000),
            context:{position:i+1, elapsed:round*24+i, frames:60, frameTotal:1, frameMax:0.02, memoryBefore:512, memoryAfter:516}}));
    });
    const log = rows => rows.map(row => "NETWORKER_TRANSPORT " + JSON.stringify(row)).join("\n");
    const result = parse(log(records),manifest);
    assert.equal(result.cases.length,24);
    assert.equal(result.cases[0].trials.length,8);
    assert.equal(summarizeSession(result).medianDifferenceMs,-1);
    assert.equal(summarizeSession(result).unstable.incompleteControl,false);
    assert.throws(() => parse(log([records[1],records[0],...records.slice(2)]),manifest),/block order/);
    assert.throws(() => parse(log([{...records[0],context:{...records[0].context,frames:-1}},...records.slice(1)]),manifest),
        /environment record/);
});

test("Studio fixture carries the same package configuration used by tooling", () => {
    const output = path.resolve("build/artifacts/tests/studio");
    build(output);
    const xml = fs.readFileSync(path.join(output, "Project.rbxmx"), "utf8");
    assert.match(xml, /class="ModuleScript"><Properties><string name="Name">\.config<\/string>/);
    assert.match(xml, /NetworkerInternal = &quot;\.\/Internal&quot;/);
    assert.match(xml, /require\(&quot;@NetworkerInternal\/Value&quot;\)/);
});

test("validated burst evidence distinguishes completed and incomplete workloads", () => {
    const {schedule} = require("./transport/schedule.cjs");
    const {parse} = require("./transport-results.cjs");
    const {summarizeSession} = require("./session-summary.cjs");
    const ids = ["NetworkerBase", "NetworkerCandidate", "RobloxRemoteEvent"];
    const execution = {...schedule(ids,"checked fixture"),bursts:[16,64]};
    const manifest = {version:1,schemaVersion:1,fixtureVersion:3,scope:"studio-reliable-round-trip",
        fixture:"a".repeat(64),execution,cases:ids.map(id=>({id,trials:8,samples:16,unit:"us"}))};
    const rows = execution.blocks.flatMap((block,round)=>block.map((id,index)=>({
        id, trial:round+1, fixture:manifest.fixture, engine:"0.749.0.7491426",
        session:"00000000-0000-0000-0000-000000000001",
        values:Array(16).fill(50000),
        context:{position:index+1,elapsed:round*3+index,frames:3,frameTotal:0.05,frameMax:0.02,memoryBefore:100,memoryAfter:200},
        bursts:[{messages:16,echoed:16,seconds:0.1,status:"measured"},
            {messages:64,echoed:60,seconds:3,status:"incomplete"}],
    })));
    const log = records => records.map(row=>"NETWORKER_TRANSPORT "+JSON.stringify(row)).join("\n");
    const {bursts} = summarizeSession(parse(log(rows),manifest));
    assert.equal(bursts[0].workloads[0].medianEchoesPerSecond,160);
    assert.ok(bursts[0].workloads[0].rates.length>0);
    assert.ok(bursts[0].workloads[0].rates.every(rate=>Number.isFinite(rate)&&rate>0));
    assert.equal(bursts[0].workloads[1].completed,0);
    assert.equal(bursts[0].workloads[1].medianEchoesPerSecond,null);
    rows[0].bursts[1].status = "measured";
    assert.throws(()=>parse(log(rows),manifest),/Invalid reliable burst/);
});

test("unreliable echo evidence keeps delivery and adapter availability distinct", () => {
    const {schedule} = require("./transport/schedule.cjs");
    const {parse} = require("./transport-results.cjs");
    const {summarizeSession} = require("./session-summary.cjs");
    const unreliable = ["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"];
    const ids = [...unreliable,"ThirdParty"];
    const execution = {...schedule(ids,"same fixture"),bursts:[16,64],unreliable};
    const manifest = {version:1,schemaVersion:1,fixtureVersion:4,scope:"studio-reliable-round-trip",
        fixture:"a".repeat(64),execution,cases:ids.map(id=>({id,trials:8,samples:16,unit:"us"}))};
    const rows = execution.blocks.flatMap((block,round)=>block.map((id,index)=>({
        id,trial:round+1,fixture:manifest.fixture,engine:"0.749.0.7491426",
        session:"00000000-0000-0000-0000-000000000001",values:Array(16).fill(50000),
        context:{position:index+1,elapsed:round*4+index,frames:3,frameTotal:0.05,frameMax:0.02,memoryBefore:100,
            memoryAfter:200,engineMemoryBefore:500,engineMemoryAfter:505,heartbeatSeconds:0.012},
        bursts:[16,64].map(messages=>({messages,echoed:messages,seconds:0.1,status:"measured"})),
        ...(unreliable.includes(id)?{unreliable:[
            {messages:16,echoed:8,seconds:1,status:"incomplete"},
            {messages:64,echoed:0,seconds:0,status:"adapter-unavailable"},
        ]}:{}),
    })));
    const log = records=>records.map(row=>"NETWORKER_TRANSPORT "+JSON.stringify(row)).join("\n");
    const summary=summarizeSession(parse(log(rows),manifest));
    assert.equal(summary.unreliable.find(row=>row.id==="ThirdParty").status,"unavailable");
    assert.equal(summary.unreliable[0].workloads[0].echoFraction,0.5);
    assert.equal(summary.unreliable[0].workloads[1].echoFraction,null);
    const bad=rows.find(row=>row.id==="ThirdParty");
    bad.unreliable=rows.find(row=>row.unreliable).unreliable;
    assert.throws(()=>parse(log(rows),manifest),/Unexpected unreliable case/);
});


test("Studio ZIP extraction uses Windows native tar even with MSYS2 on PATH", () => {
    const {archiveCommand} = require("./studio-launch.cjs");
    const root = String.raw`C:\Windows`;
    const zip = String.raw`C:\msys64\tmp\networker-studio\fixture.zip`;
    const directory = String.raw`C:\msys64\tmp\networker-studio`;
    const expected = [String.raw`C:\Windows\System32\tar.exe`, "-xf", zip, "-C", directory];
    assert.deepEqual(archiveCommand(zip, directory, "win32", {SystemRoot: root, PATH: String.raw`C:\msys64\usr\bin`}), expected);
    assert.deepEqual(archiveCommand(zip, directory, "win32", {WINDIR: root}), expected);
    assert.throws(() => archiveCommand(zip, directory, "win32", {}), /SystemRoot/);
    for (const platform of ["linux", "darwin"])
        assert.deepEqual(archiveCommand("/tmp/fixture.zip", "/tmp/fixture", platform, {}), ["unzip", "-q", "/tmp/fixture.zip", "-d", "/tmp/fixture"]);
});


test("Studio launcher uses native Windows temporary storage and explicit local-file fallback", () => {
    const {launchArgs, temporaryRoot} = require("./studio-launch.cjs");
    const local = String.raw`C:\Users\Reviewer\AppData\Local`;
    const native = String.raw`C:\Users\Reviewer\AppData\Local\Temp`;
    assert.equal(temporaryRoot("win32", {LOCALAPPDATA: local}, "/fallback", p => p === native), native);
    assert.equal(temporaryRoot("win32", {LOCALAPPDATA: local}, "/fallback", () => false), "/fallback");
    assert.equal(temporaryRoot("linux", {}, "/tmp", () => true), "/tmp");
    const target = {args: [], translate: p => p};
    const place = String.raw`C:\Users\Reviewer\Temp\Transport.rbxlx`;
    const script = String.raw`C:\Users\Reviewer\Temp\studio-playtest.luau`;
    const output = String.raw`C:\Users\Reviewer\Temp\studio-launch.log`;
    assert.deepEqual(launchArgs(target, place, script, output), ["--task", "RunScript", "--localPlaceFile", place, "--runScriptFile", script, "--outputFile", output]);
    assert.deepEqual(launchArgs(target, place, script, output, true), ["--task", "EditFile", "--localPlaceFile", place]);
    assert.deepEqual(launchArgs({args: ["exec"], translate: p => "Z:" + p}, "/place", "/script", "/output", true), ["exec", "--task", "EditFile", "--localPlaceFile", "Z:/place"]);
});

test("validates and reports methodology 5 through 7 transport evidence", () => {
    const {schedule} = require("./transport/schedule.cjs");
    const {parse} = require("./transport-results.cjs");
    const {summarizeSession} = require("./session-summary.cjs");
    const {makeModel, reportTables, summarize} = require("../../.github/components/quality/benchmark/studio-report.cjs");
    const settings = require("../../config/studio-benchmark.json");
    const unreliable = ["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"];
    const ids = [...unreliable,"Warp"];
    const execution = {...schedule(ids,"v5 evidence",2),profile:"pr",trials:2,bursts:settings.burstMessages,
        loadRates:settings.loadRates,loadSeconds:settings.loadSeconds,maxSendsPerFrame:settings.maxSendsPerFrame,
        quietSeconds:settings.quietSeconds,drainSeconds:settings.drainSeconds,unreliable};
    const manifest = {version:1,schemaVersion:1,fixtureVersion:5,scope:"studio-reliable-round-trip",
        fixture:"b".repeat(64),execution,cases:ids.map(id=>({id,trials:2,samples:16,unit:"us"}))};
    const bursts = () => execution.bursts.map(messages=>({messages,sent:messages,echoed:messages,
        seconds:0.05,submissionSeconds:0.001,duplicates:0,reordered:0,status:"measured"}));
    const loads = () => execution.loadRates.map(rate=>({rate,planned:rate*2,sent:rate,echoed:rate-1,
        inWindow:rate-12,activeSeconds:2.1,drainSeconds:1,submissionSeconds:0.002,duplicates:1,
        reordered:1,frames:125,maxFrameSeconds:0.03,status:"observed"}));
    const rows = execution.blocks.flatMap((block,round)=>block.map((id,index)=>({
        id,trial:round+1,fixture:manifest.fixture,session:"00000000-0000-0000-0000-000000000001",
        engine:"0.749.0.7491426",...(round===0&&id==="NetworkerCandidate"?{rttError:"echo timed out"}:{values:Array(16).fill(50000)}),
        context:{position:index+1,elapsed:round*10+index,frames:3,frameTotal:0.05,frameMax:0.02,
            memoryBefore:100,memoryAfter:200,heartbeatSeconds:0.01},
        ...(round===0?{setupSeconds:0.01}:{}),
        ...(round===0&&id==="RobloxRemoteEvent"?{initializationProbe:{before:Array(16).fill(49000),after:Array(16).fill(51000)}}:{}),
        bursts:bursts(),loads:loads(),...(unreliable.includes(id)?{unreliable:bursts(),unreliableLoads:loads(),mixedBursts:[{...bursts()[0],messages:4,sent:4,echoed:4},bursts()[0]]}:{}),
    })));
    const log = records => records.map(row=>"NETWORKER_TRANSPORT "+JSON.stringify(row)).join("\n");
    const result = parse(log(rows),manifest);
    const v6 = {...manifest,fixtureVersion:6};
    const extendedError = "echo timed out\0".padEnd(2000,"\0");
    const longRows = rows.map(row=>row.rttError ? {...row,rttError:extendedError} : row);
    assert.throws(()=>parse(log(longRows),manifest),/Malformed transport output/);
    const {result: collect} = require("./studio-log.cjs");
    const sessionId = rows[0].session;
    const frames = longRows.flatMap((row,index)=>frameRecord(JSON.stringify(row),sessionId,index+1));
    const output = [
        "NETWORKER_TRANSPORT_START "+v6.fixture+" "+sessionId,
        ...frames,
        "NETWORKER_TRANSPORT_COMPLETE "+sessionId,
    ].map(line=>"16:54:12.631  "+line+"  -  Client - TransportBenchmark:502").join("\r\n");
    const recovered = collect(output,v6);
    assert.equal(recovered,log(longRows)+"\n");
    const parsedV6 = parse(recovered,v6);
    assert.equal(parsedV6.fixtureVersion,6);
    assert.equal(parsedV6.cases.find(row=>row.id==="NetworkerCandidate").trials[0].rttError,extendedError);
    const oversizedRows = [{...rows[0],note:"🧪".repeat(8000)},...rows.slice(1)];
    assert.throws(()=>parse(log(oversizedRows),v6),/Malformed transport output/);
    const session = summarizeSession(result);
    const candidate = result.cases.find(row=>row.id==="NetworkerCandidate");
    assert.equal(candidate.trials[0].rttError,"echo timed out");
    assert.equal(candidate.trials[1].values.length,16);
    assert.equal(session.paired.length,1);
    assert.equal(session.unstable.incompleteControl,false);
    assert.equal(session.initializationProbe.beforeMs,49);
    assert.equal(session.loads.find(row=>row.id==="Warp").unreliable,null);
    const receipt = {...result,cases:result.cases.map(row=>({...row,status:row===candidate?"failed":"measured"}))};
    const model = makeModel(receipt,session);
    assert.match(summarize(model),/Preliminary PR methodology 5, 1 paired/);
    assert.match(reportTables(model).competitors,/Sustained load sweep/);
    assert.match(reportTables(model).self,/Native RTT before and after endpoint setup/);
    assert.match(reportTables(model).self,/Mixed reliable payload bursts/);
    assert.doesNotMatch(reportTables(model).headline,/paced/);
    const {accept} = require("../../.github/components/quality/benchmark/studio-submission.cjs");
    const {createHash} = require("node:crypto");
    assert.match(summarize(makeModel({...receipt,fixtureVersion:6},summarizeSession(parsedV6))),
        /Preliminary PR methodology 6, 1 paired/);
    for (const [fixture,raw,error] of [[manifest,log(rows),"echo timed out"],[v6,recovered,extendedError]]) {
        accept({auth:{repository:"Kooraseru-Hub/Networker",pr:56}, artifact:{}, parse,
            manifestBytes:Buffer.from(JSON.stringify(fixture)),placeBytes:Buffer.from("fixture"),
            rawBytes:Buffer.from(raw),hash:bytes=>createHash("sha256").update(bytes).digest("hex"),
            validateSubmission:({parse,context,rawBytes})=>{
                assert.equal(context.fixtureVersion,fixture.fixtureVersion);
                const adapted = parse(rawBytes.toString("utf8"),fixture).cases.find(row=>row.id==="NetworkerCandidate");
                assert.deepEqual(adapted.trials,[{trial:1,error}]);
                return {accepted:true};
            },
        });
    }
    const v7 = {...manifest,fixtureVersion:7,execution:{...execution,profile:"source",
        loadRates:settings.sourceLoadRates,loadSeconds:settings.sourceLoadSeconds,mixedLoadRate:settings.mixedLoadRate}};
    const runtime = {
        firstEchoSeconds:0.008,lastEchoSeconds:3.99,frameTotalSeconds:4,heapStartKiB:100,
        heapPeakKiB:150,heapAfterDrainKiB:115,probeSent:2,probeSamples:[33000,50000],
        traffic:{beforeSendKBps:0.25,beforeReceiveKBps:0.25,samples:4,sendKBpsTotal:40,receiveKBpsTotal:64},
    };
    const timedBursts = records => records.map(row=>({...row,firstEchoSeconds:0.01,lastEchoSeconds:0.05,drainSeconds:0.5}));
    const paced = rates => rates.map(rate=>({...loads()[0],...runtime,rate,planned:rate*4,sent:rate*4,
        inWindow:rate*4,echoed:rate*4,activeSeconds:4,duplicates:0,reordered:0}));
    const v7Rows = rows.map(row=>({...row,bursts:timedBursts(row.bursts),
        loads:paced(v7.execution.loadRates),recoveryLoad:paced(v7.execution.loadRates.slice(0,1))[0],...(row.unreliable ? {
            unreliable:timedBursts(row.unreliable),mixedBursts:timedBursts(row.mixedBursts),
            unreliableLoads:paced(v7.execution.loadRates),mixedLoads:paced([settings.mixedLoadRate]),
            downstream:{status:"observed",planned:1920,sent:1920,received:1920,duplicates:0,reordered:0,
                seconds:4,callSeconds:0.01,maxServerFrameSeconds:0.03,maxClientFrameSeconds:0.03,drainSeconds:0.5},
        } : {})}));
    const adaptive = {...v7,execution:{...v7.execution,refinements:3}};
    const adaptiveRows = v7Rows.map(row=>({...row,refinements:[]}));
    const first = adaptiveRows[0];
    first.loads[3] = {...first.loads[3],maxFrameSeconds:0.06};
    first.refinements = paced([1440,1680]);
    first.refinements[1].maxFrameSeconds = 0.06;
    assert.equal(parse(log(adaptiveRows),adaptive).cases.flatMap(row=>row.trials)
        .find(row=>row.refinements?.length)?.refinements[1].rate,1680);
    first.refinements[1].rate = 1700;
    assert.throws(()=>parse(log(adaptiveRows),adaptive),/Invalid sustained/);
    const expanded = {...v7,execution:{...v7.execution,mixed:[...execution.unreliable,"Warp"]}};
    const nativeRow = v7Rows.find(row=>row.id==="RobloxRemoteEvent");
    const expandedRows = v7Rows.map(row=>row.id==="Warp" ? {
        ...row,mixedLoads:nativeRow.mixedLoads,mixedBursts:nativeRow.mixedBursts,downstream:nativeRow.downstream,
    } : row);
    const warp = parse(log(expandedRows),expanded).cases.find(row=>row.id==="Warp");
    assert.ok(warp.trials.every(row=>row.mixedLoads?.length===1 && row.unreliableLoads===undefined));
    assert.throws(()=>parse(log(expandedRows),v7),/Unexpected/);
    const parsedV7 = parse(log(v7Rows),v7);
    const extended = summarizeSession(parsedV7);
    assert.equal(extended.loads[0].capacity.lastPassingRate,1920);
    assert.equal(extended.loads.find(row=>row.id==="Warp").downstream.length,0);
    const nextSession = "00000000-0000-0000-0000-000000000002";
    const second = parse(log(v7Rows.map(row=>({...row,session:nextSession}))),v7);
    const {compareSessions} = require("./session-summary.cjs");
    assert.deepEqual(compareSessions([parsedV7,second]).direction,{faster:0,tied:0,slower:0,incomplete:2});
    assert.throws(()=>compareSessions([parsedV7,parsedV7]),/distinct/);
    const extendedModel = makeModel({...receipt,fixtureVersion:7},extended);
    assert.equal(extendedModel.source.stats.n,32);
    assert.equal(extendedModel.source.stats.p95,50);
    assert.equal(extendedModel.source.stats.p99,null);
    assert.equal(extendedModel.candidate.stats.p95,null);
    const extendedReport = reportTables(extendedModel);
    assert.match(extendedReport.self,/One-way server-to-client mixed payload delivery/);
    assert.match(extendedReport.competitors,/Qualified reliable echo rates/);
    const invalid = structuredClone(v7Rows);
    invalid[0].loads[0].probeSent = 1;
    assert.throws(()=>parse(log(invalid),v7),/Invalid sustained transport observations/);
    const badDownstream = structuredClone(v7Rows);
    const downstream = badDownstream.find(row=>row.downstream).downstream;
    downstream.received = downstream.sent + 1;
    assert.throws(()=>parse(log(badDownstream),v7),/Invalid downstream observations/);
    assert.throws(()=>parse(log(rows.slice(0,-1)),manifest),/Incomplete transport/);
    assert.throws(()=>parse(log(rows),{...manifest,fixtureVersion:4}),/Invalid transport fixture/);
    rows[0].loads[0].inWindow = rows[0].loads[0].sent+1;
    assert.throws(()=>parse(log(rows),manifest),/Invalid sustained/);
});


function frameRecord(raw, session, sequence) {
    const bytes=Buffer.from(raw);
    let a=1,b=0;
    for (const byte of bytes) {a=(a+byte)%65521;b=(b+a)%65521;}
    const checksum=b.toString(16).padStart(4,"0")+a.toString(16).padStart(4,"0");
    const total=Math.ceil(bytes.length/320);
    return Array.from({length:total},(_,i)=>
        "NETWORKER_TRANSPORT_CHUNK "+session+" "+sequence+" "+(i+1)+"/"+total+" "+bytes.length+" "+checksum+" "+bytes.subarray(i*320,(i+1)*320).toString("hex")+" END");
}

test("bounded Studio evidence frames reassemble losslessly from disk or Output", () => {
    const {result}=require("./studio-log.cjs");
    const fixture="c".repeat(64), session="11111111-2222-3333-4444-555555555555";
    const manifest={version:1,schemaVersion:1,fixtureVersion:1,scope:"studio-reliable-round-trip",
        fixture,cases:[{id:"Warp",trials:8,samples:32,unit:"us"}]};
    const raw=JSON.stringify({fixture,session,id:"Warp",trial:1,engine:"0.750.0.7502041",
        error:"故障🧪 \"quoted\" \n".repeat(100)});
    const chunks = frameRecord(raw,session,1);
    const start="NETWORKER_TRANSPORT_START "+fixture+" "+session;
    const finish="NETWORKER_TRANSPORT_COMPLETE "+session;
    const prefix="2026-12-10T21:54:12.915Z,33.915005,54a0,6,Info [FLog::CreatorOutput] ";
    assert.ok(chunks.every(line=>Buffer.byteLength(prefix+line)<1022));
    const disk=rows=>[start,...rows,finish].map(line=>prefix+line).join("\n");
    const output=[start,...chunks,finish].map(line=>"16:54:12.631  "+line+"  -  Client - TransportBenchmark:502").join("\r\n");
    assert.equal(result(disk(chunks),manifest),"NETWORKER_TRANSPORT "+raw+"\n");
    assert.equal(result(output,manifest),"NETWORKER_TRANSPORT "+raw+"\n");
    assert.equal(result([start,...chunks].join("\n"),manifest),null);
    assert.throws(()=>result(disk(chunks.slice(0,-1)),manifest),/Incomplete transport evidence record/);
    assert.throws(()=>result(disk([chunks[0],chunks[0],...chunks.slice(1)]),manifest),/duplicate/);
    assert.throws(()=>result(disk(chunks.slice(1)),manifest),/Missing first/);
    assert.throws(()=>result(disk([chunks[0].slice(0,-4),...chunks.slice(1)]),manifest),/truncated/);
    const damaged=chunks.map((line,i)=>i===0?line.replace(/([0-9a-f]) END$/,(_,n)=>(n==="0"?"1":"0")+" END"):line);
    assert.throws(()=>result(disk(damaged),manifest),/checksum mismatch/);
});

test("live collection reports a new invalid completed session without timing out", async () => {
    const {main}=require("./studio-log.cjs");
    const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"networker-log-test-"));
    const fixture="d".repeat(64),session="11111111-2222-3333-4444-555555555555";
    const manifest={pr:56,version:1,schemaVersion:1,fixtureVersion:1,scope:"studio-reliable-round-trip",
        fixture,cases:[{id:"Warp",trials:8,samples:32,unit:"us"}]};
    const manifestPath=path.join(dir,"Transport.rbxlx.json");
    fs.writeFileSync(manifestPath,JSON.stringify(manifest));
    try {
        await assert.rejects(main([manifestPath,dir,"--live","--timeout-seconds","10"],()=>{
            fs.writeFileSync(path.join(dir,"client.log"),"NETWORKER_TRANSPORT_START "+fixture+" "+session+
                "\nNETWORKER_TRANSPORT {\"id\":\"Warp\"\nNETWORKER_TRANSPORT_COMPLETE "+session+"\n");
        }),/Completed Studio session failed validation:.*Truncated transport evidence row/);
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test("interrupted Studio collection reports progress and preserves the input log", async () => {
    const {main} = require("./studio-log.cjs");
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(),"networker-interrupted-"));
    const fixture = "e".repeat(64), session = "11111111-2222-3333-4444-555555555555";
    const file = path.join(dir,"client.log"), manifest = path.join(dir,"Transport.rbxlx.json");
    const raw = JSON.stringify({fixture,session,id:"Warp",trial:1,engine:"0.750.0.7502041",
        error:"partial".repeat(100)});
    const log = "NETWORKER_TRANSPORT_START "+fixture+" "+session+"\n"+frameRecord(raw,session,1)[0]+"\n";
    fs.writeFileSync(manifest,JSON.stringify({pr:56,fixture}));
    fs.writeFileSync(file,log);
    try {
        await assert.rejects(main([manifest,file,"--live"],()=>()=>Error("Studio exited")),
            /Studio exited.*Incomplete Studio evidence:.*0 complete records, 1 chunks/);
        assert.equal(fs.readFileSync(file,"utf8"),log);
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test("fanout evidence binds all five modes to the same four-client session", () => {
    const {parse} = require("./fanout-results.cjs");
    const fixture = "f".repeat(64), session = "11111111-2222-3333-4444-555555555555";
    const rows = ["broadcast","personalized","concurrent","many-endpoints","request"].flatMap((workload,i)=>
        ["RobloxRemoteEvent","NetworkerBase","NetworkerCandidate"].map((library,j)=>({
            workload,library,block:3*i+j+1,fixture,session,engine:"0.750.0.1",clients:4,plannedPerClient:i===4?16:480,
            received:i===4?[16,16,16,16]:[480,470,480,480],duplicates:[0,1,0,0],serverCalls:[480,1920,0,480,0][i],
            ...(i===4?{requestSeconds:[0.5,0.5,0.5,0.5]}:{}),
            ...([0,1,3].includes(i)?{submissionSeconds:0.08}:{}),
            offerSeconds:2,serverMaxFrameSeconds:0.02,
        })));
    const log = input => [...input.map(row=>"NETWORKER_FANOUT "+JSON.stringify(row)),
        "NETWORKER_FANOUT_COMPLETE "+session].join("\n");
    assert.deepEqual(parse(log(rows),{fixture}).rows,rows);
    assert.throws(()=>parse(log(rows.slice(0,8)),{fixture}),/Incomplete/);
    assert.throws(()=>parse(log([{...rows[0],received:[481,480,480,480]},...rows.slice(1)]),{fixture}),/Invalid/);
});


test("profiles recognized Networker encode, decode and dispatch without editing source modules", () => {
    const {instrumentOwned} = require("./transport.cjs");
    const file = "Internal/Event.luau";
    const original = fs.readFileSync(path.resolve("source/Networker",file),"utf8");
    const modules = new Map([[file,original]]);
    const profiled = instrumentOwned(modules,"NetworkerBase");
    assert.equal(modules.get(file),original);
    const code = profiled.get(file);
    for (const phase of ["encode","decode","dispatch"]) assert.ok(code.includes('debug.profilebegin("NetworkerBase '+phase+'")'));
    assert.equal((code.match(/debug.profileend\(\)/g)??[]).length,3);
    const incompatible = new Map([[file,"return {}"]]);
    assert.equal(instrumentOwned(incompatible,"NetworkerBase"),incompatible);
});


test("diagnostic flush instrumentation is exact, balanced and non-mutating", () => {
    const {instrumentProvider,wrapConnection} = require("./transport-profile.cjs");
    const file = "process/client.luau";
    const code = "--!strict\nlocal function start()\n\tRunService.Heartbeat:Connect(function()\n\t\tflush()\n\tend)\nend\n";
    const sources = new Map([[file,code]]);
    const profiled = instrumentProvider(sources,"ByteNet");
    assert.equal(sources.get(file),code);
    assert.equal(profiled.applied.length,1);
    assert.equal(profiled.missing.length,1);
    assert.match(profiled.sources.get(file),/^--!strict\nlocal function __benchmarkFlush/);
    assert.match(profiled.sources.get(file),/Heartbeat:Connect\(__benchmarkFlush\(function\(\)/);
    assert.match(profiled.sources.get(file),/\tend\)\)/);
    assert.match(profiled.sources.get(file),/debug.setmemorycategory\(category\)/);
    assert.equal(wrapConnection("RunService.Heartbeat:Connect(StepReplication)","RunService.Heartbeat:Connect(StepReplication)"),
        "RunService.Heartbeat:Connect(__benchmarkFlush(StepReplication))");
    assert.equal(wrapConnection("changed","RunService.Heartbeat:Connect(StepReplication)"),null);
});
