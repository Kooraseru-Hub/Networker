"use strict";

const fs = require("node:fs/promises");
const {createHash}=require("node:crypto");
const {execFileSync} = require("node:child_process");
const path = require("node:path");
const {fixtureVersions, maxEvidenceBytes} = require("../../../../tests/studio/transport-results.cjs");

const workflow = ".github/workflows/studio-benchmark.yml";
const fixtureDirectory = "build/studio-fixture";
const submissionDirectory = "build/studio-submission";
const placeName = "Transport.rbxlx";
const manifestName = placeName + ".json";
const scope = "studio-reliable-round-trip";
const sha = /^[a-f0-9]{40}$/;
const validId = /^[1-9]\d{0,15}$/;
const roles = new Set(["triage","write","maintain","admin"]);
const check = (result, message) => { if (!result) throw Error(message); };
const fixtureName = (pr, head, attempt) => ["studio-fixture","pr",pr,head,attempt].join("-");

function request(body) {
    if (typeof body !== "string" || Buffer.byteLength(body) > 62000) throw Error("Studio command is too large");
    const text = body.replaceAll("\r\n","\n").trim();
    if (text === "/benchmark studio prepare") return {mode:"prepare"};
    if (text === "/benchmark studio prepare source") return {mode:"prepare",profile:"source"};
    const search = /^\/benchmark studio prepare source ([1-9]\d{0,3}) ([1-9]\d{0,3})$/.exec(text);
    if (search) {
        const [low,high] = search.slice(1).map(Number);
        check(high <= 2000 && high - low >= 3, "Expected increasing source sweep bounds, at least three apart and no higher than 2000");
        return {mode:"prepare",profile:"source",bounds:low+","+high};
    }
    const attachment = /^\/benchmark studio submit ([1-9]\d{0,15}) ([1-9]\d{0,15}) file\n+([^\n]+)$/.exec(text);
    if (attachment) {
        const run = Number(attachment[1]), artifact = Number(attachment[2]);
        const link = /^\[[^\r\n\]]{1,200}\]\(([^\s)]+)\)$/.exec(attachment[3]);
        const file = link?.[1] ?? attachment[3];
        check(/^https:\/\/github\.com\/user-attachments\/files\/\d{1,20}\/[A-Za-z0-9._-]{1,160}\.txt$/.test(file),
            "Replace [file here] with the GitHub attachment link for the saved .txt file");
        check([run,artifact].every(Number.isSafeInteger), "Invalid Studio fixture artifact IDs");
        return {mode:"submit",run,artifact,file};
    }
    const parts = /^\/benchmark studio submit ([1-9]\d{0,15}) ([1-9]\d{0,15}) parts ([1-9]\d{0,15}(?: [1-9]\d{0,15}){1,7})$/.exec(text);
    if (parts) {
        const ids = parts[3].split(" ").map(Number);
        const run = Number(parts[1]), artifact = Number(parts[2]);
        check([run,artifact,...ids].every(Number.isSafeInteger) && new Set(ids).size === ids.length,
            "Invalid or repeated Studio output comment ID");
        return {mode:"submit",run,artifact,parts:ids};
    }
    const match = /^\/benchmark studio submit ([1-9]\d{0,15}) ([1-9]\d{0,15})\n+```(?:text)?\n([\s\S]+)\n```$/.exec(text);
    check(match && !match[3].includes("```") && [match[1],match[2]].every(x=>Number.isSafeInteger(Number(x))),
        "Use /benchmark studio submit RUN_ID ARTIFACT_ID followed by one fenced Studio output block");
    return {mode:"submit",run:Number(match[1]),artifact:Number(match[2]),raw:match[3]};
}

function collect(submission, command, read, root) {
    if (!submission.parts) return submission;
    const chunks = submission.parts.map(id => {
        const part = read(root + "/issues/comments/" + id);
        check(id < command.id && part?.id === id && part.issue_url === command.issue_url && part.user?.id === command.user.id &&
            part.user?.type === "User" && typeof part.body === "string" && Buffer.byteLength(part.body) <= 62000,
            "Studio output parts must be earlier comments by the submitting reviewer on this PR");
        const match = /^```(?:text)?\n([\s\S]+)\n```$/.exec(part.body.replaceAll("\r\n","\n").trim());
        check(match && !match[1].includes("```"),"Each Studio output part must be one fenced output block");
        return match[1];
    });
    return {mode:submission.mode,run:submission.run,artifact:submission.artifact,raw:chunks.join("\n")};
}

