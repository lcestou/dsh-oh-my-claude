import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  attachKeeper,
  KEEPER_RUNTIME_FLAGS,
  keeperHolder,
  pidAlive,
  readKeeperInfo,
  spawnKeeper,
} from "./process.js";
import { tempDir } from "./test-tmp.js";
import { setTimeout as sleep } from "node:timers/promises";

// A stand-in for claude: echoes each stdin line at once and again 300 ms later, exits on "quit".
const fake = `
process.stdin.setEncoding("utf8");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (line === "quit") process.exit(3);
    process.stdout.write("echo:" + line + "\\n");
    setTimeout(() => process.stdout.write("late:" + line + "\\n"), 300);
  }
});
`;

const dir = tempDir("omc-keeper-");

const lines = (r: NodeJS.ReadableStream) => {
  const out: Array<string> = [];
  createInterface({ input: r, crlfDelay: Infinity }).on("line", (l) => out.push(l));

  return out;
};

const wait = (ms: number) => sleep(ms);

/** Poll `check` every 50 ms for up to 5 s: a loaded box can take seconds to start a keeper. The
 *  assertion after each call still decides; this only stops a fixed wait from guessing too short. */
const until = async (check: () => boolean) => {
  const end = Date.now() + 5000;

  while (!check() && Date.now() < end) {
    await wait(50);
  }
};

let launched: ReadonlyArray<string> = [];

const h1 = await spawnKeeper(
  dir,
  {
    command: process.execPath,
    args: ["-e", fake],
    cwd: dir,
    env: { PATH: process.env.PATH ?? "" },
    sessionId: "s-test",
  },
  (argv) => {
    launched = argv;
    const c = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
    c.unref();
  },
);

assert.deepEqual(
  launched.slice(1, 1 + KEEPER_RUNTIME_FLAGS.length),
  [...KEEPER_RUNTIME_FLAGS],
  "the keeper starts with its runtime flags ahead of the script",
);

const out1 = lines(h1.stdout);

h1.stdin.write("a\n");

await until(() => out1.length >= 2);

assert.deepEqual(out1, ["echo:a", "late:a"], "attached client sees both lines");

const info = readKeeperInfo(dir);

assert.ok(info && pidAlive(info.pid), "keeper alive with info file");

assert.equal(
  JSON.parse(readFileSync(join(dir, "holder.json"), "utf8")).pid,
  process.pid,
  "an attach records the process that holds the keeper",
);

assert.equal(keeperHolder(dir), undefined, "which is no other process's keeper to this one");

assert.equal(info.sessionId, "s-test");

// A second attach replaces the first (what a restarted dsh does) and gets what came after.
h1.stdin.write("b\n");

await until(() => out1.includes("echo:b"));

const h2 = await attachKeeper(dir, 2000);
const out2 = lines(h2.stdout);

await until(() => out2.includes("late:b"));

assert.ok(out2.includes("late:b"), `second client received the late line: ${JSON.stringify(out2)}`);

h2.stdin.write("quit\n");

const exit = await h2.done;

assert.equal(exit.exitCode, 3, "exit code reaches the attached client");

await until(() => readKeeperInfo(dir)?.exit?.code === 3);

assert.equal(readKeeperInfo(dir)?.exit?.code, 3, "exit recorded in keeper.json");

// keeper.log records startup, attach/detach, kill, and child exit for post-mortem evidence
const logDir = tempDir("omc-keeper-log-");

await spawnKeeper(
  logDir,
  {
    command: process.execPath,
    args: ["-e", fake],
    cwd: logDir,
    env: { PATH: process.env.PATH ?? "" },
    sessionId: "s-log",
  },
  (argv) => {
    const c = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
    c.unref();
  },
);

/** How many clients keeper.log has seen attach so far; 0 before the log exists. */
const attaches = () => {
  try {
    return readFileSync(join(logDir, "keeper.log"), "utf8").split("attach buffered=").length - 1;
  } catch {
    return 0;
  }
};

// spawnKeeper's own client attaches on its own time; the raw socket must come after it, or that
// late attach displaces the raw socket instead.
await until(() => attaches() >= 1);

// Attach with a raw socket so we can explicitly close it and trigger the detach log.
const net = await import("node:net");
const sock = new net.Socket();

// The keeper may close first, with its hello still unread here: a reset, and not what is tested.
sock.on("error", () => {});

await new Promise<void>((resolve) => {
  sock.connect(join(logDir, "keeper.sock"), () => resolve());
});

sock.write(`${JSON.stringify({ t: "hello" })}\n`);

await until(() => attaches() >= 2);

sock.end();

await until(() => readFileSync(join(logDir, "keeper.log"), "utf8").includes("detach buffered="));

const logContent = readFileSync(join(logDir, "keeper.log"), "utf8");

assert.ok(logContent.includes("start pid="), "keeper.log has start line");

assert.ok(logContent.includes("attach buffered="), "keeper.log has attach line");

assert.ok(logContent.includes("detach buffered="), "keeper.log has detach line");

// The raw socket above replaced hLog's client, and the keeper destroyed the one it displaced.
// `hLog.terminate()` would write its kill into that dead socket, so the keeper would never hear
// it and would outlive the run holding its child (it ignores SIGTERM by design). Kill it over a
// live socket instead. 2026-09-14: 925 of these had piled up, one per test run.
const hLogKill = await attachKeeper(logDir, 2000);

hLogKill.terminate();

await hLogKill.done;

