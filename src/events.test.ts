// Offline self-check: DSH_OMC_STATE_DIR=$(mktemp -d /tmp/omc-test.XXXXXX) bun src/events.test.ts.
import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { EventHub, HEARTBEAT_MS, frame, hub } from "./events.js";
import type { OmcEvent } from "./events.js";
import { setTimeout as sleep } from "node:timers/promises";

interface FakeRes {
  res: ServerResponse;
  status: number;
  headers: Record<string, string>;
  chunks: Array<string>;
  ended: boolean;
  onClose: (() => void) | undefined;
  onDrain: (() => void) | undefined;
  needDrain: boolean;
}

/** A ServerResponse double that records what the hub writes and lets a test flip the drain flag
 *  and fire the close callback. */
const fakeRes = (): FakeRes => {
  const f: Omit<FakeRes, "res"> = {
    status: 0,
    headers: {},
    chunks: [],
    ended: false,
    onClose: undefined,
    onDrain: undefined,
    needDrain: false,
  };

  // A real response on no socket, its writes and close hook recorded on the instance.
  const res: ServerResponse = Object.defineProperties(
    new ServerResponse(new IncomingMessage(new Socket())),
    {
      writeHead: {
        value: (status: number, headers: Record<string, string>) => {
          f.status = status;
          f.headers = headers;

          return res;
        },
      },
      write: {
        value: (chunk: string) => {
          f.chunks.push(chunk);

          return true;
        },
      },
      end: {
        value: () => {
          f.ended = true;

          return res;
        },
      },
      on: {
        value: (ev: string, cb: () => void) => {
          if (ev === "close") {
            f.onClose = cb;
          } else if (ev === "drain") {
            f.onDrain = cb;
          }

          return res;
        },
      },
      writableNeedDrain: { get: () => f.needDrain },
    },
  );

  return Object.assign(f, { res });
};

// A. frame
{
  assert.equal(
    frame({ kind: "idle", session: "s1", data: { deadline: null, timeoutMs: 5 } }),
    'event: idle\ndata: {"session":"s1","data":{"deadline":null,"timeoutMs":5}}\n\n',
    "frame text",
  );
}

// B. attach writes headers, the comment, then each snapshot frame
{
  const h = new EventHub();
  const a = fakeRes();

  const snap: Array<OmcEvent> = [
    { kind: "awaiting", session: null, data: {} },
    { kind: "idle", session: "s1", data: { deadline: null, timeoutMs: 5 } },
  ];

  h.attach(a.res, "s1", snap);
  assert.equal(a.status, 200, "attach status");
  assert.equal(a.headers["content-type"], "text/event-stream", "attach content type");
  assert.equal(a.headers["x-accel-buffering"], "no", "attach tells nginx not to buffer");
  assert.equal(a.chunks[0], ": connected\n\n", "attach opens with the connected comment");
  assert.equal(a.chunks[1], frame(snap[0]!), "attach writes the first snapshot frame");
  assert.equal(a.chunks[2], frame(snap[1]!), "attach writes the second snapshot frame");
  assert.equal(h.connections.size, 1, "attach registers the connection");
  h.close();
}

// C. publish filters by session and null reaches all
{
  const h = new EventHub();
  const a = fakeRes();
  const b = fakeRes();
  h.attach(a.res, "s1", []);
  h.attach(b.res, "s2", []);
  h.publish({ kind: "idle", session: "s1", data: { deadline: 1, timeoutMs: 5 } });
  assert.equal(a.chunks.length, 2, "s1 connection got the s1 event");
  assert.equal(b.chunks.length, 1, "s2 connection did not get the s1 event");
  h.publish({ kind: "awaiting", session: null, data: {} });
  assert.equal(a.chunks.length, 3, "tab-wide event reaches s1");
  assert.equal(b.chunks.length, 2, "tab-wide event reaches s2");
  assert.equal(
    a.chunks[2],
    'event: awaiting\ndata: {"session":null,"data":{}}\n\n',
    "tab-wide frame text",
  );
  h.close();
}

