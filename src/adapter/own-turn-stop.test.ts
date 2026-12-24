// Stop while dsh runs a tool for a turn Claude began on its own. No step reads then, so nothing in
// the step hears the Stop: Claude kept its turn, its other tools ran on, and a prompt waiting behind
// that turn was answered after the Stop.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { noticeSource, WAKE_TEXT } from "./turn.js";
import { registryKey } from "./types.js";

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => stepSession() },
    agents: { get: () => undefined },
  }),
  Config({ resume: true }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-own-stop-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

const promptId = "68c06be5-80a9-4409-b3a2-2441dc3bb368";

const life = (state: string) => ({ type: "command_lifecycle", command_uuid: promptId, state });

/** Claude calls one dsh tool, and waits for it. */
const calling = [
  { type: "stream_event", event: { type: "message_start", message: { id: "m1" } } },
  {
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "toolu_1", name: "mcp__dsh__bash", input: {} },
    },
  },
  { type: "stream_event", event: { type: "content_block_stop", index: 0 } },
  { type: "stream_event", event: { type: "message_stop" } },
];

/** Run a step until Claude waits on a dsh tool, end it with `reason`, and list what the CLI was sent
 *  since. `frames` come before the call; `wake` makes it a turn that only shows Claude's own. */
const stopped = async (
  id: string,
  frames: ReadonlyArray<object>,
  { wake = false, reason = { kind: "user" } }: { wake?: boolean; reason?: object } = {},
) => {
  const proc = fakeClaudeProcess({ kill() {} });
  const sent: Array<string> = [];

  const say = (list: ReadonlyArray<object>) => {
    for (const frame of list) {
      proc.child.stdout.push(`${JSON.stringify(frame)}\n`);
    }
  };

  const call = () => adapter.relay(id, "bash", {}, new AbortController().signal, "toolu_1");

  proc.write = (line) => {
    if (line.includes('"type":"user"')) {
      say([...frames, ...calling]);
    }

    const subtype = /"subtype":"(cancel_async_message|interrupt)"/.exec(line)?.[1];

    if (subtype !== undefined) {
      sent.push(subtype);
    }

    return true;
  };

  adapter.processes.set(registryKey(adapter.providerId, id), proc);

  if (wake) {
    say([...frames, ...calling]);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }

  const input = `${JSON.stringify({ type: "user", uuid: promptId, message: { role: "user", content: "go" } })}\n`;
  adapter.acquire = async () => ({ prep: fakePrep({ input, promptId }), proc });
  const stop = new AbortController();
  const turn = userTurn(id, "go", { signal: stop.signal });

  if (wake) {
    turn.messages = [
      createUserMessage({
        content: [{ type: "text", text: WAKE_TEXT }],
        source: noticeSource(WAKE_TEXT, false),
      }),
    ];
  }

  let finish = "";
  let asked = false;

  for await (const chunk of adapter.stream(turn)) {
    if (!asked && proc.busy) {
      asked = true;
      call()?.catch(() => {});
    }

    if (chunk.type === "finish") {
      finish = chunk.reason.kind;
    }
  }

  assert.deepEqual([finish, proc.relays.size, sent], ["tool-calls", 1, []], "dsh runs the tool");
  stop.abort(reason);

  return { sent, waiting: proc.relays.size, owed: proc.interruptOwed };
};

assert.deepEqual(
  await stopped("behind", [life("queued")]),
  { sent: ["cancel_async_message", "interrupt"], waiting: 0, owed: true },
  "the prompt behind Claude's own turn is taken back, and that turn ends",
);

adapter.limitWaits.arm("alone", Date.now() + 3_600_000);

assert.deepEqual(
  await stopped("alone", [], { wake: true }),
  { sent: ["interrupt"], waiting: 0, owed: true },
  "a turn of Claude's own with no prompt ends",
);

assert.equal(adapter.limitWaits.until("alone"), undefined, "stopped stays stopped at the reset");

assert.deepEqual(
  await stopped("asked", [life("queued"), life("started")]),
  { sent: [], waiting: 1, owed: false },
  "in the prompt's own turn Claude waits for the next message, as before",
);

assert.deepEqual(
  await stopped("older", []),
  { sent: [], waiting: 1, owed: false },
  "a CLI that does not say where the prompt stands is left as it was",
);

assert.deepEqual(
  await stopped("shutdown", [life("queued")], { reason: { kind: "disposed" } }),
  { sent: [], waiting: 1, owed: false },
  "dsh going down is not a Stop",
);

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("own turn stop ok");

process.exit(0);
