// The memory gate holds a local spawn until the box has room, serializes a burst so the spawns
// cannot all pass on one reading, and gives up with the last reading when room never comes.
import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import {
  effectiveReserveMb,
  gateSettingsOf,
  GROW_MS,
  MemoryGate,
  parseVmStat,
  readMemAvailableMb,
} from "./memory-gate.js";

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

// Starts that queue behind one another give up at the limit too, not one limit after the other.
{
  const c = clock();

  const gate = new MemoryGate(
    async () => {
      c.advance(500);

      return 0;
    },
    1,
    c.now,
  );

  const from = c.now();

  const waits = await Promise.all(
    [1, 2, 3].map(async () => [(await gate.admit(SETTINGS)).kind, c.now() - from] as const),
  );

  for (const [kind, waited] of waits) {
    assert.equal(kind, "timeout");
    assert.ok(waited <= SETTINGS.maxWaitMs + 5000, `gave up after ${waited} ms`);
  }
}

// Reserve 0 turns it off: even with no memory at all the spawn goes ahead without a read.
{
  let reads = 0;

  const gate = new MemoryGate(async () => {
    reads += 1;

    return 0;
  }, 1);

  assert.deepEqual(await gate.admit({ ...SETTINGS, reserveMb: 0 }), {
    kind: "ok",
  });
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

// A burst of three on one steady reading of 5200 MB, each spawn counting itself: the first leaves
// 5200 - 700 = 4500 and passes, the second 3800, the third 3100, a fourth would leave 2400 and
// waits. Once GROW_MS has passed the earlier spawns are assumed to show in the reading.
{
  const c = clock();
  const gate = new MemoryGate(async () => 5200, 1, c.now);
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

      return 5200;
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
  const third = gate.admit(SETTINGS);

  ctl.abort(new Error("stopped"));
  await assert.rejects(second, /stopped/);
  assert.equal(
    await Promise.race([third, delay(30, "pending")]),
    "pending",
    "the third must not pass while the first is still checking",
  );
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

// The adapter reads its settings from the hints store Settings writes, per spawn. Off (the default)
// spawns without reading memory; on, a spawn held past the longest wait fails the turn with free
// memory and the reserve named, a stop ends the hold as an abort, and either way the status row is
// cleared; switched off again, the next spawn passes without a reading.
{
  const stateDir = process.env.DSH_OMC_STATE_DIR;
  assert.ok(stateDir, "run with DSH_OMC_STATE_DIR set to a temp dir: this test writes hints.json");
  const hints = join(stateDir, "hints.json");
  const adapter = new ClaudeCodeAdapter(fakePluginContext({}), Config({}));
  let reads = 0;

  /** A reader that counts its calls and always finds the box short. */
  const short = async () => {
    reads++;

    return 100;
  };

  adapter.memoryGate = new MemoryGate(short, 1);
  await adapter.admitSpawn("s0");
  assert.equal(reads, 0, "off by default: no memory read");

  writeFileSync(
    hints,
    JSON.stringify({ memoryGateOn: true, memoryGateReserveMb: 300, memoryGateWaitMin: 1 }),
  );
  const c = clock();
  adapter.memoryGate = new MemoryGate(
    async () => {
      c.advance(30_000);

      return 1200;
    },
    1,
    c.now,
  );

  await assert.rejects(adapter.admitSpawn("s1"), (e: Error) => {
    assert.match(e.message, /1200 MB/);
    assert.match(e.message, /300 MB reserve/);
    // The reason is the estimate: 1200 MB free is above the reserve, so the message must say the
    // new process is what would not fit (seen live 2026-12-02: "10486 MB ... under the 3072 MB").
    assert.match(e.message, /counted at 1024 MB/);

    return true;
  });
  assert.equal(adapter.liveTurn.has("s1"), false);

  adapter.memoryGate = new MemoryGate(async () => 100, 20);
  const ctl = new AbortController();
  const held = adapter.admitSpawn("s1", ctl.signal);

  // The row names the wait. Polled rather than one fixed beat: under the parallel suite the
  // gate's first memory read took longer than 5 ms and the check failed now and then (2026-12-04).
  for (let i = 0; i < 200 && !("memoryWaitMs" in adapter.liveTurnReply("s1")); i++) {
    await delay(10);
  }

  assert.ok("memoryWaitMs" in adapter.liveTurnReply("s1"));
  ctl.abort();
  await assert.rejects(held, (e: Error & { failure?: { code?: string } }) => {
    assert.equal(e.failure?.code, "ABORTED");

    return true;
  });
  assert.equal(adapter.liveTurn.has("s1"), false);

  // A wait that ends in room leaves no status row behind when no turn had one (an aside or a
  // revive spawns outside a turn), and keeps the row a running turn owns, minus the wait.
  writeFileSync(
    hints,
    JSON.stringify({ memoryGateOn: true, memoryGateReserveMb: 1000, memoryGateWaitMin: 1 }),
  );

  /** A reader that finds the box short once, then roomy. */
  const thenRoom = () => {
    let n = 0;

    return async () => (n++ === 0 ? 100 : 5000);
  };

  adapter.memoryGate = new MemoryGate(thenRoom(), 1);
  await adapter.admitSpawn("aside");
  assert.equal(adapter.liveTurn.has("aside"), false, "no turn: no row left behind");

  adapter.liveTurn.set("turn", { at: 1, frameAt: 1 });
  adapter.memoryGate = new MemoryGate(thenRoom(), 1);
  await adapter.admitSpawn("turn");
  assert.equal(adapter.liveTurn.get("turn")?.memoryWaitAt, undefined, "the turn's row stays");
  adapter.liveTurn.delete("turn");

  // A hint change applies to the next spawn, with no restart.
  writeFileSync(hints, JSON.stringify({ memoryGateReserveMb: 1000 }));
  adapter.memoryGate = new MemoryGate(short, 1);
  reads = 0;
  await adapter.admitSpawn("s2");
  assert.equal(reads, 0, "switched off: no memory read");
}

// The hint reader: off unless the switch is on, defaults for unset fields, wait in minutes.
{
  const gb = 1024 ** 3;
  assert.equal(gateSettingsOf({}, 48 * gb).reserveMb, 0);
  assert.equal(gateSettingsOf({ memoryGateReserveMb: 2000 }, 48 * gb).reserveMb, 0);
  assert.deepEqual(gateSettingsOf({ memoryGateOn: true }, 48 * gb), {
    reserveMb: 3072,
    perChildMb: 1024,
    maxWaitMs: 600_000,
  });
  assert.deepEqual(
    gateSettingsOf(
      {
        memoryGateOn: true,
        memoryGateReserveMb: 5000,
        memoryGateChildMb: 500,
        memoryGateWaitMin: 2,
      },
      16 * gb,
    ),
    { reserveMb: 1310, perChildMb: 500, maxWaitMs: 120_000 },
  );
}

// macOS: free, inactive, speculative and purgeable pages count as usable; wired and active do not.
{
  const out = [
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                               10000.",
    "Pages active:                            500000.",
    "Pages inactive:                           50000.",
    "Pages speculative:                         4000.",
    "Pages wired down:                        200000.",
    "Pages purgeable:                           1536.",
  ].join("\n");

  // (10000 + 50000 + 4000 + 1536) * 16384 bytes = 1024 MB
  assert.equal(parseVmStat(out), 1024);
  assert.equal(parseVmStat("garbage"), undefined);
  // Under pressure every usable category can read zero: that is 0 MB free, not "no reading".
  assert.equal(
    parseVmStat("Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 0."),
    0,
  );
}

// The reserve is capped at 8% of total memory, so a small box is not held at a large box's number.
{
  const gb = 1024 ** 3;
  assert.equal(effectiveReserveMb(3072, 48 * gb), 3072);
  assert.equal(effectiveReserveMb(3072, 16 * gb), 1310);
  assert.equal(effectiveReserveMb(3072, 8 * gb), 655);
  assert.equal(effectiveReserveMb(0, 8 * gb), 0);
  assert.equal(effectiveReserveMb(500, 16 * gb), 500);
}

// Stop during a memory read still rejects: the read can take seconds (vm_stat on macOS).
{
  const ctl = new AbortController();

  const gate = new MemoryGate(async () => {
    ctl.abort(new Error("stopped"));

    return 100_000;
  }, 1);

  await assert.rejects(
    gate.admit({ reserveMb: 100, perChildMb: 10, maxWaitMs: 60_000 }, ctl.signal),
    /stopped/,
  );
}

// Only a Stop reads as a Stop: any other failure in the gate keeps its own error.
{
  const adapter = new ClaudeCodeAdapter(fakePluginContext({}), Config({}));
  const stateDir = process.env.DSH_OMC_STATE_DIR;
  assert.ok(stateDir);
  writeFileSync(join(stateDir, "hints.json"), JSON.stringify({ memoryGateOn: true }));

  adapter.memoryGate = new MemoryGate(async () => {
    throw new Error("reader broke");
  }, 1);

  await assert.rejects(adapter.admitSpawn("s9"), /reader broke/);
  assert.equal(adapter.liveTurn.has("s9"), false);
  writeFileSync(join(stateDir, "hints.json"), "{}");
}

console.log("memory-gate: ok");
