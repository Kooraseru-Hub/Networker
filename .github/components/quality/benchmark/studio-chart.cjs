"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {execFileSync}=require("node:child_process");
const {verifyReceipt,labels:reportLabels}=require("./studio-feedback.cjs");
const template=path.resolve("build/studio-template/.github/components/quality/benchmark");
const directory="build/studio-submission";
const svgName="comparison-extra.svg";
const specName="comparison-extra.json";

function chartSpec(receipt) {
    verifyReceipt(receipt);
    const measured=receipt.cases.filter(row=>row.status==="measured");
    const base=measured.find(row=>row.id==="NetworkerBase");
    if (!base || measured.length<2 || measured.length>32) return null;
    const candidate=measured.find(row=>row.id==="NetworkerCandidate");
    const ordered=[...(candidate ? [candidate] : []),base,...measured.filter(row=>row!==base&&row!==candidate)];
    const series=ordered.map(row=>({
        name: Object.hasOwn(reportLabels,row.id) ? reportLabels[row.id] : row.id,
        samples: row.trials.flatMap(trial => trial.values.map(value => value / 1000)),
    }));
    const featured = new Set([reportLabels.NetworkerCandidate, reportLabels.NetworkerBase, reportLabels.RobloxRemoteEvent]);
    const median = row => [...row.samples].sort((a,b) => a-b)[Math.floor(row.samples.length / 2)];
    const competitors = series.filter(row => !featured.has(row.name));
    const orderedCompetitors = competitors.sort((a,b) => median(a) - median(b));
    const focus = [...new Set([...series.filter(row => featured.has(row.name)),
        ...orderedCompetitors.slice(0,1), ...orderedCompetitors.slice(-2)].map(row => row.name))];
    return {version:2,kind:"ecdf",title:"Studio reliable round-trip latency",unit:"ms",
        baseline:reportLabels.NetworkerBase,focus,series};
}

function render(receipt,env) {
    const spec=chartSpec(receipt);
    if (!spec) return;
    fs.writeFileSync(path.join(directory,specName),JSON.stringify(spec)+"\n",{flag:"wx"});
    execFileSync("bash",[path.join(template,"render.sh"),directory,"extra"],{stdio:"inherit"});
    renderDelivery(spec);
    fs.appendFileSync(env.GITHUB_OUTPUT,"has_chart=true\n");
}

function renderDelivery(spec) {
    const sessionPath = path.join(directory,"studio-session.json");
    if (!fs.existsSync(sessionPath)) return;
    const session = JSON.parse(fs.readFileSync(sessionPath,"utf8"));
    if (!session?.bursts?.length) return;
    const evidence = JSON.parse(fs.readFileSync(path.join(directory,"studio-evidence.json"),"utf8"));
    const echarts = require(require.resolve("echarts",{paths:[template]}));
    const theme = JSON.parse(execFileSync("curl",["--fail","--silent","--show-error","--location","--retry","3","--max-time","30",
        "https://raw.githubusercontent.com/Kooraseru-Hub/.github/c971ee6387c451fccd3fe01f062065f249d29291/config/benchmark-theme.json"],{encoding:"utf8"}));
    const label = id => Object.hasOwn(reportLabels,id) ? reportLabels[id] : id;
    const reliable = session.bursts;
    const unreliable = (session.unreliable ?? []).filter(row => row.workloads?.some(workload => workload.sent));
    const reliableHeight = reliable.length * 22 + 100;
    const latency = spec.series.map(row => {
        const samples = [...row.samples].sort((a,b) => a-b);
        const mid = (samples.length-1)/2;
        return {name:row.name,median:(samples[Math.floor(mid)]+samples[Math.ceil(mid)])/2,
            p95:samples[Math.ceil(samples.length*0.95)-1]};
    }).sort((a,b)=>a.median-b.median);
    const latencyHeight = latency.length * 22 + 100;
    const deliveryHeight = reliableHeight + (unreliable.length ? 160 : 0);
    const height = deliveryHeight + latencyHeight;
    const latencyAxis = unreliable.length ? 2 : 1;
    const axis = {axisLabel:{color:theme.foreground},splitLine:{lineStyle:{color:theme.border}}};
    const pace = evidence.manifest.execution?.reliableGroup ? "Paced reliable delivery" : "Reliable burst delivery";
    const chart = echarts.init(null,null,{renderer:"svg",ssr:true,width:theme.width,height});
    try {
        chart.setOption({
            animation:false,backgroundColor:theme.background,
            textStyle:{fontFamily:theme.fontFamily,color:theme.foreground},
            color:[theme.candidate,theme.baseline || "#e3b341"],
            title:[{text:pace+" (completed blocks)",left:"center",textStyle:{color:theme.foreground}},
                ...(unreliable.length ? [{text:"Unreliable round-trip echo delivery",left:"center",top:reliableHeight,textStyle:{color:theme.foreground}}] : []),
                {text:"All-library latency (ms)",left:"center",top:deliveryHeight,textStyle:{color:theme.foreground}}],
            legend:[{top:32,data:["16 messages","64 messages"],textStyle:{color:theme.foreground}},
                {top:deliveryHeight+32,data:["Median RTT","P95 RTT"],textStyle:{color:theme.foreground}}],
            grid:[{top:66,bottom:height-reliableHeight+37,left:160,right:45},
                ...(unreliable.length ? [{top:reliableHeight+43,bottom:latencyHeight+36,left:160,right:45}] : []),
                {top:deliveryHeight+66,bottom:34,left:160,right:45}],
            xAxis:[{...axis,type:"value",min:0,max:8,interval:2},
                ...(unreliable.length ? [{...axis,type:"value",gridIndex:1,min:0,max:105,axisLabel:{color:theme.foreground,formatter:"{value}%"}}] : []),
                {...axis,type:"value",gridIndex:latencyAxis}],
            yAxis:[{...axis,type:"category",inverse:true,data:reliable.map(row=>label(row.id))},
                ...(unreliable.length ? [{...axis,type:"category",gridIndex:1,inverse:true,data:unreliable.map(row=>label(row.id))}] : []),
                {...axis,type:"category",gridIndex:latencyAxis,inverse:true,data:latency.map(row=>row.name)}],
            series:[...[0,1].flatMap(index => {
                const name = (index ? "64" : "16") + " messages";
                return [
                    {name,type:"bar",barMaxWidth:7,itemStyle:index?{decal:{symbol:"rect",dashArrayX:[1,0],dashArrayY:[2,2]}}:{},
                        data:reliable.map(row=>row.workloads[index]?.attempted ? row.workloads[index].completed : null)},
                    ...(unreliable.length ? [{name,type:"scatter",xAxisIndex:1,yAxisIndex:1,
                        symbol:index?"diamond":"circle",symbolSize:index?10:15,
                        symbolOffset:[0,index?4:-4],data:unreliable.map(row=>row.workloads[index]?.echoFraction == null ? null :
                            [row.workloads[index].echoFraction*100,label(row.id)])}] : []),
                ];
            }), ...["median","p95"].map((key,index)=>({name:index?"P95 RTT":"Median RTT",type:"bar",
                xAxisIndex:latencyAxis,yAxisIndex:latencyAxis,barMaxWidth:7,
                itemStyle:index?{color:theme.baseline || "#e3b341",decal:{symbol:"rect",dashArrayX:[1,0],dashArrayY:[2,2]}}:{color:theme.candidate},
                data:latency.map(row=>row[key]),
            }))],
        });
        fs.writeFileSync(path.join(directory,"delivery.svg"),chart.renderToSVGString());
    } finally {
        chart.dispose();
    }
    fs.appendFileSync(path.join(directory,"report.html"),
        '<h2>Delivery</h2><img width="100%" src="delivery.svg" alt="Reliable and unreliable delivery with all-library latency summaries">');
}

