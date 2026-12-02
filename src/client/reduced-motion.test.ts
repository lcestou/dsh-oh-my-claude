// Offline self-check: bun src/client/reduced-motion.test.ts. The setting is read live: flipping it
// after the module loaded changes the answer, with no reload.
import assert from "node:assert/strict";

let matches = false;

/** A stand-in for the platform's query list whose `matches` follows the flag above. */
const fakeList = {
  get matches() {
    return matches;
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};

Object.assign(globalThis, { matchMedia: () => fakeList });

const { prefersReducedMotion } = await import("./reduced-motion.js");

assert.equal(prefersReducedMotion(), false);

matches = true;

assert.equal(prefersReducedMotion(), true, "a flip after load is seen at once");

console.log("reduced-motion: ok");
