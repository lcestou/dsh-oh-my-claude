// Send now on the steer card: the plugin's own send-now (take the steer out of dsh's inbox, cut the
// turn through dsh, put the steer back once dsh is idle). Claude Code 2.1.332 has a native
// `update_queued_message` request with `priority: "now"`, but it answers `unsupported_request`
// unless a server flag is on, and its send-now drains the queue the way an interrupt does, into a
// turn the CLI starts on its own and dsh never opened. These blocks pin the hold path, so a later
// switch has a baseline to match.
import { strict as assert } from "node:assert";
import { MessageId } from "@deepseek-ai/dsh-llm";
import type { Message } from "@deepseek-ai/dsh-llm";
import type { Agent } from "../dsh.js";
import { fakeAgent, fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

/** A live process mid-turn with steers waiting in dsh's inbox for the park. */
function makeProc(steers: Array<[string, { text: string; at: number }]>) {
  const written: Array<string> = [];

  // The send-now path reads only the fields below.
  const proc = fakeClaudeProcess({
    busy: true,
    steerPending: true,
    forwarded: steers.length,
    steers: new Map(
      steers.map(([id, st]) => [id, { ...st, key: `k-${id}`, boundary: true as const }]),
    ),
    /** Records anything written to the CLI; send-now writes nothing. */
    write(line: string) {
      written.push(line);

      return true;
    },
  });

  return { proc, raw: proc, written };
}

/** A dsh agent whose inbox holds `ids`, recording every call send-now makes on it in order. */
function makeAgent(ids: Array<[string, string]>, withCancel = true) {
  const calls: Array<string> = [];

  const nextStep: Array<Message> = ids.map(([id, text]) => ({
    id: MessageId(id),
    role: "user",
    source: { kind: "user", rpcId: `r-${id}` },
    content: [{ type: "text", text }],
  }));

  const agent = fakeAgent({
    inbox: {
      nextStep,
      replace: () => true,
      /** Records the inbox removal. */
      remove(id: string) {
        calls.push(`remove ${id}`);

        return true;
      },
    },
    /** Records the steer and its text. */
    steer(m) {
      const [first] = m.content;
      calls.push(`steer ${m.id} ${first && "text" in first ? first.text : ""}`);
    },
    /** Records a follow-up, which send-now must never use. */
    followup(m) {
      calls.push(`followup ${m.id}`);
    },
  });

  if (withCancel) {
    /** Records the turn cut and whether the inbox was kept. */
    agent.cancel = (reason, opts) => {
      calls.push(`cancel ${reason.kind} keepInbox=${opts?.keepInbox}`);
    };

    /** Records the wait for dsh to go idle. */
    agent.whenIdle = async () => {
      calls.push("idle");
    };
  }

  return { agent, calls };
}

/** An adapter whose context hands out `agent` for every session. */
function adapterWith(agent: Agent) {
  // Send-now reads `agents.get` and subscribes with `on`.
  const ctx = fakePluginContext({ on() {}, agents: { get: () => agent } });

  return new ClaudeCodeAdapter(ctx, Config({}));
}

// One waiting steer: out of dsh's inbox, the turn cut with the inbox kept, and only once dsh is
// idle steered back as it was. The CLI is never written to, and the card is empty afterwards.
{
  const { agent, calls } = makeAgent([["m1", "first"]]);
  const adapter = adapterWith(agent);
  const { proc, raw, written } = makeProc([["m1", { text: "first", at: 5 }]]);
  adapter.processes.set(registryKey(adapter.providerId, "s1"), proc);
  assert.deepEqual(await adapter.sendSteerNow("s1", ["m1"]), { ok: true });
  assert.deepEqual(written, []);
  assert.deepEqual(calls, ["remove m1", "cancel user keepInbox=true", "idle", "steer m1 first"]);
  assert.equal(raw.steerPending, false, "nothing parked on is left, so the park flag drops");
  assert.deepEqual(adapter.steersFor("s1"), { waiting: [], held: [] });
}

// Two waiting steers, asked newest first: both taken oldest first, one cut, both steered back
// oldest first, so Claude reads them in the order they were typed.
{
  const { agent, calls } = makeAgent([
    ["m1", "first"],
    ["m2", "second"],
  ]);

  const adapter = adapterWith(agent);

  const { proc } = makeProc([
    ["m1", { text: "first", at: 5 }],
    ["m2", { text: "second", at: 9 }],
  ]);

  adapter.processes.set(registryKey(adapter.providerId, "s1"), proc);
  assert.deepEqual(await adapter.sendSteerNow("s1", ["m2", "m1"]), { ok: true });
  assert.deepEqual(calls, [
    "remove m1",
    "remove m2",
    "cancel user keepInbox=true",
    "idle",
    "steer m1 first",
    "steer m2 second",
  ]);
}

// dsh already drew it (the park won the race): Claude reads it there, so nothing is cut and
// nothing goes back. The card drops the row.
{
  const { agent, calls } = makeAgent([]);
  const adapter = adapterWith(agent);
  const { proc } = makeProc([["m1", { text: "first", at: 5 }]]);
  adapter.processes.set(registryKey(adapter.providerId, "s1"), proc);
  assert.deepEqual(await adapter.sendSteerNow("s1", ["m1"]), { ok: false, reason: "sent" });
  assert.deepEqual(calls, []);
  assert.deepEqual(adapter.steersFor("s1").waiting, []);
}

// A dsh agent without `cancel`: the steer goes back untouched and the refusal says why.
{
  const { agent, calls } = makeAgent([["m1", "first"]], false);
  const adapter = adapterWith(agent);
  const { proc } = makeProc([["m1", { text: "first", at: 5 }]]);
  adapter.processes.set(registryKey(adapter.providerId, "s1"), proc);
  assert.deepEqual(await adapter.sendSteerNow("s1", ["m1"]), {
    ok: false,
    reason: "error",
    error: "this dsh cannot cut a turn short",
  });
  assert.deepEqual(calls, ["remove m1", "steer m1 first"]);
}

console.log("send-now hold path ok");
