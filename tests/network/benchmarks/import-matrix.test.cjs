"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, script } = require("./import-matrix.cjs");
test("import timings require cold, all warm counts and completion; failures are not zeroes", () => {
    const nonce = "a".repeat(32), prefix = "IMPORT_" + nonce + " ";
    const rows = ["COLD 0.001", ...[1,16,256,4096].map(n => "WARM " + n + " 0.002"), "COMPLETE"].map(x => prefix + x);
    assert.equal(parse(rows, nonce).warm.length, 4);
    assert.deepEqual(parse([prefix + "FAILED"], nonce), {status:"require-failed"});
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
    assert.match(script("Remo", nonce), /warn\("Import failed: " \.\. tostring\(value\)\)/);
});
