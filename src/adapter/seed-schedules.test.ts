// A Claude process adopted after a dsh restart takes the session crons and `/loop` wakes its
// transcript shows it made, so the idle reaper keeps sparing it across the restart. Records from
// before the process started belong to an earlier process of the session and are skipped.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CLOCK_SLACK_MS } from "../cron-time.js";
import { ClaudeProcess } from "../process.js";
import { fakePluginContext, fakeSpec, fakeSubprocessHandle } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { projectDirName } from "./transcript-watch.js";
import { registryKey } from "./types.js";

const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
const home = tempDir("omc-seed-");
const cwd = "/tmp/seed-project";
const claudeId = "4f0a1b13-8112-4dcd-9f04-7941d40071b9";
const made = Date.now() - 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

adapter.claudeHome = home;

mkdirSync(join(home, "projects", projectDirName(cwd)), { recursive: true });

// One recurring job, from a real CLI 2.1 transcript with its text trimmed.
writeFileSync(
  join(home, "projects", projectDirName(cwd), `${claudeId}.jsonl`),
  [
    { type: "user", uuid: "u1", timestamp: iso(made - 2000), message: { content: "schedule" } },
    {
      type: "assistant",
      uuid: "a1",
      timestamp: iso(made - 1000),
      message: {
        id: "msg_1",
        content: [
          {
            type: "tool_use",
            id: "c1",
            name: "CronCreate",
            input: { cron: "7 * * * *", prompt: "hi" },
          },
        ],
      },
    },
    {
      type: "user",
      uuid: "r1",
      timestamp: iso(made),
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "c1",
            content: "Scheduled recurring job d582ba0b (Every hour at :07). Session-only.",
          },
        ],
      },
    },
  ]
    .map((r) => JSON.stringify(r))
    .join("\n"),
);

/** A process on that session and cwd, as an adoption builds it. */
const adopted = () =>
  new ClaudeProcess({
    args: [],
    cwd,
    spec: fakeSpec({ sessionId: claudeId }),
    spawner: () => fakeSubprocessHandle(),
  });

{
  const proc = adopted();
  await adapter.seedSchedules(proc, {}, made - 5000);
  assert.equal(proc.schedules.pending(), true, "the job made by this process is held");
}

{
  const proc = adopted();
  await adapter.seedSchedules(proc, {}, made + CLOCK_SLACK_MS + 5000);
  assert.equal(proc.schedules.pending(), false, "a job from an earlier process is not");
}

{
  // No transcript: nothing held, nothing thrown.
  const proc = new ClaudeProcess({
    args: [],
    cwd: "/tmp/elsewhere",
    spec: fakeSpec({ sessionId: claudeId }),
    spawner: () => fakeSubprocessHandle(),
  });

  await adapter.seedSchedules(proc, {}, 0);
  assert.equal(proc.schedules.pending(), false);
}

{
  // A sweep that lands while the seed is still reading the transcript does not end the process.
  const proc = adopted();
  proc.lastUsed = Date.now() - 3_600_000;
  let killed = 0;

  proc.kill = () => {
    killed++;
  };

  adapter.processes.set(registryKey("claude-code", "seed-race"), proc);
  const seeding = adapter.seedSchedules(proc, {}, made - 5000);
  adapter.reapIdle();
  assert.equal(killed, 0, "not reaped while its schedules are read back");
  await seeding;
  adapter.reapIdle();
  assert.equal(killed, 0, "and held by the seeded job after");
  adapter.processes.delete(registryKey("claude-code", "seed-race"));
}
