// Messages waiting in a session when dsh is stopped. dsh cancels the agent on its way down, that
// cancel empties the queue in the log, and the next boot found nothing to deliver: a prompt sent
// to a busy session from another one was gone without a word.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import type { Message } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import type { JsonValue, SessionEvent } from "../dsh.js";
import { fakeAgent, fakeClaudeProcess, fakePluginContext, fakeSession } from "../test-context.js";
import { markBusy } from "../state.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";
import { WAKE_TEXT } from "./turn.js";
import { forgetWaiting, lastTurnFailed, readWaiting } from "./waiting-messages.js";

const stateDir = mkdtempSync(join(tmpdir(), "omc-waiting-"));

/** The session's log, which outlives a restart. */
let log: Array<SessionEvent> = [];

const session = fakeSession({ id: asSessionId("s"), snapshotEvents: () => log });

/** The message ids written down for the session. */
const noted = () => readWaiting(stateDir).s?.ids ?? [];

/** One run of dsh over that log: its adapter, its session's running turn and what it delivered. */
const boot = ({ archived = false, elsewhere = false, resumeAfterRestart = true } = {}) => {
  const listeners: Array<(...args: Array<unknown>) => void> = [];
  const loaded: Array<(...args: Array<unknown>) => void> = [];
  const delivered: Array<string> = [];
  /** Put back in the queue without waking the session. */
  const parked: Array<string> = [];

  const append = (type: string, data: Record<string, JsonValue>) => {
    const event = { type, seq: log.length, time: 0, data };
    log.push(event);

    for (const listener of listeners) {
      listener(session, event);
    }
  };

  /** What dsh logs for a message put in a queue. */
  const queue = (id: string, target = "next-turn", source: Record<string, JsonValue> = {}) =>
    append("agent/inbox/spliced", {
      target,
      start: 0,
      removedCount: 0,
      inserted: [{ role: "user", id, content: [{ type: "text", text: id }], source }],
    });

  const lifetime = new AbortController();

  let status = "running";

  const agent = fakeAgent({
    get status() {
      return status;
    },
    lifetimeSignal: lifetime.signal,
    inbox: {
      nextStep: [],
      replace: () => false,
      remove: () => false,
      append: (target, message) => {
        parked.push(String(message.id));
        queue(String(message.id), target);
      },
    },
    followup: (message: Message) => {
      delivered.push(String(message.id));
      queue(String(message.id));
    },
  });

  const { workspaceRegistry } = fakePluginContext({
    workspaceRegistry: { archivedSessionIds: archived ? [asSessionId("s")] : [] },
  });

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on: (event: string, listener: (...args: Array<unknown>) => void) => {
        if (event === "session/event") {
          listeners.push(listener);
        } else if (event === "agent/created") {
          loaded.push(listener);
        }
      },
      sessions: { get: () => session },
      agents: { get: () => (elsewhere ? undefined : agent) },
      services: { workspaceRegistry },
    }),
    Config({ resumeAfterRestart }),
  );

  adapter.stateDir = stateDir;
  adapter.sessionProvider = () => adapter.providerId;
  const turn = new AbortController();
  adapter.turnSignals.set("s", turn.signal);

  /** dsh's `cancel()`: the queue goes first, the turn's signal right after. When dsh closes the
   *  agent (`disposed`) the agent's own signal went before both. */
  const cancel = (target: string, removedCount: number, kind: string) => {
    if (kind === "disposed") {
      lifetime.abort();
    }

    append("agent/inbox/spliced", { target, start: 0, removedCount, outcome: "canceled" });
    turn.abort({ kind });
  };

  /** dsh's Stop: the turn is aborted and the queue stays. */
  const stop = () => turn.abort({ kind: "user" });

  /** The turn's end, after which the session is idle. */
  const end = (reason: Record<string, JsonValue>) => {
    append("turn/end", { turn: 1, reason });
    status = "idle";
  };

  /** dsh loads the session. */
  const load = async () => {
    for (const listener of loaded) {
      listener({ agent: { id: "s" } });
    }

    for (let i = 0; i < 1000 && noted().length > 0; i++) {
      await tick();
    }
  };

  return { adapter, append, queue, cancel, stop, end, load, delivered, parked };
};

// The reported case: two prompts wait, dsh is restarted, and restarted again.
let dsh = boot();

dsh.append("agent/inbox/spliced", {
  target: "next-turn",
  start: 0,
  removedCount: 0,
  inserted: ["one", "two"].map((id) => ({ role: "user", id, content: [], source: {} })),
});

dsh.cancel("next-turn", 2, "disposed");

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, ["one", "two"], "each once, in the order they waited");

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, [], "not a second time");

// Back in the queue already, the list not yet struck off (dsh killed in between): once is enough.
log = [];

dsh = boot();

dsh.queue("one");

dsh.cancel("next-turn", 1, "disposed");

dsh.queue("one");

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, []);

// A `/compact` put back is marked as when it was typed, so dsh does not compact just before it.
log = [];

dsh = boot();

dsh.queue("/compact keep X", "next-turn", { kind: "user" });

dsh.cancel("next-turn", 1, "disposed");

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, ["/compact keep X"]);

assert.equal(dsh.adapter.compactQueued.has("s"), true);

// A row the person took out, and a Stop that empties the queue: thrown away on purpose.
log = [];

dsh = boot();

dsh.queue("deleted");

dsh.append("agent/inbox/spliced", {
  target: "next-turn",
  start: 0,
  removedCount: 1,
  outcome: "canceled",
});

dsh.queue("kept");

dsh.cancel("next-turn", 1, "disposed");

assert.deepEqual(noted(), ["kept"]);

