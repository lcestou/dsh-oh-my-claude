// A dsh background job dies with dsh, and the session waiting for its finish notice was never told:
// about thirty jobs of sixteen sessions in one restart, each idle until somebody wrote to it.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { asSessionId } from "../dsh.js";
import type { SessionEvent } from "../dsh.js";
import type { Message } from "@deepseek-ai/dsh-llm";
import { fakeAgent, fakePluginContext, fakeSession } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import {
  endedJobs,
  forgetJobs,
  isLostJobsText,
  lostJobs,
  lostJobsText,
  noteJob,
  readJobs,
} from "./lost-jobs.js";

const dir = mkdtempSync(join(tmpdir(), "omc-jobs-"));

const file = join(dir, "open-jobs.json");

/** The pid of a process that has ended: the dsh before the restart. */
const gone = spawnSync("true").pid;

/** As a restart leaves the file: every job in it belongs to a dsh that is gone. */
const restart = () =>
  writeFileSync(
    file,
    readFileSync(file, "utf8").replaceAll(`"pid":${process.pid}`, `"pid":${gone}`),
  );

// dsh opens a session while this is read, so a folder that takes no write must not fail it.
{
  noteJob(dir, "full", "j1", "build");
  restart();
  const tmp = `${file}.tmp-${process.pid}`;
  mkdirSync(tmp);
  assert.equal(lostJobs(dir).full?.length, 1, "told although the stamp could not be written");
  rmSync(tmp, { recursive: true });
  forgetJobs(dir, "full", ["j1"]);
}

/** The user messages each session was sent, and those put in its queue without waking it. */
const sent: Array<string> = [];

const parked: Array<string> = [];
let events: Array<SessionEvent> = [];

const listeners: Array<(...args: Array<unknown>) => void> = [];

const words = (message: Message) =>
  message.content.map((b) => (b.type === "text" ? b.text : "")).join("");

const agent = fakeAgent({
  id: asSessionId("s"),
  followup: (message: Message) => sent.push(words(message)),
  inbox: {
    nextStep: [],
    replace: () => false,
    remove: () => false,
    append: (_target: string, message: Message) => parked.push(words(message)),
  },
});

/** After a reload cordis throws on every service the old instance asks for. */
let disposed = false;

const session = fakeSession({ id: asSessionId("s"), snapshotEvents: () => events });

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on: (event: string, listener: (...args: Array<unknown>) => void) => {
      if (event === "session/event") {
        listeners.push(listener);
      }
    },
    sessions: { get: () => session },
    agents: {
      get: () => {
        if (disposed) {
          throw new Error('cannot get required service "agents" in inactive context');
        }

        return agent;
      },
    },
  }),
  Config({}),
);

adapter.stateDir = dir;

adapter.sessionProvider = () => "claude-code";

/** dsh logs a line about a job. */
const log = (type: string, jobId: string, data: object = {}) => {
  for (const listener of listeners) {
    listener(session, {
      type,
      data: { jobId, owner: "s", kind: "bash", label: `run ${jobId}`, ...data },
    });
  }
};

log("job/registered", "bash-done");

log("job/registered", "bash-lost");

log("job/registered", "bash-torn");

log("job/registered", "bash-copied", { owner: "another" });

log("job/settled", "bash-done", { cause: "producer", status: "completed" });

log("job/settled", "bash-torn", { cause: "teardown", status: "killed" });

assert.deepEqual(
  readJobs(dir).s?.map((job) => job.id),
  ["bash-lost", "bash-torn"],
);

assert.equal(statSync(file).mode & 0o777, 0o600, "commands are the owner's to read");

await adapter.tellLostJobs(0, 1);

assert.deepEqual(sent, [], "this dsh still runs them");

restart();

await Promise.all([adapter.tellLostJobs(0, 1), adapter.tellLostJobs(0, 1)]);

assert.equal(sent.length, 1, "one message for all of them");

assert.match(sent[0] ?? "", /bash-lost: run bash-lost\n- bash-torn: run bash-torn\n/);

assert.doesNotMatch(sent[0] ?? "", /bash-done|bash-copied/);

assert.ok(isLostJobsText(sent[0] ?? ""));

restart();

await adapter.tellLostJobs(0, 1);

assert.equal(sent.length, 1, "said once, also after a second restart");

// Two restarts before anybody could be told.
log("job/registered", "bash-two");

restart();

assert.equal(lostJobs(dir).s?.length, 1);

restart();

await adapter.tellLostJobs(0, 1);

assert.equal(sent.length, 2);

// It ended while the plugin was reloading: the log knows, and nobody is told.
log("job/registered", "bash-unheard");

