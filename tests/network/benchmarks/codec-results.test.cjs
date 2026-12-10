"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseCodec } = require("./codec-results.cjs");
test("paired codec measurements require equal precision bytes and every cell", () => {
    const lines = [];
    for (const workload of ["repetitive","mixed"]) for (const count of [256,2048,8192]) for(let trial=1;trial<=8;trial++)
        for(const mode of ["Networker","Rival"]) lines.push(["NETWORKER_CODEC","Warp",workload,count,trial,mode,"0.001","0.002",count*21].join(" "));
    lines.push("NETWORKER_CODEC COMPLETE Warp");
    assert.equal(parseCodec(lines,"Warp").rows.length,96);
    assert.throws(()=>parseCodec(lines.slice(1),"Warp"),/Incomplete/);
    assert.throws(()=>parseCodec([lines[0],...lines],"Warp"),/Duplicate/);
    assert.throws(()=>parseCodec(lines.map(x=>x.endsWith("5376")?x.replace(/5376$/,"1"):x),"Warp"),/Invalid/);
});

test("PR codec volume is explicit and rejected under the historical eight-trial contract", () => {
    const lines = [];
    for (const workload of ["repetitive","mixed"])
        for (const count of [256,2048,8192])
            for (const trial of [1,2])
                for (const mode of ["Networker","Rival"])
                    lines.push(`NETWORKER_CODEC Warp ${workload} ${count} ${trial} ${mode} 0.01 0.02 ${count*21}`);
    lines.push("NETWORKER_CODEC COMPLETE Warp");
    assert.equal(parseCodec(lines,"Warp",2).rows.length,24);
    assert.throws(()=>parseCodec(lines,"Warp"),/Incomplete/);
});
