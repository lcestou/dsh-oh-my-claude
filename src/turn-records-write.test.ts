// turns.json holds every session's cost rows and is written at each turn's end. Only the session
// whose turn ended is turned into text again: a box with 3,000 sessions paid for all of them.
import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import { loadTurnRecords, pruneTurnRecords, saveTurnRecords, TURNS_FILE } from "./state.js";
import { tempDir } from "./test-tmp.js";

const dir = tempDir("omc-turns-write-");
const file = TURNS_FILE(dir);

/** One stored turn row that cost `costUsd`. */
const row = (costUsd: number) => ({
  at: 1,
  costUsd,
  durationMs: 1,
  apiMs: 1,
  turns: 1,
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
});

const ids = Array.from({ length: 40 }, (_, i) => `s${i}`);

writeFileSync(file, JSON.stringify(Object.fromEntries(ids.map((id) => [id, [row(1)]]))));

// The first save of a process reads what is there.
await saveTurnRecords(dir, "s0", [row(2)]);

let rows = 0;

/** A row that counts how often it is turned into text. */
const counted = (costUsd: number) => ({
  ...row(costUsd),
  toJSON() {
    rows++;

    return row(costUsd);
  },
});

await saveTurnRecords(dir, "s1", [counted(3)]);

assert.equal(rows, 1);

await saveTurnRecords(dir, "s2", [row(4)]);

await saveTurnRecords(dir, 'odd "id"\n', [row(5)]);

assert.equal(rows, 1, "another session's turn does not write s1's rows out again");

const stored = await loadTurnRecords(dir);

assert.deepEqual(
  ["s0", "s1", "s2", "s3", 'odd "id"\n'].map((id) => stored.get(id)?.map((r) => r.costUsd)),
  [[2], [3], [4], [1], [5]],
  "every session is in the file, with its newest rows",
);

assert.equal(stored.size, 41);

// The prune drops sessions from the file and from what the next save writes.
assert.equal(await pruneTurnRecords(dir, new Set(["s1", "s2"])), 39);

await saveTurnRecords(dir, "s2", [row(6)]);

assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))).toSorted(), ["s1", "s2"]);
