const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const read = name => fs.readFileSync(".github/workflows/" + name + ".yml", "utf8");
const job = (workflow, id) => read(workflow).split("\n  " + id + ":\n")[1].split(/\n  [a-z][a-z-]+:\n/)[0];

test("benchmark diagrams are the only accepted-source writer for Networker's generated main", () => {
    const config = fs.readFileSync("config/targets.toml", "utf8");
    assert.match(config, /\[github\.source_publication\][^[]*targets = \["releases"\]/);
    const automatic = job("source", "benchmark-publication");
    assert.match(automatic, /needs: \[required, benchmark, destinations\]/);
    assert.match(automatic, /mode: artifact/);
    assert.match(automatic, /RCLONE_OAUTH:/);
    assert.doesNotMatch(automatic, /ROBLOX_API_KEY/);
    const manual = job("publish", "benchmark-publication");
    assert.match(manual, /needs: authorize/);
    assert.match(manual, /inputs\.confirm_publication && inputs\.target == 'branches'/);
    assert.match(manual, /mode: cache/);
    assert.match(job("publish", "github"), /\["releases","pages"\]/);
    assert.match(job("publish", "publication-required"), /branches\).+authorize benchmark-publication/);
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
    assert.match(job("manual", "benchmark"), /confirm_private_destination:.*inputs\.confirm_external/);
});

test("source diagram renderer installs the shared reporting dependency before loading it", () => {
    assert.match(read("benchmark-diagrams"), /dependencyLoader\/index\.ts --only tools\.reporting[\s\S]*render verified benchmark diagrams/);
});