async function publish(receipt,env) {
    verifyReceipt(receipt);
    const {repository,pr,submission}=receipt;
    const comparison=JSON.parse(fs.readFileSync(path.join(directory,"comparison.json"),"utf8"));
    const {base,head}=comparison;
    if (env.GITHUB_ACTIONS!=="true" || env.GITHUB_EVENT_NAME!=="issue_comment" ||
        !env.CI_DEFAULT_BRANCH || env.GITHUB_REF!=="refs/heads/"+env.CI_DEFAULT_BRANCH ||
        env.GITHUB_SHA!==submission.workflowSha || env.GITHUB_SHA!==base ||
        env.GITHUB_REPOSITORY!==repository || comparison.status!=="comparable" ||
        env.BENCHMARK_BASE!==base || env.BENCHMARK_HEAD!==head || env.BENCHMARK_PR!==String(pr) ||
        env.GITHUB_RUN_ID!==String(submission.run) || env.GITHUB_RUN_ATTEMPT!==String(submission.attempt))
        throw Error("Unexpected Studio chart publication context");
    const read=endpoint=>JSON.parse(execFileSync("gh",["api",endpoint],{encoding:"utf8"}));
    const root="repos/"+repository;
    const current=read(root+"/pulls/"+pr);
    if (current?.state!=="open" || current.draft || current.head?.sha!==head ||
        current.base?.ref!==env.CI_DEFAULT_BRANCH ||
        read(root+"/git/ref/heads/"+encodeURIComponent(env.CI_DEFAULT_BRANCH))?.object?.sha!==base ||
        current.base?.repo?.full_name!==repository || current.head?.repo?.full_name!==repository) return;
    const settings=require(path.resolve("build/studio-ci/packages/documentation/config.cjs")).settings;
    const {cloudflareDeploy}=require(path.resolve("build/studio-ci/packages/documentation/publish.cjs"));
    const {publishValidated}=require(path.join(template,"preview-image.cjs"));
    const settingsData=settings("config/benchmark-previews.toml",env);
    if (!settingsData.enabled || !settingsData.shared) throw Error("Expected the existing shared benchmark preview");
    const svg=fs.readFileSync(path.join(directory,svgName),"utf8");
    const files={"comparison.svg":svg};
    const delivery=path.join(directory,"delivery.svg");
    if (fs.existsSync(delivery)) files["comparison-extra.svg"]=fs.readFileSync(delivery,"utf8");
    const url=await publishValidated({repository,repositoryId:env.GITHUB_REPOSITORY_ID,pr:String(pr),head:receipt.head,
        run:String(submission.run),attempt:String(submission.attempt)},files,
        (alias,staging)=>cloudflareDeploy(settingsData,{alias,sha:head},{...env,GITHUB_OUTPUT:"",PREVIEW_DIRECTORY:staging}));
    fs.appendFileSync(env.GITHUB_OUTPUT,"image="+url+"\n");
}

module.exports={chartSpec};
if(require.main===module) Promise.resolve().then(()=>{
    const receipt=JSON.parse(fs.readFileSync(path.join(directory,"receipt.json"),"utf8"));
    if(process.argv[2]==="render") return render(receipt,process.env);
    if(process.argv[2]==="publish") return publish(receipt,process.env);
    throw Error("Expected render or publish");
}).catch(e=>{console.error(e.message);process.exitCode=1;});
