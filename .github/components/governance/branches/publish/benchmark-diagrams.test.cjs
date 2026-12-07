"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {chartSpecs,median,renderSvg}=require("./benchmark-diagrams.cjs");
function fixture(){
 const measurement={runtime:"Roblox Open Cloud",started:"2026-12-02T09:34:25.592Z",commit:"a".repeat(40),version:"141",importVersion:"142",vectorStatus:"unavailable"};
 const rows=(names,key)=>["repetitive","mixed"].flatMap(workload=>[256,2048,8192].flatMap(count=>names.flatMap(name=>Array.from({length:8},(_,i)=>({workload,count,trial:i+1,[key]:name,encodeSeconds:0.001,decodeSeconds:0.002,bytes:count*21})))));
 const results={vectorStatus:"unavailable",vectors:[],serialization:rows(["dynamic","explicit"],"mode")};
 const comparisons=["Warp","Satset"].map(competitor=>({competitor,scope:"explicit-valid-payload-codec",rows:rows(["Networker",competitor],"name")}));
 const imports={scope:"server-root-module-require-only",trials:4,counts:[1,16,256,4096],inventory:[{name:"Warp",status:"prepared"}],rows:["Networker","Warp"].flatMap(name=>Array.from({length:4},(_,i)=>name==="Warp"?{name,trial:i+1,status:"require-failed"}:{name,trial:i+1,status:"measured",coldSeconds:0.001,warm:[1,16,256,4096].map(count=>({count,seconds:count*1e-7}))}))};
 return {measurement,results,comparisons,imports};
}
test("six deterministic charts preserve medians, units and missing samples",()=>{
 const data=fixture(),out=chartSpecs(data);
 assert.deepEqual(Object.keys(out).sort(),["codec-satset.svg","codec-warp.svg","imports-cold.svg","imports-warm.svg","serialization.svg","vectors.svg"]);
 assert.deepEqual(out,chartSpecs(data));
 assert.match(out["vectors.svg"].note,/N\/A/);
 assert.match(out["imports-cold.svg"].panels[0].rows[1],/Warp \(0\/4\)/);
 assert.deepEqual(out["imports-cold.svg"].panels[0].cells[1],[0,1,-1,null]);
 assert.equal(median([3,1,2,4]),2.5);
});
test("rejects missing trials and inconsistent provenance",()=>{
 const data=fixture();data.results.serialization.pop();
 assert.throws(()=>chartSpecs(data),/Incomplete serialization/);
 const other=fixture();other.measurement.vectorStatus="measured";
 assert.throws(()=>chartSpecs(other),/provenance/);
});
test("native vector timing is included only for a complete measured matrix",()=>{
 const data=fixture();data.measurement.vectorStatus=data.results.vectorStatus="measured";
 data.results.vectors=Array.from({length:20},(_,i)=>({trial:i+1,count:10000,nativeSeconds:0.001,scalarSeconds:0.003}));
 const out=chartSpecs(data);
 assert.match(out["vectors.svg"].panels[0].title,/median ns\/vector/);
 assert.deepEqual(out["vectors.svg"].panels[0].cells.map(row=>row[3]),[100,300]);
});
test("ECharts uses the shared theme with the original heatmap dimensions and provenance",()=>{
 const data=fixture(),out=chartSpecs(data);
 const theme={width:960,fontFamily:"Example UI",fontSize:13,foreground:"#fff",background:"#000",
    base:"#123456",candidate:"#abcdef",threshold:"#fedcba",border:"#888",muted:"#aaa",gap:20};
 let options, disposed=false;
 const fake={init:(element,themeName,args)=>{
    assert.equal(args.width,960);
    return {setOption(value){options=value;},renderToSVGString(){return "<svg></svg>";},dispose(){disposed=true;}};
 }};
 assert.match(renderSvg(out["serialization.svg"],data.measurement,fake,theme),/^<svg/);
 assert.ok(disposed);
 assert.equal(options.textStyle.fontFamily,theme.fontFamily);
 assert.equal(options.backgroundColor,theme.background);
 assert.deepEqual(options.visualMap[0].inRange.color,[theme.base,theme.candidate,theme.threshold]);
 assert.match(options.graphic.at(-1).style.text,/Roblox Open Cloud .*aaaaaaaaaaaa/);
 assert.deepEqual(options.series.map(series=>series.data.length),[12,12,12]);
 assert.deepEqual(out["codec-satset.svg"].panels.map(panel=>panel.cells.length),[12,12]);
 assert.equal(out["imports-warm.svg"].panels[0].cells.length,8);
});

module.exports={fixture};
