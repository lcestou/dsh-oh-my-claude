// Plan usage for the context-meter popover: the OAuth usage endpoint behind Claude Code's /usage
// command, read with the login Claude Code stores, projected to the few fields the panel shows.
// This is an I/O boundary: the payload is undocumented and decoded here into a closed shape.
import { parsedWith } from "./schema-fits.js";
import { execFile } from "node:child_process";
import { authHeaders, authHeadersFrom, loginRanOut, STATE_DIR, storedLogin, writeJson, } from "./state.js";
import { errorText, shqCommand, sshArgs } from "./process.js";
import { cliEnvFor } from "./sessions.js";
import { bindsModel } from "./limit-model.js";
import { serverText } from "./locale.js";
import z from "@deepseek-ai/schemastery";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createUsageHistory } from "./usage-history-store.js";
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const ROUTE = "/dsh-oh-my-claude/usage";
/** Answers are served from cache this long, however many tabs, browsers and boxes ask. */
const CACHE_MS = 5 * 60_000;
const FORCE_MIN_AGE_MS = 30_000;
/** A failed read (not a 429, which backs off on its own) is answered from memory this long. */
const FAIL_MS = 60_000;
/** After a 429 with no usable Retry-After, wait at least this long before touching the endpoint. */
const RATE_LIMIT_FLOOR_MS = 60_000;
/** Repeated 429s double the wait up to this; the endpoint's budget is the account's, shared with
 *  every other caller, so hammering it on a minute clock only prolongs the limit. */
const RATE_LIMIT_CEILING_MS = 15 * 60_000;
/** How long to stay off the endpoint after the `strikes`-th 429 in a row. */
export function backoffMs(retryAfter, strikes) {
    const doubled = RATE_LIMIT_FLOOR_MS * 2 ** Math.max(0, strikes - 1);
    return Math.max(retryAfter ?? 0, Math.min(doubled, RATE_LIMIT_CEILING_MS));
}
/** Retry-After (seconds, or an HTTP-date) → ms; the floor when the header is missing or unparsable. */
function retryAfterMs(header) {
    if (!header) {
        return RATE_LIMIT_FLOOR_MS;
    }
    const secs = Number(header);
    if (Number.isFinite(secs)) {
        return Math.max(secs * 1000, RATE_LIMIT_FLOOR_MS);
    }
    const at = Date.parse(header);
    return Number.isNaN(at) ? RATE_LIMIT_FLOOR_MS : Math.max(at - Date.now(), RATE_LIMIT_FLOOR_MS);
}
/** True only for a plain object, so a JSON array or null is not treated as a record to read. */
const isRec = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/** A percentage clamped into 0 to 100, or null for anything that is not a finite number. */
const percentOf = (v) => typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null;
/** A reset time in epoch milliseconds, rounded to the minute. A number from 1e11 up is already
 *  milliseconds and a smaller one is seconds; a string is parsed as a date. The endpoint answers a
 *  slightly different instant on every read (16:59:59.602, then 17:00:00.052, then .246, one reset
 *  seen 2026-09-27), so unrounded it read "resets 12:59 PM" for a 1:00 PM reset, and a notice
 *  dismissed until the reset came back on the next read, which named another instant. */
const resetOf = (v) => {
    const ms = typeof v === "number" && Number.isFinite(v)
        ? v >= 1e11
            ? v
            : v * 1000
        : typeof v === "string" && v.trim()
            ? Date.parse(v)
            : Number.NaN;
    return Number.isNaN(ms) ? null : Math.round(ms / 60_000) * 60_000;
};
/**
 * The usage payload lists `limits` (kind `session`, `weekly_all`, `weekly_scoped` with a model
 * scope, and whatever kinds get added later); older answers carried `five_hour` / `seven_day`
 * objects with `utilization`. All read; unknown kinds keep their API name as the label.
 */
