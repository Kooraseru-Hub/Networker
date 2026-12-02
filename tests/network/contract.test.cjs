"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const source = path.join(root, "source/Networker");
test("production modules use strict mode and workspace-relative path headers", () => {
    const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
    for (const file of walk(source).filter(file => file.endsWith(".luau"))) {
        const relative = path.relative(root, file).split(path.sep).join("/");
        assert.ok(fs.readFileSync(file, "utf8").startsWith("-- " + relative + "\n--!strict\n"), relative);
    }
});
test("discovery has no manually enumerated extension or codec names", () => {
    const entry = fs.readFileSync(path.join(source, "init.luau"), "utf8");
    assert.match(entry, /Discover\(script.Extensions, validate\)/);
    assert.match(fs.readFileSync(path.join(source, "Internal/Codecs.luau"), "utf8"), /Discover\(script.Parent.Parent.Types, ValidateCodec\)/);
    for (const name of fs.readdirSync(path.join(source, "Extensions")).map(file => file.replace(/\.luau$/, ""))) {
        assert.ok(!entry.includes("Extensions/" + name));
    }
});
test("native vector operations are used", () => {
    const vector = fs.readFileSync(path.join(source, "Types/vector3.luau"), "utf8");
    assert.match(vector, /NativeBuffer\.writevectorf32x3\(/);
    assert.match(vector, /NativeBuffer\.readvectorf32x3\(/);
});
