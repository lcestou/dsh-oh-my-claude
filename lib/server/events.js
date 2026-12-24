/** Heartbeat period, an SSE `ping` event (not a comment: a comment never reaches an EventSource
 *  listener, and the client's staleness clock has to hear the beat). Under nginx's default 60 s
 *  read timeout, so a proxied stream stays up while nothing happens; a client that hears neither
 *  a message nor a ping for 60 s treats the stream as down (`streamUp()` in src/client/events.ts). */
export const HEARTBEAT_MS = 25_000;
/** Live kinds that carry a newer value of a late snapshot kind: a `test-gate` event is a write of
 *  the run the `test-gate-run` part reads, so one published while that part reads voids its frame. */
const SUPERSEDES = new Map([["test-gate", ["test-gate-run"]]]);
/** Format one event as SSE text. `data` is one line: JSON has no raw newlines. */
export const frame = (e) => `event: ${e.kind}\ndata: ${JSON.stringify({ session: e.session, data: e.data })}\n\n`;
/**
 * Open connections and the fan-out to them. `publish` writes synchronously to every matching
 * response; a closed socket's write is a no-op and its `close` event removes it. A socket that has
 * stopped draining (a phone with the screen off) is skipped by every write, because Node would
 * otherwise buffer each frame in process memory without bound: every kind is a current value, so
 * the newest of each is kept and written once the socket drains. Until 2026-12-22 it was dropped,
 * and a tab whose stream was up kept the old value for 30 s, or for good where nothing polls (the
 * hints, the permission mode): one body past 64 KB fills a healthy socket for a moment, and the
 * event after it was lost.
 * `coalesce` holds a per-session timer so a kind that changes per frame (the live turn) goes out at
 * most once per `ms`, built at send time so the body is current; `flush` sends one now and cancels the pending
 * one. The hub owns no state beyond its timers.
 */
