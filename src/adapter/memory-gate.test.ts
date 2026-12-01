// The memory gate holds a local spawn until the box has room, serializes a burst so the spawns
// cannot all pass on one reading, and gives up with the last reading when room never comes.
import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { GROW_MS, MemoryGate, readMemAvailableMb } from "./memory-gate.js";

const SETTINGS = { reserveMb: 3000, perChildMb: 700, maxWaitMs: 60_000 };

/** A fake clock the reader and the gate share; each poll moves it by `step`. */
function clock() {
  let t = 1_000_000;

  return {
    now: () => t,
    /** Moves the clock forward. */
    advance: (ms: number) => {
      t += ms;
    },
  };
}

// Passes at once when there is room, and records nothing when the gate is off.
{
  const c = clock();
  const gate = new MemoryGate(async () => 10_000, 1, c.now);
  assert.deepEqual(await gate.admit(SETTINGS), { kind: "ok" });
}

// Reserve 0 turns it off: even with no memory at all the spawn goes ahead without a read.
{
  let reads = 0;
  const gate = new MemoryGate(async () => {
    reads += 1;

    return 0;
  }, 1);
  assert.deepEqual(await gate.admit({ ...SETTINGS, reserveMb: 0 }), { kind: "ok" });
  assert.equal(reads, 0);
}

// No meminfo (macOS, Windows): no gate.
{
  const gate = new MemoryGate(async () => undefined, 1);
  assert.deepEqual(await gate.admit(SETTINGS), { kind: "ok" });
}

// Waits while short, then passes once memory frees; onWait brackets the wait exactly once.
{
  const c = clock();
  const readings = [1000, 1500, 5000];
  const gate = new MemoryGate(
    async () => {
      c.advance(2000);

      return readings.shift() ?? 5000;
    },
    1,
    c.now,
  );
  const waits: Array<boolean> = [];
  assert.deepEqual(await gate.admit(SETTINGS, undefined, (w) => waits.push(w)), { kind: "ok" });
  assert.deepEqual(waits, [true, false]);
  assert.equal(readings.length, 0);
}

// A burst of three on one steady reading of 4500 MB: the first passes (4500 >= 3000), the second
// sees 4500 - 700 = 3800 and passes, the third sees 4500 - 1400 = 3100 and passes, a fourth sees
// 2400 and waits. Once GROW_MS has passed the earlier spawns are assumed to show in the reading.
{
  const c = clock();
  const gate = new MemoryGate(async () => 4500, 1, c.now);
  const results = await Promise.all([1, 2, 3].map(() => gate.admit(SETTINGS)));
  assert.deepEqual(
    results.map((r) => r.kind),
    ["ok", "ok", "ok"],
  );

  const ctl = new AbortController();
  let waited = false;
  const fourth = gate.admit(SETTINGS, ctl.signal, (w) => {
    if (w) {
      waited = true;
      // Free the room the way time would: the earlier spawns age past GROW_MS.
      c.advance(GROW_MS);
    }
  });
  assert.deepEqual(await fourth, { kind: "ok" });
  assert.ok(waited, "the fourth spawn waited for the first three to settle");
}

// Four arriving together on one reading: three pass, the fourth cannot, and gives up.
{
  const c = clock();
  const gate = new MemoryGate(
    async () => {
      c.advance(100);

      return 4500;
    },
    1,
    c.now,
  );
  const results = await Promise.all(
    [1, 2, 3, 4].map(() => gate.admit({ ...SETTINGS, maxWaitMs: 1000 })),
  );
  assert.deepEqual(
    results.map((r) => r.kind),
    ["ok", "ok", "ok", "timeout"],
  );
}

// Times out with the last reading when room never comes, and records nothing.
{
  const c = clock();
  const gate = new MemoryGate(
    async () => {
      c.advance(2000);

      return 1200;
    },
    1,
    c.now,
  );
  const r = await gate.admit({ ...SETTINGS, maxWaitMs: 10_000 });
  assert.deepEqual(r, { kind: "timeout", availableMb: 1200 });
}

// A stop while waiting rejects with the abort reason and ends the wait.
{
  const gate = new MemoryGate(async () => 100, 50);
  const ctl = new AbortController();
  const waits: Array<boolean> = [];
  const p = gate.admit(SETTINGS, ctl.signal, (w) => waits.push(w));
  setTimeout(() => ctl.abort(new Error("stopped")), 10);
  await assert.rejects(p, /stopped/);
  assert.deepEqual(waits, [true, false]);
}

// A stop while queued behind another admission rejects too, and the queue keeps its order: the
// admission behind the stopped one still waits for the first to finish.
{
  let free = 100;
  const gate = new MemoryGate(async () => free, 5);
  const first = gate.admit(SETTINGS);
  const ctl = new AbortController();
  const second = gate.admit(SETTINGS, ctl.signal);
  let thirdDone = false;
  const third = gate.admit(SETTINGS).then((r) => {
    thirdDone = true;

    return r;
  });
  ctl.abort(new Error("stopped"));
  await assert.rejects(second, /stopped/);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(thirdDone, false, "the third must not pass while the first is still checking");
  free = 100_000;
  assert.equal((await first).kind, "ok");
  assert.equal((await third).kind, "ok");
}

// The reader: MemAvailable in kB becomes MB; a missing file or line reads as undefined.
{
  const dir = tempDir("omc-meminfo");
  const file = join(dir, "meminfo");
  writeFileSync(file, "MemTotal:       49152000 kB\nMemAvailable:    4194304 kB\n");
  assert.equal(await readMemAvailableMb(file), 4096);
  writeFileSync(file, "MemTotal:       49152000 kB\n");
  assert.equal(await readMemAvailableMb(file), undefined);
  assert.equal(await readMemAvailableMb(join(dir, "absent")), undefined);
}

// The adapter: a spawn held past the longest wait fails the turn with free memory and the reserve
// named, a stop ends the hold as an abort, and either way the status row is cleared.
{
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({}),
    Config({ spawnReserveMb: 3000, spawnMaxWaitMs: 60_000 }),
  );
  adapter.stateDir = tempDir("omc-gate-");
  const c = clock();
  adapter.memoryGate = new MemoryGate(
    async () => {
      c.advance(30_000);

      return 1200;
    },
    1,
    c.now,
  );
  // SAFETY: test fixture, the fields admitSpawn reads
  const options = { sessionId: "s1", messages: [] } as unknown as Parameters<
    ClaudeCodeAdapter["admitSpawn"]
  >[0];
  await assert.rejects(adapter.admitSpawn(options), (e: Error) => {
    assert.match(e.message, /1200 MB/);
    assert.match(e.message, /3000 MB reserve/);

    return true;
  });
  assert.equal(adapter.liveTurn.has("s1"), false);

  adapter.memoryGate = new MemoryGate(async () => 100, 20);
  const ctl = new AbortController();
  const held = adapter.admitSpawn({ ...options, signal: ctl.signal });
  await new Promise((r) => setTimeout(r, 5));
  // The row names the wait.
  assert.ok("memoryWaitMs" in adapter.liveTurnReply("s1"));
  ctl.abort();
  await assert.rejects(held, (e: Error & { failure?: { code?: string } }) => {
    assert.equal(e.failure?.code, "ABORTED");

    return true;
  });
  assert.equal(adapter.liveTurn.has("s1"), false);
}

console.log("memory-gate: ok");
