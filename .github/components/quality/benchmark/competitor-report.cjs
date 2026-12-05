"use strict";

const {competitors} = require("../../../../tests/network/benchmarks/codec-results.cjs");
const {competitors: pins} = require("../../../../tests/network/benchmarks/competitors.json");
const {table,esc} = require("../reporting/summary-ui.cjs");

const workloads = ["repetitive", "mixed"];
const counts = [256, 2048, 8192];

function summarize(comparisons) {
    if (!Array.isArray(comparisons) || comparisons.length !== competitors.length)
        throw Error("Incomplete competitor suite");
    return competitors.flatMap(rival => {
        const candidate = comparisons.find(row => row.competitor === rival);
        if (candidate?.scope !== "explicit-valid-payload-codec" || candidate.rows?.length !== 96)
            throw Error("Invalid competitor suite");
        function mean(rows, field, count) {
            if (rows.length !== 8 || new Set(rows.map(x => x.trial)).size !== 8 ||
                rows.some(x => !Number.isInteger(x.trial) || x.trial < 1 || x.trial > 8 ||
                    !Number.isFinite(x[field]) || x[field] <= 0 || x.bytes !== count * 21))
                throw Error("Invalid competitor trial group");
            return rows.reduce((sum, row) => sum + row[field], 0) * 1e9 / (count * rows.length);
        }
        return workloads.flatMap(workload => counts.map(count => {
            const samples = candidate.rows.filter(row => row.workload === workload && row.count === count);
            const local = samples.filter(row => row.name === "Networker");
            const other = samples.filter(row => row.name === rival);
            return {
                rival, workload, count,
                encode: [mean(local,"encodeSeconds",count),mean(other,"encodeSeconds",count)],
                decode: [mean(local,"decodeSeconds",count),mean(other,"decodeSeconds",count)],
            };
        }));
    });
}

function report(comparisons, engine) {
    const rows = summarize(comparisons);
    if (!/^[0-9A-Za-z._-]{1,100}$/.test(engine || "")) throw Error("Invalid competitor engine");
    const format = x => Number(x.toPrecision(4)).toLocaleString("en-US");
    const about = "Roblox " + engine + " · mean ns/record over eight paired trials per cell · 21-byte f64 / Vector3 f32 / boolean payload. Lower is faster. Codec time only, not network throughput.";
    const versions = competitors.map(name => {
        const pin = pins.find(x => x.name === name);
        return "[" + name + " `" + pin.revision.slice(0,8) + "`](https://github.com/" + pin.repository + "/tree/" + pin.revision + ")";
    }).join(" · ");
    return [about,"",versions,"",table(
        ["Competitor","Workload","Records","Encode: Networker / competitor","Decode: Networker / competitor"],
        rows.map(r => [
            ["left",esc(r.rival)],["left",esc(r.workload)],["right",format(r.count)],
            ["right",r.encode.map(format).join(" / ")],["right",r.decode.map(format).join(" / ")],
        ])
    )].join("\n");
}

module.exports = {summarize,report};
