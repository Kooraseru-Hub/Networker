"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {competitors,comparisonCompetitors,scope} = require("../../../../tests/network/benchmarks/codec-results.cjs");
const {competitors: pins} = require("../../../../tests/network/benchmarks/competitors.json");
const ImportMatrix = require("../../../../tests/network/benchmarks/import-matrix.cjs");
const roster = require("../../../../tests/network/benchmarks/roster.json");
const {table,esc,badge,centered} = require("../reporting/summary-ui.cjs");

const workloads = ["repetitive", "mixed"];
const counts = [256, 2048, 8192];

function summarize(comparisons, {partial = false} = {}) {
    if (!Array.isArray(comparisons)) throw Error("Incomplete competitor suite");
    const observed = new Set(comparisons.map(row => row?.competitor));
    const roster = comparisonCompetitors.filter(name => observed.has(name));
    if (comparisons.length !== roster.length || (!partial && !competitors.every(name => observed.has(name))))
        throw Error("Incomplete competitor suite");
    return roster.flatMap(rival => {
        const candidate = comparisons.find(row => row.competitor === rival);
        if (candidate?.scope !== scope(rival) || candidate.rows?.length !== 96)
            throw Error("Invalid competitor suite");
        function mean(rows, field, count, scale = 1e9) {
            if (rows.length !== 8 || new Set(rows.map(x => x.trial)).size !== 8 ||
                rows.some(x => !Number.isInteger(x.trial) || x.trial < 1 || x.trial > 8 ||
                    !Number.isFinite(x[field]) || x[field] <= 0 || !Number.isSafeInteger(x.bytes) || x.bytes < count ||
                    (candidate.scope === "explicit-valid-payload-codec" && x.bytes !== count * 21)))
                throw Error("Invalid competitor trial group");
            return rows.reduce((sum, row) => sum + row[field], 0) * scale / (count * rows.length);
        }
        return workloads.flatMap(workload => counts.map(count => {
            const samples = candidate.rows.filter(row => row.workload === workload && row.count === count);
            const local = samples.filter(row => row.name === "Networker");
            const other = samples.filter(row => row.name === rival);
            return {
                rival, workload, count, scope: candidate.scope,
                bytes: [mean(local,"bytes",count,1),mean(other,"bytes",count,1)],
                encode: [mean(local,"encodeSeconds",count),mean(other,"encodeSeconds",count)],
                decode: [mean(local,"decodeSeconds",count),mean(other,"decodeSeconds",count)],
            };
        }));
    });
}

function report(comparisons, engine) {
    const rows = summarize(comparisons);
    if (!/^[0-9A-Za-z._-]{1,100}$/.test(engine || "")) throw Error("Invalid competitor engine");
    const format = x => Number(x.toPrecision(4)).toLocaleString("en-US");
    const about = "Roblox " + engine + " · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.";
    const versions = competitors.map(name => {
        const pin = pins.find(x => x.name === name);
        return "[" + name + " `" + pin.revision.slice(0,8) + "`](https://github.com/" + pin.repository + "/tree/" + pin.revision + ")";
    }).join(" · ");
    return [about,"",versions,"",table(
        ["Competitor","Workload","Records","Encode: Networker / competitor","Decode: Networker / competitor"],
        rows.map(r => [
            ["left",esc(r.rival)],["left",esc(r.workload)],["right",format(r.count)],
            ["right",r.encode.map(format).join(" / ")],["right",r.decode.map(format).join(" / ")],
        ])
    )].join("\n");
}

const overview = rows => rows.filter(row => row.workload === "mixed" && row.count === 2048);
const number = value => Number(value.toPrecision(4)).toLocaleString("en-US");
const ratio = ([reference, rival]) => rival / reference;
const operations = ["Encode", "Decode"];

