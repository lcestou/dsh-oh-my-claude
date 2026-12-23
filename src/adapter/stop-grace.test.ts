// Stop asks the CLI to interrupt and kills it only when it does not obey. A step dsh closes before
// the CLI's answer arrives never sees that answer itself, and must not count as disobeyed.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClaudeEvent, ClaudeStreamPartial } from "../process.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { INTERRUPT_GRACE_MS } from "./turn.js";
import { setTimeout as sleep } from "node:timers/promises";

const delta: ClaudeStreamPartial = {
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: "hi" },
};

const queue: Array<ClaudeEvent> = [
  {
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text" },
    },
  },
  { type: "stream_event", event: delta },
];

let killed = 0;

/** The fake process each Stop below runs against: a turn under way that then goes silent. */
const live = () => ({
  busy: false,
  parked: undefined,
  steerPending: false,
  forwarded: 0,
  interruptOwed: false,
  spec: { child: "node" as const }, // no keeper: the one spawn mode with a kill after the grace
  idleKilled: false,
  // The old fakes carried both: alive, with an exit code already set.
  alive: true,
  exitCode: 0,
  staleResults: 0,
  countStaleResults: () => 0,
  write: () => true,
  // Two frames, then silence: the turn is still running when Stop arrives.
  nextEvent: async () => queue.shift() ?? new Promise<never>(() => {}),
  kill: () => {
    killed += 1;
  },
});

const proc = fakeClaudeProcess(live());

// The step reads the session's log and nothing else of the context.
const ctx = fakePluginContext({
  on() {},
  sessions: { get: () => stepSession() },
  agents: { get: () => undefined },
});

const a = new ClaudeCodeAdapter(ctx, Config({ resume: true, toolsInline: false }));

a.stateDir = mkdtempSync(join(tmpdir(), "omc-stop-grace-"));

const prep = fakePrep();

// The fakes below stand in for a spawned process and its side channels.
a.acquire = async () => ({ prep, proc });

a.reconnectIfStale = async () => {};

a.watchTranscript = async () => {};

a.pumpMirror = async () => {};

const stop = new AbortController();

const gen = a.stream(userTurn("s", "go", { signal: stop.signal }));

await gen.next();

stop.abort();

await gen.return(undefined);

assert.equal(proc.interruptOwed, true, "the interrupt went out and its answer is owed");

// The CLI's answer lands with no turn reading; `noteIdleResult` settles the debt.
proc.interruptOwed = false;

await sleep(INTERRUPT_GRACE_MS + 300);

assert.equal(killed, 0, "a process that answered the interrupt is kept");

assert.equal(proc.stoppedByPerson, false, "a kept process is not marked as stopped by a person");

// The same Stop on a process that never answers: killed after the grace, and marked as the
// person's stop so its exit raises no stopped-tasks card.
{
  queue.push(
    {
      type: "stream_event",
      event: { type: "content_block_start", index: 0, content_block: { type: "text" } },
    },
    { type: "stream_event", event: delta },
  );
  const deaf = fakeClaudeProcess(live());
  deaf.interruptOwed = false;
  deaf.stoppedByPerson = false;
  a.acquire = async () => ({ prep, proc: deaf });
  const stop2 = new AbortController();
  const gen2 = a.stream(userTurn("s", "go", { signal: stop2.signal }));
  await gen2.next();
  stop2.abort();
  await gen2.return(undefined);
  await sleep(INTERRUPT_GRACE_MS + 300);
  assert.equal(killed, 1, "a process that ignored the interrupt is killed");
  assert.equal(deaf.stoppedByPerson, true, "and its exit is the person's stop");
}

// A Stop while Claude is still being started: nothing hears an interrupt, so the start is called off
// at once and the prompt goes out with the next one.
{
  const before = killed;
  let wrote = 0;
  const keys = new Set(["m1"]);

  const slow = fakeClaudeProcess({
    ...live(),
    starting: true,
    promptKeys: keys,
    write: () => {
      wrote += 1;

      return true;
    },
  });

  queue.push(
    {
      type: "stream_event",
      event: { type: "content_block_start", index: 0, content_block: { type: "text" } },
    },
    { type: "stream_event", event: delta },
  );
  a.acquire = async () => ({ prep, proc: slow });
  const stop3 = new AbortController();
  const gen3 = a.stream(userTurn("s3", "go", { signal: stop3.signal }));
  await gen3.next();
  const written = wrote;
  stop3.abort();
  await gen3.return(undefined);
  assert.equal(killed, before + 1, "the start is called off at once");
  assert.equal(wrote, written, "with nothing more written to it");
  assert.equal(slow.stoppedByPerson, true);
  assert.deepEqual([...(a.takenBack.get("s3") ?? [])], [...slow.promptKeys]);
  assert.ok(slow.promptKeys.size > 0, "the prompt was one with a key");
}

// The card follows the flag: a person's stop marks the rows and stays quiet; any other exit
// names them.
a.noteTask("q", "t1", { description: "sleep 600", backgrounded: true, status: "running" });

a.noteExitStopped("q", true);

assert.equal(a.liveTasksFor("q")[0]?.status, "stopped", "the row is marked stopped");

assert.equal(a.asidesReply("q", false).stoppedTasks, null, "no card for a person's stop");

a.noteTask("c", "t1", { description: "sleep 600", backgrounded: true, status: "running" });

a.noteExitStopped("c");

assert.deepEqual(a.asidesReply("c", false).stoppedTasks?.tasks, ["sleep 600"], "a crash names it");

rmSync(a.stateDir, { recursive: true, force: true });

console.log("stop grace ok");

process.exit(0); // the fake's never-settling read would hold the run open
