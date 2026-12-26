// The tab's end of the plugin's event stream (src/events.ts on the server). One EventSource per
// tab, reopened when the open session changes; readers subscribe by kind and get the same body
// the matching GET route answers. `streamUp()` lets each fallback timer slow to 30 s while the
// stream is alive, and `pollEvery()` is the period they ask for.
import type { FallbackRecord, LiveMode, LiveTask, SuggestionRow } from "../translator.js";
import type { StoppedTasks } from "../adapter/stopped-tasks.js";
import type { UntrustedFolder } from "../adapter/trust.js";
import type { TestGateRun } from "../test-gate.js";
import type { FeatureSwitches } from "../switches.js";
import type { ClaudeUpdateCardData } from "./cards.js";

export type { LiveTask, SuggestionRow };

import type { AwaitingRow } from "./notices.js";
import { ROUTE, whenContextGone } from "./shared.js";
import type { OpinionFinding } from "../prompts.js";

/** `GET /live-turn` while a turn runs, every field optional because the body is `{}` once the turn
 *  has ended. The ages were computed when the server built the body; `polledAt` on the reader adds
 *  the time since. */
export interface LiveTurnBody {
  tokens?: number;
  thinkingMs?: number;
  idleMs?: number;
  tool?: boolean;
  thoughtMs?: number;
  thoughtAgoMs?: number;
  effort?: string;
  relayName?: string;
  relayMs?: number;
  /** How long the CLI's compaction has run; absent when none is running. */
  compactingMs?: number;
  /** How long the spawn has waited for free memory; absent when it is not waiting. */
  memoryWaitMs?: number;
  elapsedMs?: number;
  /** The CLI's spinner mode, which sets the sweep's direction and speed; absent from the
   *  no-hub route fallback, which the row reads as no change. */
  mode?: LiveMode;
}

/** One `/btw` side question and, once the CLI answers, its answer or error. */
export interface AsideItem {
  id: string;
  question: string;
  answer?: string;
  error?: string;
  pending: boolean;
  at: number;
  dismissed?: boolean;
  /** The passage the selection popover's Ask sent; a blank `question` beside it means "explain". */
  quote?: string;
}

/** A box whose Claude needs a login, as the card names it. */
export interface LoginNeed {
  host: string;
  label: string;
  /** Set for an account: the provider id its login routes take (src/adapter/types.ts). */
  provider?: string;
}

/** A program Claude Code refused until `claude accept-program` runs (src/adapter/types.ts): the
 *  path it named, null when it named none, and the machine. */
export interface AcceptNeed {
  path: string | null;
  label: string;
}

/** A file or image on a steer: its name and size for the chip, never its bytes. */
export interface SteerAttachmentRow {
  kind: "file" | "image";
  name?: string;
  bytes: number;
}

/** A typed steer Claude has not read yet. `relayed` while the CLI is inside a dsh tool and dsh
 *  holds the message: Edit and Remove work, Send now does not. `attachments` when it carries a
 *  file or image; they stay on it through an edit, and `text` may be empty. */
export interface WaitingSteerRow {
  id: string;
  text: string;
  at: number;
  relayed?: true;
  attachments?: Array<SteerAttachmentRow>;
}

/** Steers taken back from Claude for an edit: one hold, possibly several messages joined, with
 *  every file and image those messages carried. */
export interface HeldSteerRow {
  id: string;
  text: string;
  attachments?: Array<SteerAttachmentRow>;
}

/** The steer card's half of the side-questions body. */
export interface SteerCardData {
  /** The CLI is inside a dsh tool: no Send now on any row. Present only when true. */
  inTool?: true;
  waiting: Array<WaitingSteerRow>;
  held: Array<HeldSteerRow>;
}

/** One finished turn's accounting, as the cost line sums them. */
export interface TurnRecord {
  at: number;
  costUsd: number;
  durationMs: number;
  apiMs: number;
  turns: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  ttftMs?: number;
  /** The host that answered when it was a router or gateway and not Anthropic. Such a turn's
   *  `costUsd` is not money anyone is charged, and nothing here adds it up. */
  via?: string;
}

/** `GET /turns`: the records and their sums. */
export interface TurnsReply {
  turns: Array<TurnRecord>;
  total: {
    costUsd: number;
    durationMs: number;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    count: number;
  };
}

