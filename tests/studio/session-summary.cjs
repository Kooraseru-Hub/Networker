"use strict";

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) / 2;
    return (sorted[Math.floor(index)] + sorted[Math.ceil(index)]) / 2;
}

function summarizeLoad(trials, field, rates) {
    return rates.map((rate, index) => {
        const blocks = trials.flatMap(trial => trial[field]?.[index] ? [{trial:trial.trial, ...trial[field][index]}] : []);
        const valid = blocks.filter(block => block.status === "observed");
        const active = valid.map(row => row.inWindow / row.activeSeconds);
        const offered = valid.map(row => row.sent / row.activeSeconds);
        const sum = key => valid.reduce((total, row) => total + row[key], 0);
        return {rate, blocks, observed:valid.length, offered, active,
            sent:sum("sent"), planned:sum("planned"), echoed:sum("echoed"),
            duplicates:sum("duplicates"), reordered:sum("reordered")};
    });
}

// Qualify a tested rate only when every scheduled block meets the declared budget.
function capacity(reliable, expectedBlocks) {
    const points = reliable.map(load => {
        const usable = load.blocks.filter(block => block.status === "observed" && block.sent >= block.planned * 0.95);
        const passes = block => block.inWindow >= block.sent * 0.99 &&
            block.echoed === block.sent && block.duplicates === 0 &&
            block.maxFrameSeconds <= 0.05 && block.probeSent > 0 &&
            block.probeSamples.length === block.probeSent && block.probeSamples.every(sample => sample <= 100000);
        return {rate:load.rate, status:usable.length !== expectedBlocks ? "unqualified" :
            usable.every(passes) ? "passed" : "failed"};
    });
    const firstUnqualified = points.findIndex(point => point.status !== "passed");
    const prefix = firstUnqualified < 0 ? points : points.slice(0, firstUnqualified);
    return {lastPassingRate:prefix.at(-1)?.rate ?? null, next:points[prefix.length] ?? null, points};
}

function summarizeSession(result) {
    if (result.fixtureVersion < 2) return null;
    const modern = result.fixtureVersion >= 5;
    const successful = id => result.cases.find(row => row.id === id)?.trials.filter(trial => trial.values) ?? [];
    const base = new Map(successful("NetworkerBase").map(trial => [trial.trial, median(trial.values)]));
    const paired = successful("NetworkerCandidate").flatMap(trial => {
        const source = base.get(trial.trial);
        if (source === undefined) return [];
        const candidate = median(trial.values);
        return [{block: trial.trial, sourceMs: source / 1000, candidateMs: candidate / 1000,
            differenceMs: (candidate - source) / 1000}];
    });
    const controls = successful("RobloxRemoteEvent").map(trial => ({
        block: trial.trial, medianMs: median(trial.values) / 1000,
    }));
    const frames = result.cases.flatMap(row => row.trials.filter(trial => trial.values)
        .map(({trial, context}) => ({id: row.id, block: trial, meanMs: 1000 * context.frameTotal / context.frames,
            maxMs: 1000 * context.frameMax})));
    const frameCenter = median(frames.map(frame => frame.meanMs));
    const controlCenter = median(controls.map(control => control.medianMs));
    const unstable = {
        frameBlocks: frames.filter(frame => frame.meanMs >= frameCenter * 1.5 ||
            frame.maxMs >= Math.max(100, frameCenter * 5)),
        controlBlocks: controls.filter(control => Math.abs(control.medianMs - controlCenter) >= Math.max(5, controlCenter * 0.2)),
        incompleteControl: controls.length !== (result.execution?.trials ?? 8),
    };
    const bursts = result.fixtureVersion >= 3 ? result.cases.map(({id,trials}) => ({
        id,
        workloads: [16,64].map(messages => {
            const blocks = trials.flatMap(trial => (trial.bursts ?? []).filter(row => row.messages === messages));
            const rates = blocks.filter(row => row.status === "measured").map(row => row.messages / row.seconds);
            return {messages, attempted:blocks.length, completed:rates.length,
                medianEchoesPerSecond:rates.length ? median(rates) : null, rates,
                incomplete:blocks.filter(row => row.status !== "measured")};
        }),
    })) : undefined;
    const unreliable = result.fixtureVersion >= 4 ? result.cases.map(({id,trials}) => {
        if (!["NetworkerBase","NetworkerCandidate","RobloxRemoteEvent"].includes(id))
            return {id,status:"unavailable",reason:"No equivalent unreliable fixture adapter"};
        return {id,workloads:[16,64].map(messages=>{
            const blocks=trials.flatMap(trial=>(trial.unreliable ?? []).filter(row=>row.messages===messages));
            const eligible=blocks.filter(row=>["measured","incomplete"].includes(row.status));
            const echoed=eligible.reduce((sum,row)=>sum+row.echoed,0);
            const sent=eligible.length*messages;
            return {messages, usableBursts:eligible.length, sent, echoed, echoFraction:sent?echoed/sent:null,
                adapterFailures:blocks.filter(row=>!["measured","incomplete"].includes(row.status))};
        })};
    }) : undefined;
    const loads = modern ? result.cases.map(({id,trials}) => {
        const reliable = summarizeLoad(trials, "loads", result.execution.loadRates);
        const extended = result.fixtureVersion >= 7;
        return {
        id, reliable,
        unreliable:result.execution.unreliable.includes(id) ? summarizeLoad(trials, "unreliableLoads", result.execution.loadRates) : null,
        setupSeconds:trials[0].setupSeconds ?? null,
        mixedBursts:trials.flatMap(trial=>(trial.mixedBursts ?? []).map(row=>({trial:trial.trial,...row}))),
        ...(extended ? {
            mixed:summarizeLoad(trials, "mixedLoads", [result.execution.mixedLoadRate]),
            downstream:trials.flatMap(trial=>trial.downstream ? [{trial:trial.trial, ...trial.downstream}] : []),
            recovery:summarizeLoad(trials.map(trial=>({...trial,recovery:trial.recoveryLoad ? [trial.recoveryLoad] : []})),
                "recovery", result.execution.profile === "source" ? result.execution.loadRates.slice(0,1) : []),
            capacity:result.execution.profile === "source" ? capacity(reliable,result.execution.trials) : null,
        } : {}),
        };
    }) : undefined;
    const probe = modern ? result.cases.find(row => row.id === "RobloxRemoteEvent")?.trials[0].initializationProbe : undefined;
    const initializationProbe = probe ? {
        beforeMs:probe.before ? median(probe.before) / 1000 : null,
        afterMs:probe.after ? median(probe.after) / 1000 : null,
        beforeStatus:probe.before ? "measured" : "failed",
        afterStatus:probe.after ? "measured" : "failed",
    } : undefined;
    return {session: result.session, engine: result.engine, bursts, unreliable, loads, initializationProbe,
        ...(modern ? {fixtureVersion:result.fixtureVersion, execution:result.execution,
            rtt:result.cases.map(({id,trials}) => ({id,trials:trials.map(({trial,values,error,rttError}) =>
                values ? {trial,values} : {trial,error:error ?? rttError})}))} : {}),
        paired, medianDifferenceMs: paired.length ? median(paired.map(pair => pair.differenceMs)) : null,
        controls, unstable,
        interpretation: "Descriptive paired block summaries from one session. All valid observations remain in the evidence."};
}

