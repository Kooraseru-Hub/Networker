"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { inputs, validateMeasurement } = require("../../../../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
const { parse } = require("../../../../../tests/network/benchmarks/results.cjs");
const { competitors } = require("../../../../../tests/network/benchmarks/codec-results.cjs");

const counts = [256, 2048, 8192];
const workloads = ["repetitive", "mixed"];
const warmCounts = [1, 16, 256, 4096];
const palette = ["#56a8ff", "#f3a36c"];
const escape = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
const finite = n => typeof n === "number" && Number.isFinite(n) && n >= 0;
const check = (ok, message) => { if (!ok) throw Error(message); };

function median(values) {
    check(values.length && values.every(finite), "Missing or invalid benchmark timings");
    const sorted = [...values].sort((a,b) => a-b), i = Math.floor(sorted.length/2);
    return sorted.length % 2 ? sorted[i] : (sorted[i-1]+sorted[i])/2;
}

function number(value) {
    return value === null ? "N/A" : Number(value.toPrecision(4)).toLocaleString("en-US", {maximumFractionDigits: 8});
}

function text(x,y,value,attributes="") {
    return `<text x="${x}" y="${y}" ${attributes}>${escape(value)}</text>`;
}

function svg(title, subtitle, body, height, measurement) {
    const date = new Date(measurement.started).toISOString().replace("T"," ").replace(/\.\d+Z$/, " UTC");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 ${height}" role="img" aria-label="${escape(title)}"><rect width="960" height="${height}" rx="12" fill="#171a21"/><g font-family="system-ui,sans-serif" fill="#e6e9ef">${text(32,44,title,'font-size="25" font-weight="700"')}${text(32,72,subtitle,'font-size="13" fill="#b5bdcb"')}${body}${text(32,height-37,"Median of measured trials; lower is faster unless stated otherwise.",'font-size="12" fill="#aab5c6"')}${text(32,height-17,`Roblox Open Cloud · ${date} · source ${measurement.commit.slice(0,12)} · saved versions ${measurement.version}/${measurement.importVersion}`,'font-size="11" fill="#aab5c6"')}</g></svg>\n`;
}

// Each panel has a separate, explicitly labelled zero-based scale. Missing
// observations are text-only, never represented as a zero-length measured bar.
function panel(title, rows, top) {
    const height = 36 + rows.length * 30;
    const valid = rows.flatMap(row => row.values.filter(v => v !== null));
    check(valid.every(finite), "Invalid diagram metric");
    const maximum = Math.max(0, ...valid);
    let body = text(32,top+20,title,'font-size="15" font-weight="600"');
    rows.forEach((row,i) => {
        const y = top + 36 + i * 30;
        body += text(32,y+15,row.label,'font-size="12"');
        row.values.forEach((value,j) => {
            const x = 285+j*325;
            if (value !== null) {
                body += `<rect x="${x}" y="${y+1}" width="250" height="17" rx="3" fill="#303744"/>`;
                body += `<rect x="${x}" y="${y+1}" width="${maximum ? 250*value/maximum : 0}" height="17" rx="3" fill="${palette[j%palette.length]}"/>`;
            }
            body += text(x+257,y+15,number(value),'font-size="11"');
        });
    });
    return {body,height};
}

