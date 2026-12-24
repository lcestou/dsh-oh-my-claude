// A reply a shutting-down dsh read but never used reaches the next dsh (automagik#62). The old
// dsh stays attached to the keeper until it exits, reading Claude's lines with no turn left to
// use them; the keeper used to forget a line once sent, so the restarted dsh's replay was empty
// and the reply was gone. Now a line stays until a turn acknowledges it.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { attachKeeper, pidAlive, readKeeperInfo, spawnKeeper } from "./process.js";
import { tempDir } from "./test-tmp.js";
import { setTimeout as sleep } from "node:timers/promises";

// A stand-in for claude: on "go", a turn's five lines, the last one its result.
const fake = `
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  if (!String(d).includes("go")) return;
  ["system", "assistant-1", "tool", "assistant-2", "result"].forEach((name, i) =>
    setTimeout(() => process.stdout.write(JSON.stringify({ type: name }) + "\\n"), 40 * i));
});
`;

const wait = (ms: number) => sleep(ms);

/** Poll `check` every 50 ms for up to 5 s, as in `keeper.test.ts`: a loaded box can take seconds to
 *  start a keeper. The assertion after each call still decides. */
const until = async (check: () => boolean) => {
  const end = Date.now() + 5000;

  while (!check() && Date.now() < end) {
    await wait(50);
  }
};

const lines = (r: NodeJS.ReadableStream) => {
  const out: Array<string> = [];
  createInterface({ input: r, crlfDelay: Infinity }).on("line", (l) =>
    out.push(JSON.parse(l).type),
  );

  return out;
};

const dir = tempDir("omc-replay-");

const a = await spawnKeeper(
  dir,
  {
    command: process.execPath,
    args: ["-e", fake],
    cwd: dir,
    env: { PATH: process.env.PATH ?? "" },
    sessionId: "s-replay",
  },
  (argv) => {
    const c = spawn(argv[0] ?? "", argv.slice(1), { detached: true, stdio: "ignore" });
    c.unref();
  },
);

// Client A: reads every line, but its turn uses only the first two, then dsh shuts down.
const seenByA = lines(a.stdout);

a.stdin.write("go\n");

await until(() => seenByA.length >= 5);

assert.deepEqual(
  seenByA,
  ["system", "assistant-1", "tool", "assistant-2", "result"],
  "A read the whole turn",
);

a.ack?.(0);

a.ack?.(1);

// An ack sends no reply, so there is nothing to poll for: this fixed wait lets it reach the keeper.
await wait(100);

// Client B, the restarted dsh, replaces A and is replayed what no turn used.
const b = await attachKeeper(dir, 2000);
const seenByB = lines(b.stdout);

await until(() => seenByB.length >= 3);

assert.deepEqual(
  seenByB,
  ["tool", "assistant-2", "result"],
  "B gets the lines A read but never used, and only those",
);

// Used by B, they are gone: the next attach gets nothing again.
b.ack?.(0);

b.ack?.(1);

b.ack?.(2);

await wait(100);

// A dsh still busy booting connects some time before it says hello. What Claude writes in between
// waits its turn: sent at once it overtook the older lines of the replay, and was then forgotten.
const early = connect(join(dir, "keeper.sock"));

const seenEarly: Array<string> = [];

createInterface({ input: early, crlfDelay: Infinity }).on("line", (l) => {
  const msg = JSON.parse(l);
  seenEarly.push(msg.t === "out" ? JSON.parse(msg.line).type : msg.t);
});

early.write(`${JSON.stringify({ t: "in", line: "go\n" })}\n`);

// Nothing to poll for on the side that must stay silent: long enough for the turn's five lines.
await wait(400);

const beforeHello = [...seenEarly];

early.write(`${JSON.stringify({ t: "hello" })}\n`);

await until(() => seenEarly.length >= 6);

assert.deepEqual(beforeHello, [], "no line goes out ahead of the hello");

assert.deepEqual(
  seenEarly,
  ["hello", "system", "assistant-1", "tool", "assistant-2", "result"],
  "and every one follows it, in order",
);

const c = await attachKeeper(dir, 2000);
const seenByC = lines(c.stdout);

await wait(300);

assert.deepEqual(seenByC, [], "a line a turn used is not replayed");

// A prompt Claude has not answered yet is on record for the next dsh, which must not send it again
// from its own log. Its result clears that, but only once a turn has used it.
const prompted = () => readKeeperInfo(dir)?.prompted;

assert.equal(prompted(), false, "nothing handed over yet");

assert.equal(readKeeperInfo(dir)?.unheard, true, "nor ever");

c.stdin.write('{"type":"user","text":"wait"}\n');

await until(() => prompted() === true);

assert.equal(prompted(), true, "a prompt is on record before Claude writes anything");

c.stdin.write("go\n");

await until(() => seenByC.length >= 5);

assert.equal(prompted(), true, "a result nobody used clears nothing");

for (let i = 0; i < 5; i++) {
  c.ack?.(i);
}

await until(() => prompted() === false);

assert.equal(prompted(), false, "its result, used, does");

assert.equal(readKeeperInfo(dir)?.unheard, false, "but Claude has heard one");

// A result from before the prompt, read after it, ends an older turn.
c.stdin.write("go\n");

await until(() => seenByC.length >= 10);

c.stdin.write('{"type":"user","text":"wait"}\n');

await until(() => prompted() === true);

for (let i = 5; i < 10; i++) {
  c.ack?.(i);
}

await wait(300);

assert.equal(prompted(), true, "an older result does not clear a newer prompt");

console.log("keeper-replay ok");

c.terminate();

await Promise.race([c.done, wait(3000)]);

const pid = readKeeperInfo(dir)?.pid;
const deadline = Date.now() + 8000;
const keeperAlive = () => pid !== undefined && pidAlive(pid);

while (keeperAlive() && Date.now() < deadline) {
  await wait(200);
}

assert.ok(!keeperAlive(), "the keeper is gone");

rmSync(dir, { recursive: true, force: true });
