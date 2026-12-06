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

test("builds a transport place with distinct client and server entry points", () => {
    const os = require("node:os");
    const {transport} = require("./transport.cjs");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-test-"));
    try {
        const output = path.join(dir, "Transport.rbxlx");
        const names = [];
        transport(output, spec => {
            names.push(spec.name);
            return {sources:new Map([["init.luau","return {}"]]), license:"fixture notice",
                dependencies:[{name:"Dependency",sources:new Map([["init.luau","return {}"]]),license:"dependency notice"}]};
        });
        const xml = fs.readFileSync(output, "utf8");
        assert.deepEqual(names.sort(), ["Comm","Red","Remo","RoExpress"]);
        assert.match(JSON.parse(fs.readFileSync(output + ".json", "utf8")).fixture, /^[a-f0-9]{64}$/);
        assert.match(xml, /class="ServerScriptService"[\s\S]*class="Script"[\s\S]*\.server\(\)/);
        assert.match(xml, /class="StarterPlayerScripts"[\s\S]*class="LocalScript"[\s\S]*\.client\(\)/);
        assert.match(xml, /RedFixture/);
        assert.match(xml, /RemoFixture/);
        assert.match(xml, /CommFixture/);
        assert.match(xml, /dependency notice/);
    } finally {
        fs.rmSync(dir,{recursive:true,force:true});
    }
});

test("transport results retain completed libraries beside failures and reject mixed sessions", () => {
    const {parse} = require("./transport-results.cjs");
    const manifest = {version:1, fixture:"a".repeat(64), revision:"b".repeat(40), libraries:["Networker","Red","Remo"]};
    const meta = {fixture:manifest.fixture, session:"00000000-0000-0000-0000-000000000001", engine:"0.749"};
    const rows = Array.from({length:8}, (_, i) => ({...meta, library:"Networker", trial:i + 1, samples:32, roundTripUs:100 + i}));
    rows.push({...meta,library:"Red",trial:1,error:"echo timed out"});
    const log = values => values.map(row => "NETWORKER_TRANSPORT " + JSON.stringify(row) + "  -  Client - Driver:1").join("\n");
    assert.deepEqual(parse(log(rows), manifest).libraries.map(row => [row.name,row.status]),
        [["Networker","measured"],["Red","failed"],["Remo","incomplete"]]);
    assert.throws(() => parse(log([...rows,{...meta,library:"Remo",trial:1,error:"bad",engine:"0.750"}]),manifest), /mixes playtests/);
    assert.throws(() => parse(log([{...rows[0],fixture:"c".repeat(64)}]),manifest), /does not match/);
});