// Send kill to set endedBy=client, then check keeper.json.
const logDir2 = tempDir("omc-keeper-log2-");

const h4 = await spawnKeeper(
  logDir2,
  {
    command: process.execPath,
    args: ["-e", fake],
    cwd: logDir2,
    env: { PATH: process.env.PATH ?? "" },
    sessionId: "s-log2",
  },
  (argv) => {
    const c = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
    c.unref();
  },
);

await wait(50);

h4.terminate();

await h4.done;

await until(() => readKeeperInfo(logDir2)?.endedBy === "client");

const info4 = readKeeperInfo(logDir2);

assert.equal(info4?.endedBy, "client", "endedBy is client after kill message");

console.log("keeper-log ok");

// A respawn into the same directory must attach to the new keeper, not the old one still
// listening for its last 3 s (the model-switch race of 2026-09-06).
const raceDir = tempDir("omc-keeper-race-");

const spawnInto = (d: string) =>
  spawnKeeper(
    d,
    {
      command: process.execPath,
      args: ["-e", fake],
      cwd: d,
      env: { PATH: process.env.PATH ?? "" },
      sessionId: "s-race",
    },
    (argv) => {
      const c = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
      c.unref();
    },
  );

const old = await spawnInto(raceDir);
const oldPid = readKeeperInfo(raceDir)?.pid;

old.terminate(); // the old keeper keeps listening for ~3 s after its child exits

const fresh = await spawnInto(raceDir);
const freshOut = lines(fresh.stdout);

fresh.stdin.write("c\n");

await until(() => freshOut.includes("echo:c"));

assert.ok(
  freshOut.includes("echo:c"),
  `new handle talks to the new keeper: ${JSON.stringify(freshOut)}`,
);

const freshPid = readKeeperInfo(raceDir)?.pid;

assert.ok(freshPid && freshPid !== oldPid, `new keeper has its own pid (${oldPid} → ${freshPid})`);

// The order a loaded box produces: the new keeper is up before the old one reads its kill. Forced
// here by ending the old Claude only after the respawn. The old keeper must then leave the new
// one's record and socket alone, or a dsh restart reads the directory as dead and drops the live
// Claude, or finds no socket to attach to.
const raceDir2 = tempDir("omc-keeper-race2-");
const old2 = await spawnInto(raceDir2);
const old2Pid = readKeeperInfo(raceDir2)?.pid;
const fresh2 = await spawnInto(raceDir2);
const fresh2Pid = readKeeperInfo(raceDir2)?.pid;

assert.ok(fresh2Pid && fresh2Pid !== old2Pid, "second keeper wrote its record");

old2.terminate();

await old2.done;

await until(() => !pidAlive(old2Pid ?? -1));

assert.ok(!pidAlive(old2Pid ?? -1), "old keeper left after its Claude");

const info2 = readKeeperInfo(raceDir2);

assert.equal(info2?.pid, fresh2Pid, "the old keeper's exit does not overwrite the new record");

assert.equal(info2?.exit, null, "the record still says the new Claude runs");

const again = await attachKeeper(raceDir2, 2000);
const againOut = lines(again.stdout);

again.stdin.write("d\n");

await until(() => againOut.includes("echo:d"));

assert.ok(againOut.includes("echo:d"), "a later attach still reaches the new keeper's socket");

await fresh2.done; // the re-attach replaced this connection

again.terminate();

await again.done;

fresh.terminate();

await fresh.done;

console.log("keeper-respawn ok");

// Leave no keeper behind: every handle above is ended here.
for (const h of [h1, h2]) {
  try {
    h.terminate();
  } catch {
    // Already gone: the cleanup only makes sure nothing outlives the case.
  }
}

await Promise.race([h1.done, wait(3000)]);

// A `claude` that cannot start (not installed, moved) exits -1 with no output; the keeper sends the
// spawn error as a stderr line first, so the turn names the cause instead of "no output".
const missingDir = tempDir("omc-keeper-missing-");

const hm = await spawnKeeper(
  missingDir,
  {
    command: join(missingDir, "no-such-claude"),
    args: [],
    cwd: missingDir,
    env: { PATH: process.env.PATH ?? "" },
    sessionId: "s-missing",
  },
  (argv) => {
    const c = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" });
    c.unref();
  },
);

const errMissing = lines(hm.stderr);
const exitMissing = await hm.done;

await until(() => errMissing.length > 0);

assert.equal(exitMissing.exitCode, -1, "a spawn failure reads as exit -1");

assert.ok(
  errMissing.some((l) => l.includes("ENOENT")),
  `the spawn error reaches stderr: ${JSON.stringify(errMissing)}`,
);

// And prove it. A keeper survives its child by 3 s so an attached client can read the exit, so
// poll rather than assert once. Without this the leak above was invisible: the suite passed
// green while every run left a keeper and a `claude` behind for the box to accumulate.
const pids = [
  oldPid,
  old2Pid,
  ...[dir, logDir, logDir2, raceDir, raceDir2, missingDir].map((d) => readKeeperInfo(d)?.pid),
].filter((p): p is number => typeof p === "number");

const deadline = Date.now() + 8000;
let alive = pids.filter((p) => pidAlive(p));

while (alive.length > 0 && Date.now() < deadline) {
  await wait(200);
  alive = pids.filter((p) => pidAlive(p));
}

assert.deepEqual(alive, [], `keepers outlived the test: ${alive.join(", ")}`);

console.log("keeper-cleanup ok");
