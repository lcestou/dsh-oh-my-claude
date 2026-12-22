// Ending a Claude on a box while the network is down: the kill travels over its own ssh, and one
// that never reached the box left that Claude running there with nothing to end it.
import { strict as assert } from "node:assert";
import { setImmediate as tick } from "node:timers/promises";
import { holdHandle } from "./hold.js";
import type { SubprocessHandle } from "./process.js";
import { fakeSubprocessHandle } from "./test-context.js";

type Outcome = { exitCode: number | null; signal: string | null };

/** What each kill ssh exits with, in order: 255 is ssh's own "could not connect". */
const exits = [255, 255, 0];

let kills = 0;

/** An ssh that exits with the next of `exits` for a kill, and one that stays up for an attach. */
const run = (script: string): SubprocessHandle => {
  const handle = fakeSubprocessHandle();

  if (!script.includes("kill -s TERM")) {
    return handle;
  }

  const outcome: Outcome = { exitCode: exits[kills++] ?? 0, signal: null };

  return { ...handle, done: Promise.resolve(outcome) };
};

const waits: Array<() => void> = [];

const real = globalThis.setTimeout;

Object.defineProperty(globalThis, "setTimeout", {
  configurable: true,
  writable: true,
  value: (fire: () => void) => {
    waits.push(fire);

    return real(() => {}, 0);
  },
});

const hold = holdHandle(run, "h", { offset: 0, ahead: [] }, () => {});

hold.terminate();

hold.terminate();

await tick();

assert.equal(kills, 1, "one kill at a time, however often it is asked for");

waits.shift()?.();

await tick();

assert.equal(kills, 2, "a kill that never reached the box is sent again");

waits.shift()?.();

await tick();

assert.equal(kills, 3, "until one gets through");

assert.equal(waits.length, 0, "and no more after that");

console.log("hold kill ok");

process.exit(0); // the fake attach never ends