async function readAttachment(file, fetchFile = fetch) {

    let url = new URL(file);
    check(url.origin === "https://github.com" &&
        /^\/user-attachments\/files\/\d{1,20}\/[A-Za-z0-9._-]{1,160}\.txt$/.test(url.pathname) &&
        !url.search && !url.hash && !url.username && !url.password, "Expected a GitHub PR text attachment");
    const signal = AbortSignal.timeout(20000);
    for (let i = 0; i < 4; i++) {
        const response = await fetchFile(url, {redirect:"manual", signal});
        if ([301,302,303,307,308].includes(response.status)) {
            const location = response.headers.get("location");
            await response.body?.cancel();
            check(location, "Missing GitHub attachment redirect");
            url = new URL(location,url);
            check(url.protocol === "https:" && !url.port && !url.username && !url.password &&
                (["objects.githubusercontent.com","user-attachments.githubusercontent.com","media.githubusercontent.com"].includes(url.hostname) ||
                    /^github-production-(?:repository-file|user-asset)-[a-z0-9]+\.s3\.amazonaws\.com$/.test(url.hostname)),
                "Untrusted GitHub attachment download destination");
            continue;
        }
        check(response.ok && response.body && Number(response.headers.get("content-length")) <= maxEvidenceBytes,
            "Studio attachment is unavailable or exceeds 8 MiB");
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
            size += chunk.byteLength;
            check(size <= maxEvidenceBytes, "Studio attachment exceeds 8 MiB");
            chunks.push(chunk);
        }
        return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
    }
    throw Error("Too many GitHub attachment redirects");
}

function gh(endpoint) {
    return JSON.parse(execFileSync("gh",["api",endpoint],{encoding:"utf8",timeout:45000,
        maxBuffer:8*1024*1024,stdio:["ignore","pipe","pipe"]}));
}

function authorize(env, event, read) {
    const {GITHUB_REPOSITORY:repository,GITHUB_EVENT_NAME:eventName,GITHUB_REF:ref,GITHUB_SHA:base,
        GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,GITHUB_ACTOR:actor,GITHUB_TRIGGERING_ACTOR:trigger,
        CI_DEFAULT_BRANCH:branch} = env;
    check(eventName==="issue_comment" && branch && ref==="refs/heads/"+branch &&
        /^[\w.-]+\/[\w.-]+$/.test(repository||"") && sha.test(base||"") &&
        [run,attempt].every(x=>validId.test(x||"")&&Number.isSafeInteger(Number(x))),"Untrusted workflow context");
    const pr = event.issue?.number;
    const commentId = event.comment?.id;
    const user = event.comment?.user;
    check(event.action==="created" && event.issue?.pull_request && Number.isSafeInteger(pr) && pr > 0 &&
        Number.isSafeInteger(commentId) && commentId > 0 && user?.type==="User" &&
        Number.isSafeInteger(user.id) && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(user.login||"") &&
        actor?.toLowerCase()===user.login.toLowerCase() && (!trigger || trigger.toLowerCase()===actor.toLowerCase()),
        "Expected a new PR comment by the authenticated workflow actor");
    const root = "repos/"+repository;
    const comment = read(root+"/issues/comments/"+commentId);
    check(comment?.id===commentId && comment.user?.id===user.id &&
        comment.issue_url==="https://api.github.com/"+root+"/issues/"+pr && comment.body===event.comment.body &&
        comment.updated_at===event.comment.updated_at,"The original PR comment was removed or changed");
    const role = read(root+"/collaborators/"+encodeURIComponent(user.login)+"/permission");
    check(role?.user?.id===user.id && roles.has(role.role_name),"Studio benchmarks require Triage or higher");
    const pull = read(root+"/pulls/"+pr);
    check(pull?.number===pr && pull.state==="open" && !pull.draft && pull.base?.ref===branch &&
        pull.base?.repo?.full_name===repository && pull.head?.repo?.full_name===repository &&
        sha.test(pull.head?.sha||"") && pull.head.sha!==base,
        "Expected an open same-repository pull request targeting the default branch");
    check(read(root+"/git/ref/heads/"+encodeURIComponent(branch))?.object?.sha===base,
        "Accepted source moved after the submission started. Submit the same evidence again.");
    return {repository,pr,base,head:pull.head.sha,run:Number(run),attempt:Number(attempt),
        actor:user.login,permission:role.role_name,request:collect(request(comment.body),comment,read,root)};
}

