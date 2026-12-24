// A prompt or an answer given while the box cannot be reached, then a dsh restart. What the box had
// not confirmed lived in the old dsh's memory only: the prompt was then taken for sent, because a
// background task had written something meanwhile, and the answered approval counted as used.
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { MessageId } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import type { SessionEvent } from "../dsh.js";
import { GOT, READY, asHoldRecord } from "../hold.js";
import type { HoldRecord, RunOnBox } from "../hold.js";
import { userTurnLine } from "../process.js";
import { loadHolds, saveHold } from "../state.js";
import {
  fakePluginContext,
  fakeSession,
  fakeSpec,
  fakeSubprocessHandle,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const stateDir = mkdtempSync(join(tmpdir(), "omc-box-unsent-"));

const prompt = (id: string) => ({
  id: MessageId(id),
  role: "user" as const,
  content: [{ type: "text" as const, text: id }],
  source: { kind: "user" as const },
});

const events: Array<SessionEvent> = [
  { type: "turn/start", seq: 0, time: 0, data: { turn: 1 } },
  { type: "user/message", seq: 1, time: 0, data: prompt("typed while down") },
  { type: "turn/end", seq: 2, time: 0, data: { turn: 1, reason: { kind: "interrupted" } } },
  { type: "turn/start", seq: 3, time: 0, data: { turn: 2 } },
  { type: "user/message", seq: 4, time: 0, data: prompt("next") },
];

/** A box that keeps Claude's log and what reached its stdin, once each, over any number of links. */
const box = {
  up: true,
  log: "",
  stdin: [] as Array<string>,
  counters: new Map<string, number>(),
  drops: [] as Array<() => void>,
  confirms: true,
};

/** One ssh to `box`: its attach plays the log and takes framed messages as the script does. */
const run: RunOnBox = (script) => {
  const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()];
  let drop = () => {};

  const done = new Promise<{ exitCode: number; signal: null }>((resolve) => {
    drop = () => resolve({ exitCode: 255, signal: null });
  });

  if (!script.includes("tail -c")) {
    return { ...fakeSubprocessHandle(), stdin, stdout, stderr };
  }

  box.drops.push(drop);

  if (!box.up) {
    drop();

    return { ...fakeSubprocessHandle(), stdin, stdout, stderr, done };
  }

  const from = Number(/tail -c \+(\d+)/.exec(script)?.[1]) - 1;
  stdout.write(`${READY}\n${Buffer.from(box.log).subarray(from).toString()}`);

  stdin.on("data", (frame) => {
    const [head = "", line = ""] = String(frame).split("\n");
    const [n = "", , client = ""] = head.split(" ");

    if (Number(n) > (box.counters.get(client) ?? 0)) {
      box.counters.set(client, Number(n));
      box.stdin.push(line);
    }

    if (box.confirms) {
      stderr.write(`${GOT}${n} ${client}\n`);
    }
  });

  return { ...fakeSubprocessHandle(), stdin, stdout, stderr, done };
};

const settle = async () => {
  for (let i = 0; i < 30; i++) {
    await tick();
  }
};

const record = (): HoldRecord => {
  const made = asHoldRecord({
    sessionId: "s",
    host: "box",
    name: "h",
    command: "claude",
    args: [],
    cwd: "/",
    procSpec: fakeSpec(),
    offset: 0,
    startedAt: 1,
  });

  assert.ok(made, "a record from an older plugin, without the new fields, still reads");

  return made;
};

/** What holds.json says about the session once `ready` accepts it. Polled for less than the second
 *  the position may wait: a dsh killed right after a message must find it on file. */
const onFile = async (ready: (r: HoldRecord) => boolean, ms = 900) => {
  const until = Date.now() + ms;
  let read = asHoldRecord((await loadHolds(stateDir)).s);

  while (!(read && ready(read)) && Date.now() < until) {
    await tick();
    read = asHoldRecord((await loadHolds(stateDir)).s);
  }

  return read;
};

/** A dsh starting on what the last one left: its adapter and the session's reattached Claude. */
const boot = async () => {
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => fakeSession({ snapshotEvents: () => events }) },
    }),
    Config({ sshHost: "box" }),
  );

  // One map for every adapter in a process; a new dsh starts with none of the old one's.
  adapter.processes.clear();
  adapter.stateDir = stateDir;
  adapter.runnerFor = () => run;
  adapter.sendInitialize = async () => {};

  adapter.reconnectBridge = async () => true;
  adapter.drainAdopted = async () => true;
  await adapter.adoptHolds();
  await settle();
  const proc = adapter.processes.get(registryKey(adapter.providerId, "s"));
  assert.ok(proc);

  /** Which messages the session's next turn puts on Claude's stdin. */
  const nextTurn = () =>
    adapter
      .continuationFor({
        ...userTurn("s"),
        sessionId: asSessionId("s"),
        messages: [prompt("typed while down"), prompt("next")],
      })
      .options.messages?.map((m) => m.id);

  return { adapter, proc, nextTurn };
};

const line = userTurnLine("typed while down");

