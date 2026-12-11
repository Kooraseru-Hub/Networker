"use strict";

const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const {fetchPackage, instance, moduleTree, packageInstances} = require("../network/benchmarks/imports.cjs");
const {competitors} = require("../network/benchmarks/competitors.json");

const {fetchStudioPackage} = require("./transport-packages.cjs");
const {instrumentProvider} = require("./transport-profile.cjs");
const {schedule, samples} = require("./transport/schedule.cjs");

const settings = require("../../config/studio-benchmark.json");
const root = path.resolve(__dirname, "../..");
const owned = "source/Networker/";
const sha = /^[a-f0-9]{40}$/;
const schemaVersion = 1, fixtureVersion = settings.methodology, scope = "studio-reliable-round-trip";
const pins = competitors.filter(spec => spec.kind !== "engine");
const libraries = ["NetworkerBase", "NetworkerCandidate", "RobloxRemoteEvent",
    "NetworkerBaseSchema", "NetworkerCandidateSchema", ...pins.map(pin => pin.name)];
const adapterIndex = require("./transport/adapters.json");
const adapterIds = Object.keys(adapterIndex);
if (adapterIds.length !== libraries.length || libraries.some(id=>!Object.hasOwn(adapterIndex,id)))
    throw Error("Transport adapter inventory does not match pinned libraries");
for (const spec of Object.values(adapterIndex)) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(spec.module) || typeof spec.mixed !== "boolean" || typeof spec.unreliable !== "boolean")
        throw Error("Invalid transport adapter declaration");
}
const unreliable = libraries.filter(id=>adapterIndex[id].unreliable);
const mixed = libraries.filter(id=>adapterIndex[id].mixed);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const source = (name, code) => instance(name, {head:code, children:new Map()});
const container = (kind, name, children) => '<Item class="' + kind + '"><Properties><string name="Name">' +
    name + '</string></Properties>' + children + '</Item>';
const entry = (side, kind) => source("StartTransportBenchmark",
    'require(game:GetService("ReplicatedStorage").NetworkerTests.TransportBenchmark).' + side + '()')
    .replace('class="ModuleScript"', 'class="' + kind + '"');

function benchmarkRunner() {
    return source("BenchmarkRunner",fs.readFileSync(path.join(__dirname,"benchmark","Runner.luau"),"utf8"));
}

function benchmarkModules(folder, name) {
    const files = fs.readdirSync(folder).filter(file=>file.endsWith(".bench.luau")).sort();
    if (!files.length || files.some(file=>!/^\d{2}-[A-Za-z][A-Za-z0-9]*\.bench\.luau$/.test(file)))
        throw Error("Invalid benchmark filenames");
    const names = files.map(file=>file.slice(0,-5));
    const inventory = source("BenchmarkInventory","return {"+names.map(moduleName=>JSON.stringify(moduleName)).join(",")+"}");
    const modules = files.map((file,index)=>source(names[index],fs.readFileSync(path.join(folder,file),"utf8"))).join("");
    return container("Folder",name,inventory+modules);
}

function transportModules() {
    const folder = path.join(__dirname,"transport");
    const read = file => fs.readFileSync(path.join(folder,file),"utf8");
    const adapterNames = [...new Set(Object.values(adapterIndex).map(spec=>spec.module))].sort();
    const actual = fs.readdirSync(path.join(folder,"Adapters")).filter(file=>file.endsWith(".luau")).sort();
    if (JSON.stringify(actual)!==JSON.stringify(adapterNames.map(name=>name+".luau")))
        throw Error("Transport adapter files do not match declarations");
    const adapters = container("Folder","Adapters",adapterNames.map(name=>source(name,read("Adapters/"+name+".luau"))).join(""));
    const benchmarks = benchmarkModules(path.join(folder,"Benchmarks"),"Benchmarks");
    const index = "return {"+libraries.map(id=>{
        const spec=adapterIndex[id];
        return "["+JSON.stringify(id)+"]={module="+JSON.stringify(spec.module)+",mixed="+spec.mixed+",unreliable="+spec.unreliable+"}";
    }).join(",")+"}";
    return source("TransportAdapterIndex",index)+source("TransportAdapterTypes",read("AdapterTypes.luau"))+
        source("TransportAdapterContext",read("AdapterContext.luau"))+source("TransportWorkloadTypes",read("WorkloadTypes.luau"))+
        benchmarkRunner()+adapters+benchmarks;
}

