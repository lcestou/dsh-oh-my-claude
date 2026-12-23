// A keeper that is slow to start (a box under load), one that ends before it listens, and one that
// comes up after its turn gave up on it.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
