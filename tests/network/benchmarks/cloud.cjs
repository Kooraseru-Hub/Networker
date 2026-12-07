"use strict";

const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { build } = require("../../studio/build.cjs");
const { parse } = require("./results.cjs");
const { readLogs, diagnosticLines } = require("./task-logs.cjs");
const { createRequest } = require("./cloud-request.cjs");
const imports = require("./imports.cjs");
const importMatrix = require("./import-matrix.cjs");
const { comparisonCompetitors, parseCodec, engine, scope } = require("./codec-results.cjs");
const roster = require("./competitors.json").competitors;

async function measureCodecs(run, engineId) {
    const comparisons = [];
    const cases = [];
    for (const {name, kind, revision} of roster) {
        if (kind === "engine") continue;
        if (!comparisonCompetitors.includes(name)) {
            cases.push({name, revision, status:"unavailable", reason:"No equivalent standalone codec adapter"});
            continue;
        }
        try {
            const lines = await measureOnEngine(() => run(name), engineId, "codec comparison " + name);
            comparisons.push(parseCodec(lines, name));
            cases.push({name, revision, scope:scope(name), status:"measured"});
        } catch (error) {
            const reason = String(error.message).slice(0, 2000);
            console.warn(name + " codec case failed: " + reason);
            cases.push({name, revision, scope:scope(name), status:"failed", reason});
        }
    }
    return {comparisons, cases};
}

async function measureOnEngine(run, expected, stage) {
    for (let attempt = 1; attempt <= 3; attempt++) {
        const lines = await run();
        const actual = engine(lines);
        if (actual === expected) return lines;
        console.log(stage + ": discarded Roblox engine " + actual + "; expected " + expected + " (attempt " + attempt + "/3)");
    }
    throw new Error(stage + ": Roblox did not return to expected engine " + expected);
}

