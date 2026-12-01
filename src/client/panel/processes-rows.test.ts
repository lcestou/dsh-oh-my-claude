// The processes rows: a "session-" prefix never becomes the short id, and active rows sort before
// idle ones, each group by total memory.
import { strict as assert } from "node:assert";
import type { LoadRow } from "../../adapter/load.js";
import { confirmKey, confirmShown, shortId, sortRows } from "./processes-rows.js";

assert.equal(shortId("session-1a2b3c4d5e6f"), "1a2b3c4d", "the prefix is stripped");

assert.equal(shortId("9f8e7d6c-aaaa"), "9f8e7d6c", "an id without it is unchanged");

/** A row with only the fields the sort reads set. */
const row = (
  sessionId: string,
  state: LoadRow["state"],
  mem?: number,
  childMem?: number,
): LoadRow => ({
  sessionId,
  box: "",
  state,
  ageMs: 0,
  startedAt: 1,
  idleMs: 0,
  subagent: false,
  keeper: true,
  mem,
  childMem,
});

const sorted = sortRows([
  row("idle-big", "idle", 900),
  row("busy-small", "busy", 100),
  row("idle-small", "idle", 100, 50),
  row("parked-big", "parked", 500, 500),
  row("no-mem", "idle"),
]);

assert.deepEqual(
  sorted.map((r) => r.sessionId),
  ["parked-big", "busy-small", "idle-big", "idle-small", "no-mem"],
);

// Confirm shows only on the very process that was asked about, and only while it is not idle.
const busy = row("s", "busy");
const asked = confirmKey(busy);

assert.equal(confirmShown(asked, busy), true);

assert.equal(confirmShown(asked, { ...busy, state: "idle" }), false, "it went idle: plain End");

assert.equal(confirmShown(asked, { ...busy, startedAt: 2 }), false, "a new process, same session");

assert.equal(confirmShown(asked, row("other", "busy")), false);

assert.equal(confirmShown(null, busy), false);

console.log("processes rows ok");
