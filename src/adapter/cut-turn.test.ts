// dsh killed while Claude works: its log then holds the prompt and no reply, and the next dsh
// reattaches to the same Claude. The turn that draws Claude's output must not send that prompt a
// second time, or Claude does the work twice.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MessageId } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import type { SessionEvent } from "../dsh.js";
import { fakeClaudeProcess, fakePluginContext, fakeSession, userTurn } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { WAKE_TEXT, noticeSource } from "./turn.js";
import { registryKey } from "./types.js";

/** The prompt the last dsh had sent, as its log and dsh's next request both carry it. */
const old = {
  id: MessageId("u-old"),
  role: "user" as const,
  content: [{ type: "text" as const, text: "build it" }],
  source: { kind: "user" as const },
};

const notice = {
  id: MessageId("wake-1"),
  role: "user" as const,
  content: [{ type: "text" as const, text: WAKE_TEXT }],
  source: noticeSource(WAKE_TEXT, false),
};

const events: Array<SessionEvent> = [
  { type: "turn/start", seq: 0, time: 0, data: { turn: 1 } },
  { type: "step/start", seq: 1, time: 0, data: { step: 1 } },
  { type: "user/message", seq: 2, time: 0, data: old },
  { type: "turn/end", seq: 3, time: 0, data: { turn: 1, reason: { kind: "interrupted" } } },
  { type: "turn/start", seq: 4, time: 0, data: { turn: 2 } },
  { type: "step/start", seq: 5, time: 0, data: { step: 1 } },
  { type: "user/message", seq: 6, time: 0, data: notice },
];

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => fakeSession({ snapshotEvents: () => events }) },
    agents: { get: () => undefined },
  }),
  Config({ resume: true, toolsInline: false }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-cut-turn-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

/** What the messages of the reattached session's first turn put on Claude's stdin. `output`: Claude
 *  wrote something since the last dsh went down, so it is known to have the prompt. */
const firstTurn = (output: boolean, interrupted: ReadonlySet<string>) => {
  const proc = fakeClaudeProcess({ kill() {} });
  proc.hasTurnOutput = () => output;
  adapter.processes.set(registryKey(adapter.providerId, "s"), proc);
  adapter.reattachWake(proc, "s", interrupted);

  const cont = adapter.continuationFor({
    ...userTurn("s"),
    sessionId: asSessionId("s"),
    messages: [old, notice],
  });

  return cont.options.messages?.map((m) => m.id);
};

assert.deepEqual(firstTurn(true, new Set(["s"])), ["wake-1"], "Claude has the old prompt already");

assert.deepEqual(
  firstTurn(false, new Set(["s"])),
  [old.id, "wake-1"],
  "with nothing from Claude the prompt may never have arrived, and goes out",
);

assert.deepEqual(
  firstTurn(true, new Set()),
  [old.id, "wake-1"],
  "no turn was cut short: nothing changes",
);

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("cut turn ok");

process.exit(0); // the reattach keeps looking for output for a minute
