// A keeper's folder goes once its Claude has ended, and stays while anything of it still runs; the
// totals of a resumed Claude are read from the end of its transcript; schedules come out of a
// transcript the same when every other line is passed over; a prompt waits for a late Stop.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { sessionSchedulesFrom } from "../scheduled-tasks.js";
import { fakeSubprocessHandle } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { foldScheduleCalls, foldTranscriptAt } from "../transcript.js";
import { costStateAt } from "./cost-tail.js";
import { dropWhenOver } from "./ended-keeper.js";
import { stopSettled } from "./stop-settle.js";

const state = tempDir("omc-ended-");
const GONE = 2 ** 30;

/** A keeper folder with its record; `pid` is the keeper's, `claudePid` its Claude's. */
const folder = (name: string, record: object) => {
  const dir = join(state, "keepers", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "keeper.json"),
    JSON.stringify({ sessionId: name, startedAt: 1, ...record }),
  );
  writeFileSync(join(dir, "keeper.log"), `why ${name}\n`);

  return dir;
};

{
  const exit = { code: 143, signal: null };
  const asked = folder("asked", { pid: GONE, claudePid: GONE, exit, endedBy: "client" });
  const own = folder("own", { pid: GONE, claudePid: GONE, exit, endedBy: "child" });
  const lingering = folder("lingering", { pid: process.pid, claudePid: GONE, exit });
  const cut = folder("cut", { pid: GONE, claudePid: process.pid, exit: null });
  const crashed = folder("crashed", { pid: GONE, claudePid: GONE, exit: null });
  const running = folder("running", { pid: GONE, claudePid: GONE, exit });

  /** A handle already over, as all but one of these are. */
  const over = () => ({
    ...fakeSubprocessHandle(),
    done: Promise.resolve({ exitCode: 0, signal: null }),
  });

  for (const dir of [asked, own, lingering, cut, crashed]) {
    dropWhenOver(over(), dir, state, 1);
  }

  dropWhenOver({ ...fakeSubprocessHandle(), done: new Promise(() => {}) }, running, state, 1);

  for (let i = 0; i < 200 && (existsSync(asked) || existsSync(own)); i++) {
    await sleep(10);
  }

  assert.ok(!existsSync(asked) && !existsSync(own), "ended ones are gone");
  assert.ok(existsSync(running), "its handle is not over");
  assert.ok(existsSync(lingering) && existsSync(cut), "the keeper or its Claude still runs");
  assert.ok(existsSync(crashed), "no exit on record: the next start has to look at it");
  const log = readFileSync(join(state, "resume.log"), "utf8");
  assert.match(log, /dropping keeper asked/);
  assert.match(log, /why own/, "an end nobody asked for keeps its reason");
  assert.doesNotMatch(log, /why asked/);
}

{
  const path = join(state, "t.jsonl");

  const row = (cost: number) =>
    JSON.stringify({ type: "cost-state", totalCostUSD: cost, totalAPIDuration: 7 });

  const other = `${JSON.stringify({ type: "user", text: "é".repeat(300) })}\n`;

  writeFileSync(path, `${row(1)}\n${other}${row(2)}\n`);
  assert.deepEqual(await costStateAt(path, 90), { costUsd: 2, apiMs: 7 }, "from the last part");
  writeFileSync(path, `${row(1)}\n${row(3)}\n${other}`);
  assert.deepEqual(
    await costStateAt(path, 90),
    { costUsd: 3, apiMs: 7 },
    "further back than one piece",
  );
  assert.deepEqual(await costStateAt(path), { costUsd: 3, apiMs: 7 }, "a short file");
  // Wherever the pieces are cut, a torn last row included, the answer is the whole file's.
  const small = `${row(4)}\n{"é":1}\n${row(5)}\n{"text":"é"}\n{"type":"cost-state","tot`;
  writeFileSync(path, small);

  for (let piece = 1; piece <= Buffer.byteLength(small) + 1; piece++) {
    assert.deepEqual(await costStateAt(path, piece), { costUsd: 5, apiMs: 7 }, `piece ${piece}`);
  }

  writeFileSync(path, other);
  assert.equal(await costStateAt(path, 90), undefined);
}

{
  const path = join(state, "s.jsonl");
  const at = "2026-12-01T10:00:00.000Z";
  let n = 0;

  /** One assistant row; rows with the same message id are one step, as the CLI writes them. */
  const call = (msg: string, id: string, name: string, input: object) => ({
    type: "assistant",
    uuid: `a${n++}`,
    timestamp: at,
    message: { id: msg, content: [{ type: "tool_use", id, name, input }] },
  });

  /** The answer to one call. */
  const answer = (id: string, content: string, toolUseResult?: object) => ({
    type: "user",
    uuid: `r${n++}`,
    timestamp: at,
    message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
    toolUseResult,
  });

  const rows = [
    { type: "user", uuid: "u1", timestamp: at, message: { content: "go" } },
    { type: "system", tools: [{ name: "CronCreate", description: "x" }] },
    call("m1", "c1", "CronCreate", { cron: "7 * * * *", prompt: "hourly" }),
    call("m1", "b1", "Bash", { command: `echo '"name":"CronCreate","input"'` }),
    answer("b1", '"name":"CronCreate","input"'),
    answer("c1", "Scheduled", { id: "job1", maxAgeMs: 1000 }),
    call("m2", "c2", "CronCreate", { cron: "9 * * * *", prompt: "second" }),
    answer("c2", "Scheduled", { id: "job2" }),
    { type: "user", uuid: "u2", timestamp: at, message: { content: "stop the first" } },
    call("m3", "d1", "CronDelete", { id: "job1" }),
    answer("d1", "Cancelled"),
    call("m4", "w1", "ScheduleWakeup", { delaySeconds: 600 }),
    answer("w1", "ok"),
    call("m5", "w2", "ScheduleWakeup", { delaySeconds: 60 }),
  ];

  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n"));
  const whole = await foldTranscriptAt({}, path);
  const few = await foldScheduleCalls({}, path);
  assert.ok(whole && few);
  assert.deepEqual(sessionSchedulesFrom(few), sessionSchedulesFrom(whole));
  assert.equal(JSON.stringify(few).includes("echo"), false, "other calls are passed over");
  const { jobs, wakes } = sessionSchedulesFrom(few);
  assert.deepEqual([jobs.map((j) => j.id), wakes.length], [["job2"], 1]);
  assert.equal(await foldScheduleCalls({}, join(state, "none.jsonl")), undefined);
}

{
  // A Stop answered late still ends the wait at that answer; one never answered ends it too.
  const proc = { alive: true, busy: false, interruptOwed: true };
  setTimeout(() => {
    proc.interruptOwed = false;
  }, 60);
  await stopSettled(proc, undefined, 10_000);
  assert.equal(proc.interruptOwed, false, "waited for the answer");
  proc.interruptOwed = true;
  await stopSettled(proc, undefined, 40);
  assert.equal(proc.interruptOwed, true, "gave up");
}
