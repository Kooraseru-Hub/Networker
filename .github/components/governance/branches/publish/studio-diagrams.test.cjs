"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {attempts, lookup} = require("./studio-diagrams.cjs");

test("publication selects only the pull request merged at the accepted revision", () => {
    const repository = "Kooraseru-Hub/Networker";
    const revision = "a".repeat(40), head = "b".repeat(40);
    const pull = {number:29, merged_at:"2026-12-07T00:00:00Z", merge_commit_sha:revision,
        base:{ref:"source",repo:{full_name:repository}}, head:{sha:head,repo:{full_name:repository}}};
    assert.equal(lookup([pull],repository,"source",revision),pull);
    assert.equal(lookup([{...pull,merged_at:null}],repository,"source",revision),undefined);
    assert.equal(lookup([pull],repository,"source","c".repeat(40)),undefined);
});

test("Studio storage reads only bounded evidence from the exact pair and orders attempts", () => {
    const prefix = "benchmarks/studio/pr/29/" + "a".repeat(40) + "/" + "b".repeat(40);
    const digest = "c".repeat(64);
    const make = (id, root = prefix) => ({key:`${root}/${id}/${digest}/studio-evidence.json`,bytes:4000});
    assert.deepEqual(attempts([make("5-1"), make("12-2"), make("12-1"), make("14-1","other"),
        {...make("13-1"),bytes:2*1024*1024}],prefix).map(entry=>[entry.run,entry.attempt]),[[12,2],[12,1],[5,1]]);
});
