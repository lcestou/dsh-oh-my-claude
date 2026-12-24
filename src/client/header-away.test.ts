// Offline self-check: bun src/client/header-away.test.ts. What makes the dock strip look whether the
// running turn's line is on screen: a scroll, a size change, a page change, the beat. And that it asks
// for no animation frame while nothing moves; asking for one after another kept the page drawing.
import { strict as assert } from "node:assert";

const listeners = new Map<string, () => void>();
let frames = 0;
let resized: (() => void) | undefined;
let watched = 0;
let top = 100;

/** Records a listener under its event name; a page has one of each here. */
const addEventListener = (name: string, run: () => void) => void listeners.set(name, run);
/** Drops it again. */

const removeEventListener = (name: string) => void listeners.delete(name);

const box = { getBoundingClientRect: () => ({ top: 0, bottom: 600, height: 600 }) };

const header = {
  isConnected: true,
  getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20 }),
  closest: () => box,
};

let drawn = false;
let now = 5000;
let late: (() => void) | undefined;
let mutated: ((records: Array<unknown>) => void) | undefined;

/** Keeps the callback, so the test can report a page change. */
class FakeMutations {
  constructor(run: typeof mutated) {
    mutated = run;
  }
  observe() {}
  disconnect() {}
}

/** Keeps the callback, so the test can report a size change. */
class FakeSizes {
  constructor(run: () => void) {
    resized = run;
  }
  observe() {
    watched++;
  }
  disconnect() {
    watched = 0;
  }
}

Object.assign(globalThis, {
  window: { addEventListener, removeEventListener, innerHeight: 800 },
  document: { addEventListener, removeEventListener, querySelector: () => (drawn ? header : null) },
  requestAnimationFrame: (run: () => void) => {
    frames++;
    run();
  },
  setTimeout: (run: () => void) => {
    late = run;

    return 1;
  },
  clearTimeout: () => {
    late = undefined;
  },
  MutationObserver: FakeMutations,
  ResizeObserver: FakeSizes,
});

Date.now = () => now;

const { checkHeaderAway, watchHeaderAway } = await import("./header-away.js");
const told: Array<boolean> = [];
const stop = watchHeaderAway((away) => told.push(away));

assert.deepEqual(told, [], "a header not drawn yet is not away");

drawn = true;

checkHeaderAway();

assert.deepEqual([told, watched], [[], 3], "found on screen, and its sizes are watched");

top = 700;

listeners.get("scroll")?.();

top = 300;

resized?.();

top = -50;

listeners.get("resize")?.();

top = 10;

listeners.get("visibilitychange")?.();

top = 900;

checkHeaderAway();

assert.deepEqual(told, [true, false, true, false, true], "each trigger reads the place again");

checkHeaderAway();

assert.equal(told.length, 5, "nothing moved, nothing told");

assert.equal(frames, 0, "no animation frame asked for");

top = 10;

mutated?.([]);

assert.deepEqual(told.slice(5), [false], "a page change reads the place again");

stop();

top = 900;

checkHeaderAway();

mutated?.([]);

assert.deepEqual(
  [told.length, listeners.size, watched, late],
  [6, 0, 0, undefined],
  "stopped, and nothing left on",
);

// dsh draws no running line on a long turn until "Load earlier" is pressed.
drawn = false;

const toldLate: Array<boolean> = [];
const stopLate = watchHeaderAway((away) => toldLate.push(away));

now += 999;

checkHeaderAway();

assert.deepEqual(toldLate, [], "not drawn yet: dsh gets a second");

now += 1;

late?.();

assert.deepEqual(
  toldLate,
  [true],
  "still not drawn after that second: away, with no other trigger",
);

stopLate();

console.log("header-away.test.ts: all checks passed");
