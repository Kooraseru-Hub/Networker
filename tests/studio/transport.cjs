"use strict";

const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const os = require("node:os");
const path = require("node:path");
const {build} = require("./build.cjs");
const {fetchPackage, instance, packageInstances} = require("../network/benchmarks/imports.cjs");
const {competitors} = require("../network/benchmarks/competitors.json");

const source = (name, code) => instance(name, {head:code, children:new Map()});
const container = (kind, name, child) => '<Item class="' + kind + '"><Properties><string name="Name">' +
    name + '</string></Properties>' + child + '</Item>';
const entry = (side, kind) => source("StartTransportBenchmark",
    'require(game:GetService("ReplicatedStorage").NetworkerTests.TransportBenchmark).' + side + '()')
    .replace('class="ModuleScript"', 'class="' + kind + '"');

const names = ["Networker", "Red", "Remo", "Comm", "RoExpress"];

function transport(output, fetch = fetchPackage) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-"));
    try {
        build(temp);
        const place = fs.readFileSync(path.join(temp, "Project.rbxlx"), "utf8");
        const marker = '<Item class="ReplicatedStorage"><Properties><string name="Name">ReplicatedStorage</string></Properties>';
        if (!place.includes(marker)) throw Error("Studio fixture is missing ReplicatedStorage");
        const pins = competitors.filter(spec => names.includes(spec.name));
        const modules = pins.map(spec => {
            const {name} = spec;
            let imported;
            try {
                imported = fetch(spec, path.join(temp, name));
            } catch (error) {
                const detail = error.stderr?.toString().trim().split("\n").at(-1) || error.message;
                console.warn(name + " fixture unavailable: " + detail);
                return source(name + "FixtureError", "return " + JSON.stringify(detail));
            }
            const notices = [imported, ...imported.dependencies].map((dependency, index) => source("License" + index,
                "return " + JSON.stringify(dependency.license))).join("");
            return packageInstances(name, imported) + container("Folder", name + "Licenses", notices);
        }).join("");
        const revision = execFileSync("git", ["rev-parse", "HEAD"], {
            cwd:path.resolve(__dirname, "../.."), encoding:"utf8",
        }).trim();
        const digest = createHash("sha256").update(place).update(modules).digest("hex");
        const manifest = {version:1, fixture:digest, revision, libraries:names,
            pins:Object.fromEntries(pins.map(spec => [spec.name,spec.revision]))};
        const identity = source("TransportFixtureIdentity", "return " + JSON.stringify(digest));
        const composed = place.replace(marker, () => marker + identity + modules);
        const client = container("StarterPlayer", "StarterPlayer",
            container("StarterPlayerScripts", "StarterPlayerScripts", entry("client", "LocalScript")));
        const server = container("ServerScriptService", "ServerScriptService", entry("server", "Script"));
        fs.mkdirSync(path.dirname(output), {recursive:true});
        fs.writeFileSync(output, composed.replace("</roblox>", () => server + client + "</roblox>"));
        fs.writeFileSync(output + ".json", JSON.stringify(manifest, null, 2) + "\n");
    } finally {
        fs.rmSync(temp, {recursive:true,force:true});
    }
}

module.exports = {transport};
if (require.main === module) transport(process.argv[2] || "build/artifacts/tests/studio/Transport.rbxlx");