export class EventHub {
    connections;
    pending = new Map();
    beat;
    /** Hubs given the same `connections` reach the same pages; without one a hub has its own. */
    constructor(connections = new Set()) {
        this.connections = connections;
    }
    /** Hold `res` open as an event stream for `session` (null: only tab-wide kinds). Writes the
     *  headers, a `: connected` comment and every snapshot event, then keeps the response until the
     *  socket closes. Starts the heartbeat with the first connection and stops it with the last.
     *  `late` lists the parts of the snapshot that need a read (a file, the hints store, an ssh
     *  box): they start once the connection is registered, so nothing published meanwhile is lost;
     *  each is written as soon as it is read, so a slow one holds up no other; and an event of one
     *  of its kinds published while it read is newer than what it read, so that one is left out.
     *  Once every part has settled the stream says so (`snapshot-done`), which ends the client's
     *  wait for them. */
    attach(res, session, snapshot, late = []) {
        res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-store",
            connection: "keep-alive",
            // nginx (the NAS proxy) honours this per response; without it a buffering proxy holds every
            // event until its buffer fills.
            "x-accel-buffering": "no",
        });
        res.write(": connected\n\n");
        for (const e of snapshot) {
            res.write(frame(e));
        }
        const c = late.length > 0
            ? { res, session, held: new Map(), published: new Set() }
            : { res, session, held: new Map() };
        this.connections.add(c);
        // `res` alone, as dsh's twin does: the response's close is the socket's.
        res.on("close", () => {
            this.connections.delete(c);
            if (this.connections.size === 0 && this.beat !== undefined) {
                clearInterval(this.beat);
                this.beat = undefined;
            }
        });
        res.on("drain", () => {
            for (const text of c.held.values()) {
                res.write(text);
            }
            c.held.clear();
        });
        if (this.beat === undefined) {
            const ping = frame({ kind: "ping", session: null, data: {} });
            this.beat = setInterval(() => {
                for (const { res: r } of this.connections) {
                    if (!r.writableNeedDrain) {
                        r.write(ping);
                    }
                }
            }, HEARTBEAT_MS);
            this.beat.unref?.();
        }
        if (late.length > 0) {
            void this.writeLate(c, late);
        }
    }
    /** Write each of a connection's late snapshot parts once it is read, leaving out any kind
     *  published to it while that part read; then `snapshot-done`. Nothing is written to a response
     *  that closed, and a part whose read fails writes nothing: each of those kinds has a route its
     *  widget reads when no frame lands. */
    async writeLate(c, parts) {
        /** Whether the connection is still there to write to. */
        const open = () => this.connections.has(c) && !c.res.destroyed;
        await Promise.allSettled(parts.map(async (part) => {
            const seenHere = new Set();
            c.published?.add(seenHere);
            try {
                const events = await part();
                if (!open()) {
                    return;
                }
                for (const e of events) {
                    // Newer than this frame: the same kind for the session, or for every session.
                    if (!seenHere.has(`${e.kind}:${e.session ?? ""}`) && !seenHere.has(`${e.kind}:`)) {
                        c.res.write(frame(e));
                    }
                }
            }
            finally {
                c.published?.delete(seenHere);
            }
        }));
        delete c.published;
        if (open()) {
            c.res.write(frame({ kind: "snapshot-done", session: c.session, data: {} }));
        }
    }
    /** Whether a page has `session` open, for a caller whose event is not worth building otherwise. */
    watched(session) {
        return [...this.connections].some((c) => c.session === session);
    }
    /** Send `e` to every connection whose session matches, or to all when `e.session` is null. */
    publish(e) {
        const text = frame(e);
        const key = `${e.kind}:${e.session ?? ""}`;
        for (const c of this.connections) {
            if (e.session !== null && c.session !== e.session) {
                continue;
            }
            for (const seenHere of c.published ?? []) {
                seenHere.add(key);
                for (const k of SUPERSEDES.get(e.kind) ?? []) {
                    seenHere.add(`${k}:${e.session ?? ""}`);
                }
            }
            // Out of its old place first: held frames go out in the order they were last published.
            c.held.delete(key);
            if (c.res.writableNeedDrain) {
                c.held.set(key, text);
            }
            else {
                c.res.write(text);
            }
        }
    }
    /** Publish `build()` under `key` at most once per `ms`; a call while one is pending replaces
     *  the builder and keeps the timer, so the body sent is the newest. Callers key by kind and
     *  session (`live-turn:<id>`), so two kinds for one session never replace each other. */
    coalesce(key, build, ms = 1000) {
        const p = this.pending.get(key);
        if (p) {
            p.build = build;
            return;
        }
        const entry = {
            build,
            timer: setTimeout(() => {
                this.pending.delete(key);
                // A builder reads the adapter that queued it, which a hot reload can leave on a disposed
                // scope whose services throw. Uncaught in this timer, that throw ended dsh itself
                // (2026-11-12 23:43). Every kind is a current value, so the next event or the tab's
                // fallback poll carries what this one would have.
                let e;
                try {
                    e = entry.build();
                }
                catch {
                    return;
                }
                this.publish(e);
            }, ms),
        };
        this.pending.set(key, entry);
    }
    /** Cancel a pending coalesced event under `key` and publish `e` now. */
    flush(key, e) {
        const p = this.pending.get(key);
        if (p) {
            clearTimeout(p.timer);
            this.pending.delete(key);
        }
        this.publish(e);
    }
    /** End every response and stop the timers. Called by the route's disposer only: a box mount
     *  going away must not close the root's streams, and a reload disposes the route anyway. */
    close() {
        for (const p of this.pending.values()) {
            clearTimeout(p.timer);
        }
        this.pending.clear();
        if (this.beat !== undefined) {
            clearInterval(this.beat);
        }
        this.beat = undefined;
        for (const c of this.connections) {
            c.res.end();
        }
        this.connections.clear();
    }
}
/** The open streams on globalThis: a hot reload of changed code loads this module again, and a turn
 *  still running on the old copy has to reach the pages that came back to the new one. */
const CONNECTIONS = Symbol.for("dsh-oh-my-claude.event-connections");
const shared = globalThis;
/** The one hub every adapter instance publishes to and the route attaches to: the plugin mounts
 *  one adapter per SSH box, and a box's session publishes from the box's instance. */
export const hub = new EventHub((shared[CONNECTIONS] ??= new Set()));
//# sourceMappingURL=events.js.map