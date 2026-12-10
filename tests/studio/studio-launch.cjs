"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {execFileSync, spawn} = require("node:child_process");
const {parseArgs} = require("node:util");

const repository = "Kooraseru-Hub/Networker";
const vinegar = "org.vinegarhq.Vinegar";
const maxArchive = 32 * 1024 * 1024;
const digest = data => createHash("sha256").update(data).digest("hex");

function command(executable, args, options = {}) {
    return execFileSync(executable, args, {
        stdio: ["ignore", "pipe", "inherit"], maxBuffer: maxArchive, timeout: 120000, ...options,
    });
}

function archiveCommand(zip, directory, platform = process.platform, env = process.env) {
    if (platform !== "win32") return ["unzip", "-q", zip, "-d", directory];
    // MSYS2 and Git Bash can place GNU tar ahead of Windows' ZIP-capable tar.
    const root = env.SystemRoot || env.WINDIR;
    if (!root || !path.win32.isAbsolute(root)) throw Error("Windows SystemRoot is unavailable.");
    return [path.win32.join(root, "System32", "tar.exe"), "-xf", zip, "-C", directory];
}

function launchArgs(target, place, script, output, manual = false) {
    const local = ["--localPlaceFile", target.translate(place)];
    return manual
        ? [...target.args, "--task", "EditFile", ...local]
        : [...target.args, "--task", "RunScript", ...local, "--runScriptFile",
            target.translate(script), "--outputFile", target.translate(output)];
}

function temporaryRoot(platform = process.platform, env = process.env, fallback = os.tmpdir(), exists = fs.existsSync) {
    if (platform === "win32" && env.LOCALAPPDATA) {
        const native = path.win32.join(env.LOCALAPPDATA, "Temp");
        if (exists(native)) return native;
    }
    return fallback;
}

function latestStudio(root) {
    if (!root || !fs.existsSync(root)) return undefined;
    return fs.readdirSync(root).filter(name => name.startsWith("version-"))
        .map(name => path.join(root, name, "RobloxStudioBeta.exe"))
        .filter(file => fs.existsSync(file))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

function studio(override, directory) {
    if (process.platform === "win32" || process.platform === "darwin") {
        const root = process.env.LOCALAPPDATA;
        const file = override || (process.platform === "darwin"
            ? "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio"
            : latestStudio(root && path.join(root, "Roblox", "Versions")));
        if (!file || !fs.existsSync(file)) throw Error("Install Roblox Studio or pass --studio with the executable path.");
        return {file, args: [], translate: file => file};
    }

    if (process.platform === "linux") {
        const home = os.homedir();
        const native = path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "vinegar");
        const flatpak = path.join(home, ".var", "app", vinegar, "data", "vinegar");
        const translate = file => "Z:" + file.replaceAll("/", "\\");
        if (override) return {file: override, args: [], translate};
        const installed = latestStudio(path.join(flatpak, "versions"));
        if (installed) return {
            file: "flatpak",
            args: ["run", "--filesystem=" + directory + ":rw", vinegar, "exec", translate(installed)],
            translate,
        };
        const executable = latestStudio(path.join(native, "versions"));
        if (executable) return {file: "vinegar", args: ["exec", translate(executable)], translate};
        throw Error("Install and initialize Vinegar for Roblox Studio, or pass --studio with a Wine launcher wrapper.");
    }
    throw Error("Studio terminal launch is unavailable on " + process.platform);
}

function currentFixture(pr) {
    const root = "repos/" + repository;
    const pull = JSON.parse(command("gh", ["api", root + "/pulls/" + pr]));
    if (pull.state !== "open" || pull.head?.repo?.full_name !== repository || pull.base?.repo?.full_name !== repository)
        throw Error("Expected an open Networker pull request from this repository.");
    const {sha: head} = pull.head;
    const {sha: base} = pull.base;
    const pages = JSON.parse(command("gh", ["api", "--paginate", "--slurp", root + "/issues/" + pr + "/comments?per_page=100"]));
    const marker = "<!-- networker-studio:v1 " + head + " " + base + " 0 0 -->";
    const matches = [];
    for (const comment of pages.flat()) {
        if (comment.user?.id !== 358858119 || comment.user.type !== "Bot") continue;
        const body = comment.body ?? "";
        const start = body.indexOf(marker);
        if (start < 0) continue;
        const end = body.indexOf("<!-- /networker-studio -->", start);
        if (end < 0) continue;
        const section = body.slice(start, end);
        const fixture = /^\/benchmark studio submit ([1-9]\d{0,19}) ([1-9]\d{0,19}) file$/m.exec(section);
        if (!fixture) continue;
        const [, run, artifact] = fixture;
        const url = "https://github.com/" + repository + "/actions/runs/" + run + "/artifacts/" + artifact;
        if (section.includes(url + '"') || section.includes(url + ")")) matches.push([pr, run, artifact, head, base]);
    }
    if (matches.length !== 1)
        throw Error("The current PR revision needs exactly one ready Studio fixture in the trusted PR summary.");
    return matches[0];
}

