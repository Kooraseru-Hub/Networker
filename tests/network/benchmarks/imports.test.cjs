"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { moduleTree, instance } = require("./imports.cjs");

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