function bindArtifact(auth, branch, read) {
    const {repository,pr,base,request:{run,artifact}}=auth;
    const root="repos/"+repository+"/actions";
    const fixtureRun=read(root+"/runs/"+run);
    const artifactData=read(root+"/artifacts/"+artifact);
    const trusted = fixtureRun?.event==="issue_comment" && fixtureRun.path===workflow ||
        fixtureRun?.event==="workflow_run" && fixtureRun.path===".github/workflows/review.yml" ||
        fixtureRun?.event==="workflow_dispatch" && fixtureRun.path===".github/workflows/manual.yml";
    const builder=fixtureRun?.head_sha;
    check(fixtureRun?.id===run && trusted &&
        fixtureRun.head_branch===branch && sha.test(builder||"") &&
        fixtureRun.head_repository?.full_name===repository && fixtureRun.status==="completed" &&
        Number.isSafeInteger(fixtureRun.run_attempt) && fixtureRun.run_attempt > 0, "Untrusted fixture workflow");
    if (builder !== base) {
        const comparison=read("repos/"+repository+"/compare/"+builder+"..."+base+"?per_page=1");
        check(comparison?.status==="ahead" && comparison.merge_base_commit?.sha===builder,
            "The original fixture builder is outside accepted source history");
    }
    if (fixtureRun.conclusion !== "success") {
        const jobs = read(root + "/runs/" + run + "/attempts/" + fixtureRun.run_attempt + "/jobs?per_page=100")?.jobs;
        check(fixtureRun.event !== "issue_comment" && jobs?.some(job =>
            job.name?.endsWith(" / Build reviewer fixture") && job.conclusion === "success"),
            "Untrusted fixture workflow");
    }
    const originalHead=/^studio-fixture-pr-[1-9]\d*-([a-f0-9]{40})-[1-9]\d*$/.exec(artifactData?.name||"")?.[1];
    check(originalHead && originalHead!==builder && artifactData?.id===artifact &&
        artifactData.workflow_run?.id===run && artifactData.workflow_run?.head_sha===builder && !artifactData.expired &&
        artifactData.name===fixtureName(pr,originalHead,fixtureRun.run_attempt) && artifactData.size_in_bytes>0 &&
        artifactData.size_in_bytes<=32*1024*1024 && /^sha256:[a-f0-9]{64}$/.test(artifactData.digest||""),
        "Fixture artifact does not match the exact PR and builder");
    // The v1 trusted producers required the comparison base to equal their builder.
    return {run,artifact,builder,base:builder,head:originalHead};
}

function compareInputs(auth, artifact, read) {
    const source = name => name === "source/Networker" || name.startsWith("source/Networker/");
    const definition = name => name === "config/studio-benchmark.json" || name === "tests/studio/transport.cjs" ||
        name === "tests/studio/transport-packages.cjs" || name.startsWith("tests/studio/transport/") ||
        name === "tests/network/benchmarks/imports.cjs" || name === "tests/network/benchmarks/competitors.json";
    const cache = new Map();
    function fingerprint(revision, includes) {
        if (!cache.has(revision)) {
            const result=read("repos/"+auth.repository+"/git/trees/"+revision+"?recursive=1");
            check(result?.truncated===false && Array.isArray(result.tree), "Incomplete benchmark input tree");
            cache.set(revision,result.tree);
        }
        const entries=cache.get(revision).filter(entry=>includes(entry.path)).map(entry=>
            [entry.path,entry.mode,entry.sha]);
        check(entries.length>0, "Missing benchmark input tree");
        return createHash("sha256").update(JSON.stringify(entries.sort())).digest("hex");
    }
    const current = {base:auth.base, head:auth.head};
    try {
        const pairs = [
            [artifact.base,auth.base,source],
            [artifact.head,auth.head,source],
            [artifact.builder,auth.base,definition],
        ];
        const comparable = pairs.every(([before,after,includes]) =>
            before===after || fingerprint(before,includes)===fingerprint(after,includes));
        return {...current, status:comparable ? "comparable" : "stale"};
    } catch {
        return {...current, status:"unverified"};
    }
}

async function live(env) {
    return authorize(env,JSON.parse(await fs.readFile(env.GITHUB_EVENT_PATH,"utf8")),gh);
}

// The shared receipt stores the RTT prefix through its first failure. Networker's
// session bundle keeps independent workload results and later valid RTT blocks.
function receiptResults(log, manifest, parse) {
    const result = parse(log, manifest);
    if (manifest.fixtureVersion < 5) return result;
    return {...result, cases:result.cases.map(({id,trials}) => {
        const index = trials.findIndex(trial => trial.rttError !== undefined);
        if (index < 0) return {id,trials};
        const {trial,rttError:error} = trials[index];
        return {id,trials:[...trials.slice(0,index),{trial,error}]};
    })};
}

function accept({auth,artifact,manifestBytes,placeBytes,rawBytes,parse,validateSubmission,hash}) {
    const {repository,pr,base,actor,permission,run,attempt}=auth;
    const {fixtureVersion} = JSON.parse(manifestBytes.toString("utf8"));
    check(fixtureVersions.includes(fixtureVersion), "Unsupported Studio transport fixture version");
    return validateSubmission({manifestBytes,placeBytes,rawBytes,parse:(log, manifest) => receiptResults(log, manifest, parse),
        context:{repository,pr,schemaVersion:1,fixtureVersion,scope,...artifact,
            manifestSha256:hash(manifestBytes)},
        provenance:{actor,permission,run,attempt,repository,workflowSha:base}});
}

