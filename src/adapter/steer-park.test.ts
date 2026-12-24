// A steer waiting on a tool result parks the step only once every call of the message has answered:
// not at the first result of a batch, and not at a result that belongs to a nested agent.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClaudeContentBlock, ClaudeEvent, ClaudeStreamPartial } from "../process.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const stateDir = mkdtempSync(join(tmpdir(), "omc-steer-park-"));

/** A process fed from `queue`: the frames a real CLI would write, in order, then end of stream. */
function fakeProc(queue: Array<ClaudeEvent>) {
  return fakeClaudeProcess({
    busy: false,
    parked: undefined,
    steerPending: true,
    forwarded: 1,
    idleKilled: false,
    // The old fakes carried both: alive, with an exit code already set.
    alive: true,
    exitCode: 0,
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async (ms) => queue.shift() ?? (ms === undefined ? null : { type: "timeout" }),
    kill() {},
  });
}

/** Run one step over `queue` and answer how many frames it left unread and whether it parked. */
async function step(queue: Array<ClaudeEvent>) {
  const session = stepSession();
  const proc = fakeProc(queue);

  // The step reads the session's log and nothing else of the context.
  const ctx = fakePluginContext({
    on() {},
    sessions: { get: () => session },
    agents: { get: () => undefined },
  });

  const a = new ClaudeCodeAdapter(
    ctx,
    Config({
      resume: true,
      toolActivity: true,
      toolsInline: false,
      dshTools: true,
    }),
  );

  a.stateDir = stateDir;

  const prep = fakePrep();

  // The fakes below stand in for a spawned process and its side channels.
  a.acquire = async () => ({ prep, proc });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  for await (const _ of a.stream(userTurn("s"))) {
    // Drained: what the step leaves behind is what is checked.
  }

  return { left: queue.length, parked: proc.parked };
}

/** An assistant `tool_use` block as the CLI streams it, with empty input. */
const call = (id: string, name: string): ClaudeContentBlock => ({
  type: "tool_use",
  id,
  name,
  input: {},
});

/** The user frame carrying the result for call `id`; `parent` set marks a subagent's inner result. */
const result = (id: string, parent: string | null = null): ClaudeEvent => ({
  type: "user",
  parent_tool_use_id: parent,
  message: {
    content: [{ type: "tool_result", tool_use_id: id, content: `out ${id}` }],
  },
});

/** One partial frame of a streamed message, as `--include-partial-messages` sends them. */
const partial = (event: ClaudeStreamPartial): ClaudeEvent => ({ type: "stream_event", event });

/** The start and stop frames of a tool_use block at `index`. */
const block = (index: number, id: string) => [
  partial({
    type: "content_block_start",
    index,
    content_block: call(id, "Bash"),
  }),
  partial({ type: "content_block_stop", index }),
];

{
  // Two calls in one message, sent whole: one frame per block under one id, as the CLI does
  // without partial messages. The quick second call answers first; the first is still out.
  const batch = await step([
    { type: "assistant", message: { id: "m1", content: [call("b1", "Bash")] } },
    { type: "assistant", message: { id: "m1", content: [call("b2", "Bash")] } },
    result("b2"),
    result("b1"),
  ]);

  assert.deepEqual(batch, { left: 0, parked: "steer" }, "parks at the last result of the batch");
}

{
  // Streamed: the CLI runs a call as soon as its block closes, so the first result can land
  // before the second block has begun. The message is still open, so that is not the boundary.
  const streamed = await step([
    partial({ type: "message_start", message: { id: "m1" } }),
    ...block(0, "b1"),
    result("b1"),
    ...block(1, "b2"),
    partial({ type: "message_stop" }),
    result("b2"),
  ]);

  assert.deepEqual(streamed, { left: 0, parked: "steer" }, "a result inside an open message waits");
}

{
  // An agent's inner tool result is the agent's, not the message's: the Agent call is still out.
  const nested = await step([
    {
      type: "assistant",
      message: { id: "m1", content: [call("t1", "Agent")] },
    },
    {
      type: "assistant",
      parent_tool_use_id: "t1",
      message: { id: "m2", content: [call("n1", "Read")] },
    },
    result("n1", "t1"),
    result("t1"),
  ]);

  assert.deepEqual(nested, { left: 0, parked: "steer" }, "parks at the Agent's own result");
}

{
  // Text the CLI wrote itself (here what `/compact` ends with) is a user frame with no tool
  // result in it: the step reads on to the turn's end instead of parking there (#273).
  const cliText = await step([
    {
      type: "user",
      message: {
        content: "<local-command-stdout>Compacted </local-command-stdout>",
      },
    },
    { type: "result", subtype: "success", is_error: false, result: "" },
  ]);

  assert.deepEqual(cliText, { left: 0, parked: undefined }, "the CLI's own text is no boundary");
}

{
  // A Stop hook that blocks (the test gate) hands Claude its reason as a synthetic user frame.
  // The CLI keeps a steer typed meanwhile for its own turn, so the step must read on, not park.
  const gated = await step([
    { type: "assistant", message: { id: "m1", content: [{ type: "text", text: "done" }] } },
    {
      type: "user",
      isSynthetic: true,
      message: { content: [{ type: "text", text: "Stop hook feedback:\n[test gate 1/3] failed" }] },
    },
    { type: "assistant", message: { id: "m2", content: [{ type: "text", text: "fixed" }] } },
    { type: "result", subtype: "success", is_error: false, result: "fixed" },
  ]);

  assert.notEqual(gated.parked, "steer", "a block reason is not where the CLI takes a steer");
}

/** The echo of a relayed stdin line the plugin marked `isSynthetic`, in the shape Claude Code
 *  2.1.333 replays it under `--replay-user-messages` (probed 2026-12-01). The plugin does not pass
 *  that flag, so none comes today; if one ever does, it must not be read as a boundary. */
const relayEcho: ClaudeEvent = {
  type: "user",
  isSynthetic: true,
  message: { content: [{ type: "text", text: "chunk done" }] },
};

{
  // A relayed report goes out marked; the CLI takes it at the tool result, which carries no mark,
  // so the step still parks there and not at the echo that follows it.
  const relayed = await step([
    { type: "assistant", message: { id: "m1", content: [call("b1", "Bash")] } },
    result("b1"),
    relayEcho,
  ]);

  assert.deepEqual(relayed, { left: 1, parked: "steer" }, "parks at the result, before the echo");

  const echoOnly = await step([
    { type: "assistant", message: { id: "m1", content: [{ type: "text", text: "working" }] } },
    relayEcho,
    { type: "result", subtype: "success", is_error: false, result: "" },
  ]);

  assert.notEqual(echoOnly.parked, "steer", "a marked echo alone is no boundary");
}

rmSync(stateDir, { recursive: true, force: true });

console.log("steer park ok");

process.exit(0); // the fake never answers `list_models`, whose 10 s timer would hold the run open
