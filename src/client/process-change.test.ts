// The process event names no session and comes with every turn of every one: the context card's read
// goes out only while there is a card the answer could take down, and once for a burst.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { dispatch } from "./events.js";
import { onProcessChange } from "./process-change.js";

let up = false;
let reads = 0;

const stop = onProcessChange(
  () => up,
  () => (reads += 1),
  5,
);

dispatch("processes", null, {});

await sleep(30);

assert.equal(reads, 0, "no card, no read");

up = true;

dispatch("processes", null, {});

dispatch("processes", null, {});

await sleep(30);

assert.equal(reads, 1, "one read for a burst while the card is up");

dispatch("processes", null, {});

stop();

await sleep(30);

assert.equal(reads, 1, "none once stopped");

console.log("process change ok");
