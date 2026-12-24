// `seed` lets a widget skip its first read while the event stream is opening for its session, and
// sends that read in every case where the stream will not answer: no stream, an open one, another
// session's, an error, a reopen elsewhere, or no frame within the grace. A fake EventSource stands
// in for the browser's, since the test runner has none.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  dispatch,
  lastPermissionMode,
  lastTurns,
  OPEN_GRACE_MS,
  openStream,
  STALE_MS,
  seed,
  seedOnReturn,
  streamCovers,
  streamHas,
  streamOpening,
} from "./events.js";

/** A stand-in EventSource the test opens, answers and fails by hand. */
class FakeSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static last: FakeSource | undefined;
  readyState = FakeSource.CONNECTING;
  readonly url: string;
  private readonly listeners = new Map<
    string,
    Array<(ev: { type: string; data?: string }) => void>
  >();

  /** Remembers itself as the newest stream, as each `openStream` makes one. */
  constructor(url: string) {
    this.url = url;
    FakeSource.last = this;
  }

  /** Keeps every listener by event name, as the real one does. */
  addEventListener(type: string, fn: (ev: { type: string; data?: string }) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  /** Closed for good, as `openStream` leaves the one it replaces. */
  close(): void {
    this.readyState = FakeSource.CLOSED;
  }

  /** Delivers one frame of `kind` for `session`, as the server writes it. */
  frame(kind: string, session: string | null): void {
    this.readyState = FakeSource.OPEN;

    for (const fn of this.listeners.get(kind) ?? []) {
      fn({ type: kind, data: JSON.stringify({ session, data: { deadline: 1, timeoutMs: 1 } }) });
    }
  }

  /** Fails for good, as a 404 in the reload gap does. */
  fail(): void {
    this.readyState = FakeSource.CLOSED;

    for (const fn of this.listeners.get("error") ?? []) {
      fn({ type: "error" });
    }
  }
}

const g: { EventSource?: unknown } = globalThis;

g.EventSource = FakeSource;

/** A seeded read that counts its runs and keeps the last `fresh` it was handed. */
const counter = () => {
  const c = { runs: 0, fresh: (): boolean => true };

  return {
    c,
    read: (fresh: () => boolean) => {
      c.runs += 1;
      c.fresh = fresh;
    },
  };
};

// No stream: the read goes at once.
{
  const { c, read } = counter();
  seed("idle", "a", read, 30);
  assert.equal(c.runs, 1, "with no stream the read goes now");
}

// Connecting for this session: the read waits, and the snapshot frame means it never goes.
{
  openStream("a");
  assert.equal(streamOpening("a"), true);
  assert.equal(streamCovers("idle", "a"), true, "its snapshot is on the way");
  assert.equal(
    streamOpening("b"),
    false,
    "a stream for another session is not opening for this one",
  );
  assert.equal(streamOpening(null), true, "every stream carries the tab-wide kinds");
  const { c, read } = counter();
  const cancel = seed("idle", "a", read, 30);
  assert.equal(c.runs, 0, "the read waits while the stream connects");
  FakeSource.last?.frame("idle", "a");
  await sleep(60);
  assert.equal(c.runs, 0, "the snapshot frame stands in for the read");
  cancel();
}

// Open, or for another session: the read goes at once.
{
  const { c, read } = counter();
  seed("idle", "a", read, 30);
  assert.equal(c.runs, 1, "an open stream never defers");
  const other = counter();
  seed("idle", "b", other.read, 30);
  assert.equal(other.c.runs, 1, "a stream for another session never defers");
}

// Connecting, nothing lands: the read goes after the grace.
{
  openStream("c");
  const { c, read } = counter();
  seed("turns", "c", read, 30);

  for (let i = 0; i < 400 && c.runs === 0; i++) {
    await sleep(5);
  }

  assert.equal(c.runs, 1, "no frame within the grace sends the read");
}

// Connecting, then the stream fails: the waiting read goes at once, not after the grace.
{
  openStream("d");
  const { c, read } = counter();
  seed("turns", "d", read, 10_000);
  FakeSource.last?.fail();
  assert.equal(c.runs, 1, "an error sends every waiting read now");
}

// A stream that failed without a frame stops the waiting until one delivers again: every switch
// on a broken stream would otherwise wait for its error before reading.
{
  openStream("d2");
  assert.equal(
    streamOpening("d2"),
    false,
    "after a stream failed unheard, an opening one is not trusted",
  );
  const { c, read } = counter();
  seed("turns", "d2", read, 10_000);
  assert.equal(c.runs, 1, "the read goes at once");
  FakeSource.last?.frame("idle", "d2");
  openStream("d3");
  assert.equal(streamOpening("d3"), true, "a stream that delivered restores the trust");
}

// Connecting, then the stream reopens for another session: the waiting read goes at once.
{
  openStream("e");
  const { c, read } = counter();
  seed("turns", "e", read, 10_000);
  openStream("f");
  assert.equal(c.runs, 1, "a reopen elsewhere sends the old session's waiting reads");
}

// A frame after the read went out makes its answer stale.
{
  openStream("g");
  FakeSource.last?.frame("idle", "g");
  const { c, read } = counter();
  seed("idle", "g", read, 30);
  assert.equal(c.fresh(), true);
  FakeSource.last?.frame("idle", "g");
  assert.equal(c.fresh(), false, "a newer push wins over the read's answer");
}