events = [
  {
    type: "job/settled",
    seq: 4,
    time: 0,
    data: { jobId: "bash-unheard", cause: "producer", status: "completed" },
  },
];

restart();

await adapter.tellLostJobs(0, 1);

assert.equal(sent.length, 2);

assert.deepEqual(readJobs(dir), {});

// A subagent that was done when dsh closed it has reported: its job is not told, which would start
// it again. One that was cut is told, also when it has finished since.
{
  const line = (type: string, data: SessionEvent["data"]): SessionEvent => ({
    type,
    seq: 0,
    time: 0,
    data,
  });

  const completed = line("turn/end", { reason: { kind: "completed" } });
  const torn = line("job/settled", { jobId: "bash-1", cause: "teardown", status: "killed" });
  const cut = line("turn/end", { reason: { kind: "aborted", reason: { kind: "disposed" } } });
  const done = [line("turn/start", {}), completed, torn];

  assert.deepEqual([...endedJobs(done, true)], ["bash-1"]);

  assert.deepEqual([...endedJobs(done)], [], "any other session is told");

  assert.deepEqual(
    [...endedJobs([line("turn/start", {}), torn, cut, line("turn/start", {}), completed], true)],
    [],
  );

  // Ended by a signal while the plugin was reloading: dsh's own notice in the inbox settles it.
  const killed = line("job/settled", { jobId: "bash-2", cause: "producer", status: "killed" });
  const notice = line("agent/inbox/spliced", { inserted: [{ text: "background job bash-2" }] });

  assert.deepEqual([...endedJobs([killed, notice])], ["bash-2"]);

  assert.deepEqual([...endedJobs([notice, killed])], []);
}

// A signal ended them: one with dsh going down beside it, one by hand with dsh still up.
{
  const before = sent.length;

  adapter.killedJobMs = 20;

  log("job/registered", "bash-by-hand");

  log("job/settled", "bash-by-hand", { cause: "producer", status: "killed" });

  await sleep(60);

  assert.deepEqual(readJobs(dir), {});

  // The plugin reloaded inside the wait: nothing thrown from the timer, which would end dsh.
  log("job/registered", "bash-reload");

  log("job/settled", "bash-reload", { cause: "producer", status: "killed" });

  disposed = true;

  await sleep(60);

  disposed = false;

  assert.equal(readJobs(dir).s?.length, 1);

  forgetJobs(dir, "s", ["bash-reload"]);

  adapter.killedJobMs = 60_000;

  log("job/registered", "bash-systemd");

  log("job/settled", "bash-systemd", { cause: "producer", status: "killed" });

  events = [
    {
      type: "job/settled",
      seq: 5,
      time: 0,
      data: { jobId: "bash-systemd", cause: "producer", status: "killed" },
    },
  ];

  restart();

  await adapter.tellLostJobs(0, 1);

  assert.equal(sent.length, before + 1);

  assert.match(sent.at(-1) ?? "", /bash-systemd/);
}

// A stopped session stays stopped.
events = [
  {
    type: "turn/end",
    seq: 5,
    time: 0,
    data: { reason: { kind: "aborted", reason: { kind: "user" } } },
  },
];

log("job/registered", "bash-stopped");

restart();

await adapter.tellLostJobs(0, 1);

assert.equal(sent.length, 3);

assert.equal(parked.length, 1, "it reads it when the person goes on");

// Another plugin continues what a restart cut so this one says nothing.
adapter.config.resumeAfterRestart = false;

log("job/registered", "bash-theirs");

assert.deepEqual(readJobs(dir), {}, "not even written down");

noteJob(dir, "s", "bash-before", "from before the switch");

restart();

await adapter.tellLostJobs(0, 1);

assert.equal(sent.length, 3);

assert.equal(parked.length, 1);

forgetJobs(dir, "s", ["bash-before"]);

adapter.config.resumeAfterRestart = true;

// A day later nobody is told, and the entry goes.
noteJob(dir, "s", "bash-old", "x");

restart();

assert.equal(lostJobs(dir).s?.length, 1);

assert.deepEqual(lostJobs(dir, Date.now() + 25 * 60 * 60 * 1000), {});

assert.deepEqual(readJobs(dir), {});

noteJob(dir, "s", "bash-long", `a\n${"b".repeat(500)}`);

assert.ok((readJobs(dir).s?.[0]?.label.length ?? 0) < 200);

forgetJobs(dir, "s", ["bash-long"]);

writeFileSync(file, "{ cut");

assert.deepEqual(readJobs(dir), {});

assert.match(lostJobsText([{ id: "a", label: "b", pid: 1 }]), /starts? it again|start it again/);

rmSync(dir, { recursive: true, force: true });

console.log("lost jobs ok");

process.exit(0);