async function main() {
    const { ROBLOX_TEST_API_KEY: key, ROBLOX_TEST_UNIVERSE_ID: universe, ROBLOX_TEST_PLACE_ID: place, GITHUB_SHA: commit } = process.env;
    if (!key || ![universe, place].every(id => /^[1-9]\d*$/.test(id || "")) || !/^[a-f0-9]{40}$/.test(commit || "")) {
        throw new Error("Missing private benchmark credentials, destination or commit");
    }
    if (process.env.ROBLOX_TEST_CONFIRM !== "private-dedicated") throw new Error("Explicit dedicated benchmark confirmation required");
    const started = new Date().toISOString();
    const request = createRequest({ key });
    const base = "universes/" + universe;
    const root = base + "/places/" + place;
    const info = await request("/cloud/v2/" + base);
    const target = await request("/cloud/v2/" + root);
    if (info.path !== base || info.visibility !== "PRIVATE" || info.rootPlace !== root || target.path !== root || target.root !== true) throw new Error("Benchmark requires a private root place");
    const fixture = "build/artifacts/tests/network";
    build(fixture);
    async function upload(file) {
        const uploaded = await request("/universes/v1/" + universe + "/places/" + place + "/versions?versionType=Saved", "POST", fs.readFileSync(file), "application/xml");
        const version = String(uploaded.versionNumber);
        if (!/^[1-9]\d*$/.test(version)) throw new Error("Invalid uploaded version");
        return version;
    }
    async function runTask(version, script, stage) {
        console.log("Roblox Open Cloud: " + stage + " (saved version " + version + ")");
        const parent = root + "/versions/" + version;
        let task = await request("/cloud/v2/" + parent + "/luau-execution-session-tasks", "POST", JSON.stringify({ script }), "application/json");
        if (typeof task.path !== "string" || !task.path.startsWith(parent + "/") || !/^[\w/-]+$/.test(task.path)) throw new Error("Invalid task path");
        const endpoint = "/cloud/v2/" + task.path;
        const deadline = Date.now() + 330000;
        while (task.state !== "COMPLETE") {
            if (!["PENDING", "PROCESSING", "QUEUED"].includes(task.state)) {
                const detail = String(task.error?.message || "no error details").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 2000);
                try {
                    for (const line of diagnosticLines(await readLogs(request, endpoint))) console.error(line);
                } catch (error) {
                    console.error("Roblox log retrieval failed: " + error.message);
                }
                throw new Error(stage + ": Roblox task ended in state " + JSON.stringify(task.state) + ": " + detail);
            }
            if (Date.now() >= deadline) throw new Error(stage + ": Roblox task exceeded polling deadline");
            await delay(3000);
            task = await request(endpoint);
        }
        return readLogs(request, endpoint);
    }
    const version = await upload(path.join(fixture, "Project.rbxlx"));
    const probeLogs = await runTask(version, "local storage = game:GetService(\"ReplicatedStorage\")\nlocal network = storage:FindFirstChild(\"Networker\")\nassert(network, \"Networker missing from fixture\")\nprint(\"Runtime vector primitives\", type(buffer.readvectorf32x2), type(buffer.readvectorf32x3), type(buffer.writevectorf32x2), type(buffer.writevectorf32x3))\nlocal failures = {}\nlocal function check(module)\n    local ok, value = pcall(require, module)\n    if not ok then\n        local message = module:GetFullName() .. \": \" .. tostring(value)\n        warn(message)\n        table.insert(failures, message)\n    else\n        print(\"Loaded \" .. module:GetFullName())\n    end\nend\nfor _, name in {\"NativeBuffer\", \"Codec\", \"Discovery\", \"Codecs\", \"Serialization\"} do\n    check(network.Internal[name])\nend\nfor _, child in network.Types:GetChildren() do\n    if child:IsA(\"ModuleScript\") then check(child) end\nend\ncheck(network)\nassert(#failures == 0, table.concat(failures, \"; \"))", "module loading and engine capability probe");
    for (const line of diagnosticLines(probeLogs)) console.log(line);
    await runTask(version, `
local storage = game:GetService("ReplicatedStorage")
local container = Instance.new("Folder")
container.Name = "RelocatedPackage"
container.Parent = storage
local copy = storage.Networker:Clone()
copy.Name = "RenamedNetworker"
copy.Parent = container
assert(copy:FindFirstChild(".config"):IsA("ModuleScript"))
local codec = require(copy.Types.u16)
local data = buffer.create(codec.Measure(42))
assert(codec.Write(data, 0, 42) == 2)
assert(codec.Read(data, 0) == 42)
assert(type(require(copy).Event) == "function")
container:Destroy()
`, "native require aliases in a relocated and renamed package");
    const fixtureScript = 'local tests = game:GetService("ReplicatedStorage").NetworkerTests\n';
    await runTask(version, fixtureScript + 'assert(require(tests.Serialization)())', "serialization correctness");
    const measuredFixture = fixtureScript + 'print("BENCHMARK_ENGINE " .. version())\n';
    const vectorLines = await runTask(version, measuredFixture + 'assert(require(tests.Matrix).Run())', "native vector matrix");
    const matrixEngine = engine(vectorLines);
    const serializationLines = await measureOnEngine(
        () => runTask(version, measuredFixture + 'assert(require(tests.SerializationMatrix).Run())', "serialization matrix"),
        matrixEngine, "serialization matrix"
    );
    const lines = [...vectorLines, ...serializationLines];
    const records = lines.filter(line => line.startsWith("NETWORKER_"));
    const results = parse(records);
    const output = "build/artifacts/benchmarks/cloud/network";
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, "matrix.log"), records.join("\n") + "\n");
    fs.writeFileSync(path.join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
    const inventory = JSON.parse(fs.readFileSync(path.join(imports.output, "inventory.json"), "utf8"));
    const importVersion = await upload(path.join(imports.output, "Imports.rbxlx"));
    const codec = await measureCodecs(
        name => runTask(importVersion, measuredFixture + 'assert(require(tests.CodecComparison).Run("' + name + '"))',
            "codec comparison " + name), matrixEngine);
    fs.writeFileSync(path.join(output, "codec-comparisons.json"), JSON.stringify(codec.comparisons, null, 2) + "\n");
    fs.writeFileSync(path.join(output, "codec-coverage.json"), JSON.stringify({engine:matrixEngine,cases:codec.cases},null,2) + "\n");
    const settings = require("../../../config/benchmarks.json");
    const pins = require("./competitors.json").competitors.filter(spec => spec.import);
    const fixtureIdentity = execFileSync("git", ["ls-tree", commit, "--",
        "tests/network/benchmarks/import-matrix.cjs", "tests/network/benchmarks/imports.cjs"], {encoding:"utf8"});
    const networker = execFileSync("git", ["rev-parse", commit + ":source/Networker"], {encoding:"utf8"}).trim();
    const keys = Object.fromEntries([{name:"Networker", revision:networker}, ...pins].map(spec => [spec.name,
        importMatrix.fingerprint({engine:matrixEngine, methodology:settings.methodology, fixture:fixtureIdentity,
            target:settings.destination, spec})]));
    const cached = "build/benchmark-import-cache/cached-imports.json";
    const previous = fs.existsSync(cached) ? JSON.parse(fs.readFileSync(cached, "utf8")) : [];
    const origin = {commit,attempt:process.env.GITHUB_RUN_ID + "-" + process.env.GITHUB_RUN_ATTEMPT};
    const importResults = await importMatrix.measure((script, name, trial) => {
        const stage = "package import " + name + ", trial " + trial;
        return measureOnEngine(() => runTask(importVersion, 'print("BENCHMARK_ENGINE " .. version())\n' + script, stage),
            matrixEngine, stage);
    }, inventory, {keys,previous,origin});
    console.log("Reused root import trials: " + importResults.rows.filter(row => row.reusedFrom).length +
        "/" + importResults.rows.length);
    fs.writeFileSync(path.join(output, "imports.json"), JSON.stringify(importResults, null, 2) + "\n");
    fs.writeFileSync(path.join(output, "measurement.json"), JSON.stringify({ commit, version, importVersion, runtime: "Roblox Open Cloud", engine: matrixEngine, vectorStatus: results.vectorStatus, methodology: settings.methodology, started, benchmarkUniverseId: universe, benchmarkPlaceId: place }) + "\n");
    const failures = codec.cases.filter(row => row.status === "failed");
    if (failures.length) throw Error(failures.length + " Open Cloud codec cases failed; see retained evidence");
}
module.exports = { measureOnEngine, measureCodecs };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