// Opening a long session blocks a phone's page for longer than the whole grace. The frames arrived
// meanwhile and are waiting for the page, so the grace must not run out before it can take them.
{
  openStream("busy");
  const { c, read } = counter();
  const cancel = seed("idle", "busy", read, 30);
  const until = Date.now() + 60;

  while (Date.now() < until) {
    // the page is blocked
  }

  await sleep(5);
  FakeSource.last?.frame("idle", "busy");
  await sleep(60);
  assert.equal(c.runs, 0, "a block longer than the grace does not send the read");
  cancel();

  openStream("busy-mount");
  const now = Date.now;
  Date.now = () => now() + OPEN_GRACE_MS * 2;
  assert.equal(streamOpening("busy-mount"), true, "a widget mounted after the block still waits");
  Date.now = now;
  FakeSource.last?.frame("idle", "busy-mount");
}

// The cancel stops a waiting read.
{
  openStream("h");
  const { c, read } = counter();
  const cancel = seed("idle", "h", read, 30);
  cancel();
  await sleep(60);
  assert.equal(c.runs, 0, "a cancelled read never goes");
}

// A stream held in CONNECTING past the grace, with no error, is untrusted too: the next opening
// one does not make its widgets wait.
{
  openStream("hung");

  // Its time, or longer on a busy machine: the timer that ends it runs late there.
  for (let i = 0; i < 100 && streamOpening("hung"); i++) {
    await sleep(100);
  }

  assert.equal(streamOpening("hung"), false, "its time ran out");
  openStream("after-hung");
  assert.equal(streamOpening("after-hung"), false, "a stream that hung unheard costs one wait");
  FakeSource.last?.frame("idle", "after-hung");
}

// Open but the late parts not all written: a read for a late kind still waits; snapshot-done ends
// the wait, and from then on the stream is not opening.
{
  openStream("late");
  FakeSource.last?.frame("idle", "late");
  assert.equal(streamOpening("late"), true, "open, its late parts still being read");
  const { c, read } = counter();
  const cancel = seed("claude-update", "late", read, 10_000);
  assert.equal(c.runs, 0, "a late kind waits on the open stream");
  const unanswered = counter();
  seed("trust-checked", "late", unanswered.read, 10_000);
  FakeSource.last?.frame("claude-update", "late");
  assert.equal(c.runs, 0, "its frame stands in for the read");
  assert.equal(unanswered.c.runs, 0, "a kind with no frame yet still waits");
  FakeSource.last?.frame("snapshot-done", "late");
  assert.equal(streamOpening("late"), false, "snapshot-done ends the opening");
  assert.equal(
    unanswered.c.runs,
    1,
    "and sends a read whose frame never came, not after the grace",
  );
  assert.equal(c.runs, 0, "but not one its frame answered");
  const after = counter();
  seed("feature-switches", "late", after.read, 10_000);
  assert.equal(after.c.runs, 1, "a kind the snapshot did not carry reads at once after it");
  assert.equal(streamHas("claude-update", "late"), true, "a delivered kind is had");
  assert.equal(streamHas("trust-checked", "late"), false, "an undelivered one is not");
  assert.equal(streamHas("claude-update", "other"), false, "nor for another session");
  cancel();
}

// A session opened again draws from what the tab last heard, after the stream moved elsewhere. An
// empty list says nothing, so it does not take the known records away.
{
  const total = {
    costUsd: 1,
    durationMs: 1,
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    count: 1,
  };

  const record = { at: 1, apiMs: 1, turns: 1, ...total };
  const mode = { mode: "plan", override: null, modes: [], accessMode: null, ceiling: "" };
  openStream("again");
  dispatch("turns", "again", { turns: [record], total });
  dispatch("permission-mode", "again", mode);
  openStream("elsewhere");
  dispatch("turns", "again", { turns: [], total });
  assert.deepEqual(lastTurns.get("again"), [record], "the records outlive the stream");
  assert.equal(lastPermissionMode.get("again"), mode, "and so does the mode");
  assert.equal(lastTurns.get("elsewhere"), undefined, "a session not heard of has none");
}

// A tab comes back into view. A stream heard from within one heartbeat answers for its kinds, so no
// read goes; one silent for longer may be dead without the browser knowing, so it is opened again
// once for all the widgets, whose reads wait for its snapshot.
{
  openStream("back");
  const first = FakeSource.last;
  first?.frame("idle", "back");
  first?.frame("snapshot-done", "back");

  // The grace has to be over: until then the stream is opening and is left alone anyway.
  await sleep(OPEN_GRACE_MS + 200);
  assert.equal(streamCovers("idle", "back"), true, "a live stream answers for what it delivered");
  assert.equal(streamCovers("turns", "back"), false, "but not for a kind it never sent");

  const glance = counter();
  seedOnReturn("idle", "back", glance.read);
  assert.equal(glance.c.runs, 0, "no read behind a live stream");
  assert.equal(FakeSource.last, first, "which is kept");

  const now = Date.now;
  Date.now = () => now() + STALE_MS;
  assert.equal(streamCovers("idle", "back"), false, "nor one that went silent");
  Date.now = () => now() + 31_000;
  const idle = counter();
  const turns = counter();
  const stopIdle = seedOnReturn("idle", "back", idle.read);
  const second = FakeSource.last;
  const stopTurns = seedOnReturn("turns", "back", turns.read);
  Date.now = now;

  assert.notEqual(second, first, "a silent stream is opened again");
  assert.equal(first?.readyState, FakeSource.CLOSED, "and the old one let go");
  assert.equal(FakeSource.last, second, "once, however many widgets ask");
  assert.equal(second?.url.endsWith("session=back"), true, "for the same session");
  assert.equal(idle.c.runs + turns.c.runs, 0, "the reads wait for its snapshot");
  second?.frame("idle", "back");
  assert.equal(idle.c.runs, 0, "which stands in for them");
  second?.fail();
  assert.equal(turns.c.runs, 1, "and they go out when it fails");
  stopIdle();
  stopTurns();
}

console.log("client events: seed ok");
