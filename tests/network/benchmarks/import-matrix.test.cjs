"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, script } = require("./import-matrix.cjs");
test("import timings require cold, all warm counts and completion; failures are not zeroes", () => {
    const nonce = "a".repeat(32), prefix = "IMPORT_" + nonce + " ";
    const rows = ["COLD 0.001", ...[1,16,256,4096].map(n => "WARM " + n + " 0.002"), "COMPLETE"].map(x => prefix + x);
    assert.equal(parse(rows, nonce).warm.length, 4);
    assert.deepEqual(parse([prefix + "FAILED"], nonce), {status:"require-failed"});
    assert.deepEqual(parse([prefix + "FAILED missing fixture"], nonce), {status:"require-failed",detail:"missing fixture"});
    assert.throws(() => parse(rows.slice(1), nonce));
    assert.throws(() => parse([...rows, rows[0]], nonce));
    assert.throws(() => script("bad name", nonce));
    assert.match(script("Remo", nonce), /Instance.new\("Configuration"\)[\s\S]*local started/);
    assert.match(script("RoExpress", nonce, true), /RoExpressRemote[\s\S]*RoExpressUnreliable[\s\S]*local started/);
    assert.doesNotMatch(script("Networker", nonce), /Instance.new/);
});

test("source fixtures resolve dependency-scoped packages without changing PR fixtures", () => {
    const nonce = "a".repeat(32);
    assert.match(script("Red", nonce), /local parent = game:GetService\("ReplicatedStorage"\)/);
    assert.match(script("Red", nonce), /parent:FindFirstChild\("RedFixture"\) or parent/);
    assert.match(script("Red", nonce, true), /local parent = root/);
    assert.match(script("Remo", nonce), /print\("IMPORT_[a-f0-9]{32} FAILED " \.\. detail\)/);
});

test("source measurement retries an engine mismatch and rejects mismatched data", async () => {
    const { measureOnEngine } = require("./cloud.cjs");
    const valid = ["BENCHMARK_ENGINE 0.749", "NETWORKER_MEASURED"];
    const other = ["BENCHMARK_ENGINE 0.750", "NETWORKER_DISCARDED"];
    const logs = [other, valid];
    assert.deepEqual(await measureOnEngine(() => logs.shift(), "0.749", "serialization matrix"), valid);
    let attempts = 0;
    await assert.rejects(measureOnEngine(() => { attempts++; return other; }, "0.749", "codec comparison Warp"), /expected engine 0\.749/);
    assert.equal(attempts, 3);
    await assert.rejects(measureOnEngine(() => [], "0.749", "serialization matrix"), /Missing or invalid competitor Roblox engine/);
});

test("unchanged imports reuse four trials while a changed competitor runs automatically", async () => {
    const { measure, fingerprint } = require("./import-matrix.cjs");
    const inputs = {engine:"0.749", methodology:2, fixture:"fixture", target:"test place"};
    const key = spec => fingerprint({...inputs, spec});
    const library = {name:"Red",status:"prepared",revision:"a",dependencies:[{name:"Signal",revision:"b"}]};
    const keys = {Networker:key({revision:"source"}), Red:key(library)};
    const origin = {commit:"a".repeat(40), attempt:"100-1"};
    const calls = [];
    const run = (script, name, trial) => {
        calls.push([name, trial]);
        const prefix = /IMPORT_[a-f0-9]{32} /.exec(script)[0];
        return ["COLD 0.001", ...[1,16,256,4096].map(n => "WARM " + n + " 0.002"), "COMPLETE"].map(x => prefix + x);
    };
    const first = await measure(run, [library], {keys, origin});
    assert.equal(calls.length, 8);
    calls.length = 0;
    const cached = await measure(run, [library], {keys, previous:first.cache, origin});
    assert.equal(calls.length, 0);
    assert(cached.rows.every(row => row.reusedFrom.attempt === origin.attempt));
    const changed = {...library, dependencies:[{name:"Signal",revision:"c"}]};
    const result = await measure(run, [changed], {keys:{...keys,Red:key(changed)}, previous:first.cache, origin});
    assert.deepEqual(calls, [["Red",1],["Red",2],["Red",3],["Red",4]]);
    assert(result.rows.filter(row => row.name === "Networker").every(row => row.reusedFrom));
    assert.notEqual(key(library), fingerprint({...inputs,engine:"0.750",spec:library}));
});