function chartSpec(comparisons, options) {
    const rows = overview(summarize(comparisons, options)).filter(row => row.scope === "explicit-valid-payload-codec");
    if (!rows.length && options?.partial) return null;
    return {
        version: 1,
        categories: operations,
        series: ["Networker", ...rows.map(row => display(row.rival))],
        seriesColors: [null, ...rows.map(row => roster.seriesColors[row.rival] ?? null)],
        panels: [{title: "Mixed payload / 2048 records", values: [
            [1, 1], ...rows.map(row => [ratio(row.encode), ratio(row.decode)]),
        ]}],
    };
}

function projectIcon(name) {
    if (!roster.marks.includes(name)) return "false";
    const file = path.join(__dirname, "../../../../content/images/competitor-marks", name + ".svg");
    return "data:image/svg+xml;base64," + fs.readFileSync(file).toString("base64");
}

function summarizeImports(imports, head, trials) {
    if (![1, ImportMatrix.trials].includes(trials)) throw Error("Invalid import trial count");
    const eligible = [{name:"Networker",revision:head}, ...pins.filter(spec => spec.import)];
    if (!Array.isArray(imports) || imports.length !== eligible.length * trials)
        throw Error("Incomplete import measurements");
    return eligible.map(spec => {
        const rows = imports.filter(row => row.name === spec.name);
        if (rows.length !== trials || new Set(rows.map(row => row.trial)).size !== trials ||
            rows.some(row => row.revision !== spec.revision || !Number.isInteger(row.trial) ||
                row.trial < 1 || row.trial > trials ||
                (!["require-failed","task-failed"].includes(row.status) && (row.status !== "measured" ||
                    !Number.isFinite(row.coldSeconds) || row.coldSeconds < 0))))
            throw Error("Invalid import measurement");
        const successful = rows.filter(row => row.status === "measured");
        const mean = successful.reduce((sum, row) => sum + row.coldSeconds, 0) * 1e6 / successful.length;
        return {name: spec.name, successful: successful.length, mean};
    });
}

const display = name => roster.displayNames[name] ?? name;

