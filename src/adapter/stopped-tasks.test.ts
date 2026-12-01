// A process that ends with background work running names that work on the session's card instead
// of dropping it from the task list; the next prompt clears the card; the background token total
// outlives the process.
import { strict as assert } from "node:assert";
import type { LiveTask } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";
import { STOPPED_TASKS_NAMED, mergeStopped, stopLiveTasks } from "./stopped-tasks.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";

/** A list row: running unless `endedAt` is given. */
const row = (id: string, at: number, endedAt?: number): LiveTask => ({
  id,
  description: `job ${id}`,
  backgrounded: true,
  status: endedAt === undefined ? "running" : "completed",
  at,
  ...(endedAt === undefined ? {} : { endedAt }),
});

{
  const tasks = new Map([
    ["b", row("b", 2)],
    ["a", row("a", 1)],
    ["done", row("done", 0, 5)],
  ]);

  tasks.get("b")!.waiting = true;
  assert.deepEqual(stopLiveTasks(tasks, 9), ["job a", "job b"], "live rows, oldest first");
  assert.equal(tasks.get("a")?.status, "stopped");
  assert.equal(tasks.get("b")?.endedAt, 9);
  assert.equal(tasks.get("b")?.waiting, undefined, "a stopped row no longer waits");
  assert.equal(tasks.get("done")?.status, "completed", "an ended row is left alone");
  assert.deepEqual(stopLiveTasks(tasks, 10), [], "a second call for the same exit finds nothing");
  assert.deepEqual(stopLiveTasks(undefined, 10), []);

  assert.equal(mergeStopped(undefined, [], 1), undefined, "nothing stopped, no card");
  const first = mergeStopped(undefined, ["x"], 1);
  assert.deepEqual(mergeStopped(first, ["y"], 2), { at: 2, tasks: ["x", "y"] });
  const many = Array.from({ length: STOPPED_TASKS_NAMED + 5 }, (_, i) => `t${i}`);
  assert.equal(mergeStopped(undefined, many, 3)?.tasks.length, STOPPED_TASKS_NAMED);
  assert.equal(mergeStopped(undefined, many, 3)?.tasks[0], "t5", "the newest are kept");
}

{
  // An eviction for room takes the longest-idle settled process, and a settled process can still
  // run a background task. Before this change the task's row went with forgetSession and nothing
  // said so.
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({ on() {} }),
    Config({ maxProcesses: 1, processIdleMs: 3_600_000 }),
  );

  let killed = 0;

  const proc = fakeClaudeProcess({
    lastUsed: Date.now() - 1000,
    kill() {
      killed++;
    },
  });

  adapter.processes.set(registryKey("claude-code", "s1"), proc);
  adapter.noteTask("s1", "t1", { description: "sleep 600", backgrounded: true, status: "running" });
  adapter.noteTask("s1", "t1", { tokens: 2500 });
  adapter.evict();
  assert.equal(killed, 1, "the cap evicts it");
  assert.deepEqual(
    adapter.asidesReply("s1", false).stoppedTasks?.tasks,
    ["sleep 600"],
    "the card names the task the eviction stopped",
  );
  assert.equal(adapter.taskTokensFor("s1"), 2500, "the background total outlives the process");

  // The process's own exit callback runs after the eviction: nothing live is left to name twice.
  adapter.noteExitStopped("s1");
  assert.equal(adapter.asidesReply("s1", false).stoppedTasks?.tasks.length, 1);
}

console.log("stopped-tasks ok");