export function usageWindows(payload) {
    const row = isRec(payload) ? payload : {};
    const out = [];
    const legacy = (v, label, kind) => {
        if (!isRec(v)) {
            return;
        }
        const usedPercent = percentOf(v.utilization);
        if (usedPercent !== null) {
            out.push({ label, kind, usedPercent, resetsAt: resetOf(v.resets_at) });
        }
    };
    const limits = Array.isArray(row.limits) ? row.limits : [];
    let session;
    let weekly;
    const others = [];
    for (const entry of limits) {
        // `is_active` is not read. The endpoint sends it false for windows that are plainly
        // running. The 5-hour and weekly rows of a live account both arrive false, and the CLI's
        // ignores the field entirely, keying off `percent` and `resets_at`. Skipping on it dropped
        // every modern row; the two main ones survived only because the legacy blocks below repeat
        // them, and a per-model weekly, which has no legacy twin, vanished.
        if (!isRec(entry)) {
            continue;
        }
        const usedPercent = percentOf(entry.percent);
        if (usedPercent === null) {
            continue;
        }
        const resetsAt = resetOf(entry.resets_at);
        // The API grades each window itself; its grade is passed on rather than a threshold of ours.
        const graded = typeof entry.severity === "string" ? { severity: entry.severity } : {};
        if (entry.kind === "session") {
            session ??= { label: "5-hour", kind: "session", usedPercent, resetsAt, ...graded };
        }
        else if (entry.kind === "weekly_all") {
            weekly ??= { label: "Weekly", kind: "weekly", usedPercent, resetsAt, ...graded };
        }
        else if (entry.kind === "weekly_scoped") {
            const scope = isRec(entry.scope) ? entry.scope : {};
            const model = isRec(scope.model) ? scope.model : {};
            const name = typeof model.display_name === "string"
                ? model.display_name
                : typeof scope.surface === "string"
                    ? scope.surface
                    : "Model";
            const scoped = { label: `${name} weekly`, usedPercent, resetsAt, ...graded };
            if (typeof model.display_name === "string") {
                scoped.model = model.display_name;
            }
            others.push(scoped);
        }
        else if (typeof entry.kind === "string") {
            // A window kind this code has not met yet: show it under its own name rather than hide it.
            const label = entry.kind.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
            others.push({ label, usedPercent, resetsAt, ...graded });
        }
    }
    if (session) {
        out.push(session);
    }
    else {
        legacy(row.five_hour, "5-hour", "session");
    }
    if (weekly) {
        out.push(weekly);
    }
    else {
        legacy(row.seven_day, "Weekly", "weekly");
    }
    out.push(...others);
    return out;
}
/**
 * A money object in the payload (`{amount_minor, currency, exponent}`) read into both. The locale
 * is fixed because the string is built here, on the box, beside English panel copy; the unit the
 * user cares about is the payload's own currency, which is what varies.
 */
const money = (v) => {
    if (!isRec(v)) {
        return undefined;
    }
    const minor = v.amount_minor;
    if (typeof minor !== "number" || !Number.isFinite(minor)) {
        return undefined;
    }
    // Intl throws on a fraction count past 20 and on a code that is not three letters, and this
    // payload is undocumented enough that either could arrive.
    const exponent = typeof v.exponent === "number" && v.exponent >= 0 && v.exponent <= 20 ? v.exponent : 2;
    const currency = typeof v.currency === "string" && /^[A-Za-z]{3}$/.test(v.currency) ? v.currency : "USD";
    const value = minor / 10 ** exponent;
    const text = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        minimumFractionDigits: exponent,
        maximumFractionDigits: exponent,
    }).format(value);
    return { value, text };
};
/**
 * The payload states credits twice: `spend` is the modern block, `extra_usage` the older parallel
 * one, so `spend` leads and `extra_usage` answers for a payload that predates it. Only `spend`
 * carries amounts as money objects; the scale of the legacy `used_credits` is not documented and
 * guessing it would print a wrong price, so a legacy-only payload shows its state without one.
 */
