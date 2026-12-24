// A process whose spawn fails hands its claim back: the spawn cap and the idle reaper skip a claimed
// process, so a claim left behind kept that process alive until the session's next turn.
import { strict as assert } from "node:assert";
import { asSessionId } from "../dsh.js";
import { ClaudeProcess } from "../process.js";
import {
  fakePluginContext,
  fakePrep,
  fakeSpec,
  fakeSubprocessHandle,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

{
  // A turn whose read of dsh's log format fails, after it claimed its process and before it marked it
  // busy, hands the claim back. The read is made once per run, so it has to fail before any adapter
  // is made: here it cannot tell which dsh runs the plugin.
  const entry = process.argv[1];

  Object.defineProperty(process.argv, 1, {
    configurable: true,
    get() {
      throw new Error("no entry to look from");
    },
  });

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined },
    }),
    Config({}),
  );

  Object.defineProperty(process.argv, 1, { configurable: true, value: entry, writable: true });

  a.prepare = async () => fakePrep({ input: "{}" });
  a.admitSpawn = async () => {};

  a.spawnerFor = () => () => fakeSubprocessHandle();
  a.sendInitialize = async () => {};

  await assert.rejects(async () => {
    // Nothing arrives before the failure; the first step is where it throws.
    await a.stream(userTurn("cr1", "hi", { model: "m" })).next();
  }, /no entry to look from/);

  const proc = a.processes.get(registryKey("claude-code", "cr1"));

  assert.ok(proc, "the turn started a process before it failed");
  assert.equal(proc.claimed, false, "the failed turn handed its claim back");
  a.processes.delete(registryKey("claude-code", "cr1"));
}

{
  // A spawn whose setup throws (the initialize write) hands back the claim it made on the process
  // it registered, so the reaper and the cap can still end that process.
  const b = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined },
    }),
    Config({}),
  );

  b.prepare = async () => fakePrep({ input: "{}" });
  b.admitSpawn = async () => {};

  b.spawnerFor = () => () => fakeSubprocessHandle();
  b.sendInitialize = async () => {
    throw new Error("initialize failed");
  };

  await assert.rejects(
    b.acquire({ provider: "claude-code", model: "m", messages: [], sessionId: asSessionId("cr2") }),
    /initialize failed/,
  );

  assert.equal(
    b.processes.get(registryKey("claude-code", "cr2")),
    undefined,
    "a process whose initialize failed is not left in the registry for the next turn to reuse",
  );
}

{
  // A revive that finds the process already live counts as use, like acquire(): an aside asked of
  // a finished subagent's idle process is not reaped under it on the next sweep.
  const c = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined },
    }),
    Config({}),
  );

  const live = new ClaudeProcess({
    args: [],
    cwd: "/tmp",
    spec: fakeSpec(),
    spawner: () => fakeSubprocessHandle(),
  });

  live.lastUsed = Date.now() - 3_600_000;
  c.processes.set(registryKey("claude-code", "cr3"), live);

  const got = await c.revive("cr3");

  assert.equal(got, live);
  assert.ok(Date.now() - live.lastUsed < 1000, "the revive refreshed lastUsed");
  c.processes.delete(registryKey("claude-code", "cr3"));
}

process.exit(0); // the fake never answers `list_models`, whose 10 s timer would hold the run open
