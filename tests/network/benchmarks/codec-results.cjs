"use strict";

const competitors = ["Warp", "Satset"];
const prCompetitors = [...competitors, "QuickNet", "VirtualNet", "NetRay", "ByteNet", "ByteNetMax", "BitNet", "RoExpress"];
const dynamicCompetitors = ["Jolt"];
const comparisonCompetitors = [...prCompetitors, ...dynamicCompetitors];
function scope(name) {
    return dynamicCompetitors.includes(name) ? "dynamic-valid-payload-codec" : "explicit-valid-payload-codec";
}
function engine(lines) {
    const marker = lines.filter(line => line.startsWith("BENCHMARK_ENGINE "));
    const result = marker.length === 1 && /^BENCHMARK_ENGINE ([0-9A-Za-z._-]{1,100})$/.exec(marker[0]);
    if (!result) throw Error("Missing or invalid competitor Roblox engine");
    return result[1];
}
function parseCodec(lines, competitor, trials = 8) {
    if (!Number.isInteger(trials) || trials < 1 || trials > 16) throw Error("Invalid codec trial count");
    if (!comparisonCompetitors.includes(competitor)) throw Error("Unknown codec comparison");
    const kind = scope(competitor);
    const seen = new Set(), rows = [];
    let completed = false;
    for (const line of lines) {
        if (line === "NETWORKER_CODEC COMPLETE " + competitor) {
            if (completed) throw Error("Duplicate completion");
            completed = true;
            continue;
        }
        if (!line.startsWith("NETWORKER_CODEC ")) continue;
        const match = /^NETWORKER_CODEC ([A-Za-z]+) (repetitive|mixed) (\d+) (\d+) (Networker|Rival) (\d+\.\d+) (\d+\.\d+) (\d+)$/.exec(line);
        if (!match || match[1] !== competitor || completed) throw Error("Malformed codec measurement");
        const [, name, workload, rawCount, rawTrial, mode, encode, decode, rawBytes] = match;
        const count = Number(rawCount), trial = Number(rawTrial), bytes = Number(rawBytes);
        if (![256,2048,8192].includes(count) || trial < 1 || trial > trials || !Number.isSafeInteger(bytes) || bytes < count ||
            (kind === "explicit-valid-payload-codec" && bytes !== count * 21) ||
            ![encode,decode].every(value => Number.isFinite(Number(value)))) throw Error("Invalid codec trial");
        const key = [workload,count,trial,mode].join("/");
        if (seen.has(key)) throw Error("Duplicate codec trial");
        seen.add(key);
        rows.push({ name: mode === "Rival" ? name : "Networker", workload, count, trial, encodeSeconds:Number(encode), decodeSeconds:Number(decode), bytes });
    }
    if (!completed || rows.length !== 12 * trials) throw Error("Incomplete codec comparison");
    return { competitor, scope:kind, trials, rows };
}
module.exports = { competitors, prCompetitors, comparisonCompetitors, scope, parseCodec, engine };