// D. close callback removes the connection
{
  const h = new EventHub();
  const a = fakeRes();
  h.attach(a.res, "s1", []);
  a.onClose!();
  assert.equal(h.connections.size, 0, "socket close drops the connection");
  h.publish({ kind: "idle", session: "s1", data: {} });
  assert.equal(a.chunks.length, 1, "a dropped connection gets nothing more");
  h.close();
}

// E. a connection that needs drain is skipped
{
  const h = new EventHub();
  const a = fakeRes();
  h.attach(a.res, "s1", []);
  a.needDrain = true;
  h.publish({ kind: "idle", session: "s1", data: {} });
  assert.equal(a.chunks.length, 1, "a socket that needs drain gets no frame");
  a.needDrain = false;
  h.publish({ kind: "idle", session: "s1", data: {} });
  assert.equal(a.chunks.length, 2, "the next frame goes out once it drains");
  h.close();
}

// E2. what a full socket missed goes out as it drains: the newest of each kind, for its session
{
  const h = new EventHub();
  const a = fakeRes();
  h.attach(a.res, "s1", []);
  a.needDrain = true;
  h.publish({ kind: "idle", session: "s1", data: { n: 1 } });
  h.publish({ kind: "awaiting", session: null, data: { n: 2 } });
  h.publish({ kind: "idle", session: "s1", data: { n: 3 } });
  h.publish({ kind: "idle", session: "s2", data: { n: 4 } });
  assert.equal(a.chunks.length, 1, "nothing is buffered on the full socket");
  a.needDrain = false;
  a.onDrain?.();
  assert.deepEqual(
    a.chunks.slice(1).map((c) => /"n":(\d)/.exec(c)?.[1]),
    ["2", "3"],
    "each kind's newest, once, and no other session's",
  );
  a.onDrain?.();
  assert.equal(a.chunks.length, 3, "and only once");
  a.needDrain = true;
  h.publish({ kind: "idle", session: "s1", data: { n: 5 } });
  a.needDrain = false;
  h.publish({ kind: "idle", session: "s1", data: { n: 6 } });
  a.onDrain?.();
  assert.match(a.chunks.at(-1) ?? "", /"n":6/, "an older frame never follows a newer one");
  h.close();
}

// F. coalesce sends once per window with the newest builder; flush sends now and cancels
const h = new EventHub();
const a = fakeRes();

h.attach(a.res, "s1", []);

h.coalesce("s1", () => ({ kind: "live-turn", session: "s1", data: { tokens: 1 } }), 200);

h.coalesce("s1", () => ({ kind: "live-turn", session: "s1", data: { tokens: 2 } }), 200);

h.coalesce("s1", () => ({ kind: "live-turn", session: "s1", data: { tokens: 3 } }), 200);

assert.equal(a.chunks.length, 1, "nothing goes out before the window ends");

for (let i = 0; i < 400 && a.chunks.length < 2; i++) {
  await sleep(5);
}

assert.equal(a.chunks.length, 2, "one frame after the window");

assert.equal(
  a.chunks[1],
  'event: live-turn\ndata: {"session":"s1","data":{"tokens":3}}\n\n',
  "the newest builder wins",
);

h.coalesce("s1", () => ({ kind: "live-turn", session: "s1", data: { tokens: 4 } }), 200);

h.flush("s1", { kind: "live-turn", session: "s1", data: {} });

assert.equal(a.chunks.length, 3, "flush publishes at once");

assert.equal(
  a.chunks[2],
  'event: live-turn\ndata: {"session":"s1","data":{}}\n\n',
  "flush frame text",
);

await sleep(300);

assert.equal(a.chunks.length, 3, "flush cancelled the pending coalesced frame");

h.close();