const promptsAtClaude = () => box.stdin.filter((l) => l.includes("typed while down")).length;

const busy = (on: boolean) =>
  writeFileSync(join(stateDir, "busy.json"), JSON.stringify(on ? ["s"] : []));

await saveHold(stateDir, "s", record());

{
  const first = await boot();
  box.up = false;
  box.drops.at(-1)?.();
  await settle();
  first.proc.write(line);
  assert.equal(
    (await onFile((r) => r.unsent.length > 0))?.unsent.length,
    1,
    "kept on file at once",
  );

  assert.equal(
    statSync(join(stateDir, "holds.json")).mode & 0o777,
    0o600,
    "the file holds prompt text now",
  );

  // Killed here. A background task finishes on the box, which comes back with the next dsh. Its
  // confirmation is lost, so the dsh after that sends the prompt a third time.
  busy(true);
  box.up = true;
  box.confirms = false;
  box.log = '{"type":"system","subtype":"task_notification","task_id":"b1","status":"completed"}\n';
  const second = await boot();
  assert.equal(promptsAtClaude(), 1, "the box gets the prompt after the restart");
  assert.ok(second.proc.hasTurnOutput());
  assert.deepEqual(second.nextTurn(), ["next"], "and dsh's log does not send it again");
  box.confirms = true;
  const third = await boot();
  assert.equal(promptsAtClaude(), 1, "a copy is dropped by the box");
  assert.deepEqual(third.nextTurn(), ["next"]);
  assert.deepEqual((await onFile((r) => r.unsent.length === 0, 20_000))?.unsent, []);
}

{
  // The box has confirmed it and Claude is quiet in a long tool: still sent, dsh dies again.
  box.log = "";
  const saved = record();
  saved.prompted = true;
  await saveHold(stateDir, "s", saved);
  const quiet = await boot();
  assert.equal(quiet.proc.hasTurnOutput(), false);
  assert.deepEqual(
    quiet.nextTurn(),
    ["next"],
    "a prompt Claude has and is silent on goes out once",
  );

  // Its result was used: whatever the next cut turn holds was never handed over.
  box.log = '{"type":"result","subtype":"success"}\n';
  await saveHold(stateDir, "s", saved);
  const over = await boot();
  await over.proc.nextEvent();
  assert.equal((await onFile((r) => !r.prompted, 20_000))?.prompted, false);
}

{
  box.stdin = [];
  busy(false);
  box.log = '{"type":"control_request","request_id":"ask","request":{"subtype":"can_use_tool"}}\n';
  await saveHold(stateDir, "s", record());
  const first = await boot();
  assert.equal((await first.proc.nextEvent())?.type, "control_request");
  box.up = false;
  box.drops.at(-1)?.();
  await settle();
  first.proc.write('{"type":"control_response","response":{"request_id":"ask"}}\n');
  const saved = await onFile((r) => r.unsent.length > 0);
  assert.equal(saved?.offset, box.log.length, "the answer and the used request are saved together");
  box.up = true;
  const second = await boot();
  assert.equal(second.proc.queue.lines.length, 0, "an answered approval is not asked again");

  assert.deepEqual(
    box.stdin,
    ['{"type":"control_response","response":{"request_id":"ask"}}'],
    "and Claude gets the answer, once",
  );
}

{
  // An End nobody could deliver for a week is given up at the next start; a newer one is kept.
  box.up = false;
  const day = 24 * 60 * 60 * 1000;
  const week = { ...record(), name: "h8", ending: Date.now() - 8 * day };
  const recent = { ...record(), name: "h6", ending: Date.now() - 6 * day };
  await saveHold(stateDir, "h8", week);
  await saveHold(stateDir, "h6", recent);
  await boot();

  for (const end = Date.now() + 20_000; Date.now() < end && (await loadHolds(stateDir)).h8;) {
    await tick();
  }

  assert.deepEqual(Object.keys(await loadHolds(stateDir)).toSorted(), ["h6", "s"]);
  const log = readFileSync(join(stateDir, "resume.log"), "utf8");
  assert.equal(log.match(/gave up ending hold h8 on box/g)?.length, 1);
  assert.doesNotMatch(log, /gave up ending hold h6/);
  box.up = true;
}

{
  // Ended while the box is away: nothing goes to a Claude that is to end, and its text is not kept.
  box.stdin = [];
  const ended = await boot();
  box.up = false;
  box.drops.at(-1)?.();
  await settle();
  ended.proc.write(line);
  await onFile((r) => r.unsent.length > 0);
  ended.proc.kill();

  for (const end = Date.now() + 20_000; Date.now() < end && (await loadHolds(stateDir)).s;) {
    await tick();
  }

  const kept = asHoldRecord((await loadHolds(stateDir)).h);
  assert.deepEqual(kept?.unsent, []);
  assert.ok(!readFileSync(join(stateDir, "holds.json"), "utf8").includes("typed while down"));
  assert.ok(Math.abs(Date.now() - (kept?.ending ?? 0)) < 60_000);
}

rmSync(stateDir, { recursive: true, force: true });

console.log("box unsent ok");

process.exit(0); // the fake attaches never end
