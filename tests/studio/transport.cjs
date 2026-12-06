"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {build} = require("./build.cjs");
const {fetchPackage, instance, packageInstances} = require("../network/benchmarks/imports.cjs");
const {competitors} = require("../network/benchmarks/competitors.json");

const source = (name, code) => instance(name, {head:code, children:new Map()});
const container = (kind, name, child) => '<Item class="' + kind + '"><Properties><string name="Name">' +
    name + '</string></Properties>' + child + '</Item>';
const entry = (side, kind) => source("StartTransportBenchmark",
    'require(game:GetService("ReplicatedStorage").TransportBenchmark).' + side + '()')
    .replace('class="ModuleScript"', 'class="' + kind + '"');

function transport(output, fetch = fetchPackage) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "networker-transport-"));
    try {
        build(temp);
        const place = fs.readFileSync(path.join(temp, "Project.rbxlx"), "utf8");
        const marker = '<Item class="ReplicatedStorage"><Properties><string name="Name">ReplicatedStorage</string></Properties>';
        if (!place.includes(marker)) throw Error("Studio fixture is missing ReplicatedStorage");
        const modules = ["Red", "Remo", "Comm", "RoExpress"].map(name => {
            let imported;
            try {
                imported = fetch(competitors.find(spec => spec.name === name), path.join(temp, name));
            } catch (error) {
                const detail = error.stderr?.toString().trim().split("\n").at(-1) || error.message;
                console.warn(name + " fixture unavailable: " + detail);
                return source(name + "FixtureError", "return " + JSON.stringify(detail));
            }
            const notices = [imported, ...imported.dependencies].map((dependency, index) => source("License" + index,
                "return " + JSON.stringify(dependency.license))).join("");
            return packageInstances(name, imported) + container("Folder", name + "Licenses", notices);
        }).join("");
        const driver = source("TransportBenchmark", fs.readFileSync(path.join(__dirname, "transport/Driver.luau"), "utf8"));
        const composed = place.replace(marker, () => marker + driver + modules);
        const client = container("StarterPlayer", "StarterPlayer",
            container("StarterPlayerScripts", "StarterPlayerScripts", entry("client", "LocalScript")));
        const server = container("ServerScriptService", "ServerScriptService", entry("server", "Script"));
        fs.mkdirSync(path.dirname(output), {recursive:true});
        fs.writeFileSync(output, composed.replace("</roblox>", () => server + client + "</roblox>"));
    } finally {
        fs.rmSync(temp, {recursive:true,force:true});
    }
}

module.exports = {transport};
if (require.main === module) transport(process.argv[2] || "build/artifacts/tests/studio/Transport.rbxlx");