function git(args, directory) {
    return execFileSync("git", args, {cwd:directory, encoding:"utf8", maxBuffer:16 * 1024 * 1024,
        env:{...process.env,GIT_NO_REPLACE_OBJECTS:"1"}});
}

function readModules(revision, directory = root) {
    if (typeof revision !== "string" || !sha.test(revision) ||
        git(["rev-parse","--verify",revision + "^{commit}"],directory).trim() !== revision)
        throw Error("Expected exact Networker commit");
    const entries = git(["ls-tree","-rz",revision,"--",owned],directory).split("\0").filter(Boolean);
    if (!entries.length || entries.length > 512) throw Error("Invalid Networker source count");
    const sources = new Map();
    let totalBytes = 0;
    for (const entry of entries) {
        const row = /^(?:100644|100755) blob ([a-f0-9]{40})\tsource\/Networker\/(.+)$/.exec(entry);
        if (!row) throw Error("Unsupported Networker tree entry");
        const code = git(["cat-file","blob",row[1]],directory);
        totalBytes += Buffer.byteLength(code);
        if (totalBytes > 8 * 1024 * 1024) throw Error("Networker source too large");
        sources.set(row[2], code);
    }
    return sources;
}

function identity(env, directory) {
    const repository = env.BENCHMARK_REPOSITORY, pr = Number(env.BENCHMARK_PR);
    const base = env.BENCHMARK_BASE, head = env.BENCHMARK_HEAD, builder = env.BENCHMARK_BUILDER;
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository || "") || !/^[1-9][0-9]*$/.test(env.BENCHMARK_PR || "") ||
        !Number.isSafeInteger(pr) || ![base,head,builder].every(value => typeof value === "string" && sha.test(value)) ||
        base === head || git(["rev-parse","HEAD"],directory).trim() !== builder)
        throw Error("Expected an exact same-repository PR pair and checked-out trusted builder");
    const profile = env.BENCHMARK_STUDIO_PROFILE ?? "pr";
    if (!Object.hasOwn(settings.trials, profile)) throw Error("Unknown Studio benchmark profile");
    const configured = env.BENCHMARK_STUDIO_TRIALS ?? String(settings.trials[profile]);
    const trials = Number(configured);
    if (!/^[1-9][0-9]*$/.test(configured) || !Number.isSafeInteger(trials) || trials > 8)
        throw Error("Expected between 1 and 8 Studio trials");
    const cases = libraries.map(id => ({id, trials, samples, unit:"us"}));
    const {burstMessages, mixedLoadRate, maxSendsPerFrame, drainSeconds, quietSeconds} = settings;
    const bounds = env.BENCHMARK_STUDIO_BOUNDS;
    let loadRates = profile === "source" ? settings.sourceLoadRates : settings.loadRates;
    if (bounds) {
        const match = /^([1-9]\d{0,3}),([1-9]\d{0,3})$/.exec(bounds);
        const [low,high] = match?.slice(1).map(Number) ?? [];
        if (profile !== "source" || !match || high > 2000 || high - low < 3)
            throw Error("Invalid source sweep bounds");
        loadRates = Array.from({length:4}, (_,i)=>low+Math.floor((high-low)*i/3));
    }
    const loadSeconds = profile === "source" ? settings.sourceLoadSeconds : settings.loadSeconds;
    return {version:1,schemaVersion,fixtureVersion,repository,pr,base,head,builder,scope,cases,
        execution:{...schedule(libraries, [repository, pr, base, head, builder].join("/"), trials),
            profile, trials, refinements:profile === "source" ? 3 : 0, bursts:burstMessages, loadRates, loadSeconds, mixedLoadRate, maxSendsPerFrame, drainSeconds, quietSeconds, unreliable, mixed}};
}

function fetchProvider(pin, directory) {
    return pin.asset ? fetchStudioPackage(pin, directory) : fetchPackage(pin,directory);
}

