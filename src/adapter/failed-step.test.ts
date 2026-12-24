// A turn that fails after Claude wrote something: the step ends normally, so dsh keeps its text, and
// the failure comes once, at the turn's stop boundary. Frames as CLI 2.1.357 sent them, 2026-12-23.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUserMessage, LlmError } from "@deepseek-ai/dsh-llm";
import type { Message } from "@deepseek-ai/dsh-llm";
import { fakeClaudeProcess, fakePluginContext, fakePrep, userTurn } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { dshRetries } from "./failed-step.js";
import type { RetryRule } from "./failed-step.js";
import type { ClaudeEvent } from "../process.js";
import { registryKey } from "./types.js";

type Listener = (...args: Array<unknown>) => void;

const listeners = new Map<string, Listener>();

const normal = {
  mode: "normal" as const,
  retryableCodes: ["RATE_LIMIT", "SERVER"],
  maxDelayMs: 10_000,
};

/** The messages dsh would hand the turn's next step. */
const waiting: Array<Message> = [];

let rule: RetryRule & { maxDelayMs: number } = normal;

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on(event: string, cb: Listener) {
      listeners.set(event, cb);
    },
    sessions: { get: () => undefined },
    agents: {
      get: (id) => ({
        id,
        followup() {},
        inbox: { nextStep: waiting, replace: () => false, remove: () => false },
      }),
    },
    llm: { providerRetryPolicy: () => rule },
  }),
  Config({ resume: true }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-failed-step-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

/** A streamed text block, left open when `cut`. */
const text = (id: string, said: string, cut = false): Array<ClaudeEvent> => [
  { type: "stream_event", event: { type: "message_start", message: { id } } },
  {
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text" } },
  },
  {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: said } },
  },
  ...(cut
    ? []
    : [{ type: "stream_event" as const, event: { type: "content_block_stop", index: 0 } }]),
];

const sentence = "API Error: 529 Overloaded.";

/** The CLI's own message about the failure and the result that repeats it. */
const failure = (mark: object = {}): Array<ClaudeEvent> => [
  {
    type: "assistant",
    message: { id: "s", model: "<synthetic>", content: [{ type: "text", text: sentence }] },
    is_api_error_message: true,
  },
  { type: "result", is_error: true, api_error_status: 529, result: sentence, ...mark },
];

/** Runs one turn on `frames`; the process ends after them. Answers the text shown, the finish, and
 *  the failures the stop boundary then throws, asked twice. */
const turn = async (
  id: string,
  frames: ReadonlyArray<ClaudeEvent>,
  provider: typeof rule = normal,
  stale = 0,
) => {
  rule = provider;
  const left = [...frames];
  const proc = fakeClaudeProcess({ kill() {}, write: () => true });
  // A fake child never exits by itself, so the queue says when it did.
  proc.nextEvent = async () => left.shift() ?? null;
  proc.countStaleResults = () => stale;

  adapter.processes.set(registryKey(adapter.providerId, id), proc);
  const input = `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`;
  adapter.acquire = async () => ({ prep: fakePrep({ input }), proc });
  let shown = "";
  let finish = "";

  for await (const chunk of adapter.stream(userTurn(id, "go"))) {
    if (chunk.type === "text-delta") {
      shown += chunk.text;
    } else if (chunk.type === "finish") {
      finish = chunk.reason.kind;
    }
  }

  return { shown, finish, thrown: [boundary(id), boundary(id)] };
};

/** What the listener on dsh's stop boundary throws for a session, as the failure's code. */
const boundary = (id: string): string | undefined => {
  try {
    listeners.get("agent/turn-stopping")?.({ agent: { id }, turn: 1 });
  } catch (error) {
    assert.ok(error instanceof LlmError);

    return error.code;
  }

  return undefined;
};

assert.deepEqual(
  await turn("overloaded", [...text("m1", "FOUND"), ...failure()]),
  { shown: "FOUND", finish: "stop", thrown: ["PROVIDER_ERROR", undefined] },
  "the text stays, without the CLI's sentence, and the failure comes once after it",
);

assert.deepEqual(
  await turn("died", text("m1", "HALF A", true)),
  { shown: "HALF A", finish: "stop", thrown: ["PROVIDER_ERROR", undefined] },
  "a process that dies in the middle of a sentence keeps it too",
);

assert.deepEqual(
  await turn("bare", failure()),
  { shown: sentence, finish: "error", thrown: [undefined, undefined] },
  "with nothing from Claude the step fails as before",
);

assert.deepEqual(
  await turn("always", [...text("m1", "FOUND"), ...failure()], {
    ...normal,
    mode: "always" as const,
  }),
  { shown: "FOUND", finish: "error", thrown: [undefined, undefined] },
  "a failure dsh asks again for is left to dsh",
);

waiting.push(
  createUserMessage({ content: [{ type: "text", text: "steer" }], source: { kind: "user" } }),
);

assert.deepEqual(
  await turn("steered", [...text("m1", "FOUND"), ...failure()]),
  { shown: "FOUND", finish: "error", thrown: [undefined, undefined] },
  "a message waiting for the next step would skip the boundary",
);

waiting.pop();

assert.deepEqual(
  await turn("recovered", [...text("m1", "FOUND"), ...failure({ is_error: false })]),
  { shown: `FOUND${sentence}`, finish: "stop", thrown: [undefined, undefined] },
  "a turn that does not fail after all still shows the sentence",
);

// Under a usage limit the failure is the plugin's own line, so the CLI's sentence is shown as well: it
// alone names a spend cap or a link.
assert.equal(
  (
    await turn("limited", [
      ...text("m1", "FOUND"),
      {
        type: "rate_limit_event",
        rate_limit_info: { status: "rejected", resetsAt: Date.now() / 1000 + 3600 },
      },
      ...failure(),
    ])
  ).shown,
  `FOUND${sentence}`,
);

// Claude's own turn fails ahead of the prompt, which is then answered in the same step: the sentence
// stays with the turn it is about.
{
  const answered = [...text("m2", "REPLY"), ...failure({ is_error: false }).slice(-1)];

  const { shown } = await turn(
    "behind",
    [...text("m1", "OWN"), ...failure(), ...answered],
    normal,
    1,
  );

  assert.ok(shown.startsWith(`OWN${sentence}`) && shown.endsWith("REPLY"), shown);
}

// A refusal that names no reset is reported in the CLI's own words, so they are not drawn as well.
assert.equal(
  (
    await turn("no-reset", [
      ...text("m1", "FOUND"),
      { type: "rate_limit_event", rate_limit_info: { status: "rejected" } },
      ...failure(),
    ])
  ).shown,
  "FOUND",
);

const overloaded = [...text("m1", "FOUND"), ...failure()];

// The turn ended another way (a Stop) before the boundary: the next turn must not get the failure.
{
  const taken = listeners.get("agent/turn-stopping");
  listeners.delete("agent/turn-stopping");
  await turn("stopped", overloaded);
  listeners.get("session/event")?.({ id: "stopped" }, { type: "turn/end", data: {} });
  listeners.set("agent/turn-stopping", taken!);
  assert.equal(boundary("stopped"), undefined, "the turn's end forgets a failure nobody took");
}

const limit = (ms: number) => ({ message: "limit", code: "RATE_LIMIT", providerRetryAfterMs: ms });

assert.equal(dshRetries(limit(5000), normal), true, "a limit over in seconds is dsh's to retry");

assert.equal(dshRetries(limit(3_600_000), normal), false, "one that lasts an hour is not");

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("failed step keeps its text ok");
