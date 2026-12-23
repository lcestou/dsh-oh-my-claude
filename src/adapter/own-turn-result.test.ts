// Resumed after it was killed with a background command running, Claude Code first runs a turn of
// its own for the leftover task and ends it with a result, then answers the prompt (frames as CLI
// 2.1.357 sent them, 2026-12-23). That result does not end dsh's turn, unless Claude took the
// prompt into its own turn and answered it there.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeClaudeProcess, fakePluginContext, fakePrep, userTurn } from "../test-context.js";
import { MessageId } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { textOf } from "./prompt.js";
import { stopSettled } from "./stop-settle.js";
import { afterLastAssistant, dropSent, WAKE_TEXT, wakeOnlyTurn } from "./turn.js";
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

/** Stops a turn 30 ms after its prompt was written and sends a second one at once. `before` is what
 *  Claude Code printed until then; `drops` whether it gives the prompt up when asked, whose reply
 *  says `cancelled: false` as 2.1.357 does; `ends` whether a turn of its own ends on the interrupt.
 *  Answers what was asked of it, how the step ended, and the texts the second prompt carries. */
const stopped = async (
  id: string,
  { before, drops, ends }: { before: ReadonlyArray<object>; drops: boolean; ends: boolean },
) => {
  const proc = fakeClaudeProcess({ kill() {} });
  const stop = new AbortController();
  const requests: Array<string> = [];

  /** On a later tick, as from a real child: nothing arrives while the Stop is still being written. */
  const push = (frame: object) =>
    setImmediate(() => proc.child.stdout.push(`${JSON.stringify(frame)}\n`));

  proc.write = (line) => {
    const { type, request, request_id } = JSON.parse(line);

    if (type === "user") {
      before.forEach(push);
      setTimeout(() => stop.abort({ kind: "user" }), 30);
    } else if (type === "control_request") {
      requests.push(request.subtype);
      const response = request.subtype === "interrupt" ? {} : { cancelled: false };
      push({ type: "control_response", response: { subtype: "success", request_id, response } });

      if (request.subtype === "cancel_async_message" && drops) {
        push(queued);
        push(life("cancelled"));
      } else if (request.subtype === "interrupt" && ends) {
        push({ ...empty, ...own, subtype: "error_during_execution", is_error: true });
      }
    }

    return true;
  };

  adapter.processes.set(registryKey(adapter.providerId, id), proc);

  const input = `${JSON.stringify({ type: "user", uuid: promptId, message: { role: "user", content: "go" } })}\n`;

  adapter.acquire = async () => ({ prep: fakePrep({ input, promptId }), proc });

  const first = { ...userTurn(id, "first"), signal: stop.signal };
  let shown = "";
  let finish = "";

  for await (const chunk of adapter.stream(first)) {
    if (chunk.type === "text-delta") {
      shown += chunk.text;
    } else if (chunk.type === "finish") {
      finish = chunk.reason.kind;
    }
  }

  const since = Date.now();
  await stopSettled(proc, undefined);

  const spoke = {
    id: MessageId("a1"),
    role: "assistant" as const,
    content: [{ type: "text" as const, text: shown }],
    source: { kind: "model" as const, provider: "claude-code", model: "m" },
  };

  const next = {
    id: MessageId("u2"),
    role: "user" as const,
    content: [{ type: "text" as const, text: "second" }],
    source: { kind: "user" as const },
  };

  const wakeNotice = {
    id: MessageId("w1"),
    role: "user" as const,
    content: [{ type: "text" as const, text: WAKE_TEXT }],
    source: {
      kind: "plugin:dsh-oh-my-claude" as const,
      form: "notice" as const,
      summary: WAKE_TEXT,
    },
  };

  const history = [...(first.messages ?? []), ...(shown ? [spoke] : [])];
  const again = { ...first, sessionId: asSessionId(id) };

  // A turn dsh opens only to show what Claude wrote on its own must not start the stopped work.
  const wake = adapter.continuationFor({ ...again, messages: [...history, wakeNotice] });

  assert.ok(wakeOnlyTurn(wake.options.messages, { sent: proc.sent }), `${id}: woken`);

  const { options } = adapter.continuationFor({ ...again, messages: [...history, next] });

  return {
    asked: requests.filter((name) => name !== "initialize"),
    finish,
    // Well under the five seconds a prompt waits for a result that is still owed.
    prompt: Date.now() - since < 2000,
    carries: dropSent(afterLastAssistant(options.messages), proc.sent).map((m) =>
      textOf(m.content),
    ),
  };
};

const cancelled = { asked: ["cancel_async_message", "interrupt"], finish: "aborted", prompt: true };

const both = { ...cancelled, carries: ["first", "second"] };

assert.deepEqual(
  await stopped("stop-waiting", { before: [queued, notice], drops: true, ends: true }),
  both,
  "taken back from behind Claude's own turn, it goes out with the next one",
);

const talking = reply("m1", "Task stopped.", own).slice(0, 3);

assert.deepEqual(
  await stopped("stop-talking", { before: [queued, ...talking], drops: true, ends: true }),
  both,
  "also when Claude's own turn had already said something",
);

assert.deepEqual(
  await stopped("stop-early", { before: [], drops: true, ends: false }),
  both,
  "stopped before Claude Code read it: no result follows, and nothing waits for one",
);

assert.deepEqual(
  await stopped("stop-running", { before: [queued, started], drops: false, ends: true }),
  { asked: ["interrupt"], finish: "aborted", prompt: true, carries: ["second"] },
  "a prompt Claude had begun is Claude's already",
);

assert.equal(
  new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({})).takenBack,
  adapter.takenBack,
  "a reload of the plugin keeps what a Stop took back",
);

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("own turn result ok");

process.exit(0); // a fake child never exits and would hold the run open
