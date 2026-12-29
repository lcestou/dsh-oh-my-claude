// A headless dsh disposes its plugins after the answer, sets the exit code and lets Node end by
// itself. An idle Claude kept for the next turn held that process open until the idle reaper came,
// 30 minutes later. A disposed scope lets go of its processes without ending them, since a hot
// reload disposes it too and the next instance adopts them.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { ClaudeProcess, lazyHandle } from "../process.js";
import type { SubprocessHandle } from "../process.js";
import {
  fakePluginContext,
  fakePrep,
  fakeSession,
  fakeSpec,
  fakeSubprocessHandle,
  userTurn,
} from "../test-context.js";
import { asSessionId } from "../dsh.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

/** A handle that records every `holdOpen` it gets, in order. */
const recording = () => {
  const calls: Array<boolean> = [];

  const handle: SubprocessHandle = {
    ...fakeSubprocessHandle(),
    holdOpen: (on) => void calls.push(on),
  };

  return { calls, handle };
};

/** A plugin context whose effects run at once; `dispose()` unwinds them as cordis does. */
const scoped = () => {
  const disposers: Array<() => void> = [];
  const fiber: { uid: number | null } = { uid: 1 };

  const ctx = fakePluginContext({
    on() {},
    fiber,
    sessions: { get: () => undefined },
    agents: { get: () => undefined, list: () => [] },
    effect: (fn) => {
      const dispose = fn();

      if (dispose) {
        disposers.push(dispose);
      }
    },
  });

  return {
    ctx,
    dispose: () => {
      fiber.uid = null;

      for (const d of disposers.splice(0)) {
        d();
      }
    },
  };
};

const processOver = (handle: SubprocessHandle) =>
  new ClaudeProcess({ args: [], cwd: "/tmp", spec: fakeSpec(), spawner: () => handle });

// The scope's end lets go of this instance's processes, ends none, and leaves another mount's alone.
{
  const first = scoped();
  const adapter = new ClaudeCodeAdapter(first.ctx, Config({}));
  const own = recording();
  const other = recording();
  let ended = 0;
  own.handle.terminate = () => {
    ended++;
  };

  const ownKey = registryKey(adapter.providerId, "s1");
  adapter.processes.set(ownKey, processOver(own.handle));
  adapter.processes.set("another-mount:s2", processOver(other.handle));

  first.dispose();
  assert.deepEqual(own.calls, [false], "a disposed scope lets go of its process");
  assert.deepEqual(other.calls, [], "another mount's process is not touched");
  assert.equal(ended, 0, "and the process lives on for the next instance");

  const next = new ClaudeCodeAdapter(scoped().ctx, Config({}));
  assert.deepEqual(own.calls, [false, true], "the instance a reload mounts holds it again");
  next.processes.delete(ownKey);
  next.processes.delete("another-mount:s2");
}

// After a code update the registry holds processes of the version before, without the method.
{
  const first = scoped();
  const adapter = new ClaudeCodeAdapter(first.ctx, Config({}));
  const own = recording();
  const olderKey = registryKey(adapter.providerId, "older");
  const ownKey = registryKey(adapter.providerId, "s1");
  const older = processOver(fakeSubprocessHandle());
  Object.defineProperty(older, "holdOpen", { value: undefined });
  adapter.processes.set(olderKey, older);
  adapter.processes.set(ownKey, processOver(own.handle));

  first.dispose();
  const next = new ClaudeCodeAdapter(scoped().ctx, Config({}));
  assert.deepEqual(own.calls, [false, true], "an older process does not stop the others");
  next.processes.delete(olderKey);
  next.processes.delete(ownKey);
}

// A turn that outlived its scope spawns a Claude nothing would let go of later.
for (const over of [false, true]) {
  const scope = scoped();
  const adapter = new ClaudeCodeAdapter(scope.ctx, Config({}));
  const own = recording();
  const id = `late-${over}`;
  adapter.prepare = async () => fakePrep({ input: "{}" });
  adapter.admitSpawn = async () => {};

  adapter.sendInitialize = async () => {};

  adapter.spawnerFor = () => () => own.handle;

  if (over) {
    scope.dispose();
  }

  await adapter.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId(id),
  });
  assert.deepEqual(own.calls, over ? [false] : [], "let go at once only when the scope is over");
  adapter.processes.delete(registryKey(adapter.providerId, id));
}

