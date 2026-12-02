"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("./results.cjs");

function fixture() {
    const lines = Array.from({ length: 20 }, (_, i) => "NETWORKER_VECTOR " + (i + 1) + " 10000 0.001000000 0.002000000");
    lines.push("NETWORKER_MATRIX COMPLETE");
    for (const workload of ["repetitive", "mixed"]) for (const count of [256, 2048, 8192]) for (let trial = 1; trial <= 8; trial++)
        for (const mode of ["dynamic", "explicit"]) lines.push(["NETWORKER_SERIALIZATION", workload, count, trial, mode, "0.001000000", "0.002000000", count * (mode === "explicit" ? 21 : 50)].join(" "));
    lines.push("NETWORKER_SERIALIZATION COMPLETE");
    return lines;
}
test("all paired trials must be present exactly once and decoded bytes must match the explicit schema", () => {
    const lines = fixture();
    assert.equal(parse(lines).serialization.length, 96);
    assert.equal(parse(lines).vectors.length, 20);
    assert.throws(() => parse(lines.slice(1)), /Incomplete/);
    assert.throws(() => parse([...lines, lines[0]]), /Duplicate/);
    assert.throws(() => parse(lines.map(line => line.includes(" explicit ") ? line.replace(/\d+$/, "1") : line)), /Unexpected/);
    assert.throws(() => parse([...lines, "NETWORKER_SERIALIZATION garbage"]), /Malformed/);
});

test("unavailable native vectors are N/A, never timings of the fallback", () => {
    const lines = fixture();
    const unavailable = ["NETWORKER_VECTOR UNAVAILABLE", ...lines.slice(20)];
    assert.equal(parse(unavailable).vectorStatus, "unavailable");
    assert.deepEqual(parse(unavailable).vectors, []);
    assert.equal(parse(lines).vectorStatus, "measured");
    assert.throws(() => parse([...lines, "NETWORKER_VECTOR UNAVAILABLE"]), /Incomplete/);
    assert.throws(() => parse(lines.slice(20)), /Incomplete/);
});
