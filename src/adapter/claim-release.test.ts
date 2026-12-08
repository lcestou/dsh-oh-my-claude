// A turn that fails after acquire() claimed its process, before the turn marks it busy, hands the
// claim back: the spawn cap and the idle reaper skip a claimed process, so a claim left behind kept
// that process alive until the session's next turn.
import { strict as assert } from "node:assert";
import { fakePluginContext, fakePrep, fakeSubprocessHandle, userTurn } from "../test-context.js";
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

a.prepare = async () => fakePrep({ input: "{}" });

a.sendInitialize = async () => {};

a.spawnerFor = () => () => fakeSubprocessHandle();

// One of the turn's early reads fails: the route check behind `routerOnly`.
a.route = async () => {
  throw new Error("route read failed");
};

await assert.rejects(async () => {
  const chunks = a.stream(userTurn("cr1", "hi", { model: "m" }));

  // Nothing arrives before the failure; the first step is where it throws.
  await chunks.next();
}, /route read failed/);

const proc = a.processes.get(registryKey("claude-code", "cr1"));

assert.ok(proc, "the turn spawned a process before it failed");

assert.equal(proc.claimed, false, "the failed turn handed its claim back");

a.processes.delete(registryKey("claude-code", "cr1"));