async function main() {
    const {positionals, values} = parseArgs({
        allowPositionals: true,
        options: {studio: {type: "string"}, logs: {type: "string"}, manual: {type: "boolean"}},
    });
    if (!/^[1-9][0-9]{0,19}$/.test(positionals[0] ?? "") || ![1, 5].includes(positionals.length))
        throw Error("Usage: node networker-studio-launch.cjs PR_NUMBER [--studio FILE] [--logs PATH] [--manual]");
    const [pr, run, artifact, head, base] = positionals.length === 1
        ? currentFixture(positionals[0]) : positionals;
    if (![pr, run, artifact].every(value => /^[1-9][0-9]{0,19}$/.test(value)) ||
        ![head, base].every(value => /^[a-f0-9]{40}$/.test(value)))
        throw Error("Copy the complete launcher command from the current PR summary.");

    const endpoint = "repos/" + repository + "/actions/artifacts/" + artifact;
    let metadata, archive;
    try {
        metadata = JSON.parse(command("gh", ["api", endpoint]));
        if (metadata.expired || String(metadata.workflow_run?.id) !== run ||
            !Number.isSafeInteger(metadata.size_in_bytes) || metadata.size_in_bytes < 1 ||
            metadata.size_in_bytes > maxArchive || !/^sha256:[a-f0-9]{64}$/.test(metadata.digest))
            throw Error("The artifact is expired or its metadata does not match the summary.");
        archive = command("gh", ["api", endpoint + "/zip"]);
    } catch (error) {
        throw Error("Fixture download failed. Check gh auth status and use the current PR summary. " + error.message);
    }
    if ("sha256:" + digest(archive) !== metadata.digest) throw Error("Fixture ZIP failed its SHA-256 check.");

    const directory = fs.mkdtempSync(path.join(temporaryRoot(), "networker-studio-"));
    let child, completed = false, verified = false;
    try {
        const zip = path.join(directory, "fixture.zip");
        fs.writeFileSync(zip, archive);
        const [extractor, ...extractArgs] = archiveCommand(zip, directory);
        command(extractor, extractArgs);
        const place = path.join(directory, "Transport.rbxlx");
        const manifestPath = place + ".json";
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (manifest.repository !== repository || String(manifest.pr) !== pr ||
            manifest.head !== head || manifest.base !== base ||
            digest(fs.readFileSync(place)) !== manifest.placeSha256)
            throw Error("Fixture contents do not match this PR revision.");

        verified = true;
        const launchScript = path.join(directory, "studio-playtest.luau");
        const output = path.join(directory, "studio-launch.log");
        const target = studio(values.studio, directory);
        const {main: collect} = require(path.join(directory, "studio-log.cjs"));
        let stopped;
        const startupLog = path.join(directory, "studio-process.log");
        const collectorArgs = [manifestPath, "--live"];
        if (values.logs) collectorArgs.push(values.logs);
        console.log("Studio executable: " + target.file);
        console.log("Fixture: " + place);
        console.log("Studio process log: " + startupLog);
        if (values.manual) console.log("Open Test (F5) in Studio once the fixture loads.");
        const result = await collect(collectorArgs, () => {
            const fd = fs.openSync(startupLog, "a");
            const started = Date.now();
            let warned = false;
            try {
                child = spawn(target.file, launchArgs(target, place, launchScript, output, values.manual), {
                    stdio: ["ignore", fd, fd],
                    ...(process.platform === "win32" ? {cwd: path.dirname(target.file), windowsHide: false} : {}),
                });
            } finally { fs.closeSync(fd); }
            if (values.manual) child.unref();
            child.once("spawn", () => console.log("Studio process started (PID " + child.pid + ")."));
            child.once("error", error => { stopped = error; });
            child.once("exit", (code, signal) => {
                if (values.manual && code === 0 && !signal) {
                    console.log("Studio launcher exited successfully; open the retained fixture manually if Studio did not open.");
                    return;
                }
                stopped = Error("Studio exited before evidence was collected (" + (signal ?? code) + "). See " + startupLog);
            });
            const read = file => {
                try {
                    const info = fs.statSync(file);
                    if (info.size > 64 * 1024 * 1024) return "";
                    return fs.readFileSync(file, "utf8");
                } catch (error) {
                    if (["ENOENT", "EBUSY", "EPERM", "EACCES"].includes(error.code)) return "";
                    throw error;
                }
            };
            return () => {
                if (stopped) return stopped;
                if (values.manual || warned || Date.now() - started < 90000) {
                    const failure = /^.*NETWORKER_LAUNCH_FAILED: (.+)$/m.exec(read(output));
                    return failure ? Error(failure[1]) : undefined;
                }
                const log = read(output) + "\n" + read(startupLog);
                const failure = /^.*NETWORKER_LAUNCH_FAILED: (.+)$/m.exec(log);
                if (failure) return Error(failure[1]);
                warned = true;
                if (!log.includes("NETWORKER_LAUNCH: requesting Studio playtest"))
                    console.warn("No automatic playtest startup marker detected after 90 seconds. If Studio did not open, stop this launcher and retry with --manual. See " + startupLog);
                return undefined;
            };
        });
        completed = true;
        console.log("\nPaste this into a PR comment and attach " + result + " on the next line:\n");
        console.log("/benchmark studio submit " + run + " " + artifact + " file");
    } finally {
        if (!values.manual && child && child.pid && child.exitCode === null && child.signalCode === null) {
            await new Promise(resolve => {
                const timer = setTimeout(resolve, 3000);
                child.once("exit", () => { clearTimeout(timer); resolve(); });
                child.kill();
            });
        }
        if ((!completed && verified) || values.manual) console.log("Fixture and diagnostics retained at " + directory);
        else fs.rmSync(directory, {recursive: true, force: true});
    }
}

module.exports = {archiveCommand, launchArgs, temporaryRoot};
if (require.main === module) main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
