// Resumed after it was killed with a background command running, Claude Code first runs a turn of
// its own for the leftover task and ends it with a result, then answers the prompt (frames as CLI
// 2.1.357 sent them, 2026-12-23). That result does not end dsh's turn, unless Claude took the
// prompt into its own turn and answered it there.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeClaudeProcess, fakePluginContext, fakePrep, userTurn } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
  }),
  Config({ resume: true }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-own-turn-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

const promptId = "68c06be5-80a9-4409-b3a2-2441dc3bb368";

const notice = {
  type: "system",
  subtype: "task_notification",
  task_id: "t",
  status: "stopped",
  summary: "Background shell command didn't finish before the previous session ended",
};

/** One whole reply and the result that ends its turn, `mark` being what the result carries. */
const reply = (id: string, text: string, mark: object) => [
  { type: "stream_event", event: { type: "message_start", message: { id } } },
  {
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  },
  {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  },
  { type: "stream_event", event: { type: "content_block_stop", index: 0 } },
  { type: "assistant", message: { id, role: "assistant", content: [{ type: "text", text }] } },
  { type: "result", subtype: "success", is_error: false, num_turns: 1, result: text, ...mark },
];

const own = { origin: { kind: "task-notification" } };

/** Claude Code says where the prompt's line stands. */
const life = (state: string) => ({ type: "command_lifecycle", command_uuid: promptId, state });

/** The text dsh shows for a prompt that Claude Code answers with `frames`, and how often it was sent. */
const turn = async (id: string, frames: ReadonlyArray<object>) => {
  const proc = fakeClaudeProcess({ kill() {} });
  let sent = 0;

  proc.write = (line) => {
    if (line.includes('"type":"user"') && ++sent === 1) {
      for (const frame of frames) {
        proc.child.stdout.push(`${JSON.stringify(frame)}\n`);
      }

      // A turn still reading after the last frame ends here instead of hanging the test.
      proc.child.stdout.push(null);
    }

    return true;
  };

  adapter.processes.set(registryKey(adapter.providerId, id), proc);

  const input = `${JSON.stringify({ type: "user", uuid: promptId, message: { role: "user", content: "go" } })}\n`;

  adapter.acquire = async () => ({ prep: fakePrep({ input, promptId }), proc });
  let text = "";
  let finish = "";

  for await (const chunk of adapter.stream(userTurn(id, "go"))) {
    if (chunk.type === "text-delta") {
      text += chunk.text;
    } else if (chunk.type === "finish") {
      finish = chunk.reason.kind;
    }
  }

  return { text, finish, sent };
};

const empty = { type: "result", subtype: "success", is_error: false, num_turns: 0, result: "" };

const queued = life("queued");

const started = life("started");

assert.deepEqual(
  await turn("resumed", [
    queued,
    notice,
    { ...empty, ...own },
    started,
    ...reply("m1", "PEAR", {}),
  ]),
  { text: "PEAR", finish: "stop", sent: 1 },
  "the prompt gets its own answer, once",
);

assert.deepEqual(
  await turn("talked", [
    queued,
    ...reply("m1", "Task stopped.", own),
    started,
    ...reply("m2", "PEAR", {}),
  ]),
  { text: "Task stopped.\n\n---\n\nPEAR", finish: "stop", sent: 1 },
  "what Claude said on its own is set apart from the answer",
);

assert.deepEqual(
  await turn("folded", [queued, started, ...reply("m1", "42", own), ...reply("m2", "later", own)]),
  { text: "42", finish: "stop", sent: 1 },
  "a prompt Claude took into its own turn is answered by that turn's result",
);

assert.deepEqual(
  await turn("old", [...reply("m1", "42", own), ...reply("m2", "later", own)]),
  { text: "42", finish: "stop", sent: 1 },
  "a Claude Code that says nothing about the line ends the turn as before",
);

// Stopped while the prompt still waits behind Claude's own turn: an interrupt stops only that turn,
// and Claude would answer the prompt after the Stop.
for (const waiting of [true, false]) {
  const proc = fakeClaudeProcess({ kill() {} });
  const id = `stopped-${waiting}`;
  const stop = new AbortController();
  const requests: Array<string> = [];

  proc.write = (line) => {
    const { type, request, request_id } = JSON.parse(line);
    const push = (frame: object) => proc.child.stdout.push(`${JSON.stringify(frame)}\n`);

    if (type === "user") {
      push(queued);

      if (!waiting) {
        push(started);
      }

      setTimeout(() => stop.abort({ kind: "user" }), 30);
    } else if (type === "control_request") {
      requests.push(request.subtype);
      const response = request.subtype === "interrupt" ? {} : { cancelled: true };
      push({ type: "control_response", response: { subtype: "success", request_id, response } });

      if (request.subtype === "interrupt") {
        push({ ...empty, ...own, subtype: "error_during_execution", is_error: true });
      }
    }

    return true;
  };

  adapter.processes.set(registryKey(adapter.providerId, id), proc);

  const input = `${JSON.stringify({ type: "user", uuid: promptId, message: { role: "user", content: "go" } })}\n`;

  adapter.acquire = async () => ({ prep: fakePrep({ input, promptId }), proc });

  const kinds: Array<string> = [];

  for await (const chunk of adapter.stream({ ...userTurn(id, "go"), signal: stop.signal })) {
    kinds.push(chunk.type);
  }

  assert.equal(kinds.at(-1), "finish");

  assert.deepEqual(
    requests.filter((name) => name !== "initialize"),
    waiting ? ["cancel_async_message", "interrupt"] : ["interrupt"],
  );

  assert.equal(proc.stoppedPrompt === undefined, waiting, "taken back, it goes out next time");
}

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("own turn result ok");

process.exit(0); // a fake child never exits and would hold the run open
