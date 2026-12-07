"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");

const root = path.resolve(__dirname, "../../..");
const output = path.join(root, "build/benchmark-imports");
const manifest = require("./competitors.json");
const identity = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const segment = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function validPath(value) {
    return typeof value === "string" && value.split("/").every(part => segment.test(part) && part !== "." && part !== "..");
}

// Import Git blobs, not a checkout: no hooks, package installation, build
// scripts, symlinks, submodules or third-party executable code on the runner.
function git(repository, args) {
    const env = { PATH: process.env.PATH, HOME: repository, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" };
    return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never", ...args],
        { cwd: repository, env, timeout: 120000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}
function fetchPinned(spec, directory) {
    if (!identity.test(spec.name) || !/^[\w.-]+\/[\w.-]+$/.test(spec.repository) ||
        !/^[a-f0-9]{40}$/.test(spec.revision) || spec.license !== "MIT" ||
        !validPath(spec.import.root) || !validPath(spec.import.licensePath)) throw Error("Invalid competitor pin");
    const single = spec.import.singleModule === true;
    if (single && !/\.lua[u]?$/.test(spec.import.root)) throw Error("Invalid single-module pin");
    if (single && ((spec.import.exclude ?? []).length || (spec.import.documentation ?? []).length)) throw Error("Single-module pin cannot exclude files");
    const documentation = spec.import.documentation ?? [];
    if (!Array.isArray(documentation) || documentation.some(file => !validPath(file) ||
        !file.startsWith(spec.import.root + "/") || !/\.(?:html|md|txt)$/.test(file)))
        throw Error("Invalid pinned package documentation exclusions");
    const exclude = spec.import.exclude ?? [];
    if (!Array.isArray(exclude) || exclude.some(file => !validPath(file) ||
        !file.startsWith(spec.import.root + "/") || !/(?:\.(?:spec|test)\.lua[u]?|\.d\.ts|\/init\.meta\.json|\/wally\.toml|\/package\.json)$/.test(file)))
        throw Error("Invalid pinned package non-runtime exclusions");
    const excluded = new Set([...documentation, ...exclude]);
    fs.mkdirSync(directory, { recursive: true });
    git(directory, ["init", "--bare", "--quiet"]);
    git(directory, ["fetch", "--no-tags", "--depth=1", "https://github.com/" + spec.repository + ".git", spec.revision]);
    if (git(directory, ["rev-parse", "FETCH_HEAD"]).toString().trim() !== spec.revision) throw Error("Revision mismatch");
    const listing = git(directory, ["ls-tree", "-rz", spec.revision, "--", spec.import.root, spec.import.licensePath]).toString("utf8");
    const blobs = new Map();
    for (const line of listing.split("\0").filter(Boolean)) {
        const match = /^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);
        if (!match || !validPath(match[3])) throw Error("Unsupported upstream tree entry");
        if (excluded.has(match[3])) continue;
        if (blobs.size >= 512) throw Error("Upstream import exceeds module limit");
        blobs.set(match[3], git(directory, ["cat-file", "blob", match[2]]));
    }
    const license = blobs.get(spec.import.licensePath);
    const declaration = license?.toString("utf8") ?? "";
    const isMIT = spec.import.licenseDeclaration === "wally" ?
        /(?:^|\n)license\s*=\s*"MIT"\s*(?:\n|$)/.test(declaration) :
        /permission is hereby granted/i.test(declaration);
    if (!isMIT) throw Error("Pinned MIT license not confirmed");
    const sources = new Map();
    let total = 0;
    for (const [file, bytes] of blobs) {
        if (file === spec.import.licensePath) continue;
        if ((single ? file !== spec.import.root : !file.startsWith(spec.import.root + "/")) || !/\.lua[u]?$/.test(file) || /\.(server|client)\.lua[u]?$/.test(file)) throw Error("Unsupported upstream module layout: " + spec.name + "/" + file);
        total += bytes.length;
        if (total > 8 * 1024 * 1024) throw Error("Upstream import too large");
        sources.set(single ? "init.luau" : file.slice(spec.import.root.length + 1), bytes.toString("utf8"));
    }
    if (!sources.size) throw Error("Pinned package has no runtime modules: " + spec.name);
    return { sources, license: license.toString("utf8"), licenseSha256: digest(license) };
}

// Dependencies are pinned independently, imported as sibling modules and never
// installed or executed on the runner. Only one dependency level is supported.
function fetchPackage(spec, directory) {
    const imported = fetchPinned(spec, directory);
    const dependencies = [];
    const names = new Set([spec.name, "Networker", "NetworkerTests", "CodecComparison", "Workloads", "License"]);
    for (const dependency of spec.import.dependencies ?? []) {
        if (names.has(dependency.name) || dependency.import?.dependencies?.length)
            throw Error("Invalid sibling dependency");
        names.add(dependency.name);
        const depot = directory + "-" + dependency.name;
        try { dependencies.push({name:dependency.name,revision:dependency.revision,...fetchPinned(dependency,depot)}); }
        finally { fs.rmSync(depot,{recursive:true,force:true}); }
    }
    return {...imported,dependencies};
}

function moduleTree(sources) {
    const node = () => ({ head: null, children: new Map() });
    const tree = node();
    for (const [file, source] of sources) {
        const parts = file.split("/");
        const filename = parts.pop();
        const validName = filename === ".config.luau" || segment.test(filename.replaceAll("@","_"));
        if (!validName || !parts.every(part => segment.test(part.replaceAll("@","_"))) || !/\.lua[u]?$/.test(file) || /\.(client|server)\.lua[u]?$/.test(file) || typeof source !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(source)) throw Error("Invalid module source");
        const leaf = filename.replace(/\.lua[u]?$/, "");
        let cursor = tree;
        for (const name of parts) {
            if (!cursor.children.has(name)) cursor.children.set(name, node());
            cursor = cursor.children.get(name);
        }
        if (leaf !== "init") {
            if (!cursor.children.has(leaf)) cursor.children.set(leaf, node());
            cursor = cursor.children.get(leaf);
        }
        if (cursor.head !== null) throw Error("Duplicate module source");
        cursor.head = source;
    }
    if (tree.head === null) throw Error("Package root must be a ModuleScript");
    return tree;
}
function instance(name, node) {
    const kind = node.head === null ? "Folder" : "ModuleScript";
    const source = node.head === null ? "" : '<ProtectedString name="Source">' + escape(node.head) + "</ProtectedString>";
    return '<Item class="' + kind + '"><Properties><string name="Name">' + escape(name) + "</string>" + source +
        "</Properties>" + [...node.children].sort(([a],[b]) => a.localeCompare(b)).map(([child, value]) => instance(child, value)).join("") + "</Item>";
}
// Keep dependencies scoped to their original package. Red and Comm both
// depend on modules named Signal, but they are not interchangeable.
function packageInstances(name, imported) {
    const modules = instance(name, moduleTree(imported.sources)) +
        imported.dependencies.map(dep => instance(dep.name, moduleTree(dep.sources))).join("");
    return imported.dependencies.length ?
        '<Item class="Folder"><Properties><string name="Name">' + escape(name + "Fixture") +
        '</string></Properties>' + modules + '</Item>' : modules;
}
function ownSources(directory) {
    const sources = new Map();
    function walk(dir, prefix = "") {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const name = prefix + entry.name;
            if (entry.isDirectory()) walk(path.join(dir, entry.name), name + "/");
            else if (entry.isFile() && /\.luau$/.test(name)) sources.set(name, fs.readFileSync(path.join(dir, entry.name), "utf8"));
        }
    }
    walk(directory);
    return sources;
}
function prepare() {
    fs.rmSync(output, { recursive: true, force: true });
    fs.mkdirSync(output, { recursive: true });
    const records = [];
    const notices = [];
    const instances = [instance("Networker", moduleTree(ownSources(path.join(root,"source/Networker"))))];
    const benchmarkModules = new Map(["Workloads", "CodecComparison"].map(name =>
        [name + ".luau", fs.readFileSync(path.join(__dirname, name + ".luau"), "utf8")]));
    // The helper folder has no init; the two owned modules are siblings.
    const owned = '<Item class="Folder"><Properties><string name="Name">NetworkerTests</string></Properties>' +
        [...benchmarkModules].map(([name, source]) => instance(name.replace(/\.luau$/, ""), {head:source, children:new Map()})).join("") + "</Item>";
    instances.push(owned);
    for (const spec of manifest.competitors) {
        if (!spec.import) {
            records.push({ name: spec.name, revision: spec.revision || null, status: spec.status });
            continue;
        }
        const directory = path.join(output, "git-" + spec.name);
        const imported = fetchPackage(spec, directory);
        instances.push(packageInstances(spec.name, imported));
        for (const dependency of imported.dependencies) {
            const name = spec.name + "-" + dependency.name;
            fs.writeFileSync(path.join(output, name + ".LICENSE"), dependency.license);
            notices.push('<Item class="StringValue"><Properties><string name="Name">' + escape(name) + '</string><string name="Value">' + escape(dependency.license) + "</string></Properties></Item>");
        }
        // License remains with the ephemeral fixture, never in repository source.
        fs.writeFileSync(path.join(output, spec.name + ".LICENSE"), imported.license);
        notices.push('<Item class="StringValue"><Properties><string name="Name">' + escape(spec.name) + '</string><string name="Value">' + escape(imported.license) + "</string></Properties></Item>");
        records.push({ name: spec.name, revision: spec.revision, status: "prepared", modules: imported.sources.size, licenseSha256: imported.licenseSha256, dependencies: imported.dependencies.map(({name,revision,licenseSha256}) => ({name,revision,licenseSha256})) });
        fs.rmSync(directory, { recursive: true, force: true });
    }
    const xml = '<roblox version="4"><External>null</External><External>nil</External><Item class="Workspace"><Properties><string name="Name">Workspace</string><token name="UseNewLuauTypeSolver">2</token></Properties></Item><Item class="ReplicatedStorage"><Properties><string name="Name">ReplicatedStorage</string></Properties>' + instances.join("") + '<Item class="Folder"><Properties><string name="Name">BenchmarkLicenses</string></Properties>' + notices.join("") + "</Item></Item></roblox>";
    fs.writeFileSync(path.join(output, "Imports.rbxlx"), xml);
    fs.writeFileSync(path.join(output, "inventory.json"), JSON.stringify(records, null, 2) + "\n");
    return records;
}
module.exports = { fetchPinned, fetchPackage, moduleTree, instance, packageInstances, prepare, output };
if (require.main === module) {
    try { console.log(JSON.stringify(prepare(), null, 2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
