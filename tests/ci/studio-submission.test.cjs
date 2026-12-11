"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {request,authorize,bindArtifact,compareInputs,fixtureName}=require("../../.github/components/quality/benchmark/studio-submission.cjs");

const repository="Kooraseru-Hub/Networker";
const base="a".repeat(40), head="b".repeat(40);
const user={type:"User",id:17,login:"reviewer"};
const env={GITHUB_REPOSITORY:repository,GITHUB_EVENT_NAME:"issue_comment",GITHUB_REF:"refs/heads/source",
    GITHUB_SHA:base,GITHUB_RUN_ID:"200",GITHUB_RUN_ATTEMPT:"1",GITHUB_ACTOR:user.login,
    GITHUB_TRIGGERING_ACTOR:user.login,CI_DEFAULT_BRANCH:"source"};
const root="repos/"+repository, actions=root+"/actions";
const body="/benchmark studio submit 100 300\n\n```text\nRAW STUDIO LOG\n```";
const comment={id:99,user,issue_url:"https://api.github.com/"+root+"/issues/29",body,updated_at:"date"};
const event={action:"created",issue:{number:29,pull_request:{}},comment};
const repo={full_name:repository};
const facts={
    [root+"/issues/comments/99"]:comment,
    [root+"/collaborators/reviewer/permission"]:{role_name:"triage",user},
    [root+"/pulls/29"]:{number:29,state:"open",draft:false,base:{sha:base,repo,ref:"source"},head:{sha:head,repo}},
    [root+"/git/ref/heads/source"]:{object:{sha:base}},
    [actions+"/runs/100"]:{id:100,event:"issue_comment",path:".github/workflows/studio-benchmark.yml",
        head_branch:"source",head_sha:base,head_repository:repo,status:"completed",conclusion:"success",run_attempt:1},
    [actions+"/artifacts/300"]:{id:300,workflow_run:{id:100,head_sha:base},expired:false,
        name:fixtureName(29,head,1),size_in_bytes:1024,digest:"sha256:"+"c".repeat(64)},
};
const read=(changed={})=>key=>Object.hasOwn(changed,key)?changed[key]:facts[key];

test("accepts only one bounded prepare or submit command",()=>{
    assert.deepEqual(request("/benchmark studio prepare"),{mode:"prepare"});
    assert.deepEqual(request("/benchmark studio prepare source"),{mode:"prepare",profile:"source"});
    assert.throws(()=>request("/benchmark studio prepare arbitrary"),/Use/);
    assert.deepEqual(request("/benchmark studio prepare source 960 1920"),
        {mode:"prepare",profile:"source",bounds:"960,1920"});
    assert.throws(()=>request("/benchmark studio prepare source 120 121"),/bounds/);
    assert.throws(()=>request("/benchmark studio prepare source 120 2001"),/bounds/);
    assert.deepEqual(request(body),{mode:"submit",run:100,artifact:300,raw:"RAW STUDIO LOG"});
    for(const input of ["hello","/benchmark studio submit 1 2\nraw",body+"\nextra",
        body.replace("100","9007199254740999"),body.replace("RAW","x".repeat(62100))]) assert.throws(()=>request(input));
});

test("authenticates triage, the original PR comment and its exact pair",()=>{
    const a=authorize(env,event,read());
    assert.deepEqual([a.repository,a.pr,a.base,a.head,a.actor,a.permission],[repository,29,base,head,"reviewer","triage"]);
    assert.throws(()=>authorize(env,event,read({[root+"/collaborators/reviewer/permission"]:{role_name:"read",user}})),/Triage/);
    assert.throws(()=>authorize({...env,GITHUB_TRIGGERING_ACTOR:"someone-else"},event,read()),/actor/);
    assert.throws(()=>authorize(env,event,read({[root+"/issues/comments/99"]:{...comment,updated_at:"later"}})),/changed/);
    assert.throws(()=>authorize(env,event,read({[root+"/git/ref/heads/source"]:{object:{sha:head}}})),/Accepted source/);
});

test("binds an immutable artifact to the successful trusted workflow and PR pair",()=>{
    const a=authorize(env,event,read());
    assert.deepEqual(bindArtifact(a,"source",read()),{run:100,artifact:300,builder:base,base,head});
    for(const patch of [{expired:true},{name:fixtureName(30,head,1)},{digest:""},{workflow_run:{id:102,head_sha:base}}])
        assert.throws(()=>bindArtifact(a,"source",read({[actions+"/artifacts/300"]:{...facts[actions+"/artifacts/300"],...patch}})),/exact PR/);
    assert.throws(()=>bindArtifact(a,"source",read({[actions+"/runs/100"]:{...facts[actions+"/runs/100"],event:"pull_request"}})),/Untrusted/);
});


test("a follow-up artifact requires the trusted workflow path and exact pair",()=>{
    const a=authorize(env,event,read());
    const run=facts[actions+"/runs/100"];
    assert.deepEqual(bindArtifact(a,"source",read({
        [actions+"/runs/100"]:{...run,event:"workflow_run",path:".github/workflows/review.yml"}
    })),{run:100,artifact:300,builder:base,base,head});
    assert.throws(()=>bindArtifact(a,"source",read({
        [actions+"/runs/100"]:{...run,event:"workflow_run",path:".github/workflows/ci.yml"}
    })),/Untrusted/);
});