// G. close ends every response and empties the set
{
  const h = new EventHub();
  const a = fakeRes();
  const b = fakeRes();
  h.attach(a.res, "s1", []);
  h.attach(b.res, null, []);
  h.close();
  assert.equal(a.ended, true, "close ends the first response");
  assert.equal(b.ended, true, "close ends the second response");
  assert.equal(h.connections.size, 0, "close empties the connections");
}

// H. the shared hub and the heartbeat constant
{
  assert.equal(Object.getPrototypeOf(hub), EventHub.prototype, "the module exports one shared hub");
  assert.equal(HEARTBEAT_MS, 25_000, "heartbeat period under nginx's 60 s read timeout");
}

// I. the late snapshot part: written after the connection is registered, never over a newer push
{
  const h = new EventHub();
  const a = fakeRes();
  let release: (v: Array<OmcEvent>) => void = () => {};

  const late = new Promise<Array<OmcEvent>>((r) => {
    release = r;
  });

  h.attach(a.res, "s1", [], [() => late]);
  assert.equal(h.connections.size, 1, "the connection is registered before the late part is read");
  h.publish({ kind: "starter", session: "s1", data: { session: "new", fallback: "" } });
  release([
    { kind: "starter", session: "s1", data: { session: "old", fallback: "" } },
    { kind: "test-gate-run", session: "s1", data: { run: null } },
  ]);
  await sleep(5);
  const text = a.chunks.join("");
  assert.equal(text.includes('"old"'), false, "a kind published while it read is left out");
  assert.equal(text.includes('"new"'), true, "the push reached the connection");
  assert.equal(text.includes("test-gate-run"), true, "the other late kinds are written");
  a.chunks.length = 0;
  h.publish({ kind: "starter", session: "s1", data: { session: "later", fallback: "" } });
  assert.equal(a.chunks.length, 1, "after the late part, publishes go out as before");
  h.close();
}

// J. a late part for a closed response or a failed read writes nothing
{
  const h = new EventHub();
  const a = fakeRes();
  let release: (v: Array<OmcEvent>) => void = () => {};

  const late = new Promise<Array<OmcEvent>>((r) => {
    release = r;
  });

  h.attach(a.res, "s1", [], [() => late]);
  a.onClose?.();
  const before = a.chunks.length;
  release([{ kind: "test-gate-run", session: "s1", data: { run: null } }]);
  await sleep(5);
  assert.equal(a.chunks.length, before, "a closed response gets no late frames");
  assert.equal(h.connections.size, 0, "and is not kept");
  const b = fakeRes();
  h.attach(b.res, "s1", [], [() => Promise.reject(new Error("read failed"))]);
  await sleep(5);
  assert.equal(
    b.chunks.some((c) => c.includes("test-gate-run")),
    false,
    "a failed read writes nothing",
  );
  h.close();
}

// K. late parts: each written when it is read, a slow one holds up none, a failing one drops none,
// each skips only what was published while it read, and snapshot-done follows them all
{
  const h = new EventHub();
  const a = fakeRes();
  let releaseSlow: (v: Array<OmcEvent>) => void = () => {};

  const slow = new Promise<Array<OmcEvent>>((r) => {
    releaseSlow = r;
  });

  h.attach(
    a.res,
    "s1",
    [],
    [
      () => slow,
      async () => [{ kind: "feature-switches", session: "s1", data: { ok: true, cwd: null } }],
      () => Promise.reject(new Error("ssh down")),
    ],
  );

  await sleep(5);
  let text = a.chunks.join("");
  assert.equal(
    text.includes("feature-switches"),
    true,
    "the fast part is written before the slow one",
  );
  assert.equal(text.includes("snapshot-done"), false, "not done while a part still reads");
  h.publish({ kind: "claude-update", session: "s1", data: { local: "newer" } });
  releaseSlow([
    { kind: "claude-update", session: "s1", data: { local: "older" } },
    { kind: "trust-checked", session: "s1", data: { ok: true } },
  ]);
  await sleep(5);
  text = a.chunks.join("");
  assert.equal(
    text.includes('"older"'),
    false,
    "the slow part skips a kind published while it read",
  );
  assert.equal(text.includes("trust-checked"), true, "and writes the rest of what it read");
  assert.equal(text.includes("snapshot-done"), true, "snapshot-done once every part settled");
  assert.equal(
    text.indexOf("trust-checked") < text.indexOf("snapshot-done"),
    true,
    "after the parts",
  );
  h.close();
}

