// Whether a turn's model needs a router is looked up when the turn has failed, not before its
// prompt goes out: the lookup reads the settings files, and only a refusal's wording uses it.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Route } from "../adapter/routing.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => stepSession() },
    agents: { get: () => undefined },
  }),
  Config({ resume: true, customModels: [{ model: "local-llm", label: "Local LLM" }] }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-router-hint-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

let asked = 0;
let route: () => Promise<Route> = async () => ({ state: "direct" });

adapter.route = () => {
  asked++;

  return route();
};

/** What the CLI writes just before the result of a turn that failed (seen on 2.1.358). */
const failureText = {
  type: "assistant",
  is_api_error_message: true,
  message: { role: "assistant", content: [{ type: "text", text: "There's an issue." }] },
};

/** Runs one turn on `local-llm` that Claude answers with `result`, on `proc` and stoppable by
 *  `signal`; what dsh is handed, as JSON. */
const turn = async (
  id: string,
  result: { is_error: boolean } & Record<string, unknown>,
  proc = fakeClaudeProcess({ kill() {} }),
  signal?: AbortSignal,
): Promise<string> => {
  proc.write = (line) => {
    if (line.includes('"type":"user"')) {
      assert.equal(asked, 0, "the prompt goes out before anything is looked up");
      const frames = [...(result.is_error ? [failureText] : []), { type: "result", ...result }];
      proc.child.stdout.push(frames.map((f) => `${JSON.stringify(f)}\n`).join(""));
    }

    return true;
  };

  const input = `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`;
  const prep = fakePrep({ input, spec: { ...proc.spec, model: "local-llm" } });
  adapter.acquire = async () => ({ prep, proc });
  asked = 0;
  const chunks: Array<object> = [];

  for await (const chunk of adapter.stream(userTurn(id, "go", { model: "local-llm", signal }))) {
    chunks.push(chunk);
  }

  return JSON.stringify(chunks);
};

const refusal = {
  subtype: "success",
  is_error: true,
  api_error_status: 404,
  result: "There's an issue with the selected model (local-llm).",
};

await turn("works", { subtype: "success", is_error: false, result: "hi" });

assert.equal(asked, 0, "a turn that works looks nothing up");

assert.match(await turn("refused", refusal), /Local LLM only answers/);

route = async () => {
  throw new Error("route read failed");
};

assert.match(
  await turn("unknown", refusal),
  /issue with the selected model/,
  "a lookup that fails leaves the refusal in the CLI's own words",
);

// A Stop pressed while the lookup runs, with the turn's result already sent: the CLI is idle and
// answers the interrupt with nothing. Waiting for an answer swallowed the next background reply.
const stop = new AbortController();
const stopped = fakeClaudeProcess({ kill() {} });

route = async () => {
  stop.abort();

  return { state: "direct" };
};

await turn("stopped", refusal, stopped, stop.signal);

assert.ok(stop.signal.aborted, "the Stop fell inside the lookup");

assert.equal(stopped.interruptOwed, false, "no answer is owed by a CLI that had finished");

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("router-hint: ok");

process.exit(0); // the fakes hold timers that would keep the run open
