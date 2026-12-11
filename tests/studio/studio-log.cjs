"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {createInterface} = require("node:readline/promises");
const {setTimeout: delay} = require("node:timers/promises");
const {parseArgs} = require("node:util");
const {parse, maxRecordBytes, maxEvidenceBytes} = require("./transport-results.cjs");

const maximumLogBytes = 64 * 1024 * 1024;
const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const start = new RegExp("NETWORKER_TRANSPORT_START ([a-f0-9]{64}) (" + uuid + ")", "i");
const finish = new RegExp("NETWORKER_TRANSPORT_COMPLETE (" + uuid + ")", "i");
const row = /NETWORKER_TRANSPORT (\{.*\})/;
const chunkMarker = "NETWORKER_TRANSPORT_CHUNK ";
const chunk = new RegExp("^" + uuid + " ([1-9]\\d{0,3}) ([1-9]\\d{0,2})/([1-9]\\d{0,2}) ([1-9]\\d{0,4}) ([a-f0-9]{8}) ([a-f0-9]{2,640}) END(?:\\s+-\\s+.*)?\\s*$", "i");
const chunkBytes = 320;

function checksum(bytes) {
    let a = 1, b = 0;
    for (const byte of bytes) {
        a = (a + byte) % 65521;
        b = (b + a) % 65521;
    }
    return b.toString(16).padStart(4, "0") + a.toString(16).padStart(4, "0");
}

function appendChunk(active, payload) {
    const match = chunk.exec(payload);
    if (!match) throw Error("Malformed or truncated transport evidence chunk");
    const session = payload.slice(0, 36);
    const [, sequenceText, partText, totalText, lengthText, expectedChecksum, hex] = match;
    const [sequence, part, total, length] = [sequenceText, partText, totalText, lengthText].map(Number);
    if (session !== active.id || sequence !== active.rows.length + 1 ||
        length > maxRecordBytes || total !== Math.ceil(length / chunkBytes) || part > total ||
        hex.length !== 2 * Math.min(chunkBytes, length - (part - 1) * chunkBytes))
        throw Error("Invalid transport evidence chunk identity or size");
    if (!active.pending) {
        if (part !== 1) throw Error("Missing first transport evidence chunk");
        active.pending = {total, length, expectedChecksum, parts: []};
    }
    const pending = active.pending;
    if (part !== pending.parts.length + 1 || total !== pending.total ||
        length !== pending.length || expectedChecksum !== pending.expectedChecksum)
        throw Error("Missing, duplicate, out-of-order or inconsistent transport evidence chunk");
    pending.parts.push(Buffer.from(hex, "hex"));
    if (part === total) {
        const bytes = Buffer.concat(pending.parts);
        if (bytes.length !== length || checksum(bytes) !== expectedChecksum)
            throw Error("Transport evidence chunk checksum mismatch");
        const json = new TextDecoder("utf-8", {fatal:true,ignoreBOM:true}).decode(bytes);
        JSON.parse(json);
        active.rows.push("NETWORKER_TRANSPORT " + json);
        active.pending = undefined;
    }
}

function sessions(log, manifest) {
    const completed = [];
    let active;
    for (const line of log.split(/\r?\n/)) {
        if (!line.includes("NETWORKER_TRANSPORT")) continue;
        const begin = start.exec(line);
        if (begin) {
            active = begin[1] === manifest.fixture ? {id:begin[2], rows:[]} : undefined;
            continue;
        }
        if (!active) continue;
        const end = finish.exec(line);
        if (end?.[1] === active.id) {
            const text = active.rows.join("\n") + "\n";
            try {
                if (active.error) throw Error(active.error);
                if (active.pending) throw Error("Incomplete transport evidence record");
                if (parse(text,manifest).session !== active.id) throw Error("Session ID mismatch");
                completed.push({id:active.id,text});
            } catch (error) {
                completed.push({id:active.id,error:error.message});
            }
            active = undefined;
            continue;
        }
        if (active.error) continue;
        const offset = line.indexOf(chunkMarker);
        try {
            if (offset >= 0) {
                if (active.mode === "legacy") throw Error("Mixed transport evidence framing");
                active.mode = "chunk";
                appendChunk(active, line.slice(offset + chunkMarker.length));
            } else if (line.includes("NETWORKER_TRANSPORT ")) {
                if (active.mode === "chunk") throw Error("Mixed transport evidence framing");
                active.mode = "legacy";
                const measurement = row.exec(line);
                if (!measurement) throw Error("Truncated transport evidence row");
                active.rows.push(measurement[0]);
            }
        } catch (error) {
            active.error = error.message;
        }
    }
    if (active) completed.push({id:active.id, pending:true, records:active.rows.length,
        chunks:active.pending?.parts.length ?? 0});
    return completed;
}