function compareSessions(results) {
    if (results.length < 2) throw Error("Supply at least two independent playtests of the same fixture");
    const first = results[0];
    if (first.fixtureVersion < 2 || results.some(result => result.fixture !== first.fixture || result.engine !== first.engine) ||
        new Set(results.map(result => result.session)).size !== results.length)
        throw Error("Expected distinct sessions with the same exact fixture and Studio engine");
    const sessions = results.map(summarizeSession);
    const expected = first.execution?.trials ?? 8;
    const paired = sessions.map(row => ({session:row.session, blocks:row.paired.length,
        medianDifferenceMs:row.medianDifferenceMs, incompleteControl:row.unstable.incompleteControl}));
    const valid = paired.filter(row => row.blocks === expected && !row.incompleteControl);
    const signs = valid.map(row => Math.sign(row.medianDifferenceMs));
    const count = sign => signs.filter(value => value === sign).length;
    return {fixture:first.fixture, fixtureVersion:first.fixtureVersion, engine:first.engine, sessions:paired,
        direction:{faster:count(-1), tied:count(0), slower:count(1), incomplete:paired.length - valid.length},
        medianSessionDifferenceMs:valid.length ? median(valid.map(row => row.medianDifferenceMs)) : null,
        interpretation:"Each playtest is one observation. Direction counts are descriptive and exclude incomplete pairs or controls."};
}

module.exports = {summarizeSession, compareSessions};
if (require.main === module) {
    try {
        const {readFileSync} = require("node:fs");
        const {parse} = require("./transport-results.cjs");
        const [manifestFile, ...logs] = process.argv.slice(2);
        if (!manifestFile || logs.length < 2)
            throw Error("Usage: node session-summary.cjs Transport.rbxlx.json evidence-a.txt evidence-b.txt [more-evidence.txt...]");
        const manifest = JSON.parse(readFileSync(manifestFile,"utf8"));
        const results = logs.map(file => parse(readFileSync(file,"utf8"),manifest));
        console.log(JSON.stringify(compareSessions(results),null,2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
