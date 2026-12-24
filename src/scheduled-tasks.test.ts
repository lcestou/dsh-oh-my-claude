// Offline self-check: bun src/scheduled-tasks.test.ts. No CLI, no network.
import assert from "node:assert/strict";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { foldTranscript } from "./transcript.js";
import { CLOCK_SLACK_MS, CRON_EXPIRY_MS } from "./cron-time.js";
import {
  dshGoalsFrom,
  goalFrom,
  readDurableTasks,
  sessionSchedulesFrom,
  sessionTasksFrom,
} from "./scheduled-tasks.js";
import { tempDir } from "./test-tmp.js";

/** A transcript of one prompt and one assistant step making the given tool calls, then one user
 *  record carrying the result of each call that has one (`result`, with `failed` for an error). */
const transcript = (
  calls: Array<{
    name: string;
    input: Record<string, unknown>;
    result?: string;
    failed?: true;
    /** The record's structured `toolUseResult.id`; only meaningful with one call. */
    resultId?: string;
  }>,
) =>
  foldTranscript(
    [
      JSON.stringify({
        type: "user",
        uuid: "u1",
        timestamp: "2026-09-07T02:00:00.000Z",
        message: { content: [{ type: "text", text: "schedule something" }] },
      }),
      JSON.stringify({
        type: "assistant",
        uuid: "a1",
        timestamp: "2026-09-07T02:00:01.000Z",
        message: {
          id: "msg_1",
          content: calls.map((c, i) => ({
            type: "tool_use",
            id: `call_${i}`,
            name: c.name,
            input: c.input,
          })),
        },
      }),
      JSON.stringify({
        type: "user",
        uuid: "r1",
        timestamp: "2026-09-07T02:00:02.000Z",
        ...(calls[0]?.resultId === undefined ? {} : { toolUseResult: { id: calls[0].resultId } }),
        message: {
          content: calls.flatMap((c, i) =>
            c.result === undefined
              ? []
              : [
                  {
                    type: "tool_result",
                    tool_use_id: `call_${i}`,
                    content: c.result,
                    is_error: c.failed === true,
                  },
                ],
          ),
        },
      }),
    ].join("\n"),
  );

/** CLI 2.1's answer to a CronCreate, which is where the job id is (the input has none). */
const scheduled = (job: string, every: string) =>
  `Scheduled recurring job ${job} (${every}). Next run: Sep 7 2:07am. Session-only (not written to disk, dies when Claude exits). Auto-expires after 30 days. Use CronDelete to cancel sooner.`;

const madeAt = Date.parse("2026-09-07T02:00:02.000Z");

// The call shapes of a real CLI 2.1 transcript (2026-12-08, trimmed): two creates, the second
// cancelled by the id its result named.
{
  const folded = transcript([
    {
      name: "CronCreate",
      input: { cron: "7 * * * *", prompt: "say hi" },
      result: scheduled("d582ba0b", "Every hour at :07"),
    },
    {
      name: "CronCreate",
      input: { cron: "9 * * * *", prompt: "say bye" },
      result: scheduled("62b34c32", "Every hour at :09"),
    },
    { name: "CronDelete", input: { id: "62b34c32" }, result: "Cancelled job 62b34c32." },
  ]);

  assert.deepEqual(sessionTasksFrom(folded, 0, madeAt), [
    { name: "d582ba0b", description: "say hi", schedule: "7 * * * *", durable: false },
  ]);

  const { jobs } = sessionSchedulesFrom(folded);
  assert.equal(jobs[0]?.at, madeAt, "a job's time is its result's");
  assert.equal(sessionTasksFrom(folded, 0, madeAt + CRON_EXPIRY_MS + 1).length, 0, "expired");
}

// A create that failed or has no result yet made no job, a failed delete cancelled nothing, and a
// tool of another name is not ours.
{
  const folded = transcript([
    { name: "CronCreate", input: { cron: "1 * * * *" }, result: "bad cron", failed: true },
    { name: "CronCreate", input: { cron: "2 * * * *" } },
    { name: "CronCreate", input: { cron: "3 * * * *" }, result: scheduled("aa11", "hourly") },
    { name: "CronDelete", input: { id: "aa11" }, result: "no such job", failed: true },
    { name: "Bash", input: { command: "echo not a cron job" }, result: "job 99" },
  ]);

  assert.deepEqual(
    sessionTasksFrom(folded, 0, madeAt).map((t) => t.name),
    ["aa11"],
  );
}

// A one-shot at a pinned time is listed until it fires; the CLI deletes it then. A cron line is in
// local time, so the pin is worked out from `madeAt` to be ahead of it in every time zone.
{
  const due = new Date(madeAt + 90 * 60_000);
  due.setSeconds(0, 0);
  const fires = due.getTime();
  const pinned = `${due.getMinutes()} ${due.getHours()} ${due.getDate()} ${due.getMonth() + 1} *`;

  const folded = transcript([
    {
      name: "CronCreate",
      input: { cron: pinned, prompt: "remind", recurring: false },
      result: "Scheduled one-shot job bb22 (Sep 7 3:30am).",
    },
  ]);

  assert.equal(sessionTasksFrom(folded, 0, fires - 1).length, 1);
  assert.equal(sessionTasksFrom(folded, 0, fires + 1).length, 0);
}

