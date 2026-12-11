"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { inputs, validateMeasurement } = require("../../../../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
const { parse } = require("../../../../../tests/network/benchmarks/results.cjs");
const CompetitorReport = require("../../../quality/benchmark/competitor-report.cjs");
const { competitors, comparisonCompetitors, scope } = require("../../../../../tests/network/benchmarks/codec-results.cjs");

const counts = [256, 2048, 8192];
const workloads = ["repetitive", "mixed"];
const warmCounts = [1, 16, 256, 4096];
const finite = n => typeof n === "number" && Number.isFinite(n) && n >= 0;
const check = (ok, message) => { if (!ok) throw Error(message); };

function median(values) {
    check(values.length && values.every(finite), "Missing or invalid benchmark timings");
    const sorted = [...values].sort((a,b) => a-b), i = Math.floor(sorted.length/2);
    return sorted.length % 2 ? sorted[i] : (sorted[i-1]+sorted[i])/2;
}

function panel(title, rows, columns) {
    check(rows.every(row => row.values.length === columns.length), "Invalid heatmap dimensions");
    const valid = rows.flatMap(row => row.values.filter(value => value !== null));
    check(valid.every(finite), "Invalid diagram metric");
    const logarithmic = valid.length > 0 && Math.min(...valid) > 0;
    const scale = logarithmic ? Math.log : value => value;
    const min = valid.length ? scale(Math.min(...valid)) : 0;
    const max = valid.length ? scale(Math.max(...valid)) : 0;
    const cells = rows.flatMap((row, y) => row.values.map((value, x) =>
        [x,y,value === null ? -1 : min === max ? 0.5 : (scale(value)-min)/(max-min),value]));
    return {title, rows: rows.map(row => row.label), columns, cells, logarithmic};
}

function comparison(title, subtitle, groups, labels, metrics) {
    const panels = metrics.map(([heading,fn]) => {
        const rows = labels.flatMap((label,j)=>workloads.map((workload,i)=>({
            label:label+" · "+workload,
            values:counts.map((_,k)=>fn(groups[i*counts.length+k].samples[j]))
        })));
        return panel(heading,rows,counts.map(n=>n.toLocaleString("en-US")+" records"));
    });
    return {title,subtitle,panels};
}

function renderSvg(spec, measurement, echarts, theme) {
    const date = new Date(measurement.started).toISOString().replace("T"," ").replace(/\.\d+Z$/, " UTC");
    const provenance = `Roblox Open Cloud · ${date} · source ${measurement.commit.slice(0,12)} · versions ${measurement.version}/${measurement.importVersion}`;
    const textStyle = {fontFamily:theme.fontFamily,fontSize:theme.fontSize,color:theme.foreground};
    const option = {animation:false,backgroundColor:theme.background,textStyle,aria:{enabled:true},
        title:[{text:spec.title,subtext:spec.subtitle,left:"center",top:12,textStyle:{...textStyle,fontSize:22},
            subtextStyle:{...textStyle,color:theme.muted}}],
        grid:[],xAxis:[],yAxis:[],series:[],visualMap:[],graphic:[]};
    let top = 94;
    for (const [index,p] of spec.panels.entries()) {
        const height = p.rows.length*32;
        option.title.push({text:p.title,left:"center",top,textStyle});
        option.grid.push({left:220,right:theme.gap,top:top+50,height});
        const axisLabel = {...textStyle,interval:0};
        option.xAxis.push({type:"category",gridIndex:index,position:"top",data:p.columns,axisLabel});
        option.yAxis.push({type:"category",gridIndex:index,inverse:true,data:p.rows,axisLabel});
        option.visualMap.push({show:false,seriesIndex:index,dimension:2,min:0,max:1,
            inRange:{color:[theme.base,theme.candidate,theme.threshold]},outOfRange:{color:theme.border}});
        option.series.push({type:"heatmap",xAxisIndex:index,yAxisIndex:index,data:p.cells,
            itemStyle:{borderColor:theme.background,borderWidth:1},
            label:{show:true,color:theme.background,fontWeight:"bold",
                formatter:({value})=>value[3]===null ? "{missing|N/A}" :
                    Number(value[3].toPrecision(4)).toLocaleString("en-US",{maximumFractionDigits:8}),
                rich:{missing:{color:theme.foreground}}}});
        option.graphic.push({type:"text",left:"center",top:top+height+59,style:{...textStyle,fill:theme.muted,
            text:p.cells.some(cell=>cell[3]!==null) ?
                "Blue is faster / smaller · shared "+(p.logarithmic?"log":"linear")+" scale" : "No measured cells"}});
        top += height+95;
    }
    if (spec.note) {
        option.graphic.push({type:"text",left:"center",top,style:{...textStyle,fill:theme.foreground,text:spec.note}});
        top += 42;
    }
    option.graphic.push({type:"text",left:"center",top:top+12,style:{...textStyle,fill:theme.muted,text:provenance}});
    const chart=echarts.init(null,null,{renderer:"svg",ssr:true,width:theme.width,height:top+42});
    try {
        chart.setOption(option);
        return chart.renderToSVGString()+"\n";
    } finally { chart.dispose(); }
}

