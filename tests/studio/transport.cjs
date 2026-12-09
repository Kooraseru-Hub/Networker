"use strict";

const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const {fetchPackage, instance, moduleTree, packageInstances} = require("../network/benchmarks/imports.cjs");
const {competitors} = require("../network/benchmarks/competitors.json");

const {fetchStudioPackage} = require("./transport-packages.cjs");
const {schedule, trials, samples} = require("./transport/schedule.cjs");

const root = path.resolve(__dirname, "../..");
const owned = "source/Networker/";
const sha = /^[a-f0-9]{40}$/;
const schemaVersion = 1, fixtureVersion = 4, scope = "studio-reliable-round-trip";
const pins = competitors.filter(spec => spec.kind !== "engine");
const libraries = ["NetworkerBase", "NetworkerCandidate", "RobloxRemoteEvent", ...pins.map(pin => pin.name)];
const cases = libraries.map(id => ({id, trials, samples, unit:"us"}));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const source = (name, code) => instance(name, {head:code, children:new Map()});
const container = (kind, name, children) => '<Item class="' + kind + '"><Properties><string name="Name">' +
    name + '</string></Properties>' + children + '</Item>';
const entry = (side, kind) => source("StartTransportBenchmark",
    'require(game:GetService("ReplicatedStorage").NetworkerTests.TransportBenchmark).' + side + '()')
    .replace('class="ModuleScript"', 'class="' + kind + '"');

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
    return {version:1,schemaVersion,fixtureVersion,repository,pr,base,head,builder,scope,cases,
        execution:{...schedule(libraries, [repository, pr, base, head, builder].join("/")), bursts:[16,64],reliableGroup:16,reliableSpacing:0.4,unreliable:["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"]}};
}

function fetchProvider(pin, directory) {
    return pin.asset ? fetchStudioPackage(pin, directory) : fetchPackage(pin,directory);
}

function transport(output, fetch = fetchProvider, env = process.env, directory = root) {
    const manifest = identity(env,directory);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-"));
    try {
        for (const pin of pins) {
            if (!(pin.import && sha.test(pin.revision) || pin.asset))
                throw Error("Missing Studio package pin: " + pin.name);
        }
        const packages = pins.map(spec => {
            const {name} = spec;
            let imported;
            try {
                imported = fetch(spec, path.join(temp, name));
            } catch (error) {
                console.warn(name + " fixture unavailable: " + (error.code || error.name || "import error"));
                return source(name + "FixtureError", 'return "Pinned package could not be prepared"');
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
            return packageInstances(name, imported) + container("Folder", name + "Licenses", notices);
        }).join("");
        manifest.pins = Object.fromEntries(pins.map(pin => [pin.name, {repository:pin.repository,revision:pin.revision,release:pin.release,assetDigest:pin.asset?.digest,
            dependencies:(pin.import?.dependencies ?? []).map(({name,repository,revision}) => ({name,repository,revision}))}]));
        const modules = instance("NetworkerBase",moduleTree(readModules(manifest.base,directory))) +
            instance("NetworkerCandidate",moduleTree(readModules(manifest.head,directory))) + packages;
        const blocks = JSON.stringify(manifest.execution.blocks).replaceAll("[", "{").replaceAll("]", "}");
        const execution = "return {blocks=" + blocks + ", warmup=" + manifest.execution.warmup +
            ", samples=" + manifest.execution.samples + ", bursts={" + manifest.execution.bursts.join(",") +
            "}, reliableGroup=" + manifest.execution.reliableGroup + ", reliableSpacing=" + manifest.execution.reliableSpacing +
            ", unreliable={" + manifest.execution.unreliable.map(name => JSON.stringify(name)).join(",") + "}}";
        const driver = container("Folder","NetworkerTests",source("TransportLibraries","return "+JSON.stringify(libraries).replace("[","{").replace("]","}"))+
            source("TransportSchedule", execution) + source("TransportBenchmark",
            fs.readFileSync(path.join(__dirname,"transport","Driver.luau"),"utf8")));
        const workspace = '<Item class="Workspace"><Properties><string name="Name">Workspace</string><token name="UseNewLuauTypeSolver">2</token></Properties></Item>';
        const client = container("StarterPlayer","StarterPlayer",
            container("StarterPlayerScripts","StarterPlayerScripts",entry("client","LocalScript")));
        const server = container("ServerScriptService","ServerScriptService",entry("server","Script"));
        manifest.fixture = hash(JSON.stringify(manifest) + workspace + modules + driver + server + client);
        const marker = source("TransportFixtureIdentity","return " + JSON.stringify(manifest.fixture));
        const replicated = container("ReplicatedStorage","ReplicatedStorage",marker + modules + driver);
        const place = '<roblox version="4"><External>null</External><External>nil</External>' + workspace +
            replicated + server + client + "</roblox>";
        manifest.placeSha256 = hash(place);
        fs.mkdirSync(path.dirname(output), {recursive:true});
        fs.writeFileSync(output,place);
        fs.writeFileSync(output + ".json",JSON.stringify(manifest,null,2) + "\n");
        for (const tool of ["studio-log.cjs", "transport-results.cjs", "studio-playtest.luau"])
            fs.copyFileSync(path.join(__dirname,tool),path.join(path.dirname(output),tool));
        return manifest;
    } finally {
        fs.rmSync(temp,{recursive:true,force:true});
    }
}

module.exports = {transport,readModules};
if (require.main === module) transport(process.argv[2] || "build/artifacts/tests/studio/Transport.rbxlx");
