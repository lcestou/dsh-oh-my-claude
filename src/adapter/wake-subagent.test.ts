// A wake for a subagent's session goes through its parent: dsh refuses `resolveAgent` on a child
// ("owned by subagent routing"), so the notice is sent with `subagents.sendMessage` from the live
// parent, which cold-resumes the child. A parent's own restart notice then names the children that
// were continued, so it does not hand them the work again.
import { strict as assert } from "node:assert";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import type { Agent, OptionalServices, SessionEvent } from "../dsh.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakeSessionController,
} from "../test-context.js";
import { markBusy, takeInterrupted } from "../state.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import {
  childrenContinuedText,
  finishedTasksText,
  LIMIT_TEXT,
  noticeSource,
  RESTART_TEXT,
  WAKE_TEXT,
  wakeOnlyTurn,
} from "./turn.js";
import { startQueuedNotice } from "./wake-subagent.js";

interface Sent {
  sender: string;
  target: string;
  text: string;
}

/** A dsh with one root `p1` and its subagent `c1`, neither loaded; `extra` adds more headers. */
function world(
  options: {
    parentLive?: boolean;
    childRunning?: boolean;
    childEvents?: Array<SessionEvent>;
    subagents?: boolean;
    headers?: Record<string, { parentSession?: string; origin?: string }>;
  } = {},
) {
  const sent: Array<Sent> = [];
  const followups: Array<{ id: string; content: Array<string | undefined> }> = [];
  const resolved: Array<string> = [];
  const child = fakeAgent({ id: asSessionId("c1"), status: "running" });

  const headers: Record<string, { parentSession?: string; origin?: string }> = {
    p1: {},
    c1: { parentSession: "p1", origin: "subagent" },
    ...options.headers,
  };

  /** A live, idle agent for `id` whose followups are recorded by their text blocks. */
  const agent = (id: string) =>
    fakeAgent({
      id: asSessionId(id),
      status: "idle",
      followup(m) {
        followups.push({ id, content: m.content.map((b) => ("text" in b ? b.text : undefined)) });
      },
    });

  const live = new Map<string, Agent>();

  if (options.childRunning) {
    live.set("c1", child);
  }

  if (options.parentLive) {
    live.set("p1", agent("p1"));
  }

  const services: Partial<OptionalServices> = {
    sessionQuery: {
      observeSession: async (id) => {
        const header = headers[id];

        if (!header) {
          throw new Error(`session "${id}" not found`);
        }

        return {
          header,
          events: id === "c1" ? (options.childEvents ?? []) : [],
          [Symbol.dispose]() {},
        };
      },
    },
  };

  if (options.subagents !== false) {
    services.subagents = {
      sendMessage: async (sender, target, content, opts) => {
        assert.equal(
          Object.prototype.toString.call(opts.signal),
          "[object AbortSignal]",
          "a signal bounds the send",
        );
        sent.push({
          sender: sender.id,
          target,
          text: content.map((b) => ("text" in b ? b.text : "")).join(""),
        });

        return "m1";
      },
    };
  }

  // Wake reads sessions, agents and get(sessionQuery | subagents).
  const ctx = fakePluginContext({
    on() {},
    services,
    sessions: { get: () => undefined },
    agents: { get: (id) => live.get(id) },
  });

  // The double-wake guard and the continued-children map are process-wide; each block starts clean.
  ClaudeCodeAdapter.wokeThroughParent.clear();
  ClaudeCodeAdapter.continuedChildren.clear();
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));
  // The rest of the controller is not reached by a wake.
  adapter.sessionController = fakeSessionController({
    resolveAgent: async (id) => {
      resolved.push(id);
      const header = headers[id];

      if (header?.origin === "subagent") {
        return { error: new Error(`session "${id}" is owned by subagent routing`) };
      }

      const a = agent(id);
      live.set(id, a);

      // Wake reads id, status and followup.
      return { agent: a };
    },
  });

  return { adapter, sent, followups, resolved };
}

