"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { configuration, trusted } = require("../../dependencies/packages/checks/testSuites/benchmark.cjs");

const suites = [{ name: "independent", benchmarks: [{ id: "cloud", optIn: true }, { id: "local" }] }];
const config = { version: 1, suite: "independent", case: "cloud", destination: { universeId: "123", placeId: "456" } };

test("cloud execution selects a configured opt-in suite with decimal destination IDs", () => {
    assert.equal(configuration(config, suites), config);
    assert.throws(() => configuration({ ...config, case: "local" }, suites));
    assert.throws(() => configuration({ ...config, destination: { universeId: 123, placeId: "456" } }, suites));
    assert.throws(() => configuration({ ...config, suite: "missing" }, suites));
});

test("credential-bearing execution requires accepted-source push or confirmed default-branch dispatch", () => {
    const env = { GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch", CI_DEFAULT_BRANCH: "source",
        GITHUB_REF: "refs/heads/source", GITHUB_SHA: "a".repeat(40), ROBLOX_TEST_CONFIRM: "private-dedicated", ROBLOX_TEST_API_KEY: "test" };
    assert.equal(trusted(env), true);
    assert.equal(trusted({ ...env, GITHUB_EVENT_NAME: "push" }), true);
    for (const patch of [{ ACT: "true" }, { GITHUB_REF: "refs/heads/feature" }, { GITHUB_EVENT_NAME: "pull_request" },
        { ROBLOX_TEST_CONFIRM: "" }, { ROBLOX_TEST_API_KEY: "" }, { CI_DEFAULT_BRANCH: "" }]) assert.equal(trusted({ ...env, ...patch }), false);
});

const { inputs, trusted: cacheTrusted, save, load } = require("../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"), {createHash} = require("node:crypto");
const cacheConfig = { ...config, methodology:1, paths:["source","tests/independent",".github/workflows/benchmark.yml",".vscode/config/luau"], outputs:["measurement.json","results.json"] };
test("cache identity includes methodology, destination and actual benchmark inputs", () => {
    const identify = (spec, changed=false) => inputs("a".repeat(40),spec,{resolve:p=>changed && p==="tests/independent"?"b".repeat(40):"c".repeat(40)});
    const original = identify(cacheConfig);
    assert.equal(original.key,identify(cacheConfig).key);
    assert.notEqual(original.key,identify(cacheConfig,true).key);
    assert.notEqual(original.key,identify({...cacheConfig,methodology:2}).key);
    assert.notEqual(original.key,identify({...cacheConfig,destination:{universeId:"123",placeId:"999"}}).key);
    assert.throws(()=>identify({...cacheConfig,outputs:["../bad","measurement.json"]}));
    assert.equal(cacheTrusted({GITHUB_ACTIONS:"true",GITHUB_EVENT_NAME:"pull_request",GITHUB_REF:"refs/heads/source",STORAGE_DEFAULT_BRANCH:"source",GITHUB_SHA:"a".repeat(40)}),false);
});
test("cache round trip retains only declared measurement files and rejects corruption",async()=>{
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),"benchmark-test-"));
    try {
        const current=inputs("a".repeat(40),cacheConfig,{resolve:()=>"c".repeat(40)});
        const identify=()=>current;
        const source=path.join(directory,"source"),dest=path.join(directory,"dest");
        await fs.mkdir(source);
        await fs.writeFile(path.join(source,"measurement.json"),JSON.stringify({commit:"a".repeat(40),runtime:"Roblox Open Cloud",version:"1",started:"2026-01-01T00:00:00Z",benchmarkUniverseId:"123",benchmarkPlaceId:"456"}));
        await fs.writeFile(path.join(source,"results.json"),"{}");
        await fs.writeFile(path.join(source,"third-party.luau"),"return true");
        let bytes,key;
        const store={list:async()=>bytes?[{key,bytes:bytes.length}]:[],put:async(prefix,file)=>{
            bytes=await fs.readFile(file);key=prefix+"/"+createHash("sha256").update(bytes).digest("hex")+"/measurement.json";return {key};
        },get:async(_,file)=>fs.writeFile(file,bytes)};
        assert.equal(await load(store,current,dest,identify),false);
        await save(store,current,source,identify);
        assert.equal(await load(store,current,dest,identify),true);
        assert.deepEqual((await fs.readdir(dest)).sort(),current.outputs);
        await assert.rejects(save(store,current,source,identify),/already exists/);
        bytes=Buffer.from("corrupt");
        await assert.rejects(load(store,current,path.join(directory,"bad"),identify),/Invalid benchmark bundle/);
    } finally { await fs.rm(directory,{recursive:true,force:true}); }
});

test("source attempts have independent archive keys and aggregate equally per compatible run", () => {
    const { attemptPrefix } = require("../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
    const { aggregate } = require("../../.github/components/quality/benchmark/source-aggregate.cjs");
    const commit = "a".repeat(40);
    assert.notEqual(attemptPrefix(commit, "100-1"), attemptPrefix(commit, "100-2"));
    assert.throws(() => attemptPrefix(commit, "../100-2"), /Invalid source benchmark attempt/);
    const sample = (id, scale) => {
        const serialization = [];
        for (const workload of ["mixed", "repetitive"])
            for (const mode of ["dynamic", "explicit"])
                for (const count of [256, 2048, 8192])
                    for (let i = 1; i <= 8; i++)
                        serialization.push({workload, mode, count, encodeSeconds: count * scale * i / 1e9,
                            decodeSeconds: count * scale * i * 2 / 1e9});
        return {id, measurement: {commit, engine:"0.749.0.1"}, matrix:{serialization}};
    };
    const first = sample("100-1", 1);
    const second = sample("100-2", 3);
    const combined = aggregate([first,second], commit);
    const result = combined.groups["mixed-explicit"]["encode.256.ns_per_record"];
    assert.deepEqual(result, {values:[4.5,13.5],mean:9,median:9,min:4.5,max:13.5});
    assert.throws(() => aggregate([first,first], commit), /distinct/);
    assert.throws(() => aggregate([first,sample("100-3", 2)], "b".repeat(40)), /exact revision/);
    second.measurement.engine = "0.750.0.1";
    assert.throws(() => aggregate([first,second], commit), /one Roblox engine/);
});