function result(log, manifest) {
    const match = sessions(log,manifest).filter(session => !session.pending).at(-1);
    if (match?.error) throw Error(match.error);
    return match?.text ?? null;
}

async function candidates(location) {
    const info = await fs.stat(location);
    if (info.isFile()) return [location];
    if (!info.isDirectory()) throw Error("Studio log location must be a file or directory");
    const entries = await fs.readdir(location,{withFileTypes:true});
    return entries.filter(entry=>entry.isFile() && /\.log$/i.test(entry.name))
        .map(entry=>path.join(location,entry.name)).sort();
}

async function scan(locations, manifest, cache, allowEmpty = false) {
    const matches = new Map();
    const errors = [];
    const failures = new Map();
    const pending = new Map();
    const files = (await Promise.all(locations.map(candidates))).flat();
    const location = locations.join(", ");
    if (!allowEmpty && !files.length) throw Error("No .log files in " + location + ". Start Roblox Studio or pass the client log file.");
    for (const file of files) {
        try {
            const info = await fs.stat(file);
            if (info.size > maximumLogBytes) {
                errors.push(file + " exceeds the 64 MiB scan limit");
                continue;
            }
            const key = [info.ino,info.size,info.mtimeMs].join(":");
            if (cache.get(file)?.key !== key) {
                cache.set(file,{key,results:sessions(await fs.readFile(file,"utf8"),manifest)});
            }
            for (const match of cache.get(file).results) {
                if (match.pending) {
                    pending.set(match.id, {...match,file});
                    continue;
                }
                if (match.error) {
                    const diagnostic = match.id + " in " + file + " (" + match.error + ")";
                    errors.push(diagnostic);
                    failures.set(match.id, diagnostic);
                    continue;
                }
                const previous = matches.get(match.id);
                if (previous && previous.text !== match.text)
                    throw Error("Conflicting complete evidence for session " + match.id + ". Pass the exact client log file.");
                if (!previous) matches.set(match.id,{...match,file});
            }
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            cache.delete(file);
        }
    }
    return {matches,errors,failures,pending};
}

async function select(matches) {
    if (matches.length === 1) return matches[0];
    for (const match of matches) console.log(match.id + "  " + match.file);
    if (!process.stdin.isTTY) throw Error("Multiple sessions matched. Run again with --session SESSION_ID.");
    const reader = createInterface({input:process.stdin,output:process.stdout});
    try {
        const id = (await reader.question("Enter the session ID to save: ")).trim();
        const selected = matches.find(match=>match.id===id);
        if (!selected) throw Error("Unknown session. Run again with --session and one of the IDs above.");
        return selected;
    } finally { reader.close(); }
}

async function defaultLogLocations() {
    const home = os.homedir();
    if (process.platform === "win32" && process.env.LOCALAPPDATA)
        return [path.join(process.env.LOCALAPPDATA, "Roblox", "logs")];
    if (process.platform === "darwin")
        return [path.join(home, "Library", "Logs", "Roblox")];
    if (process.platform !== "linux") return [];

    const vinegarRoots = [
        path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "vinegar"),
        path.join(home, ".var", "app", "org.vinegarhq.Vinegar", "data", "vinegar"),
    ];
    const prefixes = [
        ...vinegarRoots.map(root => path.join(root, "prefixes", "studio")),
        process.env.WINEPREFIX || path.join(home, ".wine"),
    ];
    const locations = vinegarRoots.map(root => path.join(root, "appdata", "Roblox", "logs"));
    for (const prefix of prefixes) {
        const users = path.join(prefix, "drive_c", "users");
        const entries = await fs.readdir(users).catch(error => {
            if (error.code === "ENOENT") return [];
            throw error;
        });
        for (const user of entries)
            locations.push(path.join(users, user, "AppData", "Local", "Roblox", "logs"));
    }

    const found = new Set();
    for (const location of locations) {
        try {
            if ((await fs.stat(location)).isDirectory())
                found.add(await fs.realpath(location));
        } catch (error) {
            if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
        }
    }
    return [...found];
}

