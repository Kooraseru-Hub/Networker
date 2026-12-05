"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { inputs, validateMeasurement } = require("../../../../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
const { parse } = require("../../../../../tests/network/benchmarks/results.cjs");
const CompetitorReport = require("../../../quality/benchmark/competitor-report.cjs");
const { competitors } = require("../../../../../tests/network/benchmarks/codec-results.cjs");

const counts = [256, 2048, 8192];
const workloads = ["repetitive", "mixed"];
const warmCounts = [1, 16, 256, 4096];
// Match Registry plot-matrix.cjs: blue, muted purple, pink.
const palette = [[32, 100, 190], [89, 87, 134], [250, 145, 189]];
const center = 'text-anchor="middle"';
function color(value) {
    const scaled = Math.max(0, Math.min(2, value * 2));
    const stop = Math.min(1, Math.floor(scaled));
    const fraction = scaled - stop;
    return "rgb(" + palette[stop].map((channel, index) =>
        Math.round(channel + (palette[stop + 1][index] - channel) * fraction)).join(",") + ")";
}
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 ${height}" role="img" aria-label="${escape(title)}"><g font-family="sans-serif" fill="white">${text(45,65,title,'font-size="36" font-weight="bold"')}${text(45,95,subtitle,'font-size="14"')}${body}${text(45,height-36,"Median of measured trials · lower is faster (payload: smaller)",'font-size="12"')}${text(45,height-16,`Roblox Open Cloud · ${date} · source ${measurement.commit.slice(0,12)} · versions ${measurement.version}/${measurement.importVersion}`,'font-size="11"')}</g></svg>\n`;
}

// One shared scale per metric, across all libraries and workloads. A zero
// duration can occur at timer resolution: use a linear scale in that case.
function panel(title, rows, top, columns) {
    const x = 205, width = 540, cellWidth = width / columns.length, cellHeight = 34;
    check(rows.every(row => row.values.length === columns.length), "Invalid heatmap dimensions");
    const valid = rows.flatMap(row => row.values.filter(v => v !== null));
    check(valid.every(finite), "Invalid diagram metric");
    const min = valid.length ? Math.min(...valid) : 0;
    const max = valid.length ? Math.max(...valid) : 0;
    const log = min > 0;
    const scale = log ? Math.log : v => v;
    const low = scale(min), high = scale(max);
    const fraction = v => low === high ? 0.5 : (scale(v)-low)/(high-low);
    const y0 = top + 62;
    let body = text(45,top+20,title,'font-size="20" font-weight="bold"');
    columns.forEach((label,j) => { body += text(x+(j+0.5)*cellWidth,y0-10,label,center+' font-size="13"'); });
    rows.forEach((row,i) => {
        const y = y0+i*cellHeight;
        body += text(x-9,y+22,row.label,'text-anchor="end" font-size="12"');
        row.values.forEach((value,j) => {
            const left=x+j*cellWidth;
            const fill=value===null?"#343840":color(fraction(value));
            body += `<rect x="${left}" y="${y}" width="${cellWidth}" height="${cellHeight}" fill="${fill}" stroke="#151618" stroke-width="1"><title>${escape(row.label+" · "+columns[j]+": "+number(value))}</title></rect>`;
            const ink=value!==null&&fraction(value)>0.72?"#151618":"white";
            body += text(left+cellWidth/2,y+22,number(value),center+` font-size="13" font-weight="bold" fill="${ink}"`);
        });
    });
    const legend=y0+rows.length*cellHeight+23;
    if (valid.length) {
        for(let step=0;step<100;step++) body += `<rect x="${x+step*width/100}" y="${legend}" width="${width/100+0.1}" height="14" fill="${color(step/99)}"/>`;
        for(let tick=0;tick<=4;tick++) {
            const v=low+(high-low)*tick/4;
            body += text(x+width*tick/4,legend+32,number(log?Math.exp(v):v),center+' font-size="11"');
        }
        body += text(x+width/2,legend+51,"Blue is faster / smaller · shared "+(log?"log":"linear")+" scale",center+' font-size="12"');
    } else {
        body += text(x+width/2,legend+20,"No measured cells",center+' font-size="12"');
    }
    return {body,height:legend+65-top};
}

function comparison(title, subtitle, groups, labels, metrics, measurement) {
    let body="", top=120;
    for (const [heading,fn] of metrics) {
        // Each library/workload is a row; the three actual record counts are columns.
        const rows = labels.flatMap((label,j)=>workloads.map((workload,i)=>({
            label:label+" · "+workload,
            values:counts.map((_,k)=>fn(groups[i*counts.length+k].samples[j]))
        })));
        const drawn=panel(heading,rows,top,counts.map(n=>n.toLocaleString("en-US")+" records"));
        body+=drawn.body;
        top+=drawn.height+14;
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
    const cold = panel("First require · median ms", groups.map(g=>({label:g.label,values:[g.measured.length===4?median(g.measured.map(r=>r.coldSeconds*1e3)):null]})),120,["Cold require"]);
    const warm = panel("Cached require · median ns/call",groups.map(g=>({
        label:g.label,values:warmCounts.map(count=>g.measured.length===4?median(g.measured.map(r=>r.warm.find(w=>w.count===count).seconds*1e9/count)):null)
    })),120,warmCounts.map(n=>n.toLocaleString("en-US")+" calls"));
    const note="Public root module only · successful trials / 4 · incomplete groups shown as N/A";
    return {
        "imports-cold.svg":svg("Cold module imports",note,cold.body,120+cold.height+70,measurement),
        "imports-warm.svg":svg("Cached module imports",note,warm.body,120+warm.height+70,measurement)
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
        ]}],120,["Native","Scalar"]);
        out["vectors.svg"]=svg("Native vector writes","Byte-equivalent native and scalar writes",drawn.body,120+drawn.height+65,measurement);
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
    const output=render({measurement,results,comparisons,imports:read("imports.json")});
    output["competitors.md"] = "# Competitor Benchmarks\n\n" + CompetitorReport.report(comparisons,measurement.engine) + "\n";
    const root="build/benchmark-publication";
    check(!fs.existsSync(root),"Benchmark staging directory already exists");
    const directory=path.join(root,"main","benchmarks");
    fs.mkdirSync(directory,{recursive:true});
    for (const [name,body] of Object.entries(output)) fs.writeFileSync(path.join(directory,name),body,{flag:"wx"});
    console.log("Staged "+Object.keys(output).length+" SVG diagrams for generated main");
}

module.exports={render,median,color};
if(require.main===module) try { main(); } catch(error) { console.error(error.message);process.exitCode=1; }
