// Two callers that reach acquire() for one session with no live process spawn one Claude between
// them: the second waits on the first's spawn and takes the process it registered. Before this, the
// await on the memory gate (a hints read even with the gate off) sat between the registry lookup and
// the registration, so a revive from /btw, a recap or a compaction sync spawned a second process
// over a turn's and left the first one running outside the registry.
import { strict as assert } from "node:assert";
import { asSessionId } from "../dsh.js";
import type { PluginContext } from "../dsh.js";
import { ClaudeProcess } from "../process.js";
import { fakePluginContext, fakePrep, fakeSpec, fakeSubprocessHandle } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";
import type { SessionOptions } from "./types.js";

/** A context with no sessions or agents, which is all acquire asks of it here. */
const bare = (): PluginContext =>
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
  });

/** A turn's options for session `id`; acquire reads only the session id here. */
const turn = (id: string): SessionOptions => ({
  provider: "claude-code",
  model: "m",
  messages: [],
  sessionId: asSessionId(id),
});

{
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let spawned = 0;
  let open = () => {};

  // The gate wait every local spawn makes, held open until both callers are inside it.
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  a.prepare = async () => fakePrep({ input: "{}" });
  a.admitSpawn = async () => gate;
  a.sendInitialize = async () => {};

  a.spawnerFor = () => () => {
    spawned++;

    return fakeSubprocessHandle();
  };

  const first = a.acquire(turn("s1"));
  const second = a.acquire(turn("s1"));

  // Let both callers run up to the gate before it opens.
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  open();

  const [one, two] = await Promise.all([first, second]);

  assert.equal(spawned, 1, "one Claude process for the session, not two");
  assert.equal(one.proc, two.proc, "the second caller takes the process the first registered");
  assert.equal(a.processes.get(registryKey("claude-code", "s1")), one.proc);
}

{
  // A spawn that fails in the gate lets the caller waiting on it spawn for itself. Each block uses
  // its own session id: the process registry is shared by every adapter instance.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let spawned = 0;
  let calls = 0;

  a.prepare = async () => fakePrep({ input: "{}" });
  a.admitSpawn = async () => {
    calls++;

    if (calls === 1) {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      throw new Error("gate gave up");
    }
  };

  a.sendInitialize = async () => {};

  a.spawnerFor = () => () => {
    spawned++;

    return fakeSubprocessHandle();
  };

  const first = a.acquire(turn("s3"));
  const second = a.acquire(turn("s3"));

  await assert.rejects(first, /gate gave up/);
  const got = await second;
  assert.equal(spawned, 1, "the waiting caller spawned once the first gave up");
  assert.equal(a.processes.get(registryKey("claude-code", "s3")), got.proc);
}

{
  // The gate switched off: the real admission still reads the hints file, and that read alone was
  // wide enough for two spawns.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let spawned = 0;

  a.prepare = async () => fakePrep({ input: "{}" });
  a.sendInitialize = async () => {};

  a.spawnerFor = () => () => {
    spawned++;

    return fakeSubprocessHandle();
  };

  const [one, two] = await Promise.all([a.acquire(turn("s2")), a.acquire(turn("s2"))]);

  assert.equal(spawned, 1, "gate off: one process");
  assert.equal(one.proc, two.proc);
}

{
  // A revive waiting in the memory gate ends on its caller's Stop (a compaction's), and one with no
  // Stop of its own still hands the gate a signal, so it gives up instead of holding the box-wide
  // queue for the whole wait.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  const seen: Array<AbortSignal | undefined> = [];

  a.prepare = async () => fakePrep({ input: "{}" });
  a.admitSpawn = async (_id, signal) => {
    seen.push(signal);

    // Held until the signal fires, as a gate with no room holds it.
    await new Promise<void>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  };

  a.lastTurnOptions.set("s4", turn("s4"));

  const stop = new AbortController();
  const revived = a.revive("s4", stop.signal);
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  stop.abort();

  const late = new Promise<"hung">((resolve) => {
    setTimeout(() => resolve("hung"), 500).unref();
  });

  assert.equal(await Promise.race([revived, late]), undefined, "the Stop ends the revive");
  assert.equal(seen[0], stop.signal, "the caller's signal reaches the gate");

  // No signal of its own: the gate still gets one (a timeout), not undefined.
  void a.revive("s4");

  for (let i = 0; i < 400 && seen.length < 2; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }

  assert.notEqual(seen[1], undefined, "a revive without a Stop still has a bounded wait");
}

{
  // A turn waiting on another caller's spawn ends on its own Stop rather than sitting out the gate.
  const a = new ClaudeCodeAdapter(bare(), Config({}));

  a.prepare = async () => fakePrep({ input: "{}" });
  // Never admits: the first caller stays in the gate for the rest of the test.
  a.admitSpawn = async () => new Promise<void>(() => {});

  void a.acquire(turn("s5"));
  const stop = new AbortController();
  const second = a.acquire({ ...turn("s5"), signal: stop.signal });
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  stop.abort();
  await assert.rejects(second, /aborted/, "the waiting caller is stopped");
}

