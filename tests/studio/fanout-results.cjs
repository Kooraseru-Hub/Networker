"use strict";

const {readFileSync} = require("node:fs");

function parse(log, manifest) {
    const rows = [];
    const libraries = ["RobloxRemoteEvent", "NetworkerBase", "NetworkerCandidate"];
    const workloads = ["broadcast", "personalized", "concurrent", "many-endpoints", "request"];
    let session, engine, complete = false;
    for (const line of log.split(/\r?\n/)) {
        const entry = /NETWORKER_FANOUT (\{.*\})/.exec(line);
        const end = /NETWORKER_FANOUT_COMPLETE ([\da-f-]+)/i.exec(line);
        if (end && end[1] === session && rows.length === workloads.length * libraries.length) { complete = true; continue; }
        if (!entry) continue;
        const row = JSON.parse(entry[1]);
        if (row.fixture !== manifest.fixture) continue;
        session ??= row.session;
        engine ??= row.engine;
        const index = rows.length;
        const counts = (values, max) => Array.isArray(values) && values.length === 4 &&
            values.every(n=>Number.isSafeInteger(n) && n >= 0 && n <= max);
        if (complete || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session) ||
            !/^\d+\.\d+\.\d+\.\d+$/.test(engine) || row.session !== session || row.engine !== engine ||
            index >= workloads.length * libraries.length || row.block !== index+1 || row.library !== libraries[index%3] ||
            row.workload !== workloads[Math.floor(index/3)] || row.clients !== 4 ||
            row.plannedPerClient !== (row.workload === "request" ? 16 : 480) || !counts(row.received,row.plannedPerClient) ||
            (row.workload === "request" ? !Array.isArray(row.requestSeconds) || row.requestSeconds.length !== 4 ||
                row.requestSeconds.some((n,i)=>!Number.isFinite(n) || n < 0 || (n===0)!==(row.received[i]===0)) :
                row.requestSeconds !== undefined) || !counts(row.duplicates,Number.MAX_SAFE_INTEGER) ||
            row.serverCalls !== ({broadcast:480,personalized:1920,concurrent:0,"many-endpoints":480,request:0})[row.workload] ||
            !Number.isFinite(row.offerSeconds) || row.offerSeconds <= 0 ||
            (row.serverCalls > 0 ? !Number.isFinite(row.submissionSeconds) || row.submissionSeconds < 0 ||
                row.submissionSeconds > row.offerSeconds : row.submissionSeconds !== undefined) ||
            !Number.isFinite(row.serverMaxFrameSeconds) || row.serverMaxFrameSeconds < 0)
            throw Error("Invalid fan-out evidence block "+(index+1));
        rows.push(row);
    }
    if (!complete) throw Error("Incomplete fan-out evidence. Keep the original Server log.");
    return {fixture:manifest.fixture, session, engine, rows};
}

module.exports = {parse};
if (require.main === module) {
    try {
        const [manifest, log] = process.argv.slice(2);
        if (!manifest || !log) throw Error("Usage: node fanout-results.cjs Fanout.rbxlx.json server.log");
        console.log(JSON.stringify(parse(readFileSync(log,"utf8"),JSON.parse(readFileSync(manifest,"utf8"))),null,2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
