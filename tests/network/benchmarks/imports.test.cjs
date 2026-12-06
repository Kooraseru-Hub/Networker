"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { moduleTree, instance, packageInstances } = require("./imports.cjs");

test("upstream init modules and nested module children retain their DataModel layout", () => {
    const sources = new Map([["init.luau", "return {}"], ["Child/init.lua", "return true"], ["Child/Nested.luau", "return 1 < 2"], ["Folder/Leaf.luau", "return false"]]);
    const xml = instance("Library", moduleTree(sources));
    assert.match(xml, /class="ModuleScript"><Properties><string name="Name">Child<\/string>/);
    assert.match(xml, /class="Folder"><Properties><string name="Name">Folder<\/string>/);
    assert.match(xml, /return 1 &lt; 2/);
    assert.throws(() => moduleTree(new Map([["../init.luau","return true"]])));
    assert.throws(() => moduleTree(new Map([["Child.luau","return true"]])));
    assert.throws(() => moduleTree(new Map([["init.luau","return true"],["init.lua","return false"]])));
    assert.throws(() => moduleTree(new Map([["init.luau","return true"],["run.server.luau","return false"]])));
});

test("packages with same-named dependencies remain isolated in the source fixture", () => {
    const module = sources => new Map([["init.luau", sources]]);
    const red = packageInstances("Red", {sources:module("return 1"),dependencies:[{name:"Signal",sources:module("return 2")}]});
    const comm = packageInstances("Comm", {sources:module("return 3"),dependencies:[{name:"Signal",sources:module("return 4")}]});
    assert.match(red, /<string name="Name">RedFixture<\/string>[\s\S]*<string name="Name">Red<\/string>[\s\S]*<string name="Name">Signal<\/string>/);
    assert.match(comm, /<string name="Name">CommFixture<\/string>[\s\S]*<string name="Name">Comm<\/string>[\s\S]*<string name="Name">Signal<\/string>/);
});