function prReport(comparisons, {engine, theme, runUrl, artifactUrl, image, imports, importTrials = ImportMatrix.trials, head, failures = []}) {
    const rows = summarize(comparisons, {partial:failures.length > 0});
    if (!/^[0-9A-Za-z._-]{1,100}$/.test(engine || "")) throw Error("Invalid competitor engine");
    const projects = [...pins.filter(spec => spec.kind !== "engine"), ...roster.additional];
    const hasBenchmarkSlots = theme.theme.groups?.benchmark !== undefined;
    const [librarySlot, importSlot, runSlot] = hasBenchmarkSlots ?
        ["benchmark.1", "benchmark.2", "benchmark.3"] : ["community.1", "workflow.3", "success.1"];
    const measured = new Set(rows.map(row => row.rival));
    const importRows = imports ? summarizeImports(imports, head, importTrials) : [];
    const explicit = rows.filter(row => row.scope === "explicit-valid-payload-codec");
    const dynamic = rows.filter(row => row.scope === "dynamic-valid-payload-codec");
    const baseline = importRows.find(row => row.name === "Networker");
    const attemptedImports = new Map(importRows.map(row => [row.name, row.successful]));
    const blocked = {
        "transitive-dependencies-pending": "Dependencies pending",
        "compiler-and-schema-pending": "Compiler pending",
        "authoritative-version-and-license-pending": "Provenance pending",
    };
    const entries = projects.map(spec => {
        const repository = spec.repository && "https://github.com/" + spec.repository;
        const owner = spec.maintainer || roster.maintainers[spec.name] || spec.repository.split("/")[0];
        const url = spec.import && repository + "/tree/" + spec.revision + "/" + spec.import.root.split("/").map(encodeURIComponent).join("/");
        const importFixture = url ? badge(theme, spec.import.root, spec.release ?? spec.revision.slice(0, 8), importSlot, "lu:FolderOpen", url) : (blocked[spec.status] || "Fixture pending");
        return [
            ["left", badge(theme, display(spec.name), owner, librarySlot, projectIcon(spec.name), spec.source || repository)],
            ["center", importFixture + (attemptedImports.get(spec.name) === 0 ? "<br>Import failed" : "")],
            ["center", measured.has(spec.name) ? badge(theme, "run", "measured", runSlot, "lu:Check", artifactUrl || runUrl) :
                attemptedImports.get(spec.name) > 0 ? badge(theme, "run", "import only", runSlot, "lu:Timer", artifactUrl || runUrl) : "Not measured"],
        ];
    });
    const timings = (data, all, sizes = false) => table(
        [...(all ? ["Workload","Records"] : []), "Library", ...operations.map(op => op + " (ns/record)"), ...(sizes ? ["Bytes/record"] : [])],
        data.map(row => [
            ...(all ? [["left", esc(row.workload)], ["right", number(row.count)]] : []),
            ["left", esc(display(row.rival))],
            ...[row.encode,row.decode].map(pair => ["right", pair.map(number).join(" / ") + " (" + ratio(pair).toFixed(2) + "×)"]),
            ...(sizes ? [["right", row.bytes.map(number).join(" / ")]] : []),
        ])
    );
    const links = [];
    if (runUrl) links.push(badge(theme, "actions", "benchmark run", "workflow.1", "githubactions", runUrl));
    if (artifactUrl) links.push(badge(theme, "download", "benchmarks", "workflow.2", "lu:Package", artifactUrl));
    return [
        ...(links.length ? [centered(links), ""] : []),
        ...(image ? ['<p align="center"><img width="100%" src="' + esc(image) +
            '" alt="Encode and decode time relative to each rival’s matched Networker sample"></p>', ""] : []),
        '<p align="center">Mixed payload<br>2,048 records<br>Roblox <code>' + esc(engine) + '</code><br>8 paired trials</p>',
        '<p align="center">Networker / rival means (rival ÷ matched Networker).<br>Lower is faster.</p>',
        "",
        ...((comparisons.some(row => row.reusedFrom) || imports?.some(row => row.reusedFrom)) ? [
            "Verified earlier measurements were reused where the workload, package fixture and Roblox engine matched. The raw data records each original run.", "",
        ] : []),
        ...(explicit.length ? [timings(overview(explicit), false)] : ["No explicit codec comparisons completed."]),
        ...(failures.length ? ["", table(["Library","Failed case"], failures.map(row =>
            [["left",esc(display(row.name))],["left",esc(row.scope)]]))] : []),
        "",
        "<details>", "<summary>All measured workloads</summary>", "",
        timings(explicit, true),
        "", "</details>", "",
        ...(dynamic.length ? ["<details>", "<summary>Dynamic codec measurements</summary>", "",
            "The same values must round-trip. Each codec's actual byte count is reported.",
            "", timings(dynamic, true, true), "", "</details>", ""] : []),
        ...(importRows.length ? ["<details>", "<summary>Root module imports</summary>", "",
            ...(importTrials === 1 ? ["One fresh Roblox task per library on PRs. Source runs retain four trials.", ""] : []),
            table(["Library", "Successful trials", "Mean cold require (µs)", "Relative to Networker"], importRows.map(row => [
                ["left", esc(display(row.name))], ["right", row.successful + " / " + importTrials],
                ["right", row.successful ? number(row.mean) : ""],
                ["right", row.successful === importTrials && baseline?.successful === importTrials && baseline.mean > 0 ? (row.mean / baseline.mean).toFixed(2) + "×" : ""],
            ])), "", "</details>", ""] : []),
        "<details>", "<summary>Libraries</summary>", "",
        table(["Library", "Import", "Run"], entries),
        "",
        "</details>",
    ].join("\n");
}

module.exports = {summarize, report, chartSpec, prReport};
