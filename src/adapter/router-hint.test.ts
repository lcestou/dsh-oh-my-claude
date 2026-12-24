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

/** Runs one turn on `local-llm` that Claude answers with `result`; what dsh is handed, as JSON. */
const turn = async (id: string, result: object): Promise<string> => {
  const proc = fakeClaudeProcess({ kill() {} });

  proc.write = (line) => {
    if (line.includes('"type":"user"')) {
      assert.equal(asked, 0, "the prompt goes out before anything is looked up");
      proc.child.stdout.push(`${JSON.stringify({ type: "result", ...result })}\n`);
    }

    return true;
  };

  const input = `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`;
  const prep = fakePrep({ input, spec: { ...proc.spec, model: "local-llm" } });
  adapter.acquire = async () => ({ prep, proc });
  asked = 0;
  const chunks: Array<object> = [];

  for await (const chunk of adapter.stream(userTurn(id, "go", { model: "local-llm" }))) {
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

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("router-hint: ok");

process.exit(0); // the fakes hold timers that would keep the run open
