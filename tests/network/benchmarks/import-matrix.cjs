"use strict";
const { createHash, randomBytes } = require("node:crypto");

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
if not ok then
    local detail = string.sub(string.gsub(tostring(value), "%c", " "), 1, 500)
    print("IMPORT_${nonce} FAILED " .. detail)
    return
end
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
    if (values.length === 1 && values[0].startsWith("FAILED ")) {
        const detail = values[0].slice("FAILED ".length);
        if (detail.length > 500 || /[\x00-\x1f\x7f]/.test(detail)) throw Error("Invalid import diagnostic");
        return { status: "require-failed", detail };
    }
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
// A fixture revision includes its selected root and independently pinned dependencies.
function fingerprint({ engine, methodology, fixture, target, spec }) {
    return createHash("sha256").update(JSON.stringify({ engine, methodology, fixture, target, spec })).digest("hex");
}

function reusable(rows) {
    return Array.isArray(rows) && rows.length === trials && rows.every((row, index) =>
        row.trial === index + 1 && row.status === "measured" &&
        Number.isFinite(row.coldSeconds) && row.coldSeconds >= 0 &&
        Array.isArray(row.warm) && row.warm.length === counts.length &&
        row.warm.every(({count, seconds}, i) => count === counts[i] && Number.isFinite(seconds) && seconds >= 0));
}

async function measure(runTask, inventory, { keys = {}, previous = [], origin } = {}) {
    const names = ["Networker", ...inventory.filter(x => x.status === "prepared").map(x => x.name)];
    const rows = [];
    const cached = new Map();
    for (const name of names) {
        if (!keys[name]) continue;
        const record = previous.find(entry => entry.name === name && entry.key === keys[name] &&
            /^[a-f0-9]{40}$/.test(entry.origin?.commit) && /^[1-9][0-9]*-[1-9][0-9]*$/.test(entry.origin?.attempt) &&
            reusable(entry.rows));
        if (record) cached.set(name, record);
    }
    const measured = new Map();
    // Independent task per package/trial; rotate order to reduce time bias.
    for (let trial = 1; trial <= trials; trial++) {
        const shift = (trial - 1) % names.length;
        for (const name of [...names.slice(shift), ...names.slice(0,shift)]) {
            const earlier = cached.get(name);
            if (earlier) {
                rows.push({ ...earlier.rows[trial - 1], reusedFrom: earlier.origin });
                continue;
            }
            const nonce = randomBytes(16).toString("hex");
            const result = parse(await runTask(script(name, nonce), name, trial), nonce);
            const row = { name, trial, ...result };
            rows.push(row);
            if (!measured.has(name)) measured.set(name, []);
            measured.get(name).push(row);
        }
    }
    const cache = names.flatMap(name => {
        const fresh = measured.get(name);
        if (origin && keys[name] && reusable(fresh)) return [{ name, key: keys[name], origin, rows: fresh }];
        const earlier = cached.get(name);
        return earlier ? [earlier] : [];
    });
    return { counts, trials, scope: "server-root-module-require-only", inventory, rows, cache };
}
module.exports = { script, parse, measure, fingerprint, counts, trials };