/** `GET /idle`: when the watchdog would end the process, or null when it is not armed. */
export interface IdleReply {
  deadline: number | null;
  timeoutMs: number;
}

/** What `GET /permission-mode` reports. */
export interface PermissionModeState {
  mode: string;
  override: string | null;
  modes: Array<string>;
  accessMode: string | null;
  ceiling: string;
  /** The mode a session with no override runs in on each dsh access mode: dsh's mapping by
   *  default, the pinned mode on every shield when the config pins one. Absent from a server
   *  older than this client. */
  defaultModes?: Record<string, string>;
  /** The mode the running process is in; null without a process. Differs from `mode` after a pick
   *  the CLI could not take live, until the next turn respawns. */
  liveMode?: string | null;
  /** The next turn respawns the process in `mode`: a Bypass pick it could not take live. Absent
   *  from a server older than this client. */
  respawns?: boolean;
  /** The mode is in force and not saved yet, in words to show. No failure of the pick. */
  unsaved?: string;
  live?: boolean;
  error?: string;
}

/** `GET /second-opinion` and its event: the card for the session's last turn (the server's
 *  `OpinionReply` in src/adapter/second-opinion.ts, mirrored here as every other event body is). */
export interface OpinionCardData {
  card:
    | ({
        /** New files whose text stayed on the box, and why; absent when none. */
        withheld?: Array<{
          path: string;
          reason: "secret" | "symlink" | "outside";
        }>;
      } & (
        | { state: "ready"; at: number; files: Array<string> }
        | {
            state: "running";
            at: number;
            files: Array<string>;
            model: string;
            startedAt: number;
          }
        | {
            state: "done";
            at: number;
            files: Array<string>;
            model: string;
            findings: Array<OpinionFinding>;
            reviewed: number;
            ms: number;
          }
        | {
            state: "failed";
            at: number;
            files: Array<string>;
            model: string;
            reason: "gone" | "timeout" | "error" | "empty";
            detail?: string;
          }
      ))
    | null;
}

/** The saved second-opinion model, or null for off. */
export interface OpinionSettingData {
  setting: { provider: string; model: string; auto?: boolean } | null;
}

/** Each kind's body: what the matching GET route answers today, so a reader parses one shape
 *  whether it came from the stream or from its fallback fetch, with three exceptions noted on
 *  their kinds (`awaiting`, the tab-wide `starter`, `system-prompt`). `ping` is the heartbeat and
 *  has no readers. */
export interface EventData {
  "live-turn": LiveTurnBody;
  awaiting: Record<string, AwaitingRow>;
  asides: {
    items: Array<AsideItem>;
    loginNeeded: LoginNeed | null;
    acceptNeeded: AcceptNeed | null;
    fallback: FallbackRecord | null;
    stoppedTasks: StoppedTasks | null;
    untrusted: UntrustedFolder | null;
    steers: SteerCardData;
    suggestion: SuggestionRow | null;
  };
  idle: IdleReply;
  turns: TurnsReply;
  hints: Record<string, boolean | number>;
  /** The new-session default after a write from any tab; `{}` when it was cleared. */
  "new-session-default": {
    provider?: string;
    model?: string;
    effort?: string;
    all?: boolean;
  };
  "permission-mode": PermissionModeState;
  /** A session's latest test gate run, as the hook script wrote it. */
  "test-gate": TestGateRun;
  /** A workspace's gate was saved or cleared from any tab; readers fetch it again. */
  "test-gate-config": { cwd: string };
  /** The `GET /test-gate/run` body, in the connect snapshot only; later runs come as "test-gate". */
  "test-gate-run": { run: TestGateRun | null };
  /** The `GET /starter` body for a session, in the snapshot and after every save; a tab-wide frame
   *  (session null) carries only the new default, `fallback`. */
  starter: { session?: string; fallback: string };
  /** In the snapshot: the session's system-prompt mode on every Claude mount, by mount id, and the
   *  answer for a mount not listed; the route answers one mount's `{ mode }`. */
  "system-prompt": {
    modes: Record<string, "claude" | "dsh">;
    fallback: "claude" | "dsh";
    /** False for a blank session under engine mode: its preset is not known yet. */
    exact: boolean;
  };
  /** In the snapshot: the `GET /feature-switches` body for the session's own folder, which `cwd`
   *  names (null: none known), so a reader applies it only when its own folder is the same. */
  "feature-switches": { ok: true; cwd: string | null } & FeatureSwitches;
  /** In the snapshot: the dock's open-time trust check ran for this session; its card, if any,
   *  came as `asides`. Sent only when it ran and answered ok. */
  "trust-checked": { ok: true };
  /** In the snapshot: the Claude update card `GET /side-questions` would carry, for every mount
   *  id, for a provider that is no mount (`local`), and for no provider (`unnamed`). */
  "claude-update": {
    byProvider: Record<string, ClaudeUpdateCardData | null>;
    local: ClaudeUpdateCardData | null;
    unnamed: ClaudeUpdateCardData | null;
  };
  /** Every late snapshot part has been written; ends the wait for them. */
  "snapshot-done": Record<string, never>;
  /** The session's background work, sent when a task starts, moves or ends; not on token counts. */
  "live-tasks": { tasks: Array<LiveTask> };
  /** A session's second-opinion card; null when it has none. */
  "second-opinion": OpinionCardData;
  /** The second-opinion setting after a save from any tab; null when it is off. */
  "second-opinion-setting": OpinionSettingData;
  /** An SSH box or an account was added, removed, logged in or out; readers fetch again. */
  boxes: Record<string, never>;
  /** A phone-notice device or the webhook was added, removed or changed; readers fetch again. */
  notify: Record<string, never>;
  /** A Claude process spawned, exited, was ended, or started or finished a turn, on any session;
   *  the Claude processes section reads its route again. */
  processes: Record<string, never>;
  /** The session's Claude context was compacted; the context nudge drops its old figure. */
  compacted: Record<string, never>;
  ping: Record<string, never>;
}

