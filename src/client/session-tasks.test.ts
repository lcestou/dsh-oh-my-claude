// Offline self-check: bun src/client/session-tasks.test.ts. Which of Claude's tasks dsh's Session
// panel lists, and with what state.
import assert from "node:assert/strict";
import { activityItems } from "./session-tasks.js";
import type { LiveTask } from "./events.js";

/** One background command, running unless `over` says otherwise. */
const task = (id: string, over: Partial<LiveTask> = {}): LiveTask => ({
  id,
  description: id,
  backgrounded: true,
  status: "running",
  at: 10,
  ...over,
});

const items = activityItems("s", [
  task("foreground", { backgrounded: false }),
  task("ended", { status: "completed", endedAt: 70 }),
  task("failed", { status: "failed", endedAt: 50 }),
  task("agent", { backgrounded: false, subagentType: "Explore", at: 30, tokens: 5 }),
  task("agent-over", { subagentType: "Explore", status: "completed", endedAt: 40 }),
  task("running", { at: 20 }),
]);

assert.deepEqual(
  items.map((i) => [i.id, i.status, i.time]),
  [
    ["agent", "running", 30],
    ["running", "running", 20],
    ["ended", "done", 70],
    ["failed", "failed", 50],
  ],
  "a command the chat waits for and an ended subagent are left out",
);

assert.deepEqual(
  items.map((i) => i.onStop !== undefined),
  [true, true, false, false],
  "only live work can be stopped",
);

assert.deepEqual(items[0]?.details, {
  description: ["Explore"],
  usage: { tokens: 5, durationMs: undefined },
});

assert.equal(items[2]?.details?.usage?.durationMs, 60);

assert.equal(
  activityItems("s", []),
  activityItems("other", [task("fg", { backgrounded: false })]),
  "an empty list keeps one identity, so dsh does not draw again for it",
);

console.log("session-tasks ok");
