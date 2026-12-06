"use strict";

const fs = require("node:fs");

const marker = "NETWORKER_TRANSPORT ";
const digest = /^[a-f0-9]{64}$/;
const name = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;
const sessionId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const engineBuild = /^\d+\.\d+\.\d+\.\d+$/;
const scope = "studio-reliable-round-trip";
const positive = number => Number.isFinite(number) && number > 0;

function parse(log, manifest) {
    if (manifest?.version !== 1 || manifest.schemaVersion !== 1 || manifest.fixtureVersion !== 1 ||
        manifest.scope !== scope || !digest.test(manifest.fixture || "") || !Array.isArray(manifest.cases) ||
        !manifest.cases.length || !manifest.cases.every(spec => name.test(spec?.id || "") &&
            spec.trials === 8 && spec.samples === 32 && spec.unit === "us") ||
        new Set(manifest.cases.map(spec => spec.id)).size !== manifest.cases.length)
        throw Error("Invalid transport fixture manifest");

    const rows = new Map(manifest.cases.map(spec => [spec.id, []]));
    let session, engine;
    for (const line of log.split(/\r?\n/)) {
        const offset = line.indexOf(marker);
        if (offset < 0) continue;
        const match = /^(\{.*\})\s*(?:\s+-\s+.*)?$/.exec(line.slice(offset + marker.length));
        if (!match || match[1].length > 8000) throw Error("Malformed transport output");
        const record = JSON.parse(match[1]);
        if (record?.fixture !== manifest.fixture || !rows.has(record.id) ||
            !sessionId.test(record.session || "") || !engineBuild.test(record.engine || ""))
            throw Error("Transport output does not match the fixture");
        session ??= record.session;
        engine ??= record.engine;
        if (record.session !== session || record.engine !== engine)
            throw Error("Transport output mixes playtests or Roblox engine builds");

        const trials = rows.get(record.id);
        const failed = record.error !== undefined;
        if (record.trial !== trials.length + 1 || record.trial > 8 || trials.at(-1)?.error ||
            (failed ? record.values !== undefined || typeof record.error !== "string" ||
                !record.error.trim() || record.error.length > 4000 :
                !Array.isArray(record.values) || record.values.length !== 32 || !record.values.every(positive)))
            throw Error("Invalid transport trial for " + record.id);
        trials.push(failed ? {trial:record.trial,error:record.error} : {trial:record.trial,values:record.values});
    }
    if (!session) throw Error("No live transport results found");
    if ([...rows.values()].some(trials => !trials.length || (!trials.at(-1).error && trials.length !== 8)))
        throw Error("Incomplete transport case; finish the Studio playtest or record an explicit failure");
    return {schemaVersion:manifest.schemaVersion,fixtureVersion:manifest.fixtureVersion,scope,
        fixture:manifest.fixture,session,engine,cases:[...rows].map(([id,trials]) => ({id,trials}))};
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
