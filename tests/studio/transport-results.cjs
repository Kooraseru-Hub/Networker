"use strict";

const fs = require("node:fs");

const marker = "NETWORKER_TRANSPORT ";
const digest = /^[a-f0-9]{64}$/;
const name = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;
const sessionId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const engineBuild = /^\d+\.\d+\.\d+\.\d+$/;
const scope = "studio-reliable-round-trip";
const positive = number => Number.isFinite(number) && number > 0;

function schedule(manifest) {
    const {execution, cases} = manifest;
    const ids = new Set(cases.map(row => row.id));
    if (execution?.design !== "shuffled-rotations" || !Number.isInteger(execution.seed) ||
        execution.seed < 0 || execution.seed >= 2 ** 32 || execution.samples !== 16 || execution.warmup !== 4 ||
        !Array.isArray(execution.blocks) || execution.blocks.length !== 8 ||
        execution.blocks.some(block => !Array.isArray(block) || block.length !== cases.length ||
            new Set(block).size !== ids.size || block.some(id => !ids.has(id)))) {
        throw Error("Invalid blocked transport schedule");
    }
    return execution.blocks;
}

function checkContext(record, blocks, previous) {
    const {position, elapsed, frames, frameTotal, frameMax, memoryBefore, memoryAfter} = record.context ?? {};
    const block = blocks[record.trial - 1];
    const index = (record.trial - 1) * blocks[0].length + position;
    if (!Number.isInteger(position) || block?.[position - 1] !== record.id ||
        index <= previous.index || !Number.isSafeInteger(frames) || frames < 0 ||
        [elapsed, frameTotal, frameMax, memoryBefore, memoryAfter].some(n => !Number.isFinite(n) || n < 0) ||
        frameMax > frameTotal || elapsed < previous.elapsed || (record.error === undefined && (frames === 0 || frameMax === 0))) {
        throw Error("Invalid transport block order or environment record");
    }
    return {index, elapsed};
}

function checkBursts(bursts, sizes, optional = false) {
    if (optional && bursts === undefined) return;
    if (!Array.isArray(bursts) || bursts.length !== sizes.length ||
        bursts.some((row, index) => row?.messages !== sizes[index] ||
            !Number.isInteger(row.echoed) || row.echoed < 0 || row.echoed > row.messages ||
            !["measured", "adapter-error", "incomplete", "adapter-timeout", "adapter-unavailable"].includes(row.status) ||
            !Number.isFinite(row.seconds) || row.seconds < 0 ||
            (row.status === "measured" && (row.echoed !== row.messages || row.seconds <= 0)) ||
            (row.status === "incomplete" && (row.echoed >= row.messages || row.seconds <= 0)) ||
            (["adapter-timeout", "adapter-unavailable"].includes(row.status) && (row.echoed !== 0 || row.seconds !== 0)))) {
        throw Error("Invalid reliable burst observations");
    }
}

function parse(log, manifest) {
    if (manifest?.version !== 1 || manifest.schemaVersion !== 1 || ![1, 2, 3, 4].includes(manifest.fixtureVersion) ||
        manifest.scope !== scope || !digest.test(manifest.fixture || "") || !Array.isArray(manifest.cases) ||
        !manifest.cases.length || !manifest.cases.every(spec => name.test(spec?.id || "") &&
            spec.trials === 8 && spec.samples === (manifest.fixtureVersion === 1 ? 32 : 16) && spec.unit === "us") ||
        new Set(manifest.cases.map(spec => spec.id)).size !== manifest.cases.length)
        throw Error("Invalid transport fixture manifest");

    const rows = new Map(manifest.cases.map(spec => [spec.id, []]));
    const specs = new Map(manifest.cases.map(spec => [spec.id, spec]));
    const blocks = manifest.fixtureVersion >= 2 ? schedule(manifest) : null;
    const burstSizes = manifest.fixtureVersion >= 3 ? manifest.execution.bursts : null;
    if (manifest.fixtureVersion >= 3 && JSON.stringify(burstSizes) !== "[16,64]")
        throw Error("Invalid reliable burst workload");
    const unreliable = manifest.fixtureVersion === 4 ? manifest.execution.unreliable : null;
    if (manifest.fixtureVersion === 4 &&
        JSON.stringify(unreliable) !== '["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"]')
        throw Error("Invalid unreliable burst inventory");
    let session, engine, previous = {index: 0, elapsed: 0};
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
                !Array.isArray(record.values) || record.values.length !== specs.get(record.id).samples || !record.values.every(positive)))
            throw Error("Invalid transport trial for " + record.id);
        if (blocks) previous = checkContext(record, blocks, previous);
        if (burstSizes) {
            if (failed && (record.bursts !== undefined || record.unreliable !== undefined))
                throw Error("Unexpected observations on a failed RTT block");
            checkBursts(record.bursts, burstSizes, failed);
            if (unreliable?.includes(record.id)) checkBursts(record.unreliable, burstSizes, failed);
            else if (record.unreliable !== undefined) throw Error("Unexpected unreliable case");
        }
        if (unreliable) {
            const {engineMemoryBefore,engineMemoryAfter,heartbeatSeconds} = record.context;
            if (!Number.isFinite(heartbeatSeconds) || heartbeatSeconds < 0 ||
                [engineMemoryBefore,engineMemoryAfter].some(value=>value !== undefined &&
                    (!Number.isFinite(value) || value < 0))) throw Error("Invalid engine resource observations");
        }
        const evidence = failed ? {trial:record.trial,error:record.error} : {trial:record.trial,values:record.values};
        trials.push(blocks ? {...evidence, context: record.context, ...(burstSizes && record.bursts ? {bursts:record.bursts} : {}),
            ...(unreliable && record.unreliable ? {unreliable:record.unreliable} : {})} : evidence);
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
