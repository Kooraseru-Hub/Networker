const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = name => fs.readFileSync(".github/workflows/" + name + ".yml", "utf8");
const job = (workflow, id) => read(workflow).split("\n  " + id + ":\n")[1].split(/\n  [a-z][a-z-]+:\n/)[0];

test("Networker disables CloudRun and its publication entry points", () => {
    const config = fs.readFileSync("config/targets.toml", "utf8");
    assert.match(config, /\[ci\.capabilities\][^[]*benchmarks = false/);
    assert.match(job("source", "benchmark"), /needs\.destinations\.outputs\.benchmarks == 'true'/);
    assert.match(job("source", "benchmark-publication"), /needs\.destinations\.outputs\.benchmarks == 'true'/);
    assert.doesNotMatch(read("manual"), /workflows\/benchmark(?:-aggregate)?\.yml/);
    assert.doesNotMatch(read("publish"), /workflows\/benchmark-diagrams\.yml/);
});

test("diagram publishing cannot start a measurement or publish from a PR", () => {
    const diagram = read("benchmark-diagrams");
    assert.match(diagram, /^  workflow_call:/m);
    assert.match(diagram, /github\.event_name == 'push' && inputs\.mode == 'artifact'/);
    assert.match(diagram, /github\.event_name == 'workflow_dispatch' && inputs\.mode == 'cache'/);
    assert.doesNotMatch(diagram, /ROBLOX_API_KEY|benchmark\.cjs/);
    assert.match(diagram, /benchmark-cache\.cjs load/);
    assert.match(diagram, /git ls-remote origin/);
    assert.match(diagram, /directory: build\/benchmark-publication/);
});

test("source diagram renderer installs the shared CI packages dependency before loading it", () => {
    assert.match(read("benchmark-diagrams"), /dependencyLoader\/index\.ts --only tools\.ciPackages[\s\S]*render verified benchmark diagrams/);
});