{
  // A spawn inside a running turn that gives up in the gate leaves the turn's own status row for
  // the turn to clear; only a row the wait made is dropped.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  const row = { at: 1, frameAt: 1 };

  a.liveTurn.set("s6", row);
  a.memoryGate = Object.assign(Object.create(a.memoryGate), {
    admit: async () => {
      throw new Error("gate failed");
    },
  });
  await assert.rejects(a.admitSpawn("s6"), /gate failed/);
  assert.equal(a.liveTurn.get("s6"), row, "the turn's row stays");

  await assert.rejects(a.admitSpawn("s7"), /gate failed/);
  assert.equal(a.liveTurn.has("s7"), false, "no row is left where none was");
}

{
  // A revive that waited on a turn's spawn takes the turn's process but leaves the turn's claim on
  // it: the turn has not marked it busy yet, and the spawn cap skips only a claimed process.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let open = () => {};

  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  a.prepare = async () => fakePrep({ input: "{}" });
  a.admitSpawn = async () => gate;
  a.sendInitialize = async () => {};

  a.spawnerFor = () => () => fakeSubprocessHandle();

  const turnSide = a.acquire(turn("s8"));
  const revived = a.revive("s8");

  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  open();

  const [{ proc }, got] = await Promise.all([turnSide, revived]);

  assert.equal(got, proc, "the revive took the turn's process");
  assert.equal(proc?.claimed, true, "the turn's claim stands");
}

{
  // Two callers on a live process whose spec changed: one switches it (or replaces it when the
  // switch fails) and the other takes the result, so a failed switch still ends in one new process.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let spawned = 0;
  let retargets = 0;

  const old = new ClaudeProcess({
    args: [],
    cwd: "/tmp",
    spec: fakeSpec({ model: "old" }),
    spawner: () => fakeSubprocessHandle(),
  });

  old.key = "old-key";
  a.processes.set(registryKey("claude-code", "s9"), old);
  a.prepare = async () => fakePrep({ input: "{}" });
  a.sendInitialize = async () => {};

  a.admitSpawn = async () => {};

  a.retarget = async () => {
    retargets++;
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });

    return false;
  };

  a.spawnerFor = () => () => {
    spawned++;

    return fakeSubprocessHandle();
  };

  const [one, two] = await Promise.all([a.acquire(turn("s9")), a.acquire(turn("s9"))]);

  assert.equal(retargets, 1, "one switch attempt");
  assert.equal(spawned, 1, "one replacement process");
  assert.equal(one.proc, two.proc);
  a.processes.delete(registryKey("claude-code", "s9"));
}

{
  // A caller on another spec finds the process a first caller has just been handed (claimed, its
  // turn not yet marked busy): it is refused as busy, and the first caller's process lives on.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let model = "one";

  a.prepare = async () => fakePrep({ input: "{}", spec: fakeSpec({ model }) });
  a.sendInitialize = async () => {};

  a.admitSpawn = async () => {};

  a.retarget = async () => false;
  a.spawnerFor = () => () => fakeSubprocessHandle();

  const first = await a.acquire(turn("s10"));
  let killed = 0;

  if (first.proc) {
    first.proc.kill = () => {
      killed++;
    };
  }

  model = "two";
  await assert.rejects(a.acquire(turn("s10")), /already running|PROVIDER_BUSY/);
  assert.equal(killed, 0, "the first caller's process is not killed under it");
  assert.equal(a.processes.get(registryKey("claude-code", "s10")), first.proc);
  a.processes.delete(registryKey("claude-code", "s10"));
}

{
  // A revive on another spec that waited on a turn's spawn takes the turn's process as it is
  // rather than bailing or replacing it.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let model = "one";
  let open = () => {};

  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  a.prepare = async () => fakePrep({ input: "{}", spec: fakeSpec({ model }) });
  a.sendInitialize = async () => {};

  a.admitSpawn = async () => gate;
  a.retarget = async () => false;
  a.spawnerFor = () => () => fakeSubprocessHandle();

  const turnSide = a.acquire(turn("s11"));

  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  model = "two";
  const revived = a.revive("s11");
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  open();

  const [{ proc }, got] = await Promise.all([turnSide, revived]);

  assert.equal(got, proc, "the revive answers with the turn's process");
  assert.equal(proc?.alive, true);
  a.processes.delete(registryKey("claude-code", "s11"));
}

{
  // The same, when the turn has already marked its process busy by the time the revive looks:
  // the side question still gets the live process, as revive's early return gives a busy one.
  const a = new ClaudeCodeAdapter(bare(), Config({}));
  let model = "one";
  let open = () => {};

  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  a.prepare = async () => fakePrep({ input: "{}", spec: fakeSpec({ model }) });
  a.sendInitialize = async () => {};

  a.admitSpawn = async () => gate;
  a.retarget = async () => false;
  a.spawnerFor = () => () => fakeSubprocessHandle();

  /** The turn's acquire, marking its process busy the moment it has it, as the turn loop does. */
  const takeAndRun = async () => {
    const r = await a.acquire(turn("s12"));
    assert.ok(r.proc, "the turn got a process");
    r.proc.busy = true;

    return r;
  };

  const turnSide = takeAndRun();

  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  model = "two";
  const revived = a.revive("s12");
  await new Promise((resolve) => {
    setTimeout(resolve, 10);
  });
  open();

  const [{ proc }, got] = await Promise.all([turnSide, revived]);

  assert.equal(proc?.busy, true, "the turn's process is busy");
  assert.equal(got, proc, "a busy live process still answers the revive");
  a.processes.delete(registryKey("claude-code", "s12"));
}

process.exit(0); // the fake never answers `list_models`, whose 10 s timer would hold the run open