function serializationGroups(rows, labels, key) {
    check(Array.isArray(rows) && rows.length === 96, "Incomplete serialization samples");
    const groups = workloads.flatMap(workload => counts.map(count => ({
        label:`${workload} · ${count.toLocaleString("en-US")} records`,
        samples:labels.map(name => {
            const selected = rows.filter(row => row.workload === workload && row.count === count && row[key] === name);
            check(selected.length === 8 && new Set(selected.map(row=>row.trial)).size === 8 &&
                selected.every(row => Number.isInteger(row.trial) && row.trial>=1 && row.trial<=8 &&
                    finite(row.encodeSeconds) && finite(row.decodeSeconds) && Number.isSafeInteger(row.bytes) && row.bytes>=count),
                "Invalid serialization trial group");
            return selected;
        })
    })));
    return groups;
}

const timingMetrics = [
    ["Encode · median ns/record", rows => median(rows.map(r=>r.encodeSeconds*1e9/r.count))],
    ["Decode · median ns/record", rows => median(rows.map(r=>r.decodeSeconds*1e9/r.count))],
    ["Payload · median bytes/record", rows => median(rows.map(r=>r.bytes/r.count))]
];

function importDiagrams(imports) {
    check(imports.scope === "server-root-module-require-only" && imports.trials === 4 &&
        JSON.stringify(imports.counts) === JSON.stringify(warmCounts) &&
        Array.isArray(imports.inventory) && Array.isArray(imports.rows), "Invalid import matrix");
    const names = ["Networker", ...imports.inventory.filter(x=>x.status==="prepared").map(x=>x.name)];
    check(new Set(names).size === names.length && imports.rows.length === names.length*4, "Incomplete import matrix");
    const groups = names.map(name=>{
        const rows=imports.rows.filter(r=>r.name===name);
        check(rows.length===4 && new Set(rows.map(r=>r.trial)).size===4 &&
            rows.every(r=>Number.isInteger(r.trial)&&r.trial>=1&&r.trial<=4&&
                (r.status==="require-failed" || (r.status==="measured" && finite(r.coldSeconds) &&
                    Array.isArray(r.warm) && r.warm.length===warmCounts.length &&
                    r.warm.every((w,i)=>w.count===warmCounts[i]&&finite(w.seconds))))), "Invalid import trial group");
        const measured=rows.filter(r=>r.status==="measured");
        return {name,measured,label:name+" ("+measured.length+"/4)"};
    });
    const cold = panel("First require · median ms", groups.map(g=>({label:g.label,values:[g.measured.length===4?median(g.measured.map(r=>r.coldSeconds*1e3)):null]})),["Cold require"]);
    const warm = panel("Cached require · median ns/call",groups.map(g=>({
        label:g.label,values:warmCounts.map(count=>g.measured.length===4?median(g.measured.map(r=>r.warm.find(w=>w.count===count).seconds*1e9/count)):null)
    })),warmCounts.map(n=>n.toLocaleString("en-US")+" calls"));
    const note="Public root module only · successful trials / 4 · incomplete groups shown as N/A";
    return {
        "imports-cold.svg":{title:"Cold module imports",subtitle:note,panels:[cold]},
        "imports-warm.svg":{title:"Cached module imports",subtitle:note,panels:[warm]}
    };
}