/** The event names the stream carries; each is registered as its own EventSource listener. */
export const KINDS = [
  "live-turn",
  "live-tasks",
  "awaiting",
  "asides",
  "idle",
  "turns",
  "hints",
  "new-session-default",
  "permission-mode",
  "test-gate",
  "test-gate-config",
  "test-gate-run",
  "starter",
  "system-prompt",
  "feature-switches",
  "trust-checked",
  "claude-update",
  "snapshot-done",
  "second-opinion",
  "second-opinion-setting",
  "boxes",
  "notify",
  "processes",
  "compacted",
  "ping",
] as const;

type Listener<K extends keyof EventData> = (session: string | null, data: EventData[K]) => void;

/** One listener set per kind, each holding only listeners for that kind's data. */
type Registry = { [K in keyof EventData]: Set<Listener<K>> };

/** Each kind's listeners. */
const subscribers = {
  "live-turn": new Set(),
  "live-tasks": new Set(),
  awaiting: new Set(),
  asides: new Set(),
  idle: new Set(),
  turns: new Set(),
  hints: new Set(),
  "new-session-default": new Set(),
  "permission-mode": new Set(),
  "test-gate": new Set(),
  "test-gate-config": new Set(),
  "test-gate-run": new Set(),
  starter: new Set(),
  "system-prompt": new Set(),
  "feature-switches": new Set(),
  "trust-checked": new Set(),
  "claude-update": new Set(),
  "snapshot-done": new Set(),
  "second-opinion": new Set(),
  "second-opinion-setting": new Set(),
  boxes: new Set(),
  notify: new Set(),
  processes: new Set(),
  compacted: new Set(),
  ping: new Set(),
} satisfies Registry;

/** Kind `kind`'s listener set, typed by its kind; the registry type is what relates the two. */
const listenersOf = <K extends keyof EventData>(registry: Registry, kind: K): Set<Listener<K>> =>
  registry[kind];

let source: EventSource | undefined;
let openSession: string | null = null;
let lastMessageAt = 0;

/** Whether the current source has had its OPEN_GRACE_MS; a CONNECTING source is opening until then. */
let graceOver = true;

/** Stops the current source's grace, when a newer source takes its place. */
let cancelGrace: (() => void) | undefined;

/** Whether the current stream said its late snapshot parts are all written (`snapshot-done`). */
let lateDone = false;

/** False once a stream closed for good without delivering a frame (a 404 in the reload gap, a
 *  proxy that refuses it), until one delivers again: reads stop waiting on a stream that fails, so a
 *  broken stream costs at most one wait, not one per session switch. */
