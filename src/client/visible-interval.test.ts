// The clock behind what only a person can see: it stands still in a hidden tab and catches up once,
// not once per missed beat, when the tab comes back. The timers and the date are the test's own.
import assert from "node:assert/strict";
import { visibleInterval } from "./visible-interval.js";

let now = 1000;
let hidden = false;
let beat: (() => void) | undefined;

const page = Object.assign(new EventTarget(), {});

Object.defineProperty(page, "hidden", { get: () => hidden });

Object.assign(globalThis, {
  document: page,
  setInterval: (fn: () => void) => {
    beat = fn;

    return 1;
  },
  clearInterval: () => {
    beat = undefined;
  },
});

Date.now = () => now;

/** Move the tab in or out of view, `ms` after the last thing that happened. */
const show = (inView: boolean, ms: number) => {
  now += ms;
  hidden = !inView;
  page.dispatchEvent(new Event("visibilitychange"));
};

let ran = 0;

const stop = visibleInterval(() => (ran += 1), 1000);

assert.equal(ran, 0, "the first run is one period away");

now += 1000;

beat?.();

assert.equal(ran, 1);

show(false, 100);

assert.equal(beat, undefined, "no timer in a hidden tab");

show(true, 60_000);

assert.equal(ran, 2, "a minute away is caught up with one run, at once");

show(false, 100);

show(true, 100);

assert.equal(ran, 2, "a glance away that missed no beat runs nothing");

assert.notEqual(beat, undefined, "and the clock runs again");

stop();

show(true, 5000);

assert.equal(ran, 2, "stopped for good");

assert.equal(beat, undefined);

console.log("visible interval ok");
