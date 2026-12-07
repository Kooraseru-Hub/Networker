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
    const focus = series.filter(row => featured.has(row.name)).map(row => row.name);
    if (focus.length === 1) focus.push(series[1].name);
    return {version:2,kind:"ecdf",title:"Studio reliable round-trip latency",unit:"ms",
        baseline:reportLabels.NetworkerBase,focus,series};
}

function render(receipt,env) {
    const spec=chartSpec(receipt);
    if (!spec) return;
    fs.writeFileSync(path.join(directory,specName),JSON.stringify(spec)+"\n",{flag:"wx"});
    execFileSync("bash",[path.join(template,"render.sh"),directory,"extra"],{stdio:"inherit"});
    fs.appendFileSync(env.GITHUB_OUTPUT,"has_chart=true\n");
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
    const url=await publishValidated({repository,repositoryId:env.GITHUB_REPOSITORY_ID,pr:String(pr),head:receipt.head,
        run:String(submission.run),attempt:String(submission.attempt)},{"comparison.svg":svg},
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