let trusted = true;

/** How long a widget's first read waits for an opening stream's snapshot before it goes out. */
export const OPEN_GRACE_MS = 1500;

/**
 * Calls `fn` once the page has been free for about `ms`, and returns the cancel. A single timer
 * counts the time the page was blocked too: opening a long session on a phone blocks it for two or
 * three seconds, so the wait was over before the browser could hand over frames that had already
 * arrived, and every widget sent its own read on top (2026-12-22). Here a block counts as one step
 * however long it lasts, since each step is only set once the one before it has run.
 */
function afterFree(fn: () => void, ms: number): () => void {
  let steps = 3;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Set the next step, or call `fn` after the last one. */
  const step = () => {
    if (steps === 0) {
      fn();

      return;
    }

    steps -= 1;
    timer = setTimeout(step, ms / 3);
  };

  step();

  return () => clearTimeout(timer);
}

/** The kinds the current stream has delivered, by `seenKey`. Cleared whenever it (re)opens. */
const seen = new Set<string>();

/** First reads waiting on the opening stream, by `seenKey`; `run` sends the read. */
const waiting = new Set<{ key: string; run: () => void }>();

/** One kind for one session ("" for the tab-wide kinds), as `seen` and `waiting` key it. */
const seenKey = (kind: string, session: string | null): string => `${kind}:${session ?? ""}`;

/** Send every waiting read now: the stream that was to answer them errored or moved on. */
const flushWaiting = () => {
  const all = [...waiting];
  waiting.clear();

  for (const w of all) {
    w.run();
  }
};

/** Without a message or a heartbeat for this long the stream counts as down and the timers run at
 *  their old rates; the server pings every 25 s (HEARTBEAT_MS in src/events.ts). */
export const STALE_MS = 60_000;

/** Fallback period while the stream is up: a safety net for an event the stream lost, not a rate.
 *  Must stay under HOLD_IDLE_MS (60 s, src/adapter.ts): the asides fallback read is what re-arms an
 *  open steer edit's hold, and a pushed event does not. */
export const SLOW_MS = 30_000;

/** True while a stream is open and heard from within STALE_MS. */
export function streamUp(now = Date.now()): boolean {
  return source !== undefined && source.readyState === 1 && now - lastMessageAt < STALE_MS;
}

/** The period a fallback timer should use: SLOW_MS while the stream is up, else the caller's own
 *  rate for a running session (`fast`) or at rest (`slow`). */
export function pollEvery(running: boolean, fast: number, slow: number): number {
  return streamUp() ? SLOW_MS : running ? fast : slow;
}

/**
 * Order between pushed events and a fallback read of the same state. A read sent before the server
 * moved but answered after the event that says so carries the older state, and applying it put a
 * dismissed aside back on screen. Call `pushed()` on each event; take `ask()` when a read is sent,
 * and apply its answer only while the returned check is true, which it stops being once any event
 * arrives after the read was sent.
 */
export function newestWins() {
  let seq = 0;

  return {
    pushed: () => {
      seq++;
    },
    ask: () => {
      const at = seq;

      return () => at === seq;
    },
  };
}

/** Route one parsed message to its kind's listeners; exported for the test. */
export function dispatch<K extends keyof EventData>(
  kind: K,
  session: string | null,
  data: EventData[K],
): void {
  const key = seenKey(kind, session);
  seen.add(key);

  // Every late part is written: a read still waiting has no frame coming (its part answered
  // nothing, or failed), so it goes now rather than at the end of its grace.
  if (kind === "snapshot-done") {
    lateDone = true;
    flushWaiting();
  }

  // The widget's own subscription takes this frame, so its first read is no longer needed.
  for (const w of waiting) {
    if (w.key === key) {
      waiting.delete(w);
    }
  }

  for (const fn of listenersOf(subscribers, kind)) {
    fn(session, data);
  }
}

/** Listen for one kind; returns the unsubscribe. */
export function subscribe<K extends keyof EventData>(kind: K, fn: Listener<K>): () => void {
  const set = listenersOf(subscribers, kind);
  set.add(fn);

  return () => {
    set.delete(fn);
  };
}

