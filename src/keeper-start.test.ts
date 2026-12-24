// A keeper that is slow to start (a box under load), one that ends before it listens, and one that
// comes up after its turn gave up on it.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { lazyHandle, pidAlive, readKeeperInfo, spawnKeeper } from "./process.js";
import { tempDir } from "./test-tmp.js";

/** A keeper spec whose Claude is a stand-in that waits for ever. */
const specFor = (cwd: string) => ({
  command: process.execPath,
  args: ["-e", "setInterval(() => {}, 1000)"],
  cwd,
  env: { PATH: process.env.PATH ?? "" },
  sessionId: "s-start",
});

/** Starts the keeper `ms` late, as a loaded box does. */
const lateBy = (ms: number) => (argv: Array<string>) => {
  setTimeout(() => {
    spawn(argv[0]!, argv.slice(1), { detached: true, stdio: "ignore" }).unref();
  }, ms);
};

const slowDir = tempDir("omc-keeper-slow-");
const goneDir = tempDir("omc-keeper-gone-");
const lateDir = tempDir("omc-keeper-late-");
const stopDir = tempDir("omc-keeper-stop-");
const dropDir = tempDir("omc-keeper-drop-");
const keeperJs = fileURLToPath(new URL("./keeper.js", import.meta.url));
const upDir = tempDir("omc-keeper-up-");

await Promise.all([
  // Nine seconds: past the eight a new keeper once had.
  (async () => {
    const h = await spawnKeeper(slowDir, specFor(slowDir), lateBy(9000));

    h.terminate();
    await h.done;
  })(),

  // It ended without ever listening: said at once, not after the whole wait.
  (async () => {
    const started = Date.now();

    await assert.rejects(
      spawnKeeper(goneDir, specFor(goneDir), (_argv, onGone) => {
        onGone();
      }),
      /did not answer/,
    );
    assert.ok(Date.now() - started < 5000, "a keeper that ended is not waited for");
  })(),

  // Given up on before it started: it finds no spec and starts no Claude.
  (async () => {
    await assert.rejects(
      spawnKeeper(lateDir, specFor(lateDir), lateBy(1500), 300),
      /did not answer/,
    );
    await sleep(4000);
    assert.equal(existsSync(join(lateDir, "keeper.json")), false, "no Claude was started");
  })(),

  // Stopped before it started: over at once, and no Claude is started later.
  (async () => {
    const started = Date.now();
    const start = new AbortController();

    const h = lazyHandle(
      spawnKeeper(stopDir, specFor(stopDir), lateBy(1500), 60_000, start.signal),
      () => start.abort(),
    );

    assert.equal(h.starting?.(), true);
    h.terminate();
    await h.done;
    assert.equal(h.starting?.(), false);
    assert.ok(Date.now() - started < 1400, "before the keeper was even launched");
    await sleep(4000);
    assert.equal(existsSync(join(stopDir, "keeper.json")), false, "no Claude was started");
  })(),

  // Called off between the keeper reading its spec and writing its record: it ends the Claude it has
  // just started. Naming the spec as the stale socket has the keeper remove it right after the read.
  (async () => {
    const spec = join(dropDir, "spec.json");
    writeFileSync(spec, JSON.stringify({ ...specFor(dropDir), sock: spec }));

    const [code] = await once(
      spawn(process.execPath, [keeperJs, dropDir], { stdio: "ignore" }),
      "exit",
    );

    assert.equal(code, 0);
    const claudePid = readKeeperInfo(dropDir)?.claudePid ?? -1;
    assert.ok(claudePid > 0, "a Claude was started");

    for (let i = 0; i < 100 && pidAlive(claudePid); i++) {
      await sleep(50);
    }

    assert.equal(pidAlive(claudePid), false, "and ended");
  })(),

  // Called off, and the real handle turns up all the same: ended, with nothing written to it.
  (async () => {
    let ended = 0;
    let wrote = "";
    const stdin = new PassThrough();
    stdin.on("data", (d) => (wrote += String(d)));

    const real = {
      stdin,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      done: Promise.resolve({ exitCode: 0, signal: null }),
      terminate: () => {
        ended += 1;
      },
    };

    let arrive: (() => void) | undefined;

    const h = lazyHandle(
      new Promise((resolve) => {
        arrive = () => resolve(real);
      }),
      () => {},
    );

    h.stdin.write("prompt\n");
    h.terminate();
    assert.equal((await h.done).exitCode, -1, "over before the real one is there");
    arrive?.();
    await sleep(20);
    assert.deepEqual([ended, wrote], [1, ""]);
  })(),

  // Given up on with its Claude running: that Claude is ended.
  (async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });

    const ended = once(child, "exit");

    await assert.rejects(
      spawnKeeper(upDir, specFor(upDir), (_argv, onGone) => {
        // What a keeper leaves on disk once its Claude runs and before it listens.
        writeFileSync(
          join(upDir, "keeper.json"),
          JSON.stringify({ pid: child.pid, claudePid: child.pid, sessionId: "s-start" }),
        );
        onGone();
      }),
      /did not answer/,
    );
    await ended;
    assert.equal(pidAlive(child.pid!), false);
    assert.equal(readKeeperInfo(upDir)?.claudePid, child.pid);
  })(),
]);

console.log("keeper-start tests passed");

process.exit(0);
