"use strict";

const fs = require("node:fs");

const marker = "NETWORKER_TRANSPORT ";
const maxRecordBytes = 32000;
const maxEvidenceBytes = 8 * 1024 * 1024;
const fixtureVersions = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
const digest = /^[a-f0-9]{64}$/;
const name = /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/;
const sessionId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const engineBuild = /^\d+\.\d+\.\d+\.\d+$/;
const scope = "studio-reliable-round-trip";
const positive = number => Number.isFinite(number) && number > 0;
const nonnegative = number => Number.isFinite(number) && number >= 0;
const count = (number, maximum) => Number.isSafeInteger(number) && number >= 0 && number <= maximum;
const detail = error => typeof error === "string" && Boolean(error.trim()) && error.length <= 4000;

function schedule(manifest) {
    const {execution, cases} = manifest;
    const ids = new Set(cases.map(row => row.id));
    if (execution?.design !== "shuffled-rotations" || !Number.isInteger(execution.seed) ||
        execution.seed < 0 || execution.seed >= 2 ** 32 || execution.samples !== 16 || execution.warmup !== 4 ||
        !Array.isArray(execution.blocks) || execution.blocks.length !== cases[0].trials ||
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
        frameMax > frameTotal || elapsed < previous.elapsed || (record.values && (frames === 0 || frameMax === 0))) {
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

function checkExecution(execution, telemetry) {
    if (!["pr", "source"].includes(execution.profile) || !count(execution.trials, 8) || execution.trials === 0 ||
        !Array.isArray(execution.loadRates) || execution.loadRates.length !== (telemetry && execution.profile === "source" ? 4 : 3) ||
        execution.loadRates.some((rate, i, rates) => !count(rate, 2000) || rate <= (rates[i-1] ?? 0)) ||
        (telemetry && (!count(execution.mixedLoadRate, 1000) || execution.mixedLoadRate === 0)) ||
        !count(execution.loadSeconds, 4) || execution.loadSeconds === 0 ||
        !count(execution.maxSendsPerFrame, 128) || execution.maxSendsPerFrame === 0 ||
        !positive(execution.drainSeconds) || execution.drainSeconds > 5 ||
        !positive(execution.quietSeconds) || execution.quietSeconds > execution.drainSeconds)
        throw Error("Invalid transport load configuration");
}

function checkDelivery(row, offered) {
    return count(row.sent, offered) && count(row.echoed, row.sent) &&
        count(row.reordered, Math.max(0, row.echoed - 1)) && count(row.duplicates, Number.MAX_SAFE_INTEGER) &&
        (row.echoed > 0 || row.duplicates === 0) && nonnegative(row.submissionSeconds);
}

function validEchoTimes(row, limit) {
    if (row.echoed === 0) return row.firstEchoSeconds === undefined && row.lastEchoSeconds === undefined;
    return nonnegative(row.firstEchoSeconds) && row.firstEchoSeconds <= row.lastEchoSeconds &&
        row.lastEchoSeconds <= limit;
}

function validLoadTelemetry(row) {
    if (!validEchoTimes(row, row.activeSeconds + row.drainSeconds)) return false;
    if (row.status === "adapter-unavailable" || row.status === "adapter-timeout") {
        return [row.probeSent, row.probeSamples, row.frameTotalSeconds, row.heapStartKiB,
            row.heapPeakKiB, row.heapAfterDrainKiB, row.traffic].every(value => value === undefined);
    }
    const traffic = row.traffic;
    return traffic && count(traffic.samples, Math.min(row.frames,32)) &&
        [traffic.beforeSendKBps, traffic.beforeReceiveKBps, traffic.sendKBpsTotal, traffic.receiveKBpsTotal].every(nonnegative) &&
        (traffic.samples > 0 || (traffic.sendKBpsTotal === 0 && traffic.receiveKBpsTotal === 0)) &&
        count(row.probeSent, Math.min(32, row.sent)) && Array.isArray(row.probeSamples) &&
        row.probeSamples.length <= Math.min(row.probeSent, row.echoed) &&
        row.probeSamples.every(sample => positive(sample) && sample <= (row.activeSeconds + row.drainSeconds) * 1e6 + 1) &&
        nonnegative(row.frameTotalSeconds) && row.frameTotalSeconds >= row.maxFrameSeconds &&
        [row.heapStartKiB, row.heapPeakKiB, row.heapAfterDrainKiB].every(nonnegative) &&
        row.heapPeakKiB >= row.heapStartKiB;
}

function checkSweeps(loads, execution, telemetry) {
    if (!Array.isArray(loads) || loads.length !== execution.loadRates.length ||
        loads.some((row, index) => {
            const rate = execution.loadRates[index];
            if (row?.rate !== rate || row.planned !== rate * execution.loadSeconds ||
                !checkDelivery(row, row.planned) || !count(row.inWindow, row.echoed) ||
                !nonnegative(row.activeSeconds) || !nonnegative(row.drainSeconds) ||
                row.submissionSeconds > row.activeSeconds || !count(row.frames, Number.MAX_SAFE_INTEGER) ||
                !nonnegative(row.maxFrameSeconds) || (row.frames === 0) !== (row.maxFrameSeconds === 0) ||
                (telemetry && !validLoadTelemetry(row)))
                return true;
            switch (row.status) {
                case "observed": return row.activeSeconds < execution.loadSeconds || row.drainSeconds <= 0;
                case "adapter-error": return row.activeSeconds <= 0 || row.drainSeconds <= 0;
                case "adapter-timeout":
                case "adapter-unavailable": return row.activeSeconds !== 0 || row.drainSeconds !== 0 ||
                    row.sent !== 0 || row.frames !== 0;
                default: return true;
            }
        })) throw Error("Invalid sustained transport observations");
}

function capacityOutcome(row) {
    if (row.status !== "observed" || row.sent < row.planned * 0.95) return "unqualified";
    return row.inWindow >= row.sent * 0.99 && row.echoed === row.sent && row.duplicates === 0 &&
        row.maxFrameSeconds <= 0.05 && row.probeSent > 0 &&
        row.probeSamples.length === row.probeSent && row.probeSamples.every(sample => sample <= 100000)
        ? "passed" : "failed";
}

function checkRefinements(rows, loads, execution) {
    if (!Array.isArray(rows) || rows.length > execution.refinements) throw Error("Invalid capacity refinement count");
    const stop = loads.findIndex(row => capacityOutcome(row) !== "passed");
    let low = stop > 0 ? loads[stop-1].rate : 0;
    let high = stop >= 0 && capacityOutcome(loads[stop]) === "failed" ? loads[stop].rate : 0;
    for (const row of rows) {
        if (!low || high - low < 2) throw Error("Missing capacity bracket");
        const rate = Math.floor((low + high) / 2);
        checkSweeps([row], {...execution, loadRates:[rate]}, true);
        const result = capacityOutcome(row);
        if (result === "passed") low = rate;
        else if (result === "failed") high = rate;
        else high = 0;
    }
}

function checkDownstream(row, execution) {
    if (row?.planned !== execution.mixedLoadRate * execution.loadSeconds)
        throw Error("Invalid downstream workload");
    if (["adapter-timeout","adapter-unavailable"].includes(row.status)) {
        if (Object.keys(row).length === 2) return;
    } else if (["observed","adapter-error"].includes(row.status) &&
        count(row.sent,row.planned) && count(row.received,row.sent) &&
        count(row.duplicates,Number.MAX_SAFE_INTEGER) && count(row.reordered,Math.max(0,row.received-1)) &&
        positive(row.seconds) && (row.status !== "observed" || row.seconds >= execution.loadSeconds) &&
        [row.callSeconds,row.maxServerFrameSeconds,row.maxClientFrameSeconds,row.drainSeconds].every(nonnegative) &&
        row.callSeconds <= row.seconds && row.drainSeconds > 0) return;
    throw Error("Invalid downstream observations");
}

function checkModern(record, execution, failed, telemetry) {
    const {bursts, unreliable, loads, unreliableLoads, mixedBursts, mixedLoads, downstream, recoveryLoad, refinements, setupSeconds} = record;
    const {initializationProbe:probe} = record;
    const probeExpected = record.id === "RobloxRemoteEvent" && record.trial === 1;
    if (probeExpected ? !probe || ["before", "after"].some(side => {
        const values = probe[side], error = probe[side + "Error"];
        return error !== undefined ? values !== undefined || !detail(error) :
            !Array.isArray(values) || values.length !== execution.samples || !values.every(positive);
    }) : probe !== undefined) throw Error("Invalid native initialization probe");
    if (failed) {
        if ([bursts, unreliable, loads, unreliableLoads, mixedBursts, mixedLoads, downstream, recoveryLoad, refinements, setupSeconds].some(value => value !== undefined))
            throw Error("Unexpected transport observations on initialization failure");
        return;
    }
    if (record.trial === 1 ? !nonnegative(setupSeconds) : setupSeconds !== undefined)
        throw Error("Invalid client adapter setup observation");
    const hasUnreliable = execution.unreliable.includes(record.id);
    const hasMixed = (execution.mixed ?? execution.unreliable).includes(record.id);
    if (telemetry && hasMixed && execution.profile === "source") checkDownstream(downstream, execution);
    else if (downstream !== undefined) throw Error("Unexpected downstream observations");
    const cases = [[bursts, execution.bursts], ...(hasUnreliable ? [[unreliable, execution.bursts]] : []), ...(hasMixed ? [[mixedBursts, [4,16]]] : [])];
    if ((!telemetry && mixedLoads !== undefined) || (!hasUnreliable && [unreliable, unreliableLoads].some(value=>value !== undefined)) ||
        (!hasMixed && [mixedBursts, mixedLoads].some(value=>value !== undefined)))
        throw Error("Unexpected specialized case");
    for (const [batches, sizes] of cases) {
        checkBursts(batches, sizes);
        if (batches.some(row => !checkDelivery(row, row.messages) || row.submissionSeconds > row.seconds ||
            (["adapter-timeout", "adapter-unavailable"].includes(row.status) && row.sent !== 0) ||
            (row.status === "incomplete" && row.sent !== row.messages) ||
            (telemetry && (!validEchoTimes(row, row.seconds) ||
                (row.seconds > 0 ? !nonnegative(row.drainSeconds) : row.drainSeconds !== undefined)))))
            throw Error("Invalid burst delivery counters");
    }
    checkSweeps(loads, execution, telemetry);
    if (telemetry && execution.refinements === 3 && execution.profile === "source")
        checkRefinements(refinements, loads, execution);
    else if (refinements !== undefined) throw Error("Unexpected capacity refinements");
    if (telemetry && execution.profile === "source") {
        checkSweeps([recoveryLoad], {...execution, loadRates:execution.loadRates.slice(0,1)}, true);
    } else if (recoveryLoad !== undefined) throw Error("Unexpected recovery observations");
    if (hasUnreliable) {
        checkSweeps(unreliableLoads, execution, telemetry);
    }
    if (telemetry && hasMixed) checkSweeps(mixedLoads, {...execution, loadRates:[execution.mixedLoadRate]}, true);
}

function parse(log, manifest) {
    if (manifest?.version !== 1 || manifest.schemaVersion !== 1 || !fixtureVersions.includes(manifest.fixtureVersion) ||
        manifest.scope !== scope || !digest.test(manifest.fixture || "") || !Array.isArray(manifest.cases) ||
        !manifest.cases.length || !manifest.cases.every(spec => name.test(spec?.id || "") &&
            (manifest.fixtureVersion >= 5 ? spec.trials === manifest.execution?.trials : spec.trials === 8) && spec.samples === (manifest.fixtureVersion === 1 ? 32 : 16) && spec.unit === "us") ||
        new Set(manifest.cases.map(spec => spec.id)).size !== manifest.cases.length)
        throw Error("Invalid transport fixture manifest");

    const modern = manifest.fixtureVersion >= 5;
    const telemetry = manifest.fixtureVersion >= 7;
    if (modern) checkExecution(manifest.execution, telemetry);
    const rows = new Map(manifest.cases.map(spec => [spec.id, []]));
    const specs = new Map(manifest.cases.map(spec => [spec.id, spec]));
    const blocks = manifest.fixtureVersion >= 2 ? schedule(manifest) : null;
    const burstSizes = manifest.fixtureVersion >= 3 ? manifest.execution.bursts : null;
    if (manifest.fixtureVersion >= 3 && JSON.stringify(burstSizes) !== "[16,64]")
        throw Error("Invalid reliable burst workload");
    const unreliable = manifest.fixtureVersion >= 4 ? manifest.execution.unreliable : null;
    if (manifest.fixtureVersion >= 4 &&
        JSON.stringify(unreliable) !== '["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"]')
        throw Error("Invalid unreliable burst inventory");
    const mixed = manifest.execution?.mixed;
    if (mixed !== undefined && (!telemetry || !Array.isArray(mixed) || new Set(mixed).size !== mixed.length ||
        mixed.some(id=>!specs.has(id)) || unreliable.some(id=>!mixed.includes(id))))
        throw Error("Invalid mixed transport inventory");
    let session, engine, previous = {index: 0, elapsed: 0};
    for (const line of log.split(/\r?\n/)) {
        const offset = line.indexOf(marker);
        if (offset < 0) continue;
        const match = /^(\{.*\})\s*(?:\s+-\s+.*)?$/.exec(line.slice(offset + marker.length));
        if (!match || (manifest.fixtureVersion >= 6 ? Buffer.byteLength(match[1]) > maxRecordBytes : match[1].length > 8000))
            throw Error("Malformed transport output");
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
        const rttFailed = modern && record.rttError !== undefined;
        const spec = specs.get(record.id);
        if (record.trial !== trials.length + 1 || record.trial > spec.trials || trials.at(-1)?.error ||
            (failed || rttFailed ? record.values !== undefined || (failed && rttFailed) ||
                !detail(failed ? record.error : record.rttError) :
                !Array.isArray(record.values) || record.values.length !== spec.samples || !record.values.every(positive)))
            throw Error("Invalid transport trial for " + record.id);
        if (blocks) previous = checkContext(record, blocks, previous);
        if (modern) checkModern(record, manifest.execution, failed, telemetry);
        else if (burstSizes) {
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
        const evidence = failed ? {trial:record.trial,error:record.error} : rttFailed ? {trial:record.trial,rttError:record.rttError} : {trial:record.trial,values:record.values};
        trials.push(blocks ? {...evidence, context: record.context, ...(burstSizes && record.bursts ? {bursts:record.bursts} : {}),
            ...(unreliable && record.unreliable ? {unreliable:record.unreliable} : {}),
            ...(modern && record.initializationProbe ? {initializationProbe:record.initializationProbe} : {}),
            ...(modern && !failed ? {loads:record.loads, ...(record.unreliableLoads ? {unreliableLoads:record.unreliableLoads} : {}),
                ...(record.mixedBursts ? {mixedBursts:record.mixedBursts} : {}),
                ...(telemetry && record.mixedLoads ? {mixedLoads:record.mixedLoads} : {}),
                ...(telemetry && record.downstream ? {downstream:record.downstream} : {}),
                ...(telemetry && record.refinements ? {refinements:record.refinements} : {}),
                ...(telemetry && record.recoveryLoad ? {recoveryLoad:record.recoveryLoad} : {}),
                ...(record.trial === 1 ? {setupSeconds:record.setupSeconds} : {})} : {})} : evidence);
    }
    if (!session) throw Error("No live transport results found");
    if ([...rows].some(([id,trials]) => !trials.length || (!trials.at(-1).error && trials.length !== specs.get(id).trials)))
        throw Error("Incomplete transport case; finish the Studio playtest or record an explicit failure");
    return {schemaVersion:manifest.schemaVersion,fixtureVersion:manifest.fixtureVersion,scope,
        fixture:manifest.fixture,session,engine,...(modern ? {execution:manifest.execution} : {}),cases:[...rows].map(([id,trials]) => ({id,trials}))};
}

module.exports = {parse, maxRecordBytes, maxEvidenceBytes, fixtureVersions, capacityOutcome};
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