{
  const w = world();
  assert.equal(await w.adapter.wake("c1", undefined, RESTART_TEXT), true, "the child is woken");
  assert.deepEqual(w.sent, [{ sender: "p1", target: "c1", text: RESTART_TEXT }]);
  assert.deepEqual(w.resolved, ["p1"], "the parent is resumed; the child is never asked for");
  assert.equal(w.followups.length, 0, "no followup straight into the child");
  assert.deepEqual([...(ClaudeCodeAdapter.continuedChildren.get("p1") ?? [])], ["c1"]);

  // The parent's own restart notice names the child once, in a block of its own.
  assert.equal(await w.adapter.wake("p1", undefined, RESTART_TEXT), true);
  assert.deepEqual(
    w.followups.map((f) => f.content),
    [[RESTART_TEXT, childrenContinuedText(["c1"])]],
  );
  assert.equal(ClaudeCodeAdapter.continuedChildren.has("p1"), false, "named once, then forgotten");
}

// dsh went down after a notice was queued and before its turn began. The next dsh brings the queue
// back and starts nothing for it: the notice is taken out and sent again, unless a turn is running.
for (const status of ["idle", "running"]) {
  const queued = createUserMessage({
    content: [{ type: "text", text: LIMIT_TEXT }],
    source: noticeSource(LIMIT_TEXT, false),
  });

  const queue = [queued];
  const again: Array<string> = [];

  const agent = fakeAgent({
    id: asSessionId("s"),
    status,
    followup: (m) => void again.push(JSON.stringify(m.content)),
    inbox: {
      nextStep: [],
      nextTurn: queue,
      replace: () => false,
      remove: (id) => queue.some((m) => m.id === id) && queue.splice(0, 1).length === 1,
    },
  });

  assert.equal(startQueuedNotice(agent), status === "idle");
  assert.deepEqual(again, status === "idle" ? [JSON.stringify(queued.content)] : []);
  assert.equal(queue.length, status === "idle" ? 0 : 1);

  // The same when Claude outlived that dsh: the session is marked, but Claude has nothing to show.
  if (status === "idle") {
    const { adapter } = world();
    queue.push(queued);
    adapter.drainAdopted = async () => false;
    adapter.agentFor = async () => ({ agent, how: "live" });
    adapter.scopeActive = () => true;
    adapter.reattachWake(fakeClaudeProcess({ alive: true, busy: false }), "s", new Set(["s"]));
    assert.equal(await adapter.reattaching.get("s"), true);
    assert.equal(again.length, 2);
  }
}

// After a usage limit a lead that was written to first already heard of the subagents in line: the
// one it was told about is not named to it a second time, at the next limit or restart.
for (const told of [false, true]) {
  const w = world({ parentLive: true });
  w.adapter.limitWaits.arm("c1", Date.now() + 3_600_000);

  if (told) {
    w.adapter.limitWaits.name("c1");
  }

  assert.equal(await w.adapter.wake("c1", undefined, LIMIT_TEXT), true);
  assert.equal(ClaudeCodeAdapter.continuedChildren.has("p1"), !told);
  w.adapter.limitWaits.clear("c1");
}

{
  const w = world({ parentLive: true });
  assert.equal(await w.adapter.wake("c1", undefined, WAKE_TEXT), true);
  assert.deepEqual(w.resolved, [], "a live parent is used as it is");
  assert.equal(w.sent[0]?.text, WAKE_TEXT);
  assert.equal(
    ClaudeCodeAdapter.continuedChildren.size,
    0,
    "a background-task wake is no continuation",
  );
}

{
  // The finished task is named beside the notice, in the same message through the parent.
  const w = world({ parentLive: true });
  w.adapter.noteTask("c1", "t1", { description: "Run the test suite", status: "running" });

  // Wake reads busy and the queued task notifications.
  const proc = fakeClaudeProcess({
    busy: false,
    finishedTasks: () => [{ taskId: "t1", status: "completed", summary: "exit 0" }],
  });

  assert.equal(await w.adapter.wake("c1", proc, WAKE_TEXT), true);
  assert.equal(
    w.sent[0]?.text,
    WAKE_TEXT + finishedTasksText([{ name: "Run the test suite", status: "completed" }]),
  );
}