// Instrument exact recognized code in the diagnostic fixture only.
function instrumentOwned(modules, subject) {
    const file = "Internal/Event.luau";
    let code = modules.get(file);
    if (!code) return modules;
    const encode = "\t\tconst data = serializer.Encode(payload)";
    const decode = "\t\tconst ok, value = pcall(serializer.Decode, payload)";
    const dispatch = "\t\tfor _, callback in callbacks do";
    function scope(line, name) {
        const label = JSON.stringify(subject+" "+name);
        return "\t\tdebug.profilebegin("+label+")\n"+line+"\n\t\tdebug.profileend()";
    }
    if ([encode,decode,dispatch].some(anchor=>code.split(anchor).length!==2)) return modules;
    const end = "\n\tend\n\n\t--- Sends from the client";
    if (code.split(end).length!==2) return modules;
    code = code.replace(encode,scope(encode,"encode")).replace(decode,scope(decode,"decode"))
        .replace(dispatch,"\t\tdebug.profilebegin("+JSON.stringify(subject+" dispatch")+")\n"+dispatch)
        .replace(end,"\n\t\tdebug.profileend()"+end);
    return new Map(modules).set(file,code);
}

function transport(output, fetch = fetchProvider, env = process.env, directory = root) {
    const manifest = identity(env,directory);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-"));
    try {
        for (const pin of pins) {
            if (!(pin.import && sha.test(pin.revision) || pin.asset))
                throw Error("Missing Studio package pin: " + pin.name);
        }
        const diagnosticPackages = new Map();
        const packages = pins.map(spec => {
            const {name} = spec;
            let imported;
            try {
                imported = fetch(spec, path.join(temp, name));
            } catch (error) {
                console.warn(name + " fixture unavailable: " + (error.code || error.name || "import error"));
                const unavailable = source(name + "FixtureError", 'return "Pinned package could not be prepared"');
                diagnosticPackages.set(name,{xml:unavailable,available:false,applied:[],missing:[],recognized:false});
                return unavailable;
            }
            if (name === "ByteNetMax") {
                // ByteNet and ByteNet Max publish identical folder names. Isolate only the
                // fixture's replication identity and preserve all data and scheduling paths.
                const file = "replicated/values.luau";
                const code = imported.sources.get(file);
                if (code?.split('"BytenetStorage"').length !== 3)
                    throw Error("Unexpected ByteNet Max replication folder contract");
                imported.sources.set(file, code.replaceAll('"BytenetStorage"', '"ByteMaxStorage"'));
            }
            const notices = [imported, ...imported.dependencies].map((dep, index) => source("License" + index,
                "return " + JSON.stringify(dep.license))).join("");
            const licenses = container("Folder", name + "Licenses", notices);
            if (manifest.execution.profile === "source") {
                const instrumented = instrumentProvider(imported.sources,name);
                diagnosticPackages.set(name,{xml:packageInstances(name,{...imported,sources:instrumented.sources})+licenses,
                    available:true,applied:instrumented.applied,missing:instrumented.missing,recognized:instrumented.recognized});
            }
            return packageInstances(name, imported) + licenses;
        }).join("");
        manifest.pins = Object.fromEntries(pins.map(pin => [pin.name, {repository:pin.repository,revision:pin.revision,release:pin.release,assetDigest:pin.asset?.digest,
            dependencies:(pin.import?.dependencies ?? []).map(({name,repository,revision}) => ({name,repository,revision}))}]));
        const modules = instance("NetworkerBase",moduleTree(readModules(manifest.base,directory))) +
            instance("NetworkerCandidate",moduleTree(readModules(manifest.head,directory))) + packages;
        const blocks = JSON.stringify(manifest.execution.blocks).replaceAll("[", "{").replaceAll("]", "}");
        const {profile, refinements, warmup, samples, bursts, loadRates, loadSeconds, mixedLoadRate, maxSendsPerFrame, drainSeconds, quietSeconds} = manifest.execution;
        const luaArray = array => JSON.stringify(array).replaceAll("[", "{").replaceAll("]", "}");
        const execution = "return {profile=" + JSON.stringify(profile) + ", refinements=" + refinements + ", blocks=" + blocks + ", warmup=" + warmup +
            ", samples=" + samples + ", bursts=" + luaArray(bursts) +
            ", loadRates=" + luaArray(loadRates) + ", loadSeconds=" + loadSeconds +
            ", mixedLoadRate=" + mixedLoadRate + ", maxSendsPerFrame=" + maxSendsPerFrame + ", drainSeconds=" + drainSeconds +
            ", quietSeconds=" + quietSeconds + ", unreliable=" + luaArray(unreliable) + ", mixed=" + luaArray(mixed) + "}";
        const driver = container("Folder","NetworkerTests",source("TransportLibraries","return "+JSON.stringify(libraries).replace("[","{").replace("]","}"))+
            source("TransportSchedule", execution) + transportModules() + source("TransportBenchmark",
            fs.readFileSync(path.join(__dirname,"transport","Driver.luau"),"utf8")));
        const workspace = '<Item class="Workspace"><Properties><string name="Name">Workspace</string><token name="UseNewLuauTypeSolver">2</token></Properties></Item>';
        // Configure services in the place before any client joins, not in a late script.
        const players = '<Item class="Players"><Properties><string name="Name">Players</string><bool name="CharacterAutoLoads">false</bool></Properties></Item>';
        // Technology=Unified is the serialized migration marker, not a runtime API.
        const lighting = '<Item class="Lighting"><Properties><string name="Name">Lighting</string><token name="Technology">5</token><token name="LightingStyle">1</token><bool name="PrioritizeLightingQuality">false</bool></Properties></Item>';
        const client = container("StarterPlayer","StarterPlayer",
            container("StarterPlayerScripts","StarterPlayerScripts",entry("client","LocalScript")));
        const server = container("ServerScriptService","ServerScriptService",entry("server","Script"));
        manifest.fixture = hash(JSON.stringify(manifest) + workspace + players + lighting + modules + driver + server + client);
        const marker = source("TransportFixtureIdentity","return " + JSON.stringify(manifest.fixture));
        const replicated = container("ReplicatedStorage","ReplicatedStorage",marker + modules + driver);
        const place = '<roblox version="4"><External>null</External><External>nil</External>' + workspace + players + lighting +
            replicated + server + client + "</roblox>";
        manifest.placeSha256 = hash(place);
        fs.mkdirSync(path.dirname(output), {recursive:true});
        fs.writeFileSync(output,place);
        fs.writeFileSync(output + ".json",JSON.stringify(manifest,null,2) + "\n");
        if (manifest.execution.profile === "source") {
            const fanoutSource = fs.readFileSync(path.join(__dirname,"transport","Fanout.luau"),"utf8");
            const fanout = source("TransportBenchmark",fanoutSource)+benchmarkRunner()+
                source("FanoutTypes",fs.readFileSync(path.join(__dirname,"transport","FanoutTypes.luau"),"utf8"))+
                benchmarkModules(path.join(__dirname,"transport","FanoutBenchmarks"),"FanoutBenchmarks");
            const baseModules = readModules(manifest.base,directory);
            const headModules = readModules(manifest.head,directory);
            const profiledBase = instrumentOwned(baseModules,"NetworkerBase");
            const profiledHead = instrumentOwned(headModules,"NetworkerCandidate");
            // Generate one isolated diagnostic playtest per subject plus native
            // control. Diagnostic logs have a distinct prefix and cannot be
            // consumed by the ordinary evidence collector.
            const diagnosticDir = path.join(path.dirname(output),"diagnostics");
            fs.mkdirSync(diagnosticDir,{recursive:true});
            for (const subject of libraries) {
                const selected = subject === "RobloxRemoteEvent" ? [subject] : ["RobloxRemoteEvent",subject];
                const moduleName = subject.replace(/Schema$/, "");
                const ownedSource = moduleName === "NetworkerBase" ? profiledBase :
                    moduleName === "NetworkerCandidate" ? profiledHead : null;
                const originalOwned = moduleName === "NetworkerBase" ? baseModules : headModules;
                const entry = diagnosticPackages.get(subject);
                const diagnosticSubjects = ownedSource ? instance(moduleName,moduleTree(ownedSource)) : (entry?.xml ?? "");
                const selectedLua = luaArray(selected);
                const unreliableLua = luaArray(selected.filter(id=>unreliable.includes(id)));
                const mixedLua = luaArray(selected.filter(id=>mixed.includes(id)));
                const diagnosticExecution = "return {profile=\"source\", refinements=0, blocks={"+selectedLua+
                    "}, warmup="+warmup+", samples="+samples+", bursts="+luaArray(bursts)+
                    ", loadRates="+luaArray(loadRates)+", loadSeconds="+loadSeconds+", mixedLoadRate="+mixedLoadRate+
                    ", maxSendsPerFrame="+maxSendsPerFrame+", drainSeconds="+drainSeconds+", quietSeconds="+quietSeconds+
                    ", unreliable="+unreliableLua+", mixed="+mixedLua+"}";
                const diagnosticDriver = container("Folder","NetworkerTests",source("TransportLibraries","return "+selectedLua)+
                    source("TransportSchedule",diagnosticExecution)+source("TransportDiagnostic","return true")+
                    transportModules()+source("TransportBenchmark",fs.readFileSync(path.join(__dirname,"transport","Driver.luau"),"utf8")));
                const metadata = {diagnostic:true,subject,base:manifest.base,head:manifest.head,builder:manifest.builder,
                    available:entry?.available ?? true,recognized:entry?.recognized ?? false,
                    flushScopes:entry?.applied ?? [],unmatchedFlushScopes:entry?.missing ?? [],
                    ownedScopes:ownedSource!==null && ownedSource!==originalOwned,
                    scope:"studio-diagnostic-only"};
                metadata.fixture = hash(JSON.stringify(metadata)+workspace+players+lighting+diagnosticSubjects+diagnosticDriver+server+client);
                const diagnosticStorage = container("ReplicatedStorage","ReplicatedStorage",
                    source("TransportFixtureIdentity","return "+JSON.stringify(metadata.fixture))+diagnosticSubjects+diagnosticDriver);
                const diagnosticPlace = '<roblox version="4"><External>null</External><External>nil</External>'+
                    workspace+players+lighting+diagnosticStorage+server+client+"</roblox>";
                const file = path.join(diagnosticDir,subject+".rbxlx");
                metadata.placeSha256 = hash(diagnosticPlace);
                fs.writeFileSync(file,diagnosticPlace);
                fs.writeFileSync(file+".json",JSON.stringify(metadata,null,2)+"\n");
            }
            for (const [filename,baseSource,headSource] of [
                ["Fanout.rbxlx",baseModules,headModules],
                ["FanoutProfiled.rbxlx",profiledBase,profiledHead],
            ]) {
                const subjects = instance("NetworkerBase",moduleTree(baseSource)) +
                    instance("NetworkerCandidate",moduleTree(headSource));
                const fixture = hash(JSON.stringify({base:manifest.base,head:manifest.head,builder:manifest.builder,filename}) +
                    workspace + players + lighting + subjects + fanout + server + client);
                const fanoutStorage = container("ReplicatedStorage","ReplicatedStorage",subjects +
                    source("FanoutIdentity","return "+JSON.stringify(fixture)) + container("Folder","NetworkerTests",fanout));
                const fanoutPlace = '<roblox version="4"><External>null</External><External>nil</External>' +
                    workspace + players + lighting + fanoutStorage + server + client + "</roblox>";
                const fanoutPath = path.join(path.dirname(output),filename);
                fs.writeFileSync(fanoutPath,fanoutPlace);
                fs.writeFileSync(fanoutPath+".json",JSON.stringify({fixture,base:manifest.base,head:manifest.head,
                    builder:manifest.builder,profiled:{NetworkerBase:baseSource!==baseModules,NetworkerCandidate:headSource!==headModules},
                    placeSha256:hash(fanoutPlace)},null,2)+"\n");
            }
        }
        for (const tool of ["studio-log.cjs", "transport-results.cjs", "session-summary.cjs", "fanout-results.cjs", "studio-playtest.luau"])
            fs.copyFileSync(path.join(__dirname,tool),path.join(path.dirname(output),tool));
        return manifest;
    } finally {
        fs.rmSync(temp,{recursive:true,force:true});
    }
}

module.exports = {transport,readModules,instrumentOwned};
if (require.main === module) transport(process.argv[2] || "build/artifacts/tests/studio/Transport.rbxlx");