export function usageCredits(payload) {
    const row = isRec(payload) ? payload : {};
    const extra = isRec(row.extra_usage) ? row.extra_usage : {};
    const spend = isRec(row.spend) ? row.spend : undefined;
    const used = money(spend?.used);
    const limit = money(spend?.limit) ?? money(spend?.cap);
    // Only the legacy block says "reached" outright; a spend that has met its own limit is the
    // same state said in numbers.
    const capped = extra.spend_limit_reached === true ||
        (used !== undefined && limit !== undefined && limit.value > 0 && used.value >= limit.value);
    const enabled = spend ? spend.enabled === true : extra.is_enabled === true;
    const out = { enabled, capped, canPurchase: spend?.can_purchase_credits === true };
    // Credits that are off spend nothing, and the endpoint says so with a zero rather than a blank;
    // a constant $0.00 in the row would be noise.
    if (enabled && used) {
        out.used = used.text;
    }
    if (enabled && limit) {
        out.limit = limit.text;
    }
    const note = spend?.disclaimer;
    if (typeof note === "string" && note.trim()) {
        out.note = note;
    }
    return out;
}
/** Credits are on and their own cap not reached: a full plan window does not block a request. */
export function extraUsageOn(payload) {
    const credits = usageCredits(payload);
    return credits.enabled && !credits.capped;
}
/** A box's credentials file over ssh: its own `~/.claude`, read with `cat` so no path of this box
 *  is assumed there. Null when the box has none, undefined when ssh did not reach it. */
const remoteCredentials = (sshHost) => new Promise((resolve) => {
    execFile("ssh", sshArgs(sshHost, "cat ~/.claude/.credentials.json"), { timeout: 15_000, maxBuffer: 64 * 1024 }, (err, stdout) => {
        // ssh's own failures are 255; a timeout has no code. Any other is `cat`: no such file.
        const reached = !err || (typeof err.code === "number" && err.code !== 255);
        resolve(err ? (reached ? null : undefined) : stdout);
    });
});
/** Read usage with the stored login; never throws, the panel shows the reason instead. An SSH
 *  box's usage is its own account's: its credentials come over ssh, the endpoint is asked from here. */
export async function readUsage(fetchImpl = fetch, home, sshHost) {
    const far = sshHost ? await remoteCredentials(sshHost) : null;
    if (far === undefined) {
        return { ok: false, error: serverText("usageBoxSilent") };
    }
    const headers = sshHost ? authHeadersFrom(far) : await authHeaders(home);
    if (!headers?.Authorization) {
        if (!headers && loginRanOut(sshHost ? far : await storedLogin(home))) {
            return { ok: false, ranOut: true, error: serverText("usageLoginRanOut") };
        }
        return { ok: false, loggedOut: true, error: serverText("usageNeedsLogin") };
    }
    try {
        const r = await fetchImpl(USAGE_URL, {
            headers: { ...headers, Accept: "application/json" },
            signal: AbortSignal.timeout(15_000),
        });
        if (r.status === 401) {
            return { ok: false, loggedOut: true, error: serverText("usageLoginExpired") };
        }
        if (r.status === 429) {
            return {
                ok: false,
                error: serverText("usageLimited"),
                retryAfterMs: retryAfterMs(r.headers?.get("retry-after")),
            };
        }
        if (r.status !== 200) {
            return { ok: false, error: serverText("usageStatus", { status: String(r.status) }) };
        }
        const payload = await r.json();
        return {
            ok: true,
            fetchedAt: Date.now(),
            windows: usageWindows(payload),
            extraUsage: extraUsageOn(payload),
            credits: usageCredits(payload),
        };
    }
    catch (error) {
        return { ok: false, error: errorText(error).slice(0, 200) };
    }
}
/**
 * Parse the text `claude -p "/usage"` prints into its time windows, their driver groups and its
 * behaviour lines. The format is the CLI's own (2.1.x); a shape this does not recognise yields [],
 * which the caller degrades to an empty section rather than an error. A line under a window header
 * that is not a "Top …" group is kept verbatim as a behaviour ("91% of your usage was at >150k
 * context"): those sentences explain a bill that no named driver accounts for. English number
 * formatting and the CLI's `·` separator are assumed; a locale change would degrade the same way,
 * not throw.
 */