// An adoption pass still running when the scope ends adopts the keeper, lets go of it, and hands it
// to a turn that waited on the pass, which must not start a second Claude.
for (const over of [false, true]) {
  const scope = scoped();
  const adapter = new ClaudeCodeAdapter(scope.ctx, Config({}));
  const sessionId = `kept-${over}`;
  const spec = fakeSpec({ sessionId });
  adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-adopt-"));
  adapter.sendInitialize = async () => {};

  adapter.wake = async () => true;
  const dir = join(adapter.stateDir, "keepers", "1111111111111111-a");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "keeper.json"),
    // The test's own pid stands in for the keeper and its Claude, so both read as alive.
    JSON.stringify({
      pid: process.pid,
      claudePid: process.pid,
      sessionId,
      startedAt: Date.now(),
      exit: null,
    }),
  );
  writeFileSync(
    join(dir, "spec.json"),
    JSON.stringify({
      command: "claude",
      args: [],
      cwd: "/tmp",
      env: {},
      sessionId,
      procSpec: spec,
    }),
  );

  const held: Array<boolean> = [];
  const { holdOpen } = ClaudeProcess.prototype;

  ClaudeProcess.prototype.holdOpen = function (this: ClaudeProcess, on) {
    held.push(on);
    holdOpen.call(this, on);
  };

  let spawned = 0;
  adapter.prepare = async () => fakePrep({ input: "{}", spec });
  adapter.admitSpawn = async () => {};

  adapter.spawnerFor = () => () => {
    spawned++;

    return fakeSubprocessHandle();
  };

  const pass = adapter.adoptKeepers();

  const waiting = adapter.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId(sessionId),
  });

  if (over) {
    scope.dispose();
  }

  await pass;
  const { proc } = await waiting;
  ClaudeProcess.prototype.holdOpen = holdOpen;
  const key = registryKey(adapter.providerId, sessionId);
  assert.equal(spawned, 0, "the waiting turn starts no second Claude");
  assert.equal(adapter.processes.get(key), proc, "it gets the adopted one");
  assert.deepEqual(held, over ? [false] : [], "let go of only when the scope is over");
  adapter.processes.delete(key);
  rmSync(adapter.stateDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

// A handle still waiting for its keeper passes on the last word once the keeper is there.
{
  const real = recording();
  let arrive: (h: SubprocessHandle) => void = () => {};

  const lazy = lazyHandle(
    new Promise((resolve) => {
      arrive = resolve;
    }),
  );

  lazy.holdOpen?.(false);
  arrive(real.handle);
  await sleep(0);
  assert.deepEqual(real.calls, [false], "let go before the keeper answered");
  lazy.holdOpen?.(true);
  assert.deepEqual(real.calls, [false, true], "and passed straight through afterwards");
}

// A headless dsh answers one task and never restarts: its Claude is a child that ends with it, not a
// keeper each run would leave behind.
for (const headless of [false, true]) {
  const services: { headlessStartup?: object } = headless ? { headlessStartup: {} } : {};

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      agents: { get: () => undefined },
      sessions: { get: () => fakeSession({ header: { cwd: tmpdir() } }) },
      services,
    }),
    Config({}),
  );

  const { spec } = await adapter.prepare(userTurn("s1", "hi", { model: "sonnet" }));
  const kept = process.platform === "win32" ? "node" : undefined;
  assert.equal(spec.child, headless ? "node" : kept, `headless ${headless}`);

  // The service goes first when a headless dsh shuts down.
  delete services.headlessStartup;
  const late = await adapter.prepare(userTurn("s1", "hi", { model: "sonnet" }));
  assert.equal(late.spec.child, spec.child, "a turn still preparing then starts no keeper");
}

/** Whether a process running `script` with `mode` ends by itself within `ms` of saying it is ready. */
const endsItself = async (script: string, mode: string, ms: number) => {
  const parent = spawn(process.execPath, [script, mode], {
    stdio: ["ignore", "pipe", "inherit"],
  });

  const exited = once(parent, "exit");
  await once(parent.stdout, "data");
  const ended = await Promise.race([exited.then(() => true), sleep(ms, false)]);

  if (!ended) {
    parent.kill();
    await exited;
  }

  return ended;
};

/** The import specifier of a source file, for a script written to a temporary folder. */
const sourceUrl = (...path: Array<string>) =>
  JSON.stringify(pathToFileURL(join(import.meta.dirname, "..", ...path)).href);

// The waits that follow an adoption or a reload go on for a minute or more. None may keep a headless
// dsh open after its answer.
{
  const dir = mkdtempSync(join(tmpdir(), "omc-waits-"));
  const script = join(dir, "waits.ts");
  writeFileSync(
    script,
    `import { ClaudeCodeAdapter } from ${sourceUrl("adapter", "class.ts")};
import { Config } from ${sourceUrl("adapter", "config.ts")};
import { fakeClaudeProcess, fakePluginContext } from ${sourceUrl("test-context.ts")};
const ctx = fakePluginContext({ on() {}, sessions: { get: () => undefined }, agents: { get: () => undefined } });
const adapter = new ClaudeCodeAdapter(ctx, Config({}));
adapter.mcp = { base: "http://127.0.0.1:1", key: "k", via: "loopback", toolsFor: () => undefined, openCalls: () => 0 };
const proc = fakeClaudeProcess({ alive: true, busy: false, hasTurnOutput: () => false });
const HOUR = 3_600_000;
const waits = {
  reconnect: () => adapter.reconnectBridge(proc, "s1", HOUR),
  drain: () => adapter.drainAdopted(proc, "s1", HOUR),
  reload: () => adapter.resumeAfterReload("s1", HOUR),
  control: () => new Promise((done) => setTimeout(done, HOUR)),
};
void waits[process.argv[2]]();
console.log("ready");
`,
  );

  const ended = await Promise.all([
    endsItself(script, "reconnect", 10_000),
    endsItself(script, "drain", 10_000),
    endsItself(script, "reload", 10_000),
    endsItself(script, "control", 2000),
  ]);

  assert.deepEqual(ended, [true, true, true, false], "reconnect, drain, reload, and a held timer");
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

// A real child: the process that let go of it ends by itself, and one that did not stays.
{
  const dir = mkdtempSync(join(tmpdir(), "omc-exit-"));
  const script = join(dir, "parent.ts");
  // The child ends at the end of its stdin, as Claude Code does, so nothing outlives the test.
  const child = `process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`;
  writeFileSync(
    script,
    `import { nodeSpawner } from ${sourceUrl("process.ts")};
const h = nodeSpawner(process.execPath, ["-e", ${JSON.stringify(child)}], ${JSON.stringify(dir)});
h.stdout.on("data", () => {});
h.stderr.on("data", () => {});
if (process.argv[2] === "let-go") h.holdOpen?.(false);
console.log("ready");
`,
  );

  const [letGo, held] = await Promise.all([
    endsItself(script, "let-go", 10_000),
    endsItself(script, "hold", 2000),
  ]);

  assert.equal(held, false, "a child it still holds keeps the process open");
  assert.equal(letGo, true, "one it let go of does not");
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

process.exit(0);
