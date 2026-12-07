"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {createInterface} = require("node:readline/promises");
const {setTimeout: delay} = require("node:timers/promises");
const {parse} = require("./transport-results.cjs");

const maximumLogBytes = 64 * 1024 * 1024;

function result(log, manifest) {
    const start = new RegExp("NETWORKER_TRANSPORT_START " + manifest.fixture + " ([a-f0-9-]{36})", "ig");
    const marker = [...log.matchAll(start)].at(-1);
    if (!marker) return null;
    const output = log.slice(marker.index).split(/\r?\n/);
    const end = output.findIndex(line => line.includes("NETWORKER_TRANSPORT_COMPLETE " + marker[1]));
    if (end === -1) return null;
    const rows = output.slice(1,end).flatMap(line => {
        const row = /NETWORKER_TRANSPORT (\{.*\})/.exec(line);
        return row ? [row[0]] : [];
    });
    const text = rows.join("\n") + "\n";
    if (parse(text,manifest).session !== marker[1]) throw Error("Unexpected Studio log session");
    return text;
}

async function candidates(location) {
    if (!(await fs.stat(location)).isDirectory()) return [location];
    const names = await fs.readdir(location);
    const logs = await Promise.all(names.filter(name => /\.log$/i.test(name)).map(async name => {
        const file = path.join(location,name);
        const info = await fs.stat(file);
        return {file,time:info.mtimeMs};
    }));
    return logs.sort((a,b) => b.time-a.time).slice(0,20).map(log => log.file);
}

async function main([manifestFile,logLocation]) {
    if (!manifestFile) throw Error("Usage: node studio-log.cjs Transport.rbxlx.json [Studio log directory or file]");
    const defaults = process.platform === "win32" && process.env.LOCALAPPDATA ?
        path.join(process.env.LOCALAPPDATA,"Roblox","logs") :
        process.platform === "darwin" ? path.join(os.homedir(),"Library","Logs","Roblox") : null;
    const location = logLocation || defaults;
    if (!location) throw Error("Pass the Studio log directory or the client log file as the second argument");
    const manifest = JSON.parse(await fs.readFile(manifestFile,"utf8"));
    if (!/^[a-f0-9]{64}$/.test(manifest.fixture)) throw Error("Invalid Studio fixture manifest");
    const seen = new Map();
    const offsets = new Map(await Promise.all((await candidates(location)).map(async file =>
        [file,(await fs.stat(file)).size])));
    console.log("Waiting for the completed Studio client benchmark in " + location);
    for (;;) {
        for (const file of await candidates(location)) {
            const {size,mtimeMs} = await fs.stat(file);
            if (size > maximumLogBytes || seen.get(file) === mtimeMs) continue;
            seen.set(file,mtimeMs);
            const bytes = await fs.readFile(file);
            const initialSize = offsets.get(file) ?? 0;
            if (bytes.length < initialSize) offsets.delete(file);
            const evidence = result(bytes.subarray(offsets.get(file) ?? 0).toString("utf8"),manifest);
            if (!evidence) continue;
            const fallback = "Networker-Studio-" + manifest.pr + ".txt";
            const reader = createInterface({input:process.stdin,output:process.stdout});
            try {
                const destination = (await reader.question("Save benchmark output [" + fallback + "]: ")).trim() || fallback;
                await fs.writeFile(destination,evidence,{flag:"wx"});
                console.log("Saved " + path.resolve(destination));
                return;
            } finally { reader.close(); }
        }
        await delay(2000);
    }
}

module.exports = {result};
if (require.main === module) main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