export function parseUsageBreakdown(text) {
    const windows = [];
    let current;
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        const head = /^(Last \d+[hdw]) · ([\d,]+) requests · ([\d,]+) sessions$/.exec(line);
        if (head) {
            current = {
                label: head[1] ?? "",
                requests: Number((head[2] ?? "").replaceAll(",", "")),
                sessions: Number((head[3] ?? "").replaceAll(",", "")),
                groups: [],
                behaviours: [],
            };
            windows.push(current);
            continue;
        }
        const top = /^Top ([^:]+): (.+)$/.exec(line);
        if (top && current) {
            const label = (top[1] ?? "").replace(/^./, (c) => c.toUpperCase());
            const drivers = [];
            for (const entry of (top[2] ?? "").split(", ")) {
                const m = /^(.+) (\d+)%$/.exec(entry.trim());
                if (m) {
                    drivers.push({ name: m[1] ?? "", pct: Number(m[2]) });
                }
            }
            if (drivers.length > 0) {
                current.groups.push({ label, drivers });
            }
            continue;
        }
        // Anything else indented under a window header is one of the CLI's behaviour sentences. It has
        // to start with a percentage, so a legend or a stray blank cannot be mistaken for one.
        if (current && /^\d+% of your usage /.test(line)) {
            current.behaviours.push(line);
        }
    }
    return windows.filter((w) => w.groups.length > 0 || w.behaviours.length > 0);
}
/** Run `claude -p "/usage"` on a box and parse its breakdown. Never throws; the panel shows the
 *  reason. Local via execFile with the box's config dir; an ssh box over ssh with its own login.
 *  COLUMNS/TERM force a wide, dumb terminal so no "Top …" row wraps and loses its tail. */
export function readUsageBreakdown(command, realHome, sshHost) {
    return new Promise((resolve) => {
        const done = (stdout) => resolve({ ok: true, fetchedAt: Date.now(), windows: parseUsageBreakdown(stdout) });
        const fail = () => resolve({ ok: false, error: serverText("usageBreakdownNone") });
        if (sshHost) {
            const remote = `COLUMNS=1000 TERM=dumb ${shqCommand(command)} -p '/usage'`;
            execFile("ssh", sshArgs(sshHost, remote), { timeout: 15_000, maxBuffer: 256 * 1024 }, (err, stdout) => (err || !stdout.trim() ? fail() : done(stdout)));
            return;
        }
        const env = { ...cliEnvFor(realHome), COLUMNS: "1000", TERM: "dumb" };
        execFile(command, ["-p", "/usage"], { timeout: 15_000, maxBuffer: 256 * 1024, env }, (err, stdout) => (err || !stdout.trim() ? fail() : done(stdout)));
    });
}
/** How far the usage figures and a refusal may differ about one reset. */
const SAME_RESET_MS = 10 * 60_000;
/** Whether a window is at its cap, or near enough when a refusal named its reset. */
function isFull(w, near) {
    const isNamed = near !== undefined &&
        w.resetsAt !== null &&
        Math.abs(w.resetsAt - near.resetAt) <= SAME_RESET_MS;
    return w.usedPercent >= (isNamed ? near.percent : 100);
}
/** What the usage figures say about a waiting session on `model`: the reset of the window that holds
 *  it, `open` when none does, `unknown` when they cannot tell. */
export function limitStanding(reply, model, near) {
    // Extra usage switched on lets Claude go on for money: the person's message starts that.
    if (!reply.ok || reply.extraUsage) {
        return "unknown";
    }
    // A session dsh has not loaded names no model, and a full window of one may be its own.
    const unsure = model === undefined && reply.windows.some((w) => w.model !== undefined && isFull(w, near));
    return stillLimitedUntil(reply, Date.now(), model, near) ?? (unsure ? "unknown" : "open");
}
/** The reset instant of a window still at its cap, or undefined when nothing blocks a request of a
 *  session on `model`: a full week of another model does not hold it up. A reply that could not be read answers undefined too: the wake then finds out by trying.
 *  `near` is for a caller that watches a limit before its reset. */
