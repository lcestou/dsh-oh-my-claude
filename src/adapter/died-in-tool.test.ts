// Claude dies while dsh runs a tool for it. The turn blamed the person ("no user message"), and the
// next Claude never heard what the tool answered, so it could run a finished command again.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import { MessageId, ToolCallId } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import { fakeClaudeProcess, fakePluginContext, fakeSession, userTurn } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const session = fakeSession({ id: asSessionId("s") });

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({ agents: { get: () => undefined }, sessions: { get: () => session } }),
  Config({}),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-died-"));

let spawned = 0;

adapter.acquire = async () => {
  spawned++;
  throw new Error("no Claude in this test");
};

const key = registryKey(adapter.providerId, "s");

const proc = fakeClaudeProcess({ stderr: "Killed", kill() {} });

proc.relays.set("call-1", {
  type: "dsh_relay",
  id: "call-1",
  name: "bash",
  args: {},
  resolve() {},
  reject() {},
});

adapter.processes.set(key, proc);

proc.closed(137, (p) => adapter.processExited("s", key, p));

const asked = userTurn("s", "release it");

const answered: GenerateOptions = {
  ...asked,
  messages: [
    ...asked.messages,
    {
      id: MessageId("a1"),
      role: "assistant",
      content: [{ type: "tool-call", id: ToolCallId("call-1"), name: "bash", arguments: "{}" }],
      source: { kind: "model", provider: "claude-code", model: "m" },
    },
    {
      id: MessageId("t1"),
      role: "tool",
      toolCallId: ToolCallId("call-1"),
      content: [{ type: "text", text: "released 1.2.3" }],
      source: { kind: "tool", callId: ToolCallId("call-1") },
    },
  ],
};

/** The failure text of a step, if it failed. */
const failureOf = async (options: GenerateOptions) => {
  for await (const chunk of adapter.stream(options)) {
    if (chunk.type === "finish" && chunk.reason.kind === "error") {
      return chunk.reason.failure.message;
    }
  }

  return undefined;
};

// Held until the person writes again, which can be days: its answers' ids and the reason, not the
// Claude itself with its last prompt and every line it wrote.
assert.deepEqual(adapter.unheard.get("s"), {
  calls: new Set(["call-1"]),
  failure: { message: "claude exited 137: Killed", code: "PROVIDER_ERROR" },
});

assert.match((await failureOf(answered)) ?? "", /claude exited 137: Killed/);

assert.equal(spawned, 0, "no new Claude by itself");

// The next prompt goes with what the tool answered, once.
const next: GenerateOptions = {
  ...answered,
  messages: [...answered.messages, ...userTurn("s", "go on").messages],
};

const prompt = String((await adapter.prepare(next)).input);

assert.match(prompt, /released 1\.2\.3/);

assert.match(prompt, /go on/);

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("died in a tool ok");
