"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {competitors: pins} = require("../../../../tests/network/benchmarks/competitors.json");
const roster = require("../../../../tests/network/benchmarks/roster.json");

const projects = [...pins.filter(spec => spec.kind !== "engine"), ...roster.additional];
const display = name => roster.displayNames[name] ?? name;

function projectIcon(name) {
    if (!roster.marks.includes(name)) return "false";
    const file = path.join(__dirname, "../../../../content/images/competitor-marks", name + ".svg");
    return "data:image/svg+xml;base64," + fs.readFileSync(file).toString("base64");
}

function libraryListing(theme, {badge, table}, {measured, attemptedImports = new Map(), failed = new Set(), resultUrl, studio = false}) {
    const hasBenchmarkSlots = theme?.theme?.groups?.benchmark !== undefined;
    const [librarySlot, importSlot, runSlot] = hasBenchmarkSlots ?
        ["benchmark.1", "benchmark.2", "benchmark.3"] : ["community.1", "workflow.3", "success.1"];
    const blocked = {
        "transitive-dependencies-pending": "Dependencies pending",
        "compiler-and-schema-pending": "Compiler pending",
        "authoritative-version-and-license-pending": "Provenance pending",
    };
    const entries = projects.map(spec => {
        const repository = spec.repository && "https://github.com/" + spec.repository;
        const owner = spec.maintainer || roster.maintainers[spec.name] || spec.repository.split("/")[0];
        const url = spec.import && repository + "/tree/" + spec.revision + "/" + spec.import.root.split("/").map(encodeURIComponent).join("/");
        const importFixture = spec.asset ? badge(theme, spec.asset.type === "compiler" ? "compiler" : "package", spec.release, importSlot, "lu:Package", spec.asset.url) : url ?
            badge(theme, spec.import.root, spec.release ?? spec.revision.slice(0, 8), importSlot, "lu:FolderOpen", url) :
            blocked[spec.status] || "Fixture pending";
        let status = studio ? "Not measured in Studio" : "Not measured";
        if (measured.has(spec.name)) status = badge(theme, "run", "measured", runSlot, "lu:Check", resultUrl);
        else if (failed.has(spec.name)) status = "Failed";
        else if (attemptedImports.get(spec.name) > 0)
            status = badge(theme, "run", "import only", runSlot, "lu:Timer", resultUrl);
        return [
            ["left", badge(theme, display(spec.name), owner, librarySlot, projectIcon(spec.name), spec.source || repository)],
            ["center", importFixture + (attemptedImports.get(spec.name) === 0 ? "<br>Import failed" : "")],
            ["center", status],
        ];
    });
    return ["<details>", "<summary>Libraries</summary>", "",
        table(["Library", "Import", "Run"], entries), "", "</details>"].join("\n");
}

module.exports = {display, libraryListing, projects};