export function stillLimitedUntil(reply, now = Date.now(), model, near) {
    if (!reply.ok || reply.extraUsage) {
        return undefined;
    }
    const resets = reply.windows.flatMap((w) => {
        if (w.resetsAt === null || w.resetsAt <= now || !bindsModel(w, model)) {
            return [];
        }
        return isFull(w, near) ? [w.resetsAt] : [];
    });
    return resets.length > 0 ? Math.max(...resets) : undefined;
}
// Every entry is re-parsed against the shape the reader needs, rather than trusted because a
// version number on the file says it should be fine. A persisted cache outlives the code that
// wrote it: this file already crashed the panel once, when a reply written before the parser
// learned to keep the behaviour sentences was read by code that expected them. A version marker
// catches that only if whoever adds a field remembers to bump it, which is discipline the
// compiler cannot check; a schema is checked on every read and needs nobody to remember. The
// model catalog's own disk cache is read the same way (`parseCatalogCache`).
const CachedBreakdown = z.object({
    entries: z.dict(z.object({
        at: z.number(),
        reply: z.object({
            ok: z.const(true),
            fetchedAt: z.number(),
            windows: z.array(z.object({
                label: z.string(),
                requests: z.number(),
                sessions: z.number(),
                behaviours: z.array(z.string()),
                groups: z.array(z.object({
                    label: z.string(),
                    drivers: z.array(z.object({ name: z.string(), pct: z.number() })),
                })),
            })),
        }),
    })),
});
/** The persisted usage-breakdown cache, or undefined when the file is not the shape the reader
 *  needs: an older build's, a torn write, a hand edit. Undefined means "no cache", and the next
 *  open spawns and rewrites it, which is exactly the degradation a stale file should get. */
export function parseBreakdownCache(text) {
    const parsed = parsedWith(CachedBreakdown, text);
    if (parsed === undefined) {
        return undefined;
    }
    // The validator fills a missing field in rather than rejecting it: a missing list comes back
    // empty, and a missing `reply` comes back as `{}`, with `ok: true` not enforced. Measured, not
    // assumed. The first half is what makes an old file safe, since the crash was `.map` on a list
    // that was not there and an empty list renders nothing. The second half would serve an entry
    // that is not a reply at all, so `ok` is checked here by hand.
    const out = {};
    for (const [key, entry] of Object.entries(parsed.entries)) {
        if (entry.reply.ok) {
            out[key] = entry;
        }
    }
    return out;
}
/** A persisted number, or 0 for anything that is not a finite one. */
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** True for a saved successful reply: ok, its fetch time, and every window's label and percent
 *  checked; the other window fields are optional and the client reads them defensively. */
const isOkReply = (r) => isRec(r) &&
    r.ok === true &&
    typeof r.fetchedAt === "number" &&
    Array.isArray(r.windows) &&
    r.windows.every((w) => isRec(w) && typeof w.label === "string" && typeof w.usedPercent === "number");
/** The persisted plan-usage memo, or undefined when the file is not the shape the reader needs: an
 *  older build's, a torn write, a hand edit. Checked by hand rather than by schema because most
 *  window fields are optional; a reply is kept only once its `ok`, `fetchedAt` and window list are
 *  sound, and anything else about an entry degrades to "nothing known". */
