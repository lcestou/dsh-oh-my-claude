/** Heartbeat period, an SSE `ping` event (not a comment: a comment never reaches an EventSource
 *  listener, and the client's staleness clock has to hear the beat). Under nginx's default 60 s
 *  read timeout, so a proxied stream stays up while nothing happens; a client that hears neither
 *  a message nor a ping for 60 s treats the stream as down (`streamUp()` in src/client/events.ts). */
export const HEARTBEAT_MS = 25_000;
/** Format one event as SSE text. `data` is one line: JSON has no raw newlines. */
export const frame = (e) => `event: ${e.kind}\ndata: ${JSON.stringify({ session: e.session, data: e.data })}\n\n`;
/**
 * Open connections and the fan-out to them. `publish` writes synchronously to every matching
 * response; a closed socket's write is a no-op and its `close` event removes it. A socket that has
 * stopped draining (a phone with the screen off) is skipped by every write, because Node would
 * otherwise buffer each frame in process memory without bound: every kind is a current value, so
 * the next event or the client's 30 s fallback carries it once the socket drains. `coalesce` holds
 * a per-session timer so a kind that changes per frame (the live turn) goes out at most once per
 * `ms`, built at send time so the body is current; `flush` sends one now and cancels the pending
 * one. The hub owns no state beyond its timers.
 */
export class EventHub {
    connections = new Set();
    pending = new Map();
    beat;
    /** Hold `res` open as an event stream for `session` (null: only tab-wide kinds). Writes the
     *  headers, a `: connected` comment and every snapshot event, then keeps the response until the
     *  socket closes. Starts the heartbeat with the first connection and stops it with the last.
     *  `late` is the part of the snapshot that needs a read (a file, the hints store): it starts
     *  once the connection is registered, so nothing published meanwhile is lost, and an event of
     *  its kind published in that window is newer than what it read, so that one is left out. */
    attach(res, session, snapshot, late) {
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
        const c = late ? { res, session, published: new Set() } : { res, session };
        this.connections.add(c);
        // `res` alone, as dsh's twin does: the response's close is the socket's.
        res.on("close", () => {
            this.connections.delete(c);
            if (this.connections.size === 0 && this.beat !== undefined) {
                clearInterval(this.beat);
                this.beat = undefined;
            }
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
        if (late) {
            void this.writeLate(c, late);
        }
    }
    /** Write a connection's late snapshot part once it is read, leaving out any kind published to
     *  it meanwhile. Nothing is written to a response that closed, and a failed read writes nothing:
     *  each of those kinds has a route its widget reads when no frame lands. */
    async writeLate(c, late) {
        try {
            const events = await late();
            if (!this.connections.has(c) || c.res.destroyed) {
                return;
            }
            for (const e of events) {
                if (!c.published?.has(`${e.kind}:${e.session ?? ""}`)) {
                    c.res.write(frame(e));
                }
            }
        }
        catch {
            // the widgets read their routes after the grace
        }
        finally {
            delete c.published;
        }
    }
    /** Send `e` to every connection whose session matches, or to all when `e.session` is null. */
    publish(e) {
        const text = frame(e);
        for (const c of this.connections) {
            if (e.session !== null && c.session !== e.session) {
                continue;
            }
            if (c.res.writableNeedDrain) {
                continue;
            }
            c.published?.add(`${e.kind}:${e.session ?? ""}`);
            c.res.write(text);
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
/** The one hub every adapter instance publishes to and the route attaches to: the plugin mounts
 *  one adapter per SSH box, and a box's session publishes from the box's instance. */
export const hub = new EventHub();
//# sourceMappingURL=events.js.map