async function validate(auth, env) {
    const artifact=bindArtifact(auth,env.CI_DEFAULT_BRANCH,gh);
    const {validateSubmission,hash}=require(path.resolve("dependencies/managed/packages/ci-packages/benchmark/submission.cjs"));
    const {parse}=require("../../../../tests/studio/transport-results.cjs");
    const manifestBytes=await fs.readFile(path.join(fixtureDirectory,manifestName));
    const placeBytes=await fs.readFile(path.join(fixtureDirectory,placeName));
    const rawBytes=Buffer.from(auth.request.raw,"utf8");
    const receipt=accept({auth,artifact,manifestBytes,placeBytes,rawBytes,parse,validateSubmission,hash});
    const manifest=JSON.parse(manifestBytes);
    await fs.mkdir(submissionDirectory,{recursive:true});
    await fs.writeFile(path.join(submissionDirectory,"studio-evidence.json"),
        JSON.stringify({receipt,manifest,raw:auth.request.raw})+"\n",{flag:"wx"});
    if (manifest.fixtureVersion >= 2) {
        const {summarizeSession}=require("../../../../tests/studio/session-summary.cjs");
        const summary=summarizeSession(parse(auth.request.raw,manifest));
        await fs.writeFile(path.join(submissionDirectory,"studio-session.json"),JSON.stringify(summary,null,2)+"\n",{flag:"wx"});
    }
}

async function persist(auth,env) {
    const file=path.join(submissionDirectory,"studio-evidence.json");
    const {receipt}=JSON.parse(await fs.readFile(file,"utf8"));
    const {repository,pr,base:workflowSha,actor,run,attempt}=auth;
    const fixture=bindArtifact(auth,env.CI_DEFAULT_BRANCH,gh);
    const {base,head,builder}=fixture;
    const rawSha256 = createHash("sha256").update(auth.request.raw,"utf8").digest("hex");
    check(receipt.repository===repository && receipt.pr===pr && receipt.base===base &&
        receipt.head===head && receipt.builder===builder &&
        receipt.fixtureArtifact?.run===fixture.run && receipt.fixtureArtifact.artifact===fixture.artifact &&
        receipt.submission?.workflowSha===workflowSha && receipt.submission.actor===actor && receipt.submission.run===run &&
        receipt.submission.attempt===attempt && receipt.submission.rawSha256 === rawSha256,
        "Validated evidence does not match this submission");
    const storage=require(path.resolve("dependencies/managed/packages/ci-packages/storage/storage.cjs"));
    await storage.withDrive(await storage.load(repository),repository,async store=>{
        const prefix=["benchmarks","studio","pr",pr,base,head,run+"-"+attempt].join("/");
        const saved=await store.put(prefix,file);
        console.log("Verified Studio evidence archive: "+saved.key);
    },env);
    await fs.writeFile(path.join(submissionDirectory,"receipt.json"),JSON.stringify(receipt)+"\n",{flag:"wx"});
    const comparison=compareInputs(auth,fixture,gh);
    await fs.writeFile(path.join(submissionDirectory,"comparison.json"),JSON.stringify(comparison)+"\n",{flag:"wx"});
    console.log("PR benchmark comparison eligibility: "+comparison.status);
    await fs.appendFile(env.GITHUB_OUTPUT,"comparison="+comparison.status+"\n");
}

async function main(env, mode) {
    const auth=await live(env);
    if (auth.request.file && mode !== "resolve") auth.request.raw = await readAttachment(auth.request.file);
    if (mode==="resolve") {
        if (auth.request.mode==="submit") bindArtifact(auth,env.CI_DEFAULT_BRANCH,gh);
        const values={mode:auth.request.mode,pr:auth.pr,base:auth.base,head:auth.head,
            run:auth.request.run??"",artifact:auth.request.artifact??"",profile:auth.request.profile??"pr",bounds:auth.request.bounds??"",
            fixture:fixtureName(auth.pr,auth.head,auth.attempt)};
        await fs.appendFile(env.GITHUB_OUTPUT,Object.entries(values).map(([key,value])=>key+"="+value+"\n").join(""));
    } else if (auth.request.mode==="submit" && mode==="validate") await validate(auth,env);
    else if (auth.request.mode==="submit" && mode==="persist") await persist(auth,env);
    else throw Error("Unexpected Studio operation");
}

module.exports={request,collect,readAttachment,authorize,bindArtifact,compareInputs,fixtureName,accept};
if (require.main===module) main(process.env,process.argv[2]).catch(e=>{
    console.error(e.message); process.exitCode=1;
});
