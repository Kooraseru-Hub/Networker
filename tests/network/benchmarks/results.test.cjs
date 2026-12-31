"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse } = require("./results.cjs");

function fixture() {
    const lines = Array.from({ length: 20 }, (_, i) => "NETWORKER_VECTOR " + (i + 1) + " 10000 0.001000000 0.002000000");
    lines.push("NETWORKER_MATRIX COMPLETE");
    for (const workload of ["repetitive", "mixed"]) for (const count of [256, 2048, 8192]) for (let trial = 1; trial <= 8; trial++)
        for (const mode of ["dynamic", "explicit"]) lines.push(["NETWORKER_SERIALIZATION", workload, count, trial, mode, "0.001000000", "0.002000000", count * (mode === "explicit" ? 21 : 50)].join(" "));
    lines.push("NETWORKER_NATIVE UNAVAILABLE");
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

function nativeFixture() {
    const lines = fixture().filter(line => line !== "NETWORKER_NATIVE UNAVAILABLE");
    lines.push("NETWORKER_NATIVE MEASURED");
    for (const workload of ["repetitive", "mixed"]) for (const count of [256, 2048, 8192]) for (let trial = 1; trial <= 8; trial++)
        lines.push(["NETWORKER_SERIALIZATION", workload, count, trial, "native", "0.001000000", "0.002000000", count * 64].join(" "));
    for (const name of ["scalar-f64", "nested-array", "nested-dictionary", "datatypes", "buffer", "shared-table"])
        lines.push("NETWORKER_NATIVE_COMPAT " + name + " preserved");
    for (const name of ["mixed-keys", "sparse-keys", "numeric-keys"])
        lines.push("NETWORKER_NATIVE_COMPAT " + name + " changed");
    for (const name of ["empty-buffer", "truncated-buffer", "cyclic-table", "instance", "depth-limit", "size-limit", "entry-limit"])
        lines.push("NETWORKER_NATIVE_COMPAT " + name + " rejected");
    return lines;
}

test("native matrix is separate from baseline rows and requires complete evidence", () => {
    const lines = nativeFixture();
    const result = parse(lines);
    assert.equal(result.nativeStatus, "measured");
    assert.equal(result.serialization.length, 96);
    assert.equal(result.nativeSerialization.length, 48);
    assert.equal(result.nativeCompatibility["mixed-keys"], "changed");
    assert.equal(result.nativeCompatibility["depth-limit"], "rejected");
    assert.throws(() => parse(lines.slice(0, -1)), /Incomplete native/);
    assert.throws(() => parse([...lines, lines.at(-1)]), /Duplicate/);
    assert.throws(() => parse(lines.filter(line => !line.includes(" native " ) || !line.includes("mixed 8192 8"))), /Incomplete native/);
    assert.throws(() => parse([...lines, "NETWORKER_NATIVE UNAVAILABLE"]), /Duplicate/);
    assert.throws(() => parse(lines.map(line => line.replace("mixed-keys changed", "mixed-keys accepted"))), /Unexpected native/);
});

test("unavailable native service is explicit and cannot contain measured rows", () => {
    const lines = fixture();
    const result = parse(lines);
    assert.equal(result.nativeStatus, "unavailable");
    assert.deepEqual(result.nativeSerialization, []);
    assert.deepEqual(result.nativeCompatibility, {});
    assert.throws(() => parse(lines.filter(line => line !== "NETWORKER_NATIVE UNAVAILABLE")), /Incomplete native/);
    assert.throws(() => parse([...lines, "NETWORKER_SERIALIZATION mixed 256 1 native 0.001000000 0.002000000 1024"]), /Incomplete native/);
});
