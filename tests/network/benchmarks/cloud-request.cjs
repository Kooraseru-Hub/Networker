"use strict";

const { setTimeout: sleep } = require("node:timers/promises");

const rateHeaders = ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"];
const taskCreation = endpoint => /^\/cloud\/v2\/universes\/\d+\/places\/\d+\/versions\/\d+\/luau-execution-session-tasks$/.test(endpoint);

function retryDelay(headers, attempt, now) {
    const retry = headers.get("retry-after");
    const seconds = retry && /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) * 1000 : NaN;
    const date = retry && !Number.isFinite(seconds) ? Date.parse(retry) - now : NaN;
    const reset = headers.get("x-ratelimit-reset");
    const resetMs = reset && /^\d+(?:\.\d+)?$/.test(reset) ? Number(reset) * 1000 : NaN;
    return Math.max(1000, Number.isFinite(seconds) ? seconds : Number.isFinite(date) ? date : Number.isFinite(resetMs) ? resetMs : 15000 * 2 ** attempt);
}

function createRequest({ key, fetchImpl = fetch, wait = sleep, now = Date.now, log = console.log }) {
    let nextTask = 0;
    const sanitize = value => String(value).replaceAll(key, "[redacted]").replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ").replaceAll("::", ": :").slice(0, 400);
    return async function request(endpoint, method = "GET", body, contentType) {
        const task = method === "POST" && taskCreation(endpoint);
        const headers = { "x-api-key": key };
        if (contentType) headers["content-type"] = contentType;
        for (let attempt = 0; ; attempt++) {
            if (task) {
                const remaining = nextTask - now();
                if (remaining > 0) await wait(remaining);
                nextTask = now() + 15000;
            }
            const response = await fetchImpl("https://apis.roblox.com" + endpoint, { method, body, headers, redirect: "error", signal: AbortSignal.timeout(30000) });
            if (response.ok) return response.json();
            const payload = await response.json().catch(() => null);
            const error = payload?.error ?? payload?.errors?.[0] ?? payload;
            const details = [error?.code, error?.status, error?.message].filter(v => typeof v === "string" || typeof v === "number").map(sanitize).join(": ");
            const limits = rateHeaders.map(name => [name, response.headers.get(name)]).filter(([, value]) => value !== null).map(([name, value]) => name + "=" + sanitize(value)).join(", ");
            const failure = "Open Cloud " + method + " " + endpoint + ": HTTP " + response.status + (details ? "; " + details : "") + (limits ? "; " + limits : "");
            // Only retry an explicit rate-limit rejection. Never retry ambiguous
            // writes, conflicts or transport errors that might have committed.
            if (response.status === 429 && attempt < 4) {
                const ms = retryDelay(response.headers, attempt, now());
                if (ms <= 300000) {
                    log(failure + "; retrying after " + Math.ceil(ms / 1000) + "s");
                    await wait(ms + 1000);
                    continue;
                }
            }
            const conflict = response.status === 409 && method === "POST" && endpoint.startsWith("/universes/v1/") && endpoint.includes("/versions?")
                ? "; check whether the dedicated benchmark place is open in Studio/Team Create and close the editing session before rerunning; no automatic conflict retry"
                : "";
            throw Error(failure + conflict);
        }
    };
}

module.exports = { createRequest, retryDelay };
