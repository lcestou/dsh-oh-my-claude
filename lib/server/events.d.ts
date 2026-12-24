import type { ServerResponse } from "node:http";
/** One message: `kind` names the SSE event, `session` scopes it (null: every tab hears it) and
 *  `data` is the matching GET route's body. */
export interface OmcEvent {
    kind: string;
    session: string | null;
    data: object;
}
/** One open stream: the response held open and the session its per-session kinds are filtered
 *  to (null: tab-wide kinds only). */
interface Connection {
    res: ServerResponse;
    session: string | null;
    /** One set per late snapshot part still being read: the `kind:session` of every event published
     *  to the connection meanwhile, so that part does not write an older value over a newer one. */
    published?: Set<Set<string>>;
    /** The newest frame of each `kind:session` published while the socket was full, written once it
     *  drains. One per kind, so a socket that never drains costs no more than that. */
    held: Map<string, string>;
}
/** Heartbeat period, an SSE `ping` event (not a comment: a comment never reaches an EventSource
 *  listener, and the client's staleness clock has to hear the beat). Under nginx's default 60 s
 *  read timeout, so a proxied stream stays up while nothing happens; a client that hears neither
 *  a message nor a ping for 60 s treats the stream as down (`streamUp()` in src/client/events.ts). */
export declare const HEARTBEAT_MS = 25000;
/** Format one event as SSE text. `data` is one line: JSON has no raw newlines. */
export declare const frame: (e: OmcEvent) => string;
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
export declare class EventHub {
    readonly connections: Set<Connection>;
    private readonly pending;
    private beat;
    /** Hubs given the same `connections` reach the same pages; without one a hub has its own. */
    constructor(connections?: Set<Connection>);
    /** Hold `res` open as an event stream for `session` (null: only tab-wide kinds). Writes the
     *  headers, a `: connected` comment and every snapshot event, then keeps the response until the
     *  socket closes. Starts the heartbeat with the first connection and stops it with the last.
     *  `late` lists the parts of the snapshot that need a read (a file, the hints store, an ssh
     *  box): they start once the connection is registered, so nothing published meanwhile is lost;
     *  each is written as soon as it is read, so a slow one holds up no other; and an event of one
     *  of its kinds published while it read is newer than what it read, so that one is left out.
     *  Once every part has settled the stream says so (`snapshot-done`), which ends the client's
     *  wait for them. */
    attach(res: ServerResponse, session: string | null, snapshot: Array<OmcEvent>, late?: Array<() => Promise<Array<OmcEvent>>>): void;
    /** Write each of a connection's late snapshot parts once it is read, leaving out any kind
     *  published to it while that part read; then `snapshot-done`. Nothing is written to a response
     *  that closed, and a part whose read fails writes nothing: each of those kinds has a route its
     *  widget reads when no frame lands. */
    private writeLate;
    /** Whether a page has `session` open, for a caller whose event is not worth building otherwise. */
    watched(session: string): boolean;
    /** Send `e` to every connection whose session matches, or to all when `e.session` is null. */
    publish(e: OmcEvent): void;
    /** Publish `build()` under `key` at most once per `ms`; a call while one is pending replaces
     *  the builder and keeps the timer, so the body sent is the newest. Callers key by kind and
     *  session (`live-turn:<id>`), so two kinds for one session never replace each other. */
    coalesce(key: string, build: () => OmcEvent, ms?: number): void;
    /** Cancel a pending coalesced event under `key` and publish `e` now. */
    flush(key: string, e: OmcEvent): void;
    /** End every response and stop the timers. Called by the route's disposer only: a box mount
     *  going away must not close the root's streams, and a reload disposes the route anyway. */
    close(): void;
}
/** The one hub every adapter instance publishes to and the route attaches to: the plugin mounts
 *  one adapter per SSH box, and a box's session publishes from the box's instance. */
export declare const hub: EventHub;
export {};
