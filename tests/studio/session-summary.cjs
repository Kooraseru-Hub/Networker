"use strict";

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) / 2;
    return (sorted[Math.floor(index)] + sorted[Math.ceil(index)]) / 2;
}

function summarizeSession(result) {
    if (result.fixtureVersion < 2) return null;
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
        incompleteControl: controls.length !== 8,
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
    const unreliable = result.fixtureVersion === 4 ? result.cases.map(({id,trials}) => {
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
    return {session: result.session, engine: result.engine, bursts, unreliable,
        paired, medianDifferenceMs: paired.length ? median(paired.map(pair => pair.differenceMs)) : null,
        controls, unstable,
        interpretation: "Descriptive paired block summaries from one session. All valid observations remain in the evidence."};
}

module.exports = {summarizeSession};
