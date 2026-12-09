"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {execFileSync}=require("node:child_process");
const {verifyReceipt,labels:reportLabels}=require("./studio-feedback.cjs");
const {writeReport}=require("./studio-report.cjs");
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
    verifyReceipt(receipt);
    const spec=chartSpec(receipt);
    if (spec) fs.writeFileSync(path.join(directory,specName),JSON.stringify(spec)+"\n",{flag:"wx"});
    execFileSync("npm",["ci","--prefix",template,"--ignore-scripts","--no-audit","--no-fund"],{stdio:"inherit"});
    const echarts=require(require.resolve("echarts",{paths:[template]}));
    fs.copyFileSync(require.resolve("echarts/dist/echarts.min.js",{paths:[template]}),path.join(directory,"echarts.min.js"));
    for (const name of ["LICENSE","NOTICE"]) {
        const asset=path.join(path.dirname(require.resolve("echarts/package.json",{paths:[template]})),name);
        if (fs.existsSync(asset)) fs.copyFileSync(asset,path.join(directory,"ECharts-"+name));
    }
    const theme=JSON.parse(execFileSync("curl",["--fail","--silent","--show-error","--location","--retry","3","--max-time","30",
        "https://raw.githubusercontent.com/Kooraseru-Hub/.github/c971ee6387c451fccd3fe01f062065f249d29291/config/benchmark-theme.json"],{encoding:"utf8"}));
    const sessionPath=path.join(directory,"studio-session.json");
    const session=fs.existsSync(sessionPath)?JSON.parse(fs.readFileSync(sessionPath,"utf8")):null;
    const result=writeReport(directory,receipt,session,theme,echarts,fs,path);
    if (result.hasChart) fs.appendFileSync(env.GITHUB_OUTPUT,"has_chart=true\n");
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
