"use strict";

// Validate the full declared matrix rather than accepting a count of log lines.
function parse(lines) {
    const vectors = [], serialization = [];
    let vectorUnavailable = false;
    const seen = new Set();
    const markers = new Set();
    const requireUnique = key => {
        if (seen.has(key)) throw new Error("Duplicate benchmark trial: " + key);
        seen.add(key);
    };
    const seconds = value => {
        const number = Number(value);
        if (!Number.isFinite(number) || number < 0) throw new Error("Invalid benchmark timing");
        return number;
    };
    for (const line of lines) {
        if (line === "NETWORKER_MATRIX COMPLETE" || line === "NETWORKER_SERIALIZATION COMPLETE") {
            requireUnique(line);
            markers.add(line);
            continue;
        }
        if (line === "NETWORKER_VECTOR UNAVAILABLE") {
            requireUnique(line);
            vectorUnavailable = true;
            continue;
        }
        let match = /^NETWORKER_VECTOR (\d+) (\d+) (\d+\.\d+) (\d+\.\d+)$/.exec(line);
        if (match) {
            const trial = Number(match[1]), count = Number(match[2]);
            if (trial < 1 || trial > 20 || count !== 10000) throw new Error("Unexpected vector trial");
            requireUnique("vector/" + trial);
            vectors.push({ trial, count, nativeSeconds: seconds(match[3]), scalarSeconds: seconds(match[4]) });
            continue;
        }
        match = /^NETWORKER_SERIALIZATION (repetitive|mixed) (\d+) (\d+) (dynamic|explicit) (\d+\.\d+) (\d+\.\d+) (\d+)$/.exec(line);
        if (match) {
            const [, workload, rawCount, rawTrial, mode, encode, decode, rawBytes] = match;
            const count = Number(rawCount), trial = Number(rawTrial), bytes = Number(rawBytes);
            if (![256, 2048, 8192].includes(count) || trial < 1 || trial > 8 ||
                !Number.isSafeInteger(bytes) || bytes < count || (mode === "explicit" && bytes !== count * 21)) {
                throw new Error("Unexpected serialization trial");
            }
            requireUnique([workload, count, trial, mode].join("/"));
            serialization.push({ workload, count, trial, mode, encodeSeconds: seconds(encode), decodeSeconds: seconds(decode), bytes });
        } else if (line.startsWith("NETWORKER_")) throw new Error("Malformed benchmark record");
    }
    if (vectors.length !== (vectorUnavailable ? 0 : 20) || serialization.length !== 96 || markers.size !== 2) throw new Error("Incomplete benchmark matrix");
    return { vectorStatus: vectorUnavailable ? "unavailable" : "measured", vectors, serialization };
}
module.exports = { parse };
