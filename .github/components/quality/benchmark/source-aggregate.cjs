"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { inputs, trusted, load, attemptPrefix } = require("../../../../dependencies/packages/checks/testSuites/benchmark-cache.cjs");
const { parse } = require("../../../../tests/network/benchmarks/results.cjs");
const workloads = ["mixed", "repetitive"];
const modes = ["dynamic", "explicit"];
const sizes = [256, 2048, 8192];
const operations = ["encode", "decode"];

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : sorted[mid - 1] / 2 + sorted[mid] / 2;
}

function aggregate(entries, revision) {
    if (entries.length < 2 || entries.length > 12 || new Set(entries.map(x => x.id)).size !== entries.length)
        throw Error("Select 2–12 distinct source benchmark attempts");
    const engine = entries[0].measurement.engine;
    if (typeof engine !== "string" || !/^[0-9A-Za-z._-]{1,100}$/.test(engine) ||
        entries.some(({measurement}) => measurement.commit !== revision || measurement.engine !== engine))
        throw Error("All selected attempts must measure the exact revision on one Roblox engine version");
    const groups = {};
    for (const workload of workloads) {
        for (const mode of modes) {
            const measurements = {};
            for (const size of sizes) {
                for (const op of operations) {
                    const metric = op + "." + size + ".ns_per_record";
                    const values = entries.map(({matrix}) => {
                        const rows = matrix.serialization.filter(row => row.workload === workload && row.mode === mode && row.count === size);
                        if (rows.length !== 8) throw Error("Expected eight timings per workload, size, and mode");
                        const duration = median(rows.map(row => row[op + "Seconds"] * 1e9 / size));
                        if (!Number.isFinite(duration) || duration <= 0) throw Error("Invalid aggregate timing");
                        return duration;
                    });
                    measurements[metric] = { values, mean: values.reduce((sum, n) => sum + n, 0) / values.length,
                        median: median(values), min: Math.min(...values), max: Math.max(...values) };
                }
            }
            groups[workload + "-" + mode] = measurements;
        }
    }
    return { revision, engine, attempts: entries.map(({id, measurement}) => ({id, started:measurement.started})), groups };
}

async function main(env) {
    if (!trusted(env) || env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.BENCHMARK_REVISION !== env.GITHUB_SHA)
        throw Error("Aggregate requires a manual dispatch for the exact accepted source SHA");
    const ids = (env.BENCHMARK_ATTEMPTS || "").split(",").map(x => x.trim());
    if (ids.length < 2 || ids.length > 12 || new Set(ids).size !== ids.length)
        throw Error("Enter 2–12 unique run-attempt IDs, comma-separated");
    const prefixes = ids.map(id => attemptPrefix(env.GITHUB_SHA,id));
    const config = JSON.parse(await fs.readFile("config/benchmarks.json", "utf8"));
    const identify = commit => inputs(commit, config);
    const identity = identify(env.GITHUB_SHA);
    const storage = require(path.resolve("dependencies/managed/packages/ci-packages/storage/storage.cjs"));
    const snapshot = await storage.load(env.GITHUB_REPOSITORY);
    const root = "build/benchmark-aggregate";
    const entries = await storage.withDrive(snapshot, env.GITHUB_REPOSITORY, async store => {
        const restored = [];
        for (const [index, id] of ids.entries()) {
            const directory = path.join("build/aggregate-input", id);
            if (!await load(store, identity, directory, identify, prefixes[index]))
                throw Error("Source benchmark attempt was not archived: " + id);
            const measurement = JSON.parse(await fs.readFile(path.join(directory, "measurement.json"), "utf8"));
            const raw = await fs.readFile(path.join(directory, "matrix.log"), "utf8");
            const matrix = parse(raw.trim().split(/\r?\n/));
            restored.push({id, measurement, matrix});
        }
        return restored;
    }, env);
    const combined = aggregate(entries, env.GITHUB_SHA);
    await fs.mkdir(root, { recursive:true });
    await fs.writeFile(path.join(root, "aggregate.json"), JSON.stringify(combined, null, 2) + "\n");
    const summary = ["# Source serialization aggregate", "", "Roblox " + combined.engine + " · `" + combined.revision + "`",
        "", ...combined.attempts.map(({id}, index) => "- Chart trial " + (index + 1) + " = Actions run/attempt " + id), ""];
    for (const [group, metrics] of Object.entries(combined.groups)) {
        const directory = path.join(root, group);
        await fs.mkdir(directory);
        const result = {
            version:1, scope:"source", head:combined.revision, engine:combined.engine, repository:env.GITHUB_REPOSITORY,
            run:env.GITHUB_RUN_ID, attempt:env.GITHUB_RUN_ATTEMPT, started:entries[0].measurement.started,
            trials: ids.map((_, index) => ({trial:index + 1, samples:[{side:"head",
                metrics:Object.fromEntries(Object.entries(metrics).map(([name, data]) => [name, data.values[index]]))}]})),
        };
        await fs.writeFile(path.join(directory, "result.json"), JSON.stringify(result, null, 2) + "\n");
        summary.push("## " + group, "", "| Metric | Mean | Median | Min | Max |", "| --- | ---: | ---: | ---: | ---: |");
        for (const [name, values] of Object.entries(metrics)) {
            summary.push("| " + name + " | " + [values.mean, values.median, values.min, values.max].map(n => n.toPrecision(4)).join(" | ") + " |");
        }
        summary.push("");
    }
    const markdown = summary.join("\n");
    await fs.writeFile(path.join(root, "summary.md"), markdown);
    await fs.appendFile(env.GITHUB_STEP_SUMMARY, markdown);
}

if (require.main === module) main(process.env).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { aggregate };
