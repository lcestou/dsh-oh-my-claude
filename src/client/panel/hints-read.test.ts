// The panel and the settings hooks both ask for the box's hints as the page loads: one request serves
// them. After a failed one the panel hears that it failed, and the hooks get an empty store.
import assert from "node:assert/strict";

let reads = 0;
let away = true;

Object.assign(globalThis, {
  window: new EventTarget(),
  fetch: async () => {
    reads += 1;

    if (away) {
      throw new TypeError("Failed to fetch");
    }

    return Response.json({ costOff: true });
  },
});

const { loadHints } = await import("../hints.js");

const { readHints } = await import("./shared.js");

assert.deepEqual(await Promise.all([loadHints(), readHints()]), [{}, null]);

assert.equal(reads, 1, "one request for both");

away = false;

assert.deepEqual(await loadHints(), { costOff: true }, "a failed read is asked again");

assert.equal(reads, 2);

console.log("one hints read ok");
