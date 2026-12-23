// Messages waiting in a session when dsh is stopped. dsh cancels the agent on its way down, that
// cancel empties the queue in the log, and the next boot found nothing to deliver: a prompt sent
// to a busy session from another one was gone without a word.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import type { JsonValue, SessionEvent } from "../dsh.js";
import { fakeAgent, fakeClaudeProcess, fakePluginContext, fakeSession } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";
import { readWaiting } from "./waiting-messages.js";

const stateDir = mkdtempSync(join(tmpdir(), "omc-waiting-"));

/** The session's log, which outlives a restart. */
let log: Array<SessionEvent> = [];

const session = fakeSession({ id: asSessionId("s"), snapshotEvents: () => log });

/** One run of dsh over that log: its adapter, its session's running turn and what it delivered. */
const boot = (archived = false) => {
  const listeners: Array<(...args: Array<unknown>) => void> = [];
  const delivered: Array<string> = [];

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

  const agent = fakeAgent({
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
        }
      },
      sessions: { get: () => session },
      agents: { get: () => agent },
      services: { workspaceRegistry },
    }),
    Config({}),
  );

  adapter.stateDir = stateDir;
  const turn = new AbortController();
  adapter.turnSignals.set("s", turn.signal);

  /** dsh's `cancel()`: the queue goes first, the turn's signal right after, in one call. */
  const cancel = async (target: string, removedCount: number, kind: string) => {
    append("agent/inbox/spliced", { target, start: 0, removedCount, outcome: "canceled" });
    turn.abort({ kind });
    await Promise.resolve();
  };

  return { adapter, append, queue, cancel, delivered };
};

// The reported case: two prompts wait, dsh is restarted, and restarted again.
let dsh = boot();

dsh.append("agent/inbox/spliced", {
  target: "next-turn",
  start: 0,
  removedCount: 0,
  inserted: ["one", "two"].map((id) => ({ role: "user", id, content: [], source: {} })),
});

await dsh.cancel("next-turn", 2, "disposed");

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

await dsh.cancel("next-turn", 1, "disposed");

dsh.queue("one");

dsh = boot();

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, []);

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

await Promise.resolve();

dsh.queue("kept");

await dsh.cancel("next-turn", 1, "disposed");

assert.deepEqual(readWaiting(stateDir), { s: ["kept"] });

dsh = boot(true);

await dsh.adapter.restoreWaiting(0, 1);

assert.deepEqual(dsh.delivered, [], "an archived session is not opened for it");

assert.deepEqual(readWaiting(stateDir), {});

dsh.queue("stopped");

await dsh.cancel("next-turn", 1, "user");

assert.deepEqual(readWaiting(stateDir), {});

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

await dsh.cancel("next-step", 3, "disposed");

assert.deepEqual(readWaiting(stateDir), { s: ["unread"] });

rmSync(stateDir, { recursive: true, force: true });
