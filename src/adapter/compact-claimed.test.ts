// A compaction sync does not write `/compact` into a process a turn has just taken: claimed by
// acquire(), its prompt not yet sent. Busy is already refused through cliMidTurn; the claim is the
// gap before busy.
import { strict as assert } from "node:assert";
import { PassThrough } from "node:stream";
import { ClaudeProcess } from "../process.js";
import { fakePluginContext, fakeSpec, fakeSubprocessHandle } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const a = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
  }),
  Config({}),
);

const stdin = new PassThrough();
let written = "";

stdin.on("data", (chunk) => {
  written += String(chunk);
});

const proc = new ClaudeProcess({
  args: [],
  cwd: "/tmp",
  spec: fakeSpec({ sessionId: "c0ffee00-0000-4000-8000-000000000001" }),
  spawner: () => ({ ...fakeSubprocessHandle(), stdin }),
});

proc.resuming = true;

proc.claimed = true;

proc.claimedAt = Date.now();

a.processes.set(registryKey("claude-code", "cc1"), proc);

const stop = new AbortController();
const compacting = a.compactOnCli("cc1", stop.signal);

await new Promise((resolve) => {
  setTimeout(resolve, 50);
});

stop.abort();

await Promise.race([
  compacting,
  new Promise((resolve) => {
    setTimeout(resolve, 500).unref();
  }),
]);

assert.equal(written.includes("/compact"), false, "nothing written into the claimed process");

assert.equal(proc.busy, false, "the compaction did not take it");

a.processes.delete(registryKey("claude-code", "cc1"));