{
  // Two wakes in the same moment (an adopted keeper's drain and its idle result) send once, also
  // while the parent is still being loaded.
  const w = world();

  const both = await Promise.all([
    w.adapter.wake("c1", undefined, WAKE_TEXT),
    w.adapter.wake("c1", undefined, WAKE_TEXT),
  ]);

  assert.deepEqual(both, [true, true]);
  assert.equal(w.sent.length, 1, "one message through the parent");
}

// A message from the parent waits in the child's next step, one dsh gave back in its next turn.
for (const target of ["next-turn", "next-step"] as const) {
  // A restart notice already waits in the child's inbox (an earlier boot sent it): not stacked.
  const pending: SessionEvent = {
    type: "agent/inbox/spliced",
    seq: 0,
    time: 0,
    data: {
      target,
      inserted: [
        {
          source: { kind: "agent-message", form: "relay", senderSessionId: "p1" },
          content: [
            { type: "text", text: "Agent p1 sent a message: " },
            { type: "text", text: RESTART_TEXT },
          ],
        },
      ],
    },
  };

  const busy = world({ childEvents: [pending], childRunning: true });
  assert.equal(await busy.adapter.wake("c1", undefined, RESTART_TEXT), true);
  assert.equal(busy.sent.length, 0, "a child at work takes it by itself");

  // Not at work, nothing would start it: a message does, and the child reads both in one turn.
  const w = world({ childEvents: [pending] });
  assert.equal(await w.adapter.wake("c1", undefined, RESTART_TEXT), true);
  assert.equal(w.sent.length, 1);
}

{
  // The parent is a subagent too: out of reach for this wake.
  const w = world({ headers: { p1: { parentSession: "root", origin: "subagent" } } });
  assert.equal(await w.adapter.wake("c1", undefined, RESTART_TEXT), false);
  assert.equal(w.sent.length, 0);
}

{
  // A dsh without the subagent service cannot reach a child at all.
  const w = world({ subagents: false });
  assert.equal(await w.adapter.wake("c1", undefined, RESTART_TEXT), false);
}

{
  // A fork carries a parent but is no subagent: woken like any root.
  const w = world({ headers: { f1: { parentSession: "p1" } } });
  assert.equal(await w.adapter.wake("f1", undefined, RESTART_TEXT), true);
  assert.equal(w.sent.length, 0);
  assert.deepEqual(w.resolved, ["f1"]);
  assert.equal(w.followups[0]?.id, "f1");
}

{
  // At boot, children are nudged before their parents, so the parent's notice can name them.
  const w = world();
  const busyPath = join(w.adapter.stateDir, "busy.json");
  rmSync(join(w.adapter.stateDir, "boot.json"), { force: true });
  // The notices above marked their sessions too.
  assert.ok((await takeInterrupted(busyPath)).includes("f1"), "marked until its turn");
  await markBusy("p1", true, busyPath);
  await markBusy("c1", true, busyPath);
  await w.adapter.resumeInterrupted(busyPath);
  assert.deepEqual(
    w.sent.map((s) => s.target),
    ["c1"],
  );
  assert.deepEqual(
    w.followups.map((f) => [f.id, f.content.length]),
    [["p1", 2]],
    "the parent's notice carries the continued-children line",
  );
}

{
  // A background-task wake relayed into a subagent's session is still a wake-only turn.
  const relayed = {
    role: "user",
    source: { kind: "agent-message" },
    content: [
      { type: "text" as const, text: "Agent p1 sent a message: " },
      { type: "text" as const, text: WAKE_TEXT },
    ],
  };

  assert.equal(wakeOnlyTurn([relayed]), true);

  const named = {
    ...relayed,
    content: [
      ...relayed.content,
      { type: "text" as const, text: finishedTasksText([{ name: "build", status: "failed" }]) },
    ],
  };

  assert.equal(wakeOnlyTurn([named]), true, "the line naming the task leaves it a wake");
  const prompt = { ...relayed, content: [{ type: "text" as const, text: "do more" }] };
  assert.equal(wakeOnlyTurn([prompt]), false, "a real message from the parent is a prompt");
}

console.log("wake-subagent ok");

process.exit(0);