export function parseUsageMemo(text) {
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch {
        return undefined;
    }
    if (!isRec(raw) || !isRec(raw.entries)) {
        return undefined;
    }
    const out = {};
    for (const [key, e] of Object.entries(raw.entries)) {
        if (!isRec(e)) {
            continue;
        }
        const entry = {
            at: finite(e.at),
            limitedUntil: finite(e.limitedUntil),
            strikes: finite(e.strikes),
        };
        if (isOkReply(e.reply)) {
            entry.reply = e.reply;
        }
        out[key] = entry;
    }
    return out;
}
/** The last good reply of this memo, flagged stale, in place of `error`; the error itself when
 *  nothing is known, or when the login is gone (that one the panel must say). */
const fallback = (m, error) => m.reply && !(!error.ok && error.loggedOut) ? { ...m.reply, stale: true } : error;
/**
 * The plan-usage reader behind the route: one read of the endpoint per CACHE_MS per login however
 * many tabs, browsers and boxes ask, the last good reply and the 429 backoff kept in `file` so a
 * restart does not start blind, and the last good reply (flagged `stale`) served instead of an error
 * when the endpoint cannot be read. `fetchImpl`, `now` and `write` are for tests.
 */
export function createUsageReader(file, fetchImpl = fetch, now = Date.now, write = writeJson) {
    // Per-key memo (a home, or an ssh box) so different instances keep their own answers. It is also
    // written to disk: a restart used to leave the route blind, so the first read after it, made
    // while the endpoint was still rate limited, had no figures to show and answered a bare error.
    const memo = new Map();
    const inFlight = new Map();
    // A failure that is not a 429 (a 401, a 5xx, the network down) has no backoff of its own; without
    // this every tab's poll would ask Anthropic again. Memory only: a restart may try once at once.
    const failed = new Map();
    let usageLoaded;
    /** Reads the file once per reader; a missing or damaged file leaves the memo empty, never throws,
     *  and an entry already in memory wins over the one on disk. */
    const usageLoad = () => (usageLoaded ??= usageFill());
    /** The one read behind `usageLoad`: a missing or damaged file reads as no entries. */
    async function usageFill() {
        const entries = await readFile(file, "utf8")
            .then(parseUsageMemo)
            .catch(() => undefined);
        for (const [key, entry] of Object.entries(entries ?? {})) {
            if (!memo.has(key)) {
                memo.set(key, entry);
            }
        }
    }
    let saving = Promise.resolve();
    /** Writes the whole memo in the background, one write at a time and each snapshotting the memo
     *  as it starts, so a slow earlier write can never land over a later one. A failed write is
     *  dropped, not retried: the memo still works in memory and the next restart starts blind. */
    const usageSave = () => {
        saving = saving
            .then(() => write(file, { entries: Object.fromEntries(memo) }))
            .catch(() => undefined);
    };
    /** This key's memo entry, created empty (and so never on disk until a read sets it) if new. */
    const slot = (key) => {
        let m = memo.get(key);
        if (!m) {
            memo.set(key, (m = { at: 0, limitedUntil: 0, strikes: 0 }));
        }
        return m;
    };
    /** One box's plan usage. Never forces: the endpoint's budget is the account's, shared by every
     *  tab, browser and CLI, so one read per CACHE_MS serves them all. Answers stale figures, not an
     *  error, while limited or failing, unless the login itself is gone. */
    const read = async (home, sshHost) => {
        await usageLoad();
        const key = sshHost ? `ssh:${sshHost}` : home;
        const m = slot(key);
        const t0 = now();
        if (t0 < m.limitedUntil) {
            return fallback(m, { ok: false, error: serverText("usageLimited") });
        }
        if (m.reply && t0 - m.at < CACHE_MS) {
            return m.reply;
        }
        const miss = failed.get(key);
        if (miss && t0 - miss.at < FAIL_MS) {
            return miss.reply;
        }
        const pending = inFlight.get(key);
        if (pending) {
            return pending;
        }
        const started = readUsage(fetchImpl, home, sshHost).then((reply) => {
            inFlight.delete(key);
            if (reply.ok) {
                m.reply = reply;
                m.at = now();
                m.limitedUntil = 0;
                m.strikes = 0;
                failed.delete(key);
                usageSave();
                return reply;
            }
            if (reply.retryAfterMs) {
                m.strikes += 1;
                m.limitedUntil = now() + backoffMs(reply.retryAfterMs, m.strikes);
                usageSave();
            }
            const out = fallback(m, reply);
            failed.set(key, { at: now(), reply: out });
            return out;
        });
        inFlight.set(key, started);
        return started;
    };
    return read;
}
/** Serve `/dsh-oh-my-claude/usage` from a cache that survives a restart; `/usage/breakdown?force=1` refreshes sooner. */
export function registerUsageRoute(ctx, log, identity, options) {
    const defaultHome = options?.home;
    const boxFor = options?.boxFor;
    const read = createUsageReader(join(STATE_DIR, "usage-plan.json"));
    // Each login's past windows, folded in from every fresh reply this route serves. Readings arrive
    // only while some tab asks (the composer's limit check asks every minute while a Claude session
    // is open), so a window used only while no tab was open ends with its last reading short of its
    // real end; the history marks such a window `partial` rather than guessing.
    // The usage memo is keyed by box, the history by login: after a login change on a box the memo
    // can still hold the old login's windows for up to CACHE_MS. A reading is recorded only when it
    // was fetched after the box's email last changed. Gets wrong: a login changed across a dsh
    // restart within CACHE_MS, where the first email seen is already the new one.
    const loginSince = new Map();
    /** Whether a reading fetched at `fetchedAt` on `box` can belong to `email`. */
    const readSince = (box, email, fetchedAt) => {
        const seen = loginSince.get(box);
        if (!seen) {
            loginSince.set(box, { email, since: -1 });
            return true;
        }
        if (seen.email !== email) {
            loginSince.set(box, { email, since: Date.now() });
        }
        // Strict: a reading stamped in the very millisecond of the switch may still be the old one.
        return fetchedAt > (loginSince.get(box)?.since ?? -1);
    };
    const historyFile = join(STATE_DIR, "usage-history.json");
    const history = createUsageHistory(() => readFile(historyFile, "utf8"), 
    // Owner-only, like the SSH tokens: the keys are login emails.
    (value) => writeJson(historyFile, value, { mode: 0o600 }));
    // Breakdown answers are cached per box, and unlike the plan windows this cache is also written
    // to disk. The read is a `claude -p "/usage"` spawn, measured at 3.6 s on the author's box, and
    // an in-memory cache alone meant every dsh restart threw the answer away and the next person to
    // open the meter paid the full wait. On disk, a restart costs nothing: the panel opens on the
    // last known figures and only an explicit Refresh spawns again.
    const bdFile = join(STATE_DIR, "usage-breakdown.json");
    const bdCached = new Map();
    const bdInFlight = new Map();
    let bdLoaded = false;
    /** Seed the memory cache from disk, once per process. A missing or unreadable file is a miss. */
    const bdLoad = async () => {
        if (bdLoaded) {
            return;
        }
        bdLoaded = true;
        const entries = await readFile(bdFile, "utf8")
            .then(parseBreakdownCache)
            .catch(() => undefined);
        if (entries === undefined) {
            return;
        }
        for (const [key, entry] of Object.entries(entries)) {
            if (!bdCached.has(key)) {
                bdCached.set(key, entry);
            }
        }
    };
    let bdSaving = Promise.resolve();
    /** Writes the breakdown cache one write at a time, each snapshotting it as it starts, so an
     *  older snapshot never lands last. A failed write is dropped: the cache still works in memory
     *  and the next restart just pays the spawn again. */
    const bdSave = () => {
        bdSaving = bdSaving
            .then(() => writeJson(bdFile, { entries: Object.fromEntries(bdCached) }))
            .catch(() => undefined);
    };
    const readBd = (force, realHome, command, sshHost) => {
        const key = sshHost ? `ssh:${sshHost}` : realHome;
        return bdLoad().then(() => {
            const entry = bdCached.get(key);
            // Any cached answer serves an ordinary open, however old: the figures cover 24 hours and
            // seven days, so a stale one is close enough, and spawning on open is the whole problem.
            // Only Refresh (`force`) spawns, and even then not twice within FORCE_MIN_AGE_MS.
            if (entry && (!force || Date.now() - entry.at < FORCE_MIN_AGE_MS)) {
                return entry.reply;
            }
            const pending = bdInFlight.get(key);
            if (pending) {
                return pending;
            }
            const started = readUsageBreakdown(command, realHome, sshHost).then((reply) => {
                if (reply.ok || !entry?.reply.ok) {
                    bdCached.set(key, { at: Date.now(), reply });
                    if (reply.ok) {
                        bdSave();
                    }
                }
                bdInFlight.delete(key);
                // Not kept only when a good answer was already cached, so that is the answer.
                return bdCached.get(key)?.reply ?? reply;
            });
            bdInFlight.set(key, started);
            return started;
        });
    };
    ctx.inject?.(["webServer"], (host) => {
        const { webServer } = host;
        if (!webServer) {
            return;
        }
        host.effect?.(() => webServer.register({
            kind: "prefix",
            path: ROUTE,
            handler: async (req, res) => {
                const send = (status, body) => {
                    res.writeHead(status, {
                        "content-type": "application/json; charset=utf-8",
                        "cache-control": "no-store",
                    });
                    res.end(JSON.stringify(body));
                };
                if (req.method !== "GET") {
                    return send(405, { error: "GET only" });
                }
                try {
                    const url = new URL(req.url ?? "/", "http://dsh");
                    const force = url.searchParams.get("force") === "1";
                    // Resolve the box for the requested provider; fall back to the default instance.
                    // An unknown provider id (instance gone after a reload) reads the default instance.
                    const provider = url.searchParams.get("provider");
                    const box = (provider && boxFor?.(provider)) || { home: defaultHome ?? "" };
                    // The real config dir, not the transcript mirror: the mirror links its login back
                    // here, and only the real dir can be matched to the macOS Keychain login.
                    const realHome = box.realHome ?? options?.realHome ?? box.home;
                    if (url.pathname.endsWith("/breakdown")) {
                        const bdCommand = box.command ?? options?.command ?? "claude";
                        const [reply, who] = await Promise.all([
                            readBd(force, realHome, bdCommand, box.sshHost),
                            identity(box.home, box.sshHost),
                        ]);
                        if (reply.ok && reply.windows.length === 0) {
                            log("warn", "usage breakdown: no windows parsed (/usage text format may have changed)");
                        }
                        return send(200, { ...reply, ...who });
                    }
                    // The usage belongs to that box's login; say so, the browser hops between boxes.
                    const [reply, who, routed] = await Promise.all([
                        read(realHome, box.sshHost),
                        identity(box.home, box.sshHost),
                        options?.routed?.(provider ?? undefined).catch(() => false) ?? false,
                    ]);
                    if (!reply.ok) {
                        return send(200, { ...reply, ...who });
                    }
                    const base = routed
                        ? { ...reply, ...who, routed: true }
                        : { ...reply, ...who };
                    // History is kept per login email, so two boxes on one account share it. A box whose
                    // CLI names no email (an API key, a login it cannot read) records nothing: a box path
                    // is not a login, and one box can change accounts under it. A stale reply is a
                    // reading already folded in. Routed or not, the windows are the login's.
                    if (!who.email) {
                        return send(200, base);
                    }
                    if (!reply.stale &&
                        readSince(box.sshHost ? `ssh:${box.sshHost}` : realHome, who.email, reply.fetchedAt)) {
                        await history.record(who.email, reply.windows, reply.fetchedAt);
                    }
                    return send(200, { ...base, history: await history.view(who.email, Date.now()) });
                }
                catch (error) {
                    log("warn", `usage route failed: ${errorText(error)}`);
                    return send(500, { error: errorText(error) });
                }
            },
        }), "dsh-oh-my-claude usage route");
    });
}
//# sourceMappingURL=usage.js.map