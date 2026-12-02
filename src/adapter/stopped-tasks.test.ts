// A process that ends with background work running names that work on the session's card instead
// of dropping it from the task list; the next prompt clears the card; the background token total
// outlives the process.
import { strict as assert } from "node:assert";
import type { LiveTask } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";
import { STOPPED_TASKS_NAMED, mergeStopped, stopLiveTasks } from "./stopped-tasks.js";
import { fakeClaudeProcess, fakePluginContext, objectOf, parseJson } from "../test-context.js";
import { hub } from "../events.js";
import type { OmcEvent } from "../events.js";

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
  assert.deepEqual(mergeStopped(first, ["y"], 2), { at: 2, tasks: ["x", "y"], count: 2 });

  // 45 stopped: the names are capped, the count is not.
  const swarm = mergeStopped(
    undefined,
    Array.from({ length: 45 }, (_, i) => `a${i}`),
    4,
  );

  assert.equal(swarm?.count, 45, "the card counts every stopped task");
  assert.equal(swarm?.tasks.length, STOPPED_TASKS_NAMED, "and names the newest few");
  assert.equal(mergeStopped(swarm, ["b"], 5)?.count, 46, "a later exit adds to the count");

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

{
  // The real exit path: a process ends (`closed`, what the child's exit runs) and its exit
  // callback runs. Every published `asides` event is captured.
  const published: Array<OmcEvent> = [];
  const publish = hub.publish.bind(hub);

  hub.publish = (e) => {
    published.push(e);
    publish(e);
  };

  const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));

  /** A registered process for `sid` with one running task started at `at`. */
  const running = (sid: string, at: number) => {
    const proc = fakeClaudeProcess();
    adapter.processes.set(registryKey("claude-code", sid), proc);
    adapter.sessionTasks.set(
      sid,
      new Map([["t1", { ...row("t1", at), description: `job in ${sid}` }]]),
    );

    return proc;
  };

  /** Ends `proc` the way the child's exit does, through its exit callback. */
  const exit = (sid: string, proc: ReturnType<typeof running>) =>
    proc.closed(137, (p) => adapter.processExited(sid, registryKey("claude-code", sid), p));

  /** The card the last `asides` event for `sid` carried, as the wire sends it; null for none. */
  const card = (sid: string) =>
    objectOf(
      parseJson(
        JSON.stringify(
          published.findLast((e) => e.kind === "asides" && e.session === sid)?.data ?? {},
        ),
      ),
    ).stoppedTasks ?? null;

  // A crash: the card is published and names the task; the process and its list go.
  exit("crash", running("crash", 1));
  assert.deepEqual(objectOf(card("crash")).tasks, ["job in crash"]);
  assert.equal(adapter.processes.has(registryKey("claude-code", "crash")), false);
  assert.equal(adapter.liveTasksFor("crash").length, 0, "the rows go with the process");

  // The person's Stop killed it: no card.
  const stopped = running("stop", 1);
  stopped.stoppedByPerson = true;
  exit("stop", stopped);
  assert.equal(card("stop"), null, "a person's Stop publishes no card");

  // A respawn: the replacement is registered and started a task before the old process ends.
  const old = running("re", 1);
  const fresh = fakeClaudeProcess();
  adapter.processes.set(registryKey("claude-code", "re"), fresh);
  adapter.noteTask("re", "t2", { description: "new work", status: "running" });
  fresh.startedAt = adapter.liveTasksFor("re").find((t) => t.id === "t2")?.at ?? 0;
  exit("re", old);
  const after = new Map(adapter.liveTasksFor("re").map((t) => [t.id, t]));
  assert.equal(after.get("t2")?.endedAt, undefined, "the replacement's task stays live");
  assert.equal(after.get("t1")?.status, "stopped", "the old process's task is stopped");
  assert.deepEqual(
    adapter.asidesReply("re", false).stoppedTasks?.tasks,
    ["job in re"],
    "the card names only the old process's task",
  );
  assert.equal(adapter.processes.get(registryKey("claude-code", "re")), fresh);

  hub.publish = publish;
}

console.log("stopped-tasks ok");