// L. no late parts: no snapshot-done, and the tab-wide stream gets none either
{
  const h = new EventHub();
  const a = fakeRes();
  h.attach(a.res, null, []);
  await sleep(5);
  assert.equal(a.chunks.join("").includes("snapshot-done"), false);
  h.close();
}

// M. the trust part raises the untrusted card the way `untrustedAt` does, by publishing asides
// while it reads: the card reaches the opening connection before trust-checked and snapshot-done
{
  const h = new EventHub();
  const a = fakeRes();
  const card = { folder: "/w/proj", shown: "~/proj", ships: ["CLAUDE.md"], host: null };

  h.attach(
    a.res,
    "s1",
    [{ kind: "asides", session: "s1", data: { untrusted: null } }],
    [
      async () => {
        h.publish({ kind: "asides", session: "s1", data: { untrusted: card } });

        return [{ kind: "trust-checked", session: "s1", data: { ok: true } }];
      },
    ],
  );

  await sleep(5);
  const text = a.chunks.join("");
  const at = (s: string) => text.indexOf(s);
  assert.equal(
    at('"untrusted":null') < at('"shown":"~/proj"'),
    true,
    "the card follows the snapshot",
  );
  assert.equal(at('"shown":"~/proj"') < at("trust-checked"), true, "before trust-checked");
  assert.equal(at("trust-checked") < at("snapshot-done"), true, "and snapshot-done last");
  h.close();
}

// N. a late frame is left out for a newer value under another key too: a `test-gate` write voids
// the `test-gate-run` read, and a tab-wide `starter` voids the session's starter frame
{
  const h = new EventHub();
  const a = fakeRes();
  let release: (v: Array<OmcEvent>) => void = () => {};

  const late = new Promise<Array<OmcEvent>>((r) => {
    release = r;
  });

  h.attach(a.res, "s1", [], [() => late]);
  h.publish({ kind: "test-gate", session: "s1", data: { state: "passed" } });
  h.publish({ kind: "starter", session: null, data: { fallback: "newer" } });
  release([
    { kind: "test-gate-run", session: "s1", data: { run: { state: "running" } } },
    { kind: "starter", session: "s1", data: { session: "", fallback: "older" } },
    { kind: "trust-checked", session: "s1", data: { ok: true } },
  ]);
  await sleep(5);
  const text = a.chunks.join("");
  assert.equal(text.includes("test-gate-run"), false, "the run read before a write is left out");
  assert.equal(text.includes('"older"'), false, "the session starter read before a tab-wide one");
  assert.equal(text.includes("trust-checked"), true, "the part's other kinds are written");
  h.close();
}

// A write for another session voids nothing on this one.
{
  const h = new EventHub();
  const a = fakeRes();
  let release: (v: Array<OmcEvent>) => void = () => {};

  const late = new Promise<Array<OmcEvent>>((r) => {
    release = r;
  });

  h.attach(a.res, "s1", [], [() => late]);
  h.publish({ kind: "test-gate", session: "s2", data: { state: "passed" } });
  release([{ kind: "test-gate-run", session: "s1", data: { run: null } }]);
  await sleep(5);
  assert.equal(a.chunks.join("").includes("test-gate-run"), true, "another session's write is not");
  h.close();
}

console.log("events: frame, attach, publish, close, drain, coalesce, flush, late, parts, card ok");
