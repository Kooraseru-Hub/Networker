"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {render,median,color}=require("./benchmark-diagrams.cjs");
function fixture(){
 const measurement={runtime:"Roblox Open Cloud",started:"2026-12-02T09:34:25.592Z",commit:"a".repeat(40),version:"141",importVersion:"142",vectorStatus:"unavailable"};
 const rows=(names,key)=>["repetitive","mixed"].flatMap(workload=>[256,2048,8192].flatMap(count=>names.flatMap(name=>Array.from({length:8},(_,i)=>({workload,count,trial:i+1,[key]:name,encodeSeconds:0.001,decodeSeconds:0.002,bytes:count*21})))));
 const results={vectorStatus:"unavailable",vectors:[],serialization:rows(["dynamic","explicit"],"mode")};
 const comparisons=["Warp","Satset"].map(competitor=>({competitor,scope:"explicit-valid-payload-codec",rows:rows(["Networker",competitor],"name")}));
 const imports={scope:"server-root-module-require-only",trials:4,counts:[1,16,256,4096],inventory:[{name:"Warp",status:"prepared"}],rows:["Networker","Warp"].flatMap(name=>Array.from({length:4},(_,i)=>name==="Warp"?{name,trial:i+1,status:"require-failed"}:{name,trial:i+1,status:"measured",coldSeconds:0.001,warm:[1,16,256,4096].map(count=>({count,seconds:count*1e-7}))}))};
 return {measurement,results,comparisons,imports};
}
test("six deterministic SVGs show verified medians and unavailable samples without fake timings",()=>{
 const data=fixture(),out=render(data);
 assert.deepEqual(Object.keys(out).sort(),["codec-satset.svg","codec-warp.svg","imports-cold.svg","imports-warm.svg","serialization.svg","vectors.svg"]);
 assert.deepEqual(out,render(data));
 for(const value of Object.values(out)){assert.match(value,/^<svg/);assert.match(value,/aaaaaaaaaaaa/);assert.doesNotMatch(value,/NaN|Infinity/);}
 assert.match(out["vectors.svg"],/N\/A/);
 assert.match(out["imports-cold.svg"],/Warp \(0\/4\)/);
 assert.match(out["imports-cold.svg"],/N\/A/);
 assert.equal(median([3,1,2,4]),2.5);
});
test("rejects missing trials and inconsistent provenance",()=>{
 const data=fixture();data.results.serialization.pop();
 assert.throws(()=>render(data),/Incomplete serialization/);
 const other=fixture();other.measurement.vectorStatus="measured";
 assert.throws(()=>render(other),/provenance/);
});
test("native vector timing is included only for a complete measured matrix",()=>{
 const data=fixture();data.measurement.vectorStatus=data.results.vectorStatus="measured";
 data.results.vectors=Array.from({length:20},(_,i)=>({trial:i+1,count:10000,nativeSeconds:0.001,scalarSeconds:0.003}));
 const out=render(data);
 assert.match(out["vectors.svg"],/median ns\/vector/);
 assert.doesNotMatch(out["vectors.svg"],/N\/A/);
});

test("heatmaps match Registry palette and font, without invented dimensions",()=>{
 const out=render(fixture());
 assert.equal(color(0),"rgb(32,100,190)");
 assert.equal(color(0.5),"rgb(89,87,134)");
 assert.equal(color(1),"rgb(250,145,189)");
 assert.match(out["codec-satset.svg"],/font-family="sans-serif"/);
 assert.match(out["codec-satset.svg"],/shared log scale/);
 assert.match(out["codec-satset.svg"],/8,192 records/);
 // Two implementations, two workloads, three counts; codec charts have
 // two metrics (encode/decode), while serialization also includes payload size.
 for(const name of ["codec-satset.svg","codec-warp.svg"]){
  assert.equal((out[name].match(/<title>/g)||[]).length,2*2*3*2);
 }
 assert.equal((out["serialization.svg"].match(/<title>/g)||[]).length,2*2*3*3);
 assert.equal((out["imports-warm.svg"].match(/<title>/g)||[]).length,8);
 assert.doesNotMatch(out["codec-satset.svg"],/font-family="system-ui"|rx="12"/);
});