/**
 * What this tab last heard for each session, by session id, for a widget's first draw when a session
 * is opened again. It can be out of date, so the widget still subscribes and seeds. Drawing blank
 * and filling in a moment later made the browser lay out the whole conversation again for each late
 * node, and dsh measures its composer row on any change in it: over 100 ms a time at phone speed
 * (2026-12-22).
 * shortcut: never trimmed, one entry per session opened in this tab; cap it if a tab ever walks
 * through thousands.
 */
export const lastTurns = new Map<string, Array<TurnRecord>>();
export const lastPermissionMode = new Map<string, PermissionModeState>();

// An empty list is "no records to hand out right now" (see CostLine), so it replaces nothing.
subscribe("turns", (session, data) => {
  if (session !== null && data.turns && data.turns.length > 0) {
    lastTurns.set(session, data.turns);
  }
});

subscribe("permission-mode", (session, data) => {
  if (session !== null) {
    lastPermissionMode.set(session, data);
  }
});

/** One of KINDS, or undefined for an event name the server never sends. */
const kindOf = (name: string): keyof EventData | undefined => KINDS.find((k) => k === name);

// One watcher for the bundle, not one per open: `whenContextGone` keeps every closure it is given.
whenContextGone(() => {
  source?.close();
  source = undefined;
});

/** Open (or reopen) the stream for `session` (null: only the tab-wide kinds). Idempotent for the
 *  same session while the source is alive. The browser retries a dropped EventSource on its own
 *  (network error, 5xx); a 404 or a 200 that is not `text/event-stream` closes it for good, which
 *  is what the reload gap between the old route's dispose and the new bundle's register answers
 *  with, so a CLOSED source is reopened here on the next call. A reconnect gets a fresh snapshot
 *  from the server. */
export function openStream(session: string | null): void {
  // A socket that died without a FIN (a proxy dropped it) stays OPEN in the browser's eyes and
  // never errors; the staleness clock is the only thing that notices, so replace it too.
  const stale =
    source !== undefined &&
    source.readyState === EventSource.OPEN &&
    Date.now() - lastMessageAt >= STALE_MS;

  if (
    source !== undefined &&
    openSession === session &&
    source.readyState !== EventSource.CLOSED &&
    !stale
  ) {
    return;
  }

  source?.close();

  // Reads waiting for the old session's snapshot will not get it from the new stream.
  if (session !== openSession) {
    flushWaiting();

    // No event for the session left behind arrives from here on, so its list would stay "running"
    // for good. Opening it again brings a fresh one.
    if (openSession !== null) {
      dispatch("live-tasks", openSession, { tasks: [] });
    }
  }

  openSession = session;
  seen.clear();
  lateDone = false;
  const q = session ? `?session=${encodeURIComponent(session)}` : "";
  const s = new EventSource(`${ROUTE}/events${q}`);
  source = s;
  /** Whether this source has delivered a frame, which is what `trusted` is about. */
  let heard = false;
  graceOver = false;
  cancelGrace?.();
  cancelGrace = afterFree(() => {
    graceOver = true;

    // A stream a proxy holds in CONNECTING never errors; untrust it too, so it costs one wait.
    if (!heard && s.readyState === EventSource.CONNECTING) {
      trusted = false;
    }
  }, OPEN_GRACE_MS);

  const onAny = (ev: MessageEvent) => {
    lastMessageAt = Date.now();
    heard = true;
    trusted = true;
    const kind = kindOf(ev.type);

    if (kind === undefined) {
      return;
    }

    try {
      // SAFETY: our own server wrote this frame (src/events.ts `frame`): `{ session, data }` with
      // `data` the matching route's body for `kind`
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- frames come from this plugin's own event route (src/events.ts frame), built from the same EventData types.
      const body = JSON.parse(String(ev.data)) as {
        session: string | null;
        data: EventData[typeof kind];
      };

      dispatch(kind, body.session, body.data);
    } catch {
      // a malformed frame is dropped; the next snapshot or event replaces it
    }
  };

  for (const kind of KINDS) {
    s.addEventListener(kind, onAny);
  }

  s.addEventListener("open", () => {
    lastMessageAt = Date.now();
  });
  s.addEventListener("error", () => {
    // CLOSED and not retrying: forget it so the next `openStream` opens a new one.
    if (s.readyState === EventSource.CLOSED && source === s) {
      source = undefined;
      trusted = trusted && heard;
      flushWaiting();
    }
  });
  // `onopen`, every event and the ping refresh the clock; a stream with none of them for STALE_MS
  // falls back to the timers, which is the intent.
}

