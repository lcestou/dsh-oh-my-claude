// The Tasks in Claude order and tones: live rows first, newest first, then ended rows by end time.
import { strict as assert } from "node:assert";
import type { LiveTask } from "../events.js";
import { sortTasks, taskTone } from "./tasks-rows.js";

/** A list row; ended when `endedAt` is given. */
const row = (id: string, at: number, status = "running", endedAt?: number): LiveTask => ({
  id,
  description: id,
  backgrounded: true,
  status,
  at,
  ...(endedAt === undefined ? {} : { endedAt }),
});

const rows = [
  row("oldLive", 1),
  row("doneEarly", 2, "completed", 10),
  row("newLive", 5),
  row("doneLate", 3, "failed", 20),
];

assert.deepEqual(
  sortTasks(rows).map((r) => r.id),
  ["newLive", "oldLive", "doneLate", "doneEarly"],
);

assert.equal(rows[0]?.id, "oldLive", "the input is left as it was");

assert.equal(taskTone(row("a", 1)), "working");

assert.equal(
  taskTone({ ...row("a", 1, "completed"), waiting: true }),
  "working",
  "waiting is live",
);

assert.equal(taskTone(row("a", 1, "paused")), "paused");

assert.equal(taskTone(row("a", 1, "completed", 2)), "done");

assert.equal(taskTone(row("a", 1, "failed", 2)), "error");

assert.equal(taskTone(row("a", 1, "killed", 2)), "stopped");

assert.equal(taskTone(row("a", 1, "stopped", 2)), "stopped");

assert.equal(taskTone(row("a", 1, "pending")), "other", "a status a later CLI adds");

console.log("tasks-rows ok");
