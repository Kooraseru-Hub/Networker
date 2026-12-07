"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");

const fixture = path.join(__dirname, "transport");
const maximum = 20 * 1024 * 1024;
const lune = {
    url: "https://github.com/lune-org/lune/releases/download/v0.11.2/lune-0.11.2-linux-x86_64.zip",
    digest: "319d7ffaca3a0c18ce3bea918f05a9c4d92baec66b9dde4b497d528bdead6b7e",
    entry: "lune",
    format: "zip",
};

function execute(command, args, options = {}) {
    return execFileSync(command,args,{timeout:60000,maxBuffer:maximum,
        stdio:["ignore","pipe","pipe"],...options});
}

const curl = ["--fail","--location","--silent","--show-error","--proto","=https","--proto-redir","=https",
    "--retry","2","--retry-delay","1","--retry-max-time","100","--max-time","40"];

function download(asset, directory, name) {
    fs.mkdirSync(directory,{recursive:true});
    const file = path.join(directory,name);
    if (!fs.existsSync(file)) {
        execute("curl",[...curl,"--max-filesize",String(maximum),"--output",file,...(asset.headers ?? []),asset.url],
            {timeout:125000});
    }
    if (createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== asset.digest)
        throw Error("Release asset digest mismatch");
    return file;
}

function executable(asset,directory,name) {
    const archive = download(asset,directory,name+".archive");
    const extract = asset.format === "zip" ? ["unzip",["-p",archive,asset.entry]] :
        ["tar",["-xOf",archive,asset.entry]];
    const program = path.join(directory,name);
    fs.writeFileSync(program,execute(...extract),{mode:0o700});
    return program;
}

function generated(pin, directory) {
    const compiler = executable(pin.asset,directory,"compiler");
    const input = path.join(fixture,"generated",pin.name + pin.asset.extension);
    const local = "./" + path.basename(input);
    fs.copyFileSync(input,path.join(directory,local));
    execute(compiler,[local],{cwd:directory});
    return new Map(["Client","Server"].map(side => [side+".luau",
        fs.readFileSync(path.join(directory,pin.name+side+".luau"),"utf8")])
        .concat([["init.luau",'local run = game:GetService("RunService"); return require(if run:IsServer() then script.Server else script.Client)']]));
}

function models(pin,directory) {
    const model = download(pin.asset,directory,"package.rbxm");
    const program = executable(lune,directory,"lune");
    const script = path.join(directory,"model-sources.luau");
    fs.copyFileSync(path.join(fixture,"model-sources.luau.txt"),script);
    return new Map(Object.entries(JSON.parse(execute(program,["run",script,model],{encoding:"utf8"}))));
}

const modulePath = /^(?:[a-z0-9_@.-]+\/)*[a-z0-9_@.-]+\.lua[u]?$/i;

function moduleArchive(asset,directory,name) {
    const archive = download(asset,directory,name+".archive");
    const tar = asset.format === "tar";
    const list = tar ? execute("tar",["-tf",archive],{encoding:"utf8"}) :
        execute("unzip",["-Z","-1",archive],{encoding:"utf8"});
    const prefix = asset.root ? asset.root + "/" : "";
    const files = list.split(/\r?\n/).filter(file => file.startsWith(prefix) && /\.lua[u]?$/.test(file));
    if (!files.length || files.length > 512 || new Set(files).size !== files.length)
        throw Error("Invalid release module list");
    return new Map(files.map(file => {
        const relative = file.slice(prefix.length);
        if (!modulePath.test(relative) || relative.split("/").some(part => part === "." || part === ".."))
            throw Error("Invalid release module path");
        const source = tar ? execute("tar",["-xOf",archive,"--",file],{encoding:"utf8"}) :
            execute("unzip",["-p",archive,file],{encoding:"utf8"});
        return [relative,source];
    }));
}

const flameworkRuntime = {
    url:"https://registry.npmjs.org/roblox-ts/-/roblox-ts-3.0.0.tgz",
    digest:"94e7ee8db40d0fab605601312838ca8d6d72242e78a8f01e02467f53c4232757",
    format:"tar",root:"package/include",
};
const flameworkDependencies = {
    services:{version:"1.1.5",digest:"5f256f96b15dd65ad77b3dbb5c85b6c361044ea94dd4955f970703351a509cf5"},
    signal:{version:"1.0.3",digest:"27cea07fc427c6df32acb050ae450c185bfe4e1eb637bba51aa602c6320e879d"},
};

function flamework(pin,directory) {
    const sources = moduleArchive(pin.asset,directory,"package");
    const runtime = moduleArchive(flameworkRuntime,directory,"roblox-ts");
    for (const file of ["RuntimeLib.lua","Promise.lua"])
        sources.set(file,runtime.get(file));
    for (const [name,{version,digest}] of Object.entries(flameworkDependencies)) {
        const url = "https://registry.npmjs.org/@rbxts/"+name+"/-/"+name+"-"+version+".tgz";
        const files = moduleArchive({url,digest,format:"tar",root:"package"},directory,name);
        sources.set("node_modules/@rbxts/"+name+"/init.lua",files.get("init.lua"));
    }
    // Bootstrap the published event module with the original roblox-ts runtime.
    // The fixture supplies the same metadata shape as the network transformer.
    sources.set("init.luau",`local TS = require(script.RuntimeLib)
return TS.import(script, script, "events", "createNetworkingEvent").createNetworkingEvent`);
    return sources;
}

function fetchStudioPackage(pin,directory) {
    const source = pin.asset.type === "compiler" ? generated(pin,directory) :
        pin.asset.type === "model" ? models(pin,directory) :
            pin.asset.type === "flamework" ? flamework(pin,directory) : moduleArchive(pin.asset,directory,"package");
    const license = pin.asset.notice ?? execute("curl",[...curl,"--max-filesize","65536",
        "https://raw.githubusercontent.com/"+pin.repository+"/"+pin.revision+"/LICENSE"],{encoding:"utf8",timeout:125000});
    if (!/permission (?:is hereby granted|to use)/i.test(license)) throw Error("Missing release license");
    if (source.size > 512 || [...source.values()].reduce((bytes,text) => bytes + Buffer.byteLength(text),0) > 8 * 1024 * 1024)
        throw Error("Release module tree exceeds fixture limits");
    return {sources:source,license,dependencies:[]};
}

module.exports = {fetchStudioPackage, moduleArchive};
