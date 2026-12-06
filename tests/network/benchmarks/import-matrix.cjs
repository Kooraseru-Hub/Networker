"use strict";
const { randomBytes } = require("node:crypto");

const counts = [1, 16, 256, 4096];
const trials = 4;
// Reproduce the pinned packages’ declared DataModel/installer layout before timing require.
const setup = {
    Remo: 'local container = Instance.new("Configuration")\ncontainer.Name = "container"\ncontainer.Parent = target',
    RoExpress: 'local reliable = Instance.new("RemoteEvent")\nreliable.Name = "RoExpressRemote"\nreliable.Parent = target\nlocal unreliable = Instance.new("UnreliableRemoteEvent")\nunreliable.Name = "RoExpressUnreliable"\nunreliable.Parent = target',
};
function script(name, nonce, fixture = false) {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || !/^[a-f0-9]{32}$/.test(nonce)) throw Error("Invalid import identity");
    const parent = fixture ? "root" : 'game:GetService("ReplicatedStorage")';
    return `local parent = ${parent}
local target = (parent:FindFirstChild("${name}Fixture") or parent):FindFirstChild("${name}")
assert(target and target:IsA("ModuleScript"))
${Object.hasOwn(setup, name) ? setup[name] : ""}
local started = os.clock()
local ok, value = pcall(require, target)
local cold = os.clock() - started
if not ok then warn("Import failed: " .. tostring(value)) print("IMPORT_${nonce} FAILED") return end
print(string.format("IMPORT_${nonce} COLD %.9f", cold))
for _, count in { ${counts.join(", ")} } do
    local result
    local begin = os.clock()
    for index = 1, count do result = require(target) end
    local elapsed = os.clock() - begin
    assert(rawequal(result, value))
    print(string.format("IMPORT_${nonce} WARM %d %.9f", count, elapsed))
end
print("IMPORT_${nonce} COMPLETE")`;
}
function parse(lines, nonce) {
    const prefix = "IMPORT_" + nonce + " ";
    const values = lines.filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length));
    if (values.length === 1 && values[0] === "FAILED") return { status: "require-failed" };
    if (values.length !== counts.length + 2 || values.at(-1) !== "COMPLETE") throw Error("Incomplete import trial");
    const read = value => {
        if (!/^\d+\.\d+$/.test(value) || !Number.isFinite(Number(value))) throw Error("Invalid import timing");
        return Number(value);
    };
    if (!values[0].startsWith("COLD ")) throw Error("Missing cold import");
    return { status: "measured", coldSeconds: read(values[0].slice(5)), warm: counts.map((count,i) => {
        const marker = "WARM " + count + " ";
        if (!values[i+1].startsWith(marker)) throw Error("Invalid warm import count");
        return { count, seconds: read(values[i+1].slice(marker.length)) };
    }) };
}
async function measure(runTask, inventory) {
    const names = ["Networker", ...inventory.filter(x => x.status === "prepared").map(x => x.name)];
    const rows = [];
    // Independent task per package/trial; rotate order to reduce time bias.
    for (let trial = 1; trial <= trials; trial++) {
        const shift = (trial - 1) % names.length;
        for (const name of [...names.slice(shift), ...names.slice(0,shift)]) {
            const nonce = randomBytes(16).toString("hex");
            const result = parse(await runTask(script(name, nonce), name, trial), nonce);
            rows.push({ name, trial, ...result });
        }
    }
    return { counts, trials, scope: "server-root-module-require-only", inventory, rows };
}
module.exports = { script, parse, measure, counts, trials };
