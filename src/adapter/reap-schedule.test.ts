// The idle reaper spares a process that holds a session cron job or a `/loop` wake (both live only
// in that CLI process, and ending it loses them) and a process a turn has claimed but not yet
// marked busy, as the spawn cap already does.
import { strict as assert } from "node:assert";
import { PassThrough } from "node:stream";
import { ClaudeProcess } from "../process.js";
import { asSessionId } from "../dsh.js";
import { fakePluginContext, fakePrep, fakeSpec, fakeSubprocessHandle } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
  }),
  Config({ processIdleMs: 10_000 }),
);

/** A process idle for 20 s whose stdout the test writes to; `killed()` counts its kills. */
const idle = () => {
  const stdout = new PassThrough();
  const handle = { ...fakeSubprocessHandle(), stdout };
  let killed = 0;

  const proc = new ClaudeProcess({
    args: [],
    cwd: "/tmp",
    spec: fakeSpec(),
    spawner: () => handle,
  });

  proc.kill = () => {
    killed++;
  };

  proc.lastUsed = Date.now() - 20_000;

  /** Write one line as the CLI would, and let readline deliver it. */
  const say = async (line: string) => {
    stdout.write(`${line}\n`);
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  };

  return { proc, say, killed: () => killed };
};

const tool = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });

const plain = idle();
const cron = idle();
const wake = idle();
const claimed = idle();

await cron.say(tool("c1", "CronCreate", { cron: "7 * * * *", prompt: "check" }));

// The create's result names the job, as Claude Code's always does; the delete below names it too.
await cron.say(
  JSON.stringify({
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "c1",
          content:
            "Scheduled recurring job job (Every hour at :07). Session-only (not written to disk, dies when Claude exits).",
        },
      ],
    },
  }),
);

await wake.say(tool("w1", "ScheduleWakeup", { delaySeconds: 1800, prompt: "go" }));

claimed.proc.claimed = true;

// A turn frame counts as use, so the idle stretch starts again after the lines above.
for (const p of [cron, wake]) {
  p.proc.lastUsed = Date.now() - 20_000;
}

adapter.processes.set(registryKey("claude-code", "rs-plain"), plain.proc);

adapter.processes.set(registryKey("claude-code", "rs-cron"), cron.proc);

adapter.processes.set(registryKey("claude-code", "rs-wake"), wake.proc);

adapter.processes.set(registryKey("claude-code", "rs-claimed"), claimed.proc);

adapter.reapIdle();

assert.equal(plain.killed(), 1, "idle with nothing pending: reaped");

assert.equal(cron.killed(), 0, "a session cron job keeps its process");

assert.equal(wake.killed(), 0, "a pending /loop wake keeps its process");

assert.equal(claimed.killed(), 0, "a process a turn has claimed is not reaped under it");

// Once the job is deleted the process is idle like any other.
await cron.say(tool("d1", "CronDelete", { id: "job" }));

await cron.say(
  JSON.stringify({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "d1", content: "ok" }] },
  }),
);

cron.proc.lastUsed = Date.now() - 20_000;

adapter.reapIdle();

assert.equal(cron.killed(), 1, "reaped after its job was deleted");

for (const id of ["rs-plain", "rs-cron", "rs-wake", "rs-claimed"]) {
  adapter.processes.delete(registryKey("claude-code", id));
}

{
  // A sweep that lands while a turn is preparing the session's idle process leaves it alone: the
  // turn counts as use from the moment it asks for the process.
  const next = idle();
  let reapedDuringPrepare = -1;

  adapter.processes.set(registryKey("claude-code", "rs-next"), next.proc);
  adapter.prepare = async () => {
    adapter.reapIdle();
    reapedDuringPrepare = next.killed();

    return fakePrep({ input: "{}", spec: next.proc.spec });
  };

  adapter.sendInitialize = async () => {};

  await adapter
    .acquire({
      provider: "claude-code",
      model: "m",
      messages: [],
      sessionId: asSessionId("rs-next"),
    })
    .catch(() => {});
  assert.equal(reapedDuringPrepare, 0, "not reaped while its turn prepares");
  adapter.processes.delete(registryKey("claude-code", "rs-next"));
}

{
  // Under the spawn cap, eviction takes a process that holds nothing before one holding a cron job,
  // even when the cron's process has been idle longer.
  const capped = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined },
    }),
    Config({ maxProcesses: 2, processIdleMs: 60_000 }),
  );

  const older = idle();
  const newer = idle();

  await older.say(tool("c9", "CronCreate", { cron: "7 * * * *", prompt: "check" }));
  older.proc.lastUsed = Date.now() - 5000;
  newer.proc.lastUsed = Date.now() - 1000;
  capped.processes.set(registryKey("claude-code", "ev-cron"), older.proc);
  capped.processes.set(registryKey("claude-code", "ev-plain"), newer.proc);
  capped.evict();

  assert.equal(older.killed(), 0, "the process holding a cron job is kept");
  assert.equal(newer.killed(), 1, "the one holding nothing goes first");

  for (const id of ["ev-cron", "ev-plain"]) {
    capped.processes.delete(registryKey("claude-code", id));
  }
}