test("codec failure does not invalidate a successfully uploaded Studio fixture",()=>{
    const a=authorize(env,event,read());
    const run=facts[actions+"/runs/100"];
    const jobs=actions+"/runs/100/attempts/1/jobs?per_page=100";
    const failure={...run,event:"workflow_run",path:".github/workflows/review.yml",conclusion:"failure"};
    assert.deepEqual(bindArtifact(a,"source",read({
        [actions+"/runs/100"]:failure,[jobs]:{jobs:[
            {name:"Measure PR codecs / Compare base and head in Roblox",conclusion:"failure"},
            {name:"Prepare Studio fixture / Build reviewer fixture",conclusion:"success"}
        ]}
    })),{run:100,artifact:300,builder:base,base,head});
    assert.throws(()=>bindArtifact(a,"source",read({
        [actions+"/runs/100"]:failure,[jobs]:{jobs:[{name:"Prepare Studio fixture / Build reviewer fixture",conclusion:"failure"}]}
    })),/Untrusted/);
});

test("long evidence joins ordered chunks from the same reviewer and PR",()=>{
    const {collect}=require("../../.github/components/quality/benchmark/studio-submission.cjs");
    const command=request("/benchmark studio submit 100 300 parts 95 96");
    const chunks=Object.fromEntries([95,96].map(id=>[root+"/issues/comments/"+id,
        {...comment,id,body:"```text\nrow "+id+"\n```"}]));
    assert.deepEqual(collect(command,comment,read(chunks),root),
        {mode:"submit",run:100,artifact:300,raw:"row 95\nrow 96"});
    const key=root+"/issues/comments/96";
    assert.throws(()=>collect(command,comment,read({...chunks,[key]:{...chunks[key],user:{...user,id:18}}}),root),/submitting reviewer/);
    assert.throws(()=>request("/benchmark studio submit 100 300 parts 95 95"),/repeated/);
});


test("reads a bounded public GitHub text attachment from an authenticated submission",async()=>{
    const {readAttachment}=require("../../.github/components/quality/benchmark/studio-submission.cjs");
    const url="https://github.com/user-attachments/files/123/transport.txt";
    assert.deepEqual(request("/benchmark studio submit 100 300 file\n\n[transport.txt]("+url+")"),
        {mode:"submit",run:100,artifact:300,file:url});
    assert.deepEqual(request("/benchmark studio submit 100 300 file\n"+url),
        {mode:"submit",run:100,artifact:300,file:url});
    assert.throws(()=>request("/benchmark studio submit 100 300 file\n[file here]"),/Replace/);
    assert.throws(()=>request("/benchmark studio submit 100 300 file\nhttps://example.com/log.txt"),/attachment/);
    const calls=[];
    const raw=await readAttachment(url,async(destination,options)=>{
        calls.push(destination.hostname);
        assert.equal(options.redirect,"manual");
        return calls.length===1 ? Response.redirect("https://objects.githubusercontent.com/evidence") : new Response("RAW");
    });
    assert.equal(raw,"RAW");
    assert.deepEqual(calls,["github.com","objects.githubusercontent.com"]);
    await assert.rejects(readAttachment(url,async()=>Response.redirect("https://example.com/file")),/Untrusted/);
    const limit = 8 * 1024 * 1024;
    assert.equal((await readAttachment(url,async()=>new Response("x".repeat(limit)))).length,limit);
    await assert.rejects(readAttachment(url,async()=>new Response("x".repeat(limit+1))),/exceeds/);
});

test("source and candidate may advance independently of the fixture",()=>{
    const workflowSha="d".repeat(40), currentHead="e".repeat(40);
    const pull=facts[root+"/pulls/29"];
    const history=root+"/compare/"+base+"..."+workflowSha+"?per_page=1";
    const changes={
        [root+"/pulls/29"]:{...pull,head:{...pull.head,sha:currentHead}},
        [root+"/git/ref/heads/source"]:{object:{sha:workflowSha}},
        [history]:{status:"ahead",merge_base_commit:{sha:base}},
    };
    const auth=authorize({...env,GITHUB_SHA:workflowSha},event,read(changes));
    assert.deepEqual([auth.base,auth.head],[workflowSha,currentHead]);
    const fixture=bindArtifact(auth,"source",read(changes));
    assert.deepEqual(fixture,{run:100,artifact:300,builder:base,base,head});
    assert.throws(()=>bindArtifact(auth,"source",read({...changes,[history]:{status:"diverged"}})),/outside accepted/);
    const tree=revision=>root+"/git/trees/"+revision+"?recursive=1";
    const contents=(source,driver)=>({truncated:false,tree:[
        {path:"source/Networker/init.luau",mode:"100644",sha:source},
        {path:"tests/studio/transport/Driver.luau",mode:"100644",sha:driver},
    ]});
    const trees={
        [tree(base)]:contents(base,base),[tree(workflowSha)]:contents(base,base),
        [tree(head)]:contents(head,head),[tree(currentHead)]:contents(head,currentHead),
    };
    assert.equal(compareInputs(auth,fixture,read(trees)).status,"comparable");
    assert.equal(compareInputs(auth,fixture,read({...trees,[tree(currentHead)]:contents(currentHead,head)})).status,"stale");
    assert.equal(compareInputs(auth,fixture,read({...trees,[tree(workflowSha)]:contents(base,workflowSha)})).status,"stale");
    assert.equal(compareInputs(auth,fixture,read({})).status,"unverified");
});
