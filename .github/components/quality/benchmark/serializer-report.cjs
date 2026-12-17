"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {execFileSync}=require("node:child_process");
const {describe,palette,composeSvg}=require("./studio-report.cjs");
const {imageAddress,publishValidated}=require("./preview-image.cjs");
const {badge,centered,esc,table}=require("../reporting/summary-ui.cjs");
const directory="build/candidate-benchmark";
const SHA=/^[a-f0-9]{40}$/;
const ID=/^[1-9][0-9]{0,19}$/;
const MARK=/<!-- networker-serializer:v1 ([a-f0-9]{40}) ([a-f0-9]{40}) ([0-9]+) ([0-9]+) -->[\s\S]*?<!-- \/networker-serializer -->/;
const workloads=["repetitive","mixed"],counts=[256,2048,8192],units=["encode_ns","decode_ns","bytes"];
const names={dynamic:"Networker (dynamic)",explicit:"Networker (schema)",native:"Roblox SerializationService"};
const roundTrips=["scalar-f64","nested-array","nested-dictionary","datatypes","buffer","mixed-keys","sparse-keys","numeric-keys","shared-table"];
const limits=["empty-buffer","truncated-buffer","cyclic-table","instance","depth-limit","size-limit","entry-limit"];
const stages=["available","service lookup","binary format lookup","encode","decode"];
const categories=["none","missing or unavailable member","permission or security","argument or format","other engine error","invalid return value"];
const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.slice().sort().join(",");
const number=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1e15;
const key=(w,n,m,t,u)=>[w,n,m,"t"+t,u].join(".");
const same=(a,b)=>a===b;

function context(env) {
    return {repository:env.GITHUB_REPOSITORY,repositoryId:env.GITHUB_REPOSITORY_ID,
        pr:env.BENCHMARK_PR,base:env.BENCHMARK_BASE,head:env.BENCHMARK_HEAD,
        run:env.GITHUB_RUN_ID,attempt:env.GITHUB_RUN_ATTEMPT,lane:"serializer"};
}

function validate(result,c) {
    if (result?.version!==1 || result.scope!=="candidate" ||
        !/^[\w.-]+\/[\w.-]+$/.test(c.repository||"") ||
        ![c.pr,c.run,c.attempt].every(v=>typeof v==="string"&&ID.test(v)) ||
        !SHA.test(c.head||"") || !SHA.test(c.base||"") || c.base===c.head ||
        !["repository","pr","base","head","run","attempt"].every(k=>same(result[k],c[k])) ||
        !/^[0-9A-Za-z._-]{1,100}$/.test(result.engine||"") ||
        !Array.isArray(result.trials)||result.trials.length!==2)
        throw Error("Invalid exact-pair serializer receipt");
    const rows=[],probes=[];
    for (const [index,trial] of result.trials.entries()) {
        if (!exact(trial,["trial","engine","metrics"])||trial.trial!==index+1||trial.engine!==result.engine)
            throw Error("Invalid serializer engine task");
        const v=trial.metrics;
        if (!v||![0,1].includes(v["native.available"])) throw Error("Missing native availability");
        const available=v["native.available"]===1;
        const hasDiagnostic=Object.hasOwn(v,"native.probe_stage")||Object.hasOwn(v,"native.probe_category");
        const expected=["native.available",...(hasDiagnostic?["native.probe_stage","native.probe_category"]:[])];
        if (hasDiagnostic && (!Number.isInteger(v["native.probe_stage"])||!Number.isInteger(v["native.probe_category"])||
            !stages[v["native.probe_stage"]]||!categories[v["native.probe_category"]]||
            (available?(v["native.probe_stage"]!==0||v["native.probe_category"]!==0):(v["native.probe_stage"]===0||v["native.probe_category"]===0))))
            throw Error("Invalid native diagnostic");
        const compat={};
        for(const probe of [...roundTrips,...limits]) if(available) {
            const k="compat."+probe;expected.push(k);
            if(!(roundTrips.includes(probe)?[0,1,2]:[0,2]).includes(v[k]))throw Error("Invalid compatibility observation");
            compat[probe]=v[k];
        }
        probes.push({available,stage:hasDiagnostic?v["native.probe_stage"]:null,category:hasDiagnostic?v["native.probe_category"]:null,compat});
        for(const w of workloads)for(const n of counts)for(const m of available?Object.keys(names):["dynamic","explicit"])
            for(let t=1;t<=4;t++){
                const row={workload:w,count:n,mode:m,trial:index*4+t};
                for(const u of units){
                    const k=key(w,n,m,t,u);expected.push(k);
                    if(!number(v[k])||(u==="bytes"&&(v[k]<1||!Number.isSafeInteger(v[k]*n)||(m==="explicit"&&v[k]!==21))))
                        throw Error("Invalid serializer measurement");
                    row[u]=v[k];
                }
                rows.push(row);
            }
        if(!exact(v,expected))throw Error("Incomplete or unexpected serializer metric inventory");
    }
    if(probes[0].available!==probes[1].available)throw Error("Native availability changed between engine tasks");
    return {engine:result.engine,rows,probes};
}

