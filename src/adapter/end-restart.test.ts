// "End" on a Claude whose box cannot be reached, then a dsh restart. The kill waiting for the network
// lived only in the old dsh, so the next one took the process back as if nobody had ended it.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { EXIT, READY } from "../hold.js";
import type { HoldRecord, RunOnBox } from "../hold.js";
import { loadHolds, saveHold } from "../state.js";
import { fakePluginContext, fakeSpec, fakeSubprocessHandle } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const stateDir = mkdtempSync(join(tmpdir(), "omc-end-restart-"));

/** One dsh with a box whose ssh is `run`. */
const boot = (run: RunOnBox) => {
  const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({ sshHost: "box" }));
  adapter.stateDir = stateDir;
  adapter.runnerFor = () => run;

  return adapter;
};

const record = (name: string): HoldRecord => ({
  sessionId: "s",
  host: "box",
  name,
  command: "claude",
  args: [],
  cwd: "/",
  procSpec: fakeSpec(),
  offset: 0,
  ahead: [],
  unsent: [],
  prompted: false,
  startedAt: 1,
});

/** Waits until holds.json holds these keys, for a write still in its queue. By the clock, not by
 *  rounds: on a busy disk 2,000 reads went by before one queued write had landed. */
const holds = async (...keys: Array<string>) => {
  for (const end = Date.now() + 20_000; Date.now() < end; ) {
    if (Object.keys(await loadHolds(stateDir)).join(",") === keys.join(",")) {
      break;
    }

    await tick();
  }

  assert.deepEqual(Object.keys(await loadHolds(stateDir)), keys);
};

const down: RunOnBox = () => fakeSubprocessHandle();

const first = boot(down);

const old = record("old");

await saveHold(stateDir, "s", old);

first.attachHold(down, old).terminate();

await holds("old");

// The session's next prompt starts another Claude before the first is gone.
await saveHold(stateDir, "s", record("new"));

await holds("old", "s");

const kills: Array<string> = [];

const attached = new Map<string, PassThrough>();

/** The network is back: each hold attaches, and a kill reaches the box. */
const up: RunOnBox = (script) => {
  const name = /hold\/'(\w+)'/.exec(script)?.[1] ?? "";
  const stdout = new PassThrough();

  if (script.includes("kill -s TERM")) {
    kills.push(name);
  } else if (script.includes("tail -c")) {
    attached.set(name, stdout);
    stdout.write(`${READY}\n`);
  }

  return { ...fakeSubprocessHandle(), stdout };
};

const second = boot(up);

await second.adoptHolds();

assert.deepEqual(kills, ["old"], "the next dsh ends what was asked to end, and only that");

assert.deepEqual(
  [...second.processes.values()].map((proc) => proc.alive),
  [true],
  "the session has its new Claude",
);

attached.get("old")?.write(`${EXIT}143\n`);

await holds("s");

rmSync(stateDir, { recursive: true, force: true });

console.log("end restart ok");

process.exit(0); // the fake attaches never end