// The record's structured result names the job even when its text does not.
{
  const folded = transcript([
    {
      name: "CronCreate",
      input: { cron: "7 * * * *", prompt: "hi" },
      result: "Done.",
      resultId: "cc33",
    },
  ]);

  assert.deepEqual(
    sessionTasksFrom(folded, 0, madeAt).map((t) => t.name),
    ["cc33"],
  );
}

// Session jobs live in the CLI process: none without a live one, and only the live one's own.
{
  const folded = transcript([
    { name: "CronCreate", input: { cron: "7 * * * *" }, result: scheduled("dd44", "hourly") },
  ]);

  assert.deepEqual(sessionTasksFrom(folded, undefined, madeAt), [], "no live process");
  assert.equal(
    sessionTasksFrom(folded, madeAt + CLOCK_SLACK_MS + 1, madeAt + CLOCK_SLACK_MS + 2).length,
    0,
    "an earlier process's",
  );
  assert.equal(
    sessionTasksFrom(folded, madeAt + 30_000, madeAt + 30_001).length,
    1,
    "a box's clock a little ahead of dsh's still counts",
  );
  assert.equal(sessionTasksFrom(folded, madeAt - 1, madeAt + 2).length, 1, "the live process's");
}

// A ScheduleWakeup is kept with its time and delay, for a process adopted after a restart.
{
  const folded = transcript([
    { name: "ScheduleWakeup", input: { delaySeconds: 1200, prompt: "go" }, result: "ok" },
  ]);

  assert.deepEqual(sessionSchedulesFrom(folded).wakes, [{ at: madeAt, delaySeconds: 1200 }]);
}

// The last proposal is the goal, and its time is the step that made it.
{
  const folded = transcript([
    { name: "ProposeGoal", input: { goal: "first idea" } },
    { name: "ProposeGoal", input: { goal: "ship the tab" } },
  ]);

  const goal = goalFrom(folded);
  assert.equal(goal?.text, "ship the tab");
  assert.equal(goal?.at, Date.parse("2026-09-07T02:00:01.000Z"));
  assert.equal(goalFrom(transcript([{ name: "Bash", input: { command: "ls" } }])), null);
}

// A missing file is no tasks; a file that does not parse is an error rather than a quiet empty list.
{
  const dir = tempDir("omc-tasks-");
  assert.deepEqual(await readDurableTasks({}, dir), []);
  await mkdir(join(dir, ".claude"), { recursive: true });
  const path = join(dir, ".claude", "scheduled_tasks.json");
  await writeFile(path, "{ not json");
  await assert.rejects(() => readDurableTasks({}, dir), /scheduled_tasks\.json/);
  await writeFile(
    path,
    JSON.stringify({ tasks: [{ id: "digest", cron: "0 8 * * *", nextRun: 1_757_212_800_000 }] }),
  );
  const tasks = await readDurableTasks({}, dir);
  assert.deepEqual(tasks, [
    {
      name: "digest",
      description: undefined,
      schedule: "0 8 * * *",
      nextRunAt: 1_757_212_800_000,
      durable: true,
    },
  ]);
  await writeFile(path, JSON.stringify([{ name: "bare list", schedule: "@daily" }]));
  assert.equal((await readDurableTasks({}, dir))[0]?.name, "bare list");
}

// dsh's goals: one entry per goal from its latest snapshot, a clear marks it cleared, newest first,
// and a record of another shape is skipped.
{
  const snap = (id: string, phase: string, at: number, extra: Record<string, unknown> = {}) => ({
    type: "goal/change",
    data: {
      kind: "goal/change",
      version: 1,
      operation: "create",
      goal: { id, revision: 1, objective: `goal ${id}`, phase, ...extra },
      roundsStarted: 2,
      createdAt: at,
      updatedAt: at + 5,
    },
  });

  const goals = dshGoalsFrom([
    snap("a", "active", 100, { maxGoalRounds: 3 }),
    { type: "user/message", data: {} },
    snap("a", "paused", 100),
    snap("b", "blocked", 200, { blockedReason: "no network" }),
    {
      type: "goal/change",
      data: { operation: "clear", cleared: { id: "a", revision: 2 }, clearedAt: 300 },
    },
    { type: "goal/change", data: { operation: "edit", goal: { id: 7 } } },
  ]);

  assert.deepEqual(
    goals.map((g) => [g.id, g.phase]),
    [
      ["b", "blocked"],
      ["a", "cleared"],
    ],
    "newest first, latest phase, clear marks cleared",
  );
  assert.equal(goals[0]?.blockedReason, "no network");
  assert.equal(goals[1]?.updatedAt, 300, "a clear's time becomes the goal's last change");
  assert.equal(goals[1]?.maxGoalRounds, undefined, "the later snapshot without a cap replaces it");
  assert.equal(goals[0]?.roundsStarted, 2);
  assert.deepEqual(dshGoalsFrom([]), []);
}

console.log("scheduled-tasks: ok");
