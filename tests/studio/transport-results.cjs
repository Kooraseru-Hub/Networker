"use strict";

const fs = require("node:fs");

const marker = "NETWORKER_TRANSPORT ";
const namePattern = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

function parse(log, manifest) {
    if (manifest?.version !== 1 || !/^[a-f0-9]{64}$/.test(manifest.fixture || "") ||
        !/^[a-f0-9]{40}$/.test(manifest.revision || "") || !Array.isArray(manifest.libraries) ||
        !manifest.libraries.includes("Networker") || !manifest.libraries.every(name => namePattern.test(name)) ||
        new Set(manifest.libraries).size !== manifest.libraries.length)
        throw Error("Invalid transport fixture manifest");

    const rows = new Map(manifest.libraries.map(name => [name, []]));
    let session, engine;
    for (const line of log.split(/\r?\n/)) {
        const offset = line.indexOf(marker);
        if (offset < 0) continue;
        const match = /^\s*(\{.*\})\s*(?:\s+-\s+.*)?$/.exec(line.slice(offset + marker.length));
        if (!match || match[1].length > 8000) throw Error("Malformed transport output");
        const record = JSON.parse(match[1]);
        if (record?.fixture !== manifest.fixture || !rows.has(record.library) ||
            !/^[a-f0-9-]{36}$/i.test(record.session || "") ||
            !/^[0-9A-Za-z._-]{1,100}$/.test(record.engine || ""))
            throw Error("Transport output does not match the fixture");
        session ??= record.session;
        engine ??= record.engine;
        if (record.session !== session || record.engine !== engine)
            throw Error("Transport output mixes playtests or Roblox engine builds");

        const library = rows.get(record.library);
        const failed = typeof record.error === "string" && record.error.trim() !== "" && record.error.length <= 4000;
        if (record.trial !== library.length + 1 || record.trial > 8 || library.at(-1)?.error ||
            (failed ? record.roundTripUs !== undefined || record.samples !== undefined :
                record.error !== undefined || !Number.isFinite(record.roundTripUs) || record.roundTripUs <= 0 || record.samples !== 32))
            throw Error("Invalid transport trial for " + record.library);
        library.push(failed ? {trial:record.trial,error:record.error} :
            {trial:record.trial,samples:record.samples,roundTripUs:record.roundTripUs});
    }
    if (!session) throw Error("No live transport results found");

    return {version:1, scope:"studio-reliable-round-trip", provenance:"studio-submitted",
        fixture:manifest.fixture, revision:manifest.revision, pins:manifest.pins, session, engine,
        libraries:[...rows].map(([name, trials]) => ({
            name, status:trials.at(-1)?.error ? "failed" : trials.length === 8 ? "measured" : "incomplete", trials,
        }))};
}

module.exports = {parse};
if (require.main === module) {
    try {
        const [log, manifest] = process.argv.slice(2);
        if (!log || !manifest) throw Error("Usage: node tests/studio/transport-results.cjs <studio-log> <fixture-manifest.json>");
        console.log(JSON.stringify(parse(fs.readFileSync(log,"utf8"), JSON.parse(fs.readFileSync(manifest,"utf8"))), null, 2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