async function main(args, launch) {
    const {positionals:[manifestFile,logLocation,...extra],values} = parseArgs({args,allowPositionals:true,options:{
        live:{type:"boolean"}, session:{type:"string"}, output:{type:"string"},
        "timeout-seconds":{type:"string"},
    }});
    if (!manifestFile || extra.length) throw Error("Usage: node studio-log.cjs Transport.rbxlx.json [log file or directory] [--live | --session SESSION_ID] [--output FILE] [--timeout-seconds SECONDS]");
    if (values.session && (!new RegExp("^"+uuid+"$","i").test(values.session) || values.live))
        throw Error("Use --session with one complete session UUID, or --live for a new session.");
    const locate = async () => logLocation ? [path.resolve(logLocation)] : defaultLogLocations();
    let locations = await locate();
    if (!locations.length && !launch)
        throw Error("Studio logs could not be detected. Pass the Studio log directory or client log file as the second argument.");
    const manifest = JSON.parse(await fs.readFile(manifestFile,"utf8"));
    if (!/^[a-f0-9]{64}$/.test(manifest.fixture) || !Number.isSafeInteger(manifest.pr) || manifest.pr<1)
        throw Error("Invalid Studio fixture manifest. Use the JSON file from the matching fixture artifact.");
    const timeout = Number(values["timeout-seconds"] ?? (manifest.fixtureVersion >= 7 && manifest.execution?.profile === "source" ? 10800 : 1800));
    if (!Number.isSafeInteger(timeout) || timeout<1 || timeout>86400)
        throw Error("--timeout-seconds must be an integer between 1 and 86400");
    const cache = new Map();
    let scanned;
    try { scanned = await scan(locations,manifest,cache,Boolean(launch)); }
    catch (error) {
        if (error.code === "ENOENT") throw Error("Studio logs not found at " + locations.join(", ") + ". Start Studio or pass the client log file.");
        throw error;
    }
    const ignored = new Set(values.live ? [...scanned.matches.keys(), ...scanned.failures.keys()] : []);
    const launchError = launch?.();
    const deadline = Date.now() + timeout*1000;
    let waiting = false;
    for (;;) {
        const matches = [...scanned.matches.values()].filter(match =>
            !ignored.has(match.id) && (!values.session || match.id===values.session));
        if (matches.length) {
            const match = await select(matches);
            if (Buffer.byteLength(match.text) > maxEvidenceBytes)
                throw Error("Completed evidence exceeds the 8 MiB attachment limit. Keep the original log and exact fixture.");
            const destination = path.resolve(values.output || "Networker-Studio-"+manifest.pr+"-"+match.id+".txt");
            try { await fs.writeFile(destination,match.text,{flag:"wx"}); }
            catch (error) {
                if (error.code === "EEXIST") throw Error("Evidence already exists at " + destination + ". Use --output FILE to save a new copy.");
                throw error;
            }
            console.log("Saved " + destination);
            return destination;
        }
        const rejected = [...scanned.failures].filter(([id]) =>
            !ignored.has(id) && (!values.session || id === values.session) && !scanned.matches.has(id));
        if (rejected.length)
            throw Error("Completed Studio session failed validation: " + rejected.map(([,diagnostic]) => diagnostic).join("; ") +
                ". Keep the original log and fixture; try a Studio Output export with --session if available.");
        const unfinished = [...scanned.pending.values()].filter(row =>
            !ignored.has(row.id) && (!values.session || row.id === values.session) &&
            !scanned.matches.has(row.id) && !scanned.failures.has(row.id));
        const progress = unfinished.map(row =>
            `${row.id} in ${row.file} (${row.records} complete records, ${row.chunks} chunks in the current record)`).join("; ");
        const stopped = launchError?.();
        if (stopped) {
            if (progress) throw Error(stopped.message + ". Incomplete Studio evidence: " + progress, {cause:stopped});
            throw stopped;
        }
        const location = locations.join(", ") || "the default Studio log locations";
        if (values.session || Date.now() >= deadline) {
            const reason = values.session ? "No complete matching session " + values.session : "Timed out waiting for a matching session";
            const details = scanned.errors.length ? " Log diagnostics: " + scanned.errors.join("; ") + "." : "";
            throw Error(reason + " in " + location + "." + details + (progress ? " Incomplete Studio evidence: " + progress + "." : "") + " Check that Test (F5) ran in the Client tab with the matching fixture.");
        }
        if (!waiting) console.log("Waiting for a completed Studio client benchmark in " + location);
        waiting = true;
        await delay(Math.min(2000,deadline-Date.now()));
        if (launch) locations = await locate();
        scanned = await scan(locations,manifest,cache,Boolean(launch));
    }
}

module.exports = {result, main};
if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