function chartSpecs({measurement, results, comparisons, imports}) {
    check(measurement.runtime==="Roblox Open Cloud" && /^[a-f0-9]{40}$/.test(measurement.commit) &&
        Number.isFinite(Date.parse(measurement.started)) && [measurement.version,measurement.importVersion].every(v=>typeof v==="string"&&/^[1-9]\d*$/.test(v)) &&
        measurement.vectorStatus===results.vectorStatus,"Invalid measurement provenance");
    const out = {};
    out["serialization.svg"] = comparison("Networker serialization","Dynamic vs explicit schema · equivalent input records · eight trials per group",
        serializationGroups(results.serialization,["dynamic","explicit"],"mode"),["Dynamic","Explicit"],timingMetrics);
    const expected = measurement.methodology === 3 ? comparisonCompetitors : competitors;
    check(Array.isArray(comparisons)&&comparisons.length===expected.length,"Incomplete codec comparisons");
    for (const rival of expected) {
        const entry=comparisons.find(c=>c.competitor===rival);
        const explicit=scope(rival)==="explicit-valid-payload-codec";
        check(entry?.scope===scope(rival)&&(!explicit||entry.rows.every(r=>r.bytes===r.count*21)),"Invalid codec comparison");
        const description=explicit ? "Explicit valid-payload codec · 21 bytes/record" : "Dynamic valid-payload codec";
        out["codec-"+rival.toLowerCase()+".svg"] = comparison("Networker vs "+rival,description+" · eight trials per group",
            serializationGroups(entry.rows,["Networker",rival],"name"),["Networker",rival],timingMetrics.slice(0,2));
    }
    Object.assign(out,importDiagrams(imports));
    if (results.vectorStatus==="unavailable") {
        check(results.vectors.length===0,"Unexpected vector timings");
        out["vectors.svg"]={title:"Native vector writes",subtitle:"Native f32x3 vs three scalar f32 writes",panels:[],
            note:"N/A · Native vector operations unavailable in the measured runtime"};
    } else {
        check(results.vectorStatus==="measured"&&results.vectors.length===20&&new Set(results.vectors.map(r=>r.trial)).size===20&&
            results.vectors.every(r=>r.count===10000&&Number.isInteger(r.trial)&&r.trial>=1&&r.trial<=20),"Invalid vector trials");
        const drawn=panel("Vector writes · median ns/vector",[{label:"10,000 vectors × 20 trials",values:[
            median(results.vectors.map(r=>r.nativeSeconds*1e9/r.count)),median(results.vectors.map(r=>r.scalarSeconds*1e9/r.count))
        ]}],["Native","Scalar"]);
        out["vectors.svg"]={title:"Native vector writes",subtitle:"Byte-equivalent native and scalar writes",panels:[drawn]};
    }
    return out;
}

function main() {
    const config=JSON.parse(fs.readFileSync("config/benchmarks.json","utf8"));
    const input=path.join("build/artifacts/benchmarks/cloud",config.suite);
    const read=name=>JSON.parse(fs.readFileSync(path.join(input,name),"utf8"));
    const measurement=read("measurement.json");
    const identify=commit=>inputs(commit,config);
    validateMeasurement(measurement,identify(process.env.GITHUB_SHA),identify);
    const results=read("results.json");
    check(JSON.stringify(results)===JSON.stringify(parse(fs.readFileSync(path.join(input,"matrix.log"),"utf8").trim().split(/\r?\n/))),"Matrix log and result mismatch");
    const comparisons=read("codec-comparisons.json");
    const specs=chartSpecs({measurement,results,comparisons,imports:read("imports.json")});
    const renderer=path.resolve(".github/components/quality/benchmark");
    const echarts=require(path.resolve("dependencies/managed/npm/node_modules/echarts"));
    const {render}=require(path.join(renderer,"render-extra.cjs"));
    const theme=JSON.parse(fs.readFileSync("dependencies/managed/packages/benchmark-theme/benchmark-theme.json","utf8"));
    const output={};
    const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"networker-codec-overview-"));
    try {
        fs.writeFileSync(path.join(temporary,"comparison-extra.json"),JSON.stringify(CompetitorReport.chartSpec(comparisons)));
        render(temporary,theme);
        output["codec-overview.svg"]=fs.readFileSync(path.join(temporary,"comparison-extra.svg"),"utf8");
    } finally {
        fs.rmSync(temporary,{recursive:true,force:true});
    }
    Object.assign(output,Object.fromEntries(Object.entries(specs).map(([name,spec]) => [name,renderSvg(spec,measurement,echarts,theme)])));
    output["competitors.md"] = "# Competitor Benchmarks\n\n" +
        "![Paired codec encode timings in nanoseconds per record](codec-overview.svg)\n\n" +
        CompetitorReport.report(comparisons,measurement.engine) + "\n";
    const root="build/benchmark-publication";
    check(!fs.existsSync(root),"Benchmark staging directory already exists");
    const directory=path.join(root,"main","benchmarks");
    fs.mkdirSync(directory,{recursive:true});
    for (const [name,body] of Object.entries(output)) fs.writeFileSync(path.join(directory,name),body,{flag:"wx"});
    console.log("Staged "+Object.keys(output).length+" benchmark files for generated main");
}

module.exports={chartSpecs,median,renderSvg};
if(require.main===module) try { main(); } catch(error) { console.error(error.message);process.exitCode=1; }