function groups(model) {
    return workloads.flatMap(w=>counts.flatMap(n=>Object.keys(names).map(m=>{
        const rows=model.rows.filter(r=>r.workload===w&&r.count===n&&r.mode===m);
        return {workload:w,count:n,mode:m,stats:Object.fromEntries(units.map(u=>[u,describe(rows.map(r=>r[u]))]))};
    })));
}
function value(stats){return stats?Number(stats.median.toPrecision(5)).toString():"N/A";}
function tables(model) {
    return table(["Workload","Records","Serializer","Encode (ns/record)","Decode (ns/record)","Bytes/record"],groups(model).map(g=>[
        ["left",g.workload],["right",String(g.count)],["left",names[g.mode]],
        ...units.map(u=>["right",value(g.stats[u])])
    ]));
}
function compatibility(model) {
    if(!model.probes[0].available) {
        return model.probes.map((p,i)=>"Task "+(i+1)+": "+(p.stage===null?"native unavailable (no diagnostic in this receipt)":stages[p.stage]+"; "+categories[p.category])+".").join("\n\n");
    }
    const label=(p,v)=>v===0?"Rejected":v===1?"Changed":roundTrips.includes(p)?"Preserved":"Accepted";
    return table(["Compatibility probe","Task 1","Task 2"],[...roundTrips,...limits].map(p=>[
        ["left",p],...model.probes.map(r=>["center",label(p,r.compat[p])])
    ]));
}
function options(model,theme) {
    const colors=palette(theme,Object.keys(names),{dynamic:theme.candidate,explicit:theme.base});
    const data=groups(model),labels=workloads.flatMap(w=>counts.map(n=>w+"\n"+n.toLocaleString("en-US")));
    const axes={axisLabel:{color:theme.muted},axisLine:{lineStyle:{color:theme.border}},axisTick:{show:false},splitLine:{lineStyle:{color:theme.border,opacity:.55}}};
    return Object.fromEntries(units.map((u,i)=>{
        const title=["Encoding latency","Decoding latency","Serialized size"][i],unit=i===2?"bytes/record":"ns/record";
        return [u,{height:360,option:{animation:false,backgroundColor:"transparent",textStyle:{fontFamily:theme.fontFamily,fontSize:12,color:theme.foreground},
            title:{text:title,subtext:"Median of 8 trials; lower is better",left:24,top:12,textStyle:{color:theme.foreground,fontSize:18},subtextStyle:{color:theme.muted}},
            legend:{top:64,left:24,icon:"rect",textStyle:{color:theme.foreground}},grid:{left:80,right:24,top:115,bottom:62},
            xAxis:{...axes,type:"category",data:labels,axisLabel:{color:theme.foreground,interval:0}},
            yAxis:{...axes,type:"value",name:unit,nameTextStyle:{color:theme.muted}},
            tooltip:{trigger:"axis"},series:Object.keys(names).map(m=>({name:names[m],type:"bar",barMaxWidth:34,
                itemStyle:{color:colors[m]},data:data.filter(g=>g.mode===m).map(g=>g.stats[u]?.median??null)}))}}];
    }));
}
function block(c,contents) {
    return ["<!-- networker-serializer:v1 "+c.head+" "+c.base+" "+c.run+" "+c.attempt+" -->","## Serializer Benchmarks","",contents,"","<!-- /networker-serializer -->"].join("\n");
}
function insert(body,section) {
    const clean=(body||"").replace(new RegExp(MARK.source+"\\n{0,2}","g"),"").trimEnd();
    const at=/^<!-- networker-studio:v1 |^### Validation$/m.exec(clean);
    return section&&at?clean.slice(0,at.index).trimEnd()+"\n\n"+section+"\n\n"+clean.slice(at.index):clean;
}
function restore(body,prior,head,base) {
    if(!SHA.test(head||"")||!SHA.test(base||""))return insert(body,"");
    const old=MARK.exec(prior||"");
    if(old&&old[1]===head&&old[2]===base&&old[0].length<=30000)return insert(body,old[0]);
    return insert(body,block({head,base,run:"0",attempt:"0"},"> [!WARNING]\n> **BENCHMARK NOT YET RUN**\n> No serializer evidence is available for this revision yet."));
}
function section(model,c,theme,artifact,image) {
    const url="https://github.com/"+c.repository+"/actions/runs/"+c.run;
    const links=[badge(theme,"actions","benchmark run","workflow.1","githubactions",url),
        badge(theme,"download","benchmarks","workflow.2","lu:Package",url+"/artifacts/"+artifact)];
    const native=model.probes[0].available;
    const contents=[centered(links),"",centered([badge(theme,"serializer",native?"measured":"partial",native?"success.1":"warning.1",native?"lu:Check":"lu:Clock",url)]),"",
        '<p align="center">Roblox Open Cloud <code>'+esc(model.engine)+'</code><br>8 trials per workload; median per record</p>',"",
        ...(native?[]:["> [!WARNING]","> Roblox native serialization is unavailable. Baseline timings are valid; native timings are N/A.",""]),
        ...(image&&imageAddress(image,c)?['<p align="center"><img width="100%" src="'+esc(image)+'" alt="Serializer encoding, decoding and size comparison"></p>',""]:[]),
        tables(model),"","<details><summary>Compatibility and availability</summary>","",compatibility(model),"","</details>","",
        "Codec measurements only; not network transport throughput. Raw samples and interactive charts are in the benchmark artifact."].join("\n");
    return block(c,contents);
}
function read(env){
    const c=context(env),result=JSON.parse(fs.readFileSync(path.join(directory,"result.json"),"utf8"));
    return {c,result,model:validate(result,c)};
}
function render(env) {
    const raw=JSON.parse(fs.readFileSync(path.join(directory,"result.json"),"utf8"));
    if(!raw.trials?.some(row=>Object.hasOwn(row.metrics||{},"native.available")))return;
    const {model}=read(env);
    const theme=JSON.parse(fs.readFileSync("dependencies/managed/packages/benchmark-theme/benchmark-theme.json","utf8"));
    const resolve=name=>require.resolve(name,{paths:[path.resolve("dependencies/managed/npm")]});
    const echarts=require(resolve("echarts")),spec=options(model,theme),images=[];
    for(const [name,{height,option}] of Object.entries(spec)){
        const chart=echarts.init(null,null,{renderer:"svg",ssr:true,width:theme.width,height});
        try{chart.setOption(option);const svg=chart.renderToSVGString();images.push({svg,height});fs.writeFileSync(path.join(directory,name+".svg"),svg);}
        finally{chart.dispose();}
    }
    fs.writeFileSync(path.join(directory,"comparison.svg"),composeSvg(images,theme.width));
    fs.writeFileSync(path.join(directory,"descriptive-statistics.json"),JSON.stringify({groups:groups(model),probes:model.probes},null,2)+"\n");
    fs.copyFileSync(resolve("echarts/dist/echarts.min.js"),path.join(directory,"echarts.min.js"));
    for(const name of ["LICENSE","NOTICE"]){const asset=path.join(path.dirname(resolve("echarts/package.json")),name);if(fs.existsSync(asset))fs.copyFileSync(asset,path.join(directory,"ECharts-"+name));}
    const specs=JSON.stringify(spec).replaceAll("<","\\u003c");
    const panels=Object.keys(spec).map(n=>'<div data-chart="'+n+'"><img width="100%" src="'+n+'.svg" alt="'+n+'"></div>').join("");
    const script='<script src="echarts.min.js"></script><script>const specs='+specs+';if(window.echarts)for(const node of document.querySelectorAll("[data-chart]")){const s=specs[node.dataset.chart],target=document.createElement("div");target.style.height=s.height+"px";node.append(target);const chart=echarts.init(target,null,{renderer:"svg"});chart.setOption(s.option);node.firstElementChild.hidden=true;window.addEventListener("resize",()=>chart.resize());}</script>';
    fs.writeFileSync(path.join(directory,"report.html"),'<!doctype html><html><meta charset="utf-8"><title>Serializer Benchmarks</title><style>body{font-family:system-ui;background:#0d1117;color:#e6edf3;max-width:1100px;margin:auto;padding:24px}table{border-collapse:collapse}td,th{border:1px solid #30363d;padding:5px}</style><h1>Serializer Benchmarks</h1><p>Roblox Open Cloud '+esc(model.engine)+'; eight trials per workload. No native timing is invented when unavailable.</p>'+panels+tables(model)+"<h2>Compatibility</h2>"+esc(model.probes[0].available?"":compatibility(model))+(model.probes[0].available?compatibility(model):"")+script+"</html>");
    fs.appendFileSync(env.GITHUB_OUTPUT,"serializer=true\n");
}
function verifyContext(env,c) {
    if(env.GITHUB_ACTIONS!=="true"||env.GITHUB_EVENT_NAME!=="workflow_dispatch"||env.GITHUB_SHA!==c.base||
        !env.CI_DEFAULT_BRANCH||env.GITHUB_REF!=="refs/heads/"+env.CI_DEFAULT_BRANCH)
        throw Error("Expected accepted-source serializer publication");
}
async function current(env,c,api) {
    verifyContext(env,c);
    const root="/repos/"+c.repository;
    const p=await api("GET",root+"/pulls/"+c.pr,undefined,false,env.GH_READ_TOKEN);
    if(p?.state!=="open"||p.draft||p.head?.sha!==c.head||p.base?.ref!==env.CI_DEFAULT_BRANCH||
        p.head?.repo?.full_name!==c.repository||p.base?.repo?.full_name!==c.repository)return false;
    const ref=await api("GET",root+"/git/ref/heads/"+encodeURIComponent(env.CI_DEFAULT_BRANCH),undefined,false,env.GH_READ_TOKEN);
    return ref?.object?.sha===c.base;
}
async function publish(env) {
    const {c}=read(env),{api}=require("../code-review/summary.cjs");
    if(!await current(env,c,api))throw Error("Serializer receipt no longer matches the open PR");
    const shared=path.resolve("dependencies/managed/packages/ci-packages/documentation");
    const cfg=require(path.join(shared,"config.cjs")).settings("config/benchmark-previews.toml",env);
    if(!cfg.enabled||!cfg.shared)throw Error("Expected existing shared benchmark preview");
    const {cloudflareDeploy}=require(path.join(shared,"publish.cjs"));
    const image=await publishValidated(c,{"comparison.svg":fs.readFileSync(path.join(directory,"comparison.svg"),"utf8")},
        (alias,staging)=>cloudflareDeploy(cfg,{alias,sha:c.head},{...env,GITHUB_OUTPUT:"",PREVIEW_DIRECTORY:staging}));
    fs.appendFileSync(env.GITHUB_OUTPUT,"image="+image+"\n");
}
async function feedback(env) {
    const {c,model}=read(env),{api,owned}=require("../code-review/summary.cjs");
    if(!ID.test(env.SERIALIZER_ARTIFACT||"")||!await current(env,c,api))throw Error("Serializer feedback no longer matches the open PR");
    if(!/^[a-z0-9][a-z0-9-]*$/i.test(env.BENCHMARK_APP||""))throw Error("Missing feedback App identity");
    const root="/repos/"+c.repository,comments=await api("GET",root+"/issues/"+c.pr+"/comments?per_page=100",undefined,true,env.GH_READ_TOKEN);
    const comment=comments.find(x=>owned(x,env.BENCHMARK_APP)&&x.body.includes("/commit/"+c.head+")"));
    if(!comment||!/^### Validation$/m.test(comment.body))throw Error("Current bot-owned PR summary unavailable");
    const previous=MARK.exec(comment.body);
    if(previous&&previous[1]===c.head&&previous[2]===c.base&&(Number(previous[3])>Number(c.run)||
        (previous[3]===c.run&&Number(previous[4])>Number(c.attempt))))return;
    const theme=await require("../reporting/badges.cjs").load(c.repository);
    const body=insert(comment.body,section(model,c,theme,env.SERIALIZER_ARTIFACT,env.SERIALIZER_IMAGE));
    if(body.length>65000)throw Error("Serializer report exceeds PR comment limit");
    if(body!==comment.body&&await current(env,c,api))await api("PATCH",root+"/issues/comments/"+comment.id,{body});
}
if(require.main===module)Promise.resolve().then(()=>{
    if(process.argv[2]==="render")return render(process.env);
    if(process.argv[2]==="publish")return publish(process.env);
    if(process.argv[2]==="feedback")return feedback(process.env);
    throw Error("Expected serializer report operation");
}).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={validate,groups,options,restore,insert,section};
