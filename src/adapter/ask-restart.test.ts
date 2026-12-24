// dsh going down while Claude waits for an approval or an answer. Claude lives on under its keeper,
// so the request is left open for the next dsh to show again. The closing dialog used to answer
// "deny" in the person's place, and a dsh that was killed had already marked the request as read.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

/** Settles the dialog on screen as allowed; its own abort settles it as cancelled. */
let allow: (() => void) | undefined;

/** Called once Claude's request has a dialog on screen; set anew for each turn. */
let onDialog = () => {};

const ctx = fakePluginContext({
  on() {},
  sessions: { get: () => stepSession() },
  agents: { get: () => fakeAgent() },
  approval: {
    request: ({ signal }) =>
      new Promise((resolve) => {
        allow = () => resolve("allowed-once");
        onDialog();
        signal?.addEventListener("abort", () => resolve("cancelled"));
      }),
  },
});

const adapter = new ClaudeCodeAdapter(ctx, Config({ resume: true, toolsInline: false }));

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-ask-restart-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

/** Runs one turn in which Claude asks to run a command, calls `then` with the dialog open, and
 *  answers what was written back to Claude and which stdout lines counted as used. */
const asked = async (id: string, then: (stop: AbortController) => void) => {
  const proc = fakeClaudeProcess({ kill() {} });
  const answers: Array<string> = [];
  const used: Array<number> = [];

  proc.child.ack = (index) => {
    used.push(index);
  };

  proc.child.stdin.write = (line: string | Uint8Array) => {
    if (String(line).includes('"control_response"')) {
      answers.push(String(line));
    }

    return true;
  };

  adapter.acquire = async () => ({ prep: fakePrep(), proc });

  const opened = new Promise<void>((resolve) => {
    onDialog = resolve;
  });

  const stop = new AbortController();
  const turn = adapter.stream(userTurn(id, "go", { signal: stop.signal }));

  const request = {
    type: "control_request",
    request_id: "ask-1",
    request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } },
  };

  proc.child.stdout.push(`${JSON.stringify(request)}\n`);

  // The turn goes on reading while the dialog is open, so its next chunk never comes.
  const reading = (async () => {
    for await (const _ of turn) {
      // drawn, not of interest here
    }
  })();

  void reading.catch(() => {});

  await opened;

  assert.deepEqual(used, [], "a request nobody has answered is not used yet");
  then(stop);

  for (let i = 0; i < 20; i++) {
    await tick();
  }

  return { answers, used };
};

{
  const { answers, used } = await asked("restart", (stop) => stop.abort({ kind: "disposed" }));
  assert.deepEqual(answers, [], "a dsh going down does not answer for the person");
  assert.deepEqual(used, [], "and leaves the request for the next one");
}

{
  const { answers, used } = await asked("allowed", () => allow?.());
  assert.match(answers[0] ?? "", /"behavior":"allow"/);
  assert.deepEqual(used, [0], "an answered request is used");
}

{
  const { answers, used } = await asked("stopped", (stop) => stop.abort({ kind: "cancelled" }));
  assert.match(answers[0] ?? "", /"behavior":"deny"/, "a person's Stop still answers");
  assert.deepEqual(used, [0]);
}

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("ask restart ok");

process.exit(0); // the open turns never end on their own