/** The session the current stream was opened for (null: the tab-wide kinds only). */
export const streamSession = (): string | null => openSession;

/** Whether the stream is still connecting for `session` (null: the tab-wide kinds, which every
 *  stream carries) and still within its OPEN_GRACE_MS, so its snapshot is on the way: connecting, or
 *  open with its late parts (the ones that need a read on the server) not yet all written, which
 *  `snapshot-done` says. Never while the last stream failed without a frame (`trusted`). */
export function streamOpening(session: string | null): boolean {
  return (
    trusted &&
    source !== undefined &&
    (source.readyState === EventSource.CONNECTING ||
      (source.readyState === EventSource.OPEN && !lateDone)) &&
    (session === null || openSession === session) &&
    !graceOver
  );
}

/** Whether the open stream for `session` has already delivered a frame of `kind`: a widget that
 *  mounts after it can take that as done, where the frame stands for an action the server ran. */
export function streamHas(kind: keyof EventData, session: string): boolean {
  return (
    source !== undefined &&
    source.readyState === EventSource.OPEN &&
    openSession === session &&
    seen.has(seenKey(kind, session))
  );
}

/** Whether the stream answers for `kind` in `session`, so a fallback read would only repeat it: its
 *  snapshot is on the way, or it is up and has delivered the kind. Only for a kind the server
 *  publishes on every change. */
export const streamCovers = (kind: keyof EventData, session: string): boolean =>
  streamOpening(session) || (streamUp() && streamHas(kind, session));

/** Longest silence of a live stream, a little over the server's 25 s heartbeat (HEARTBEAT_MS). */
const WAKE_STALE_MS = 30_000;

/**
 * Open the stream again at once when a tab that comes back into view holds one that may be dead. A
 * phone that slept drops the connection without telling the browser, so the page looked connected
 * for up to a minute while every widget sent its own read. A stream that is opening, or was heard
 * from within one heartbeat, is left alone, so every widget can call this on the same return.
 */
export function wakeStream(): void {
  const alive =
    source?.readyState === EventSource.OPEN && Date.now() - lastMessageAt < WAKE_STALE_MS;

  // A source that closed for good is the beat's to reopen (watchEventStream).
  if (source === undefined || !graceOver || alive) {
    return;
  }

  source.close();
  source = undefined;
  openStream(openSession);
}

/** A widget's read when its tab comes back into view: none when the stream stayed alive and has
 *  delivered `kind`, else as `seed`, behind a stream opened again for it. Returns the cancel. */
export function seedOnReturn(
  kind: keyof EventData,
  session: string,
  read: (fresh: () => boolean) => void,
): () => void {
  wakeStream();

  return streamHas(kind, session) ? () => {} : seed(kind, session, read);
}

/**
 * A widget's first read of `kind` for `session`, for a widget that also subscribes to `kind`.
 * While the stream is connecting for that session and no frame of the kind has landed, the read
 * waits, because the stream's snapshot reaches the widget's subscription. It runs at once when the
 * stream errors or reopens for another session, and after `graceMs` when the frame has not landed;
 * in every other case it runs now, as the widget's read always did. `read` gets `fresh`, which
 * turns false once a frame of the kind lands after the read went out, so an older answer never
 * overwrites a newer push. Returns the cancel for the widget's cleanup.
 */
export function seed(
  kind: keyof EventData,
  session: string | null,
  read: (fresh: () => boolean) => void,
  graceMs = OPEN_GRACE_MS,
): () => void {
  const key = seenKey(kind, session);
  const order = newestWins();
  const offPush = subscribe(kind, (s) => s === session && order.pushed());
  let cancelWait: (() => void) | undefined;

  /** Send the read now, with its freshness check, and stop the grace if one is running. */
  const run = () => {
    cancelWait?.();
    read(order.ask());
  };

  if (streamOpening(session) && !seen.has(key)) {
    const entry = { key, run };
    waiting.add(entry);
    cancelWait = afterFree(() => {
      if (waiting.delete(entry)) {
        run();
      }
    }, graceMs);

    return () => {
      cancelWait?.();
      waiting.delete(entry);
      offPush();
    };
  }

  run();

  return () => {
    cancelWait?.();
    offPush();
  };
}
