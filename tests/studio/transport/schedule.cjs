"use strict";

const {createHash} = require("node:crypto");

const trials = 8;
const samples = 16;
const warmup = 4;
const control = "RobloxRemoteEvent";
const base = "NetworkerBase";
const candidate = "NetworkerCandidate";

function schedule(libraries, identity, count = trials) {
    const seed = createHash("sha256").update(identity).digest().readUInt32LE();
    // Keep the candidate and base adjacent, with an even split when the block count is even.
    const groups = [[base, candidate], ...libraries.filter(id => ![base, candidate, control].includes(id)).map(id => [id])];
    let state = seed;
    for (let i = groups.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = Math.floor((state / 2 ** 32) * (i + 1));
        [groups[i], groups[j]] = [groups[j], groups[i]];
    }
    const blocks = Array.from({length: count}, (_, round) => {
        const offset = Math.floor(round * groups.length / count);
        const rotated = [...groups.slice(offset), ...groups.slice(0, offset)];
        // Insert the control at a group boundary so the revision pair stays adjacent.
        rotated.splice(Math.floor(rotated.length / 2), 0, [control]);
        return rotated.flatMap(group => round % 2 === 1 && group.length === 2 ? [...group].reverse() : group);
    });
    return {design: "shuffled-rotations", seed, warmup, samples, blocks};
}

module.exports = {schedule, trials, samples};
