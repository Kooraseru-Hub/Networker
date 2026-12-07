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

test("aggregate one record per session for the same fixture and engine", () => {
    const {combine} = require("./studio-diagrams.cjs");
    const item = (session, fixture, engine, sample, complete = true) => ({
        receipt:{session,fixture,engine,complete}, entry:{run:1,attempt:1,digest:"f".repeat(64)},
        spec:{series:[{name:"Candidate",samples:[sample]},{name:"Source",samples:[40]}]},
    });
    const report = combine([
        item("a","identical","0.800.0.0",41),
        item("a","identical","0.800.0.0",41),
        item("b","identical","0.800.0.0",42),
        item("c","changed","0.800.0.0",32),
        item("d","identical","0.801.0.0",31),
        item("e","identical","0.800.0.0",21,false),
    ]);
    assert.equal(report.cohortSize,2);
    assert.deepEqual(report.included.map(row=>row.session),["a","b"]);
    assert.deepEqual(report.spec.series.map(row=>row.samples),[[41,42],[40,40]]);
});

test("uncertainty uses distinct session effects rather than observations within one session", () => {
    const {summarizeEffects} = require("./studio-diagrams.cjs");
    const collect=values=>values.map((differenceMs,i)=>({session:String(i),differenceMs}));
    const single=summarizeEffects(collect([-1]));
    assert.equal(single.medianDifferenceMs,-1);
    assert.equal(single.interval,null);
    assert.equal(single.conclusion,"no measurable difference established");
    const six=summarizeEffects(collect([-4,-3,-2,-1,0,1]));
    assert.deepEqual(six.interval,{lowerMs:-4,upperMs:1,coverage:0.96875});
    assert.equal(six.conclusion,"no measurable difference established");
    const ten=summarizeEffects(collect([1,2,3,4,5,6,7,8,9,10]));
    assert.equal(ten.interval.lowerMs,2);
    assert.equal(ten.interval.upperMs,9);
    assert.match(ten.conclusion,/independent-session/);
});
