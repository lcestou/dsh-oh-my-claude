import assert from "node:assert/strict";
import { mkdir, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pruneDeletedSessions, pruneImageCopies } from "./state-prune.js";
import { saveTurnRecords, TURNS_FILE, TURNS_GRACE_MS, TURNS_SESSIONS_MAX } from "./state.js";
import { tempDir } from "./test-tmp.js";

const DAY = 86_400_000;
const now = Date.now();

/** One stored turn row ended at `at`. */
const row = (at: number) => ({
  at,
  costUsd: 0.1,
  durationMs: 1,
  apiMs: 1,
  turns: 1,
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
});

/** A persistence stand-in whose list answers `ids`, or throws when `ids` is an Error. */
const host = (stateDir: string, ids: Array<string> | Error) => ({
  stateDir,
  log: () => {},
  persistence: {
    list: async () => {
      if (ids instanceof Error) {
        throw ids;
      }

      return ids.map((id) => ({ header: { id, cwd: "/w" } }));
    },
  },
});

/** The session ids `dir`'s turns.json holds. */
const stored = async (dir: string) =>
  Object.keys(JSON.parse(await readFile(TURNS_FILE(dir), "utf8"))).toSorted();

// Deleted sessions lose their rows, in the top dir and in a route's dir; live ones and a session
// too new to be in the list keep theirs.
{
  const dir = tempDir("omc-prune-turns-");
  const route = join(dir, "claude-code-box");
  await saveTurnRecords(dir, "live", [row(now - 400 * DAY)]);
  await saveTurnRecords(dir, "gone", [row(now - 2 * DAY)]);
  await saveTurnRecords(dir, "fresh", [row(now - TURNS_GRACE_MS / 2)]);
  await saveTurnRecords(route, "gone2", [row(now - 2 * DAY)]);
  await saveTurnRecords(route, "live2", [row(now - 2 * DAY)]);

  assert.equal(await pruneDeletedSessions(host(dir, ["live", "live2"])), 2);
  assert.deepEqual(await stored(dir), ["fresh", "live"]);
  assert.deepEqual(await stored(route), ["live2"]);

  // A later turn end writes its own session and does not bring a pruned one back.
  await saveTurnRecords(dir, "live", [row(now)]);
  assert.deepEqual(await stored(dir), ["fresh", "live"]);
}

// A list that fails, or answers nothing, prunes nothing.
{
  const dir = tempDir("omc-prune-turns-fail-");
  await saveTurnRecords(dir, "a", [row(now - 30 * DAY)]);
  await saveTurnRecords(dir, "b", [row(now - 30 * DAY)]);
  const before = await readFile(TURNS_FILE(dir), "utf8");

  assert.equal(await pruneDeletedSessions(host(dir, new Error("store down"))), undefined);
  assert.equal(await pruneDeletedSessions(host(dir, [])), 0);
  assert.equal(await readFile(TURNS_FILE(dir), "utf8"), before);
}

// Past the cap, the sessions with the oldest last turn go even when dsh still lists them.
{
  const dir = tempDir("omc-prune-turns-cap-");
  const ids = Array.from({ length: TURNS_SESSIONS_MAX + 2 }, (_, i) => `s${i}`);
  const map = Object.fromEntries(ids.map((id, i) => [id, [row(now - (i + 1) * 1000)]]));
  await writeFile(TURNS_FILE(dir), JSON.stringify(map));

  assert.equal(await pruneDeletedSessions(host(dir, ids)), 2);
  const kept = await stored(dir);
  assert.equal(kept.length, TURNS_SESSIONS_MAX);
  assert.ok(
    !kept.includes(`s${TURNS_SESSIONS_MAX}`) && !kept.includes(`s${TURNS_SESSIONS_MAX + 1}`),
  );
}

// Image copies unused past the cap are deleted; newer ones stay; 0 days keeps all.
{
  const dir = tempDir("omc-prune-images-");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "old.png"), "x");
  await writeFile(join(dir, "new.png"), "x");
  const old = new Date(now - 100 * DAY);
  await utimes(join(dir, "old.png"), old, old);

  assert.equal(await pruneImageCopies(dir, 0), 0);
  assert.equal((await readdir(dir)).length, 2);
  assert.equal(await pruneImageCopies(dir, 90), 1);
  assert.deepEqual(await readdir(dir), ["new.png"]);
  assert.equal(await pruneImageCopies(join(dir, "missing"), 90), 0);
}

console.log("state-prune tests passed");