// Not ours to deliver: the session is archived, or runs in another dsh on this state folder. Both
// leave the message for whoever can.
for (const run of [{ archived: true }, { elsewhere: true }]) {
  dsh = boot(run);
  await dsh.adapter.restoreWaiting(0, 1);
  assert.deepEqual(dsh.delivered, []);
  assert.deepEqual(noted(), ["kept"]);
}

// Nobody could for more than a day.
writeFileSync(
  join(stateDir, "waiting-messages.json"),
  JSON.stringify({ s: { at: Date.now() - 25 * 60 * 60 * 1000, ids: ["kept"] } }),
);

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, []);

log = [];

dsh.queue("stopped");

dsh.cancel("next-turn", 1, "user");

assert.deepEqual(noted(), []);

// Steers: Claude has the first already, and a notice of this plugin's own is said anew.
log = [];

dsh = boot();

const proc = fakeClaudeProcess({});

proc.sent.add("read");

dsh.adapter.processes.set(registryKey(dsh.adapter.providerId, "s"), proc);

dsh.append("agent/inbox/spliced", {
  target: "next-step",
  start: 0,
  removedCount: 0,
  inserted: [
    { role: "user", id: "read", content: [], source: {} },
    { role: "user", id: "unread", content: [], source: {} },
    {
      role: "user",
      id: "notice",
      content: [],
      source: { kind: "plugin", plugin: "dsh-oh-my-claude" },
    },
  ],
});

dsh.cancel("next-step", 3, "disposed");

assert.deepEqual(noted(), ["unread"]);

// dsh's Stop keeps the queue, and nothing in it runs until the person goes on. dsh going down then
// has no turn to abort, or one that was aborted by the person; the message comes back as it was.
forgetWaiting(stateDir, "s");

dsh.adapter.processes.clear();

const byPerson = { kind: "aborted", reason: { kind: "user" } };

for (const settled of [false, true]) {
  log = [];
  dsh = boot();
  dsh.queue("held");
  dsh.stop();

  if (settled) {
    dsh.end(byPerson);
  }

  dsh.cancel("next-turn", 1, "disposed");
  assert.deepEqual(noted(), ["held"]);
  dsh = boot();
  await dsh.adapter.restoreWaiting(0, 1);
  assert.deepEqual(dsh.parked, ["held"]);
  assert.deepEqual(dsh.delivered, [], "not started: the person had stopped the session");
}

// Queued while dsh compacts, which is no turn: it would have run by itself, so it does.
log = [];

dsh = boot();

dsh.end({ kind: "completed" });

dsh.adapter.processes.set(
  registryKey(dsh.adapter.providerId, "s"),
  fakeClaudeProcess({ compacting: true }),
);

dsh.queue("next");

dsh.cancel("next-turn", 1, "disposed");

dsh.adapter.processes.clear();

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, ["next"]);

// dsh closes one session while it runs on, and loads it again: back at that load, once.
log = [];

dsh = boot();

dsh.end(byPerson);

dsh.queue("unloaded");

dsh.cancel("next-turn", 1, "disposed");

dsh = boot();

await dsh.load();

await dsh.load();

assert.deepEqual([dsh.parked, dsh.delivered], [["unloaded"], []]);

// The person stops the session while its messages are on their way back.
log = [];

dsh = boot();

dsh.queue("late");

dsh.cancel("next-turn", 1, "disposed");

dsh = boot();

dsh.append("turn/end", { turn: 2, reason: byPerson });

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual([dsh.parked, dsh.delivered], [["late"], []]);

// Whether the work still stands where it failed. A turn that only showed Claude's own words since says
// nothing about it; one with a prompt does.
{
  /** A log of turns, each opened by one message and ended one way. */
  const turns = (...list: Array<[text: string, end: string]>) =>
    list.flatMap(([text, kind], i): Array<SessionEvent> => [
      {
        type: "user/message",
        seq: i * 2,
        time: 0,
        data: { role: "user", content: [{ type: "text", text }], source: { kind: "user" } },
      },
      { type: "turn/end", seq: i * 2 + 1, time: 0, data: { turn: i, reason: { kind } } },
    ]);

  assert.equal(lastTurnFailed([]), true);
  assert.equal(lastTurnFailed(turns(["go", "error"])), true);
  assert.equal(lastTurnFailed(turns(["go", "error"], [WAKE_TEXT, "completed"])), true);
  assert.equal(lastTurnFailed(turns(["go", "error"], [WAKE_TEXT, "aborted"])), false);
  assert.equal(lastTurnFailed(turns(["go", "error"], ["again", "completed"])), false);

  assert.equal(
    lastTurnFailed(turns(["go", "error"], ["again", "completed"], [WAKE_TEXT, "completed"])),
    false,
  );
}

// `resumeAfterRestart` off: in a session whose turn was cut they go back without a turn of their own
// while the plugin that continues it has yet to open one, and as usual once it has. One that waited
// behind a compaction has nobody to continue it.
for (const [cut, opened, waits] of [
  [true, false, true],
  [true, true, false],
  [false, false, false],
]) {
  log = [];

  dsh = boot();

  dsh.queue("mine");

  dsh.cancel("next-turn", 1, "disposed");

  await markBusy("s", cut === true, join(stateDir, "busy.json"));

  dsh = boot({ resumeAfterRestart: false });

  if (opened) {
    dsh.append("turn/start", { turn: 2 });
  }

  await dsh.adapter.restoreWaiting(0, 1);

  assert.deepEqual(dsh.parked, waits ? ["mine"] : []);

  assert.deepEqual(dsh.delivered, waits ? [] : ["mine"]);
}

rmSync(stateDir, { recursive: true, force: true });