function comparison(title, subtitle, groups, labels, metrics, measurement) {
    let body = labels.map((label,i) => text(285+i*325,105,label,`font-size="14" font-weight="600" fill="${palette[i]}"`)).join("");
    let top = 120;
    for (const [heading,fn] of metrics) {
        const rows = groups.map(({label,samples}) => ({ label, values:samples.map(fn) }));
        const drawn = panel(heading,rows,top);
        body += drawn.body;
        top += drawn.height + 14;
    }
    return svg(title,subtitle,body,top+60,measurement);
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

function importDiagrams(imports, measurement) {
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
    const cold = panel("First require · median ms", groups.map(g=>({label:g.label,values:[g.measured.length===4?median(g.measured.map(r=>r.coldSeconds*1e3)):null]})),100);
    let warmBody="", top=100;
    for (const count of warmCounts) {
        const p=panel(`Cached require · ${count.toLocaleString("en-US")} calls · median ns/call`,groups.map(g=>({
            label:g.label, values:[g.measured.length===4?median(g.measured.map(r=>r.warm.find(w=>w.count===count).seconds*1e9/count)):null]
        })),top);
        warmBody+=p.body;top+=p.height+14;
    }
    const note="Public root module only · successful trials / 4 · incomplete groups shown as N/A";
    return {
        "imports-cold.svg":svg("Cold module imports",note,cold.body,100+cold.height+70,measurement),
        "imports-warm.svg":svg("Cached module imports",note,warmBody,top+60,measurement)
    };
}

function render({measurement, results, comparisons, imports}) {
    check(measurement.runtime==="Roblox Open Cloud" && /^[a-f0-9]{40}$/.test(measurement.commit) &&
        Number.isFinite(Date.parse(measurement.started)) && [measurement.version,measurement.importVersion].every(v=>typeof v==="string"&&/^[1-9]\d*$/.test(v)) &&
        measurement.vectorStatus===results.vectorStatus,"Invalid measurement provenance");
    const out = {};
    out["serialization.svg"] = comparison("Networker serialization","Dynamic vs explicit schema · equivalent input records · eight trials per group",
        serializationGroups(results.serialization,["dynamic","explicit"],"mode"),["Dynamic","Explicit"],timingMetrics,measurement);
    check(Array.isArray(comparisons)&&comparisons.length===competitors.length,"Incomplete codec comparisons");
    for (const rival of competitors) {
        const entry=comparisons.find(c=>c.competitor===rival);
        check(entry?.scope==="explicit-valid-payload-codec"&&entry.rows.every(r=>r.bytes===r.count*21),"Invalid codec comparison");
        out["codec-"+rival.toLowerCase()+".svg"] = comparison("Networker vs "+rival,"Explicit valid-payload codec · 21 bytes/record · eight trials per group",
            serializationGroups(entry.rows,["Networker",rival],"name"),["Networker",rival],timingMetrics.slice(0,2),measurement);
    }
    Object.assign(out,importDiagrams(imports,measurement));
    if (results.vectorStatus==="unavailable") {
        check(results.vectors.length===0,"Unexpected vector timings");
        out["vectors.svg"]=svg("Native vector writes","Native f32x3 vs three scalar f32 writes",
            text(32,155,"N/A · Native vector operations unavailable in the measured runtime",'font-size="21" font-weight="600"')+
            text(32,190,"No fallback timings are substituted for native measurements.",'font-size="14"'),275,measurement);
    } else {
        check(results.vectorStatus==="measured"&&results.vectors.length===20&&new Set(results.vectors.map(r=>r.trial)).size===20&&
            results.vectors.every(r=>r.count===10000&&Number.isInteger(r.trial)&&r.trial>=1&&r.trial<=20),"Invalid vector trials");
        const drawn=panel("Vector writes · median ns/vector",[{label:"10,000 vectors × 20 trials",values:[
            median(results.vectors.map(r=>r.nativeSeconds*1e9/r.count)),median(results.vectors.map(r=>r.scalarSeconds*1e9/r.count))
        ]}],120);
        out["vectors.svg"]=svg("Native vector writes","Byte-equivalent native and scalar writes",text(285,105,"Native",'fill="#56a8ff"')+text(610,105,"Scalar",'fill="#f3a36c"')+drawn.body,250,measurement);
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
    const output=render({measurement,results,comparisons:read("codec-comparisons.json"),imports:read("imports.json")});
    const root="build/benchmark-publication";
    check(!fs.existsSync(root),"Benchmark staging directory already exists");
    const directory=path.join(root,"main","benchmarks");
    fs.mkdirSync(directory,{recursive:true});
    for (const [name,body] of Object.entries(output)) fs.writeFileSync(path.join(directory,name),body,{flag:"wx"});
    console.log("Staged "+Object.keys(output).length+" SVG diagrams for generated main");
}

module.exports={render,median};
if(require.main===module) try { main(); } catch(error) { console.error(error.message);process.exitCode=1; }
