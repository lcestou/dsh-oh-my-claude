// Offline self-check: the search records survive a save and a load, in order and for this user
// only; a torn, foreign or older file loads nothing, and an entry with no path or stamp is skipped.
import assert from "node:assert/strict";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  loadSearchCache,
  resetSearchCacheLoad,
  saveSearchCache,
  searchCache,
  searchRecordsAt,
  searchSavePending,
} from "./search-cache.js";
import { tempDir } from "./test-tmp.js";

const dir = tempDir("omc-search-cache-");
const file = join(dir, "search-records.json");

// A round trip keeps every record, its time or its lack of one, the stamps and the order. The
// paths are real files, since a save drops a transcript that no longer exists.
const pathA = join(dir, "a.jsonl");
const pathB = join(dir, "b.jsonl");

await writeFile(pathA, "");

await writeFile(pathB, "");

{
  searchCache.clear();
  searchCache.set(pathA, "1:10", [{ role: "user", text: "find the quokka", at: 5 }], 30);
  searchCache.set(pathB, "2:20", [{ role: "assistant", text: "no time here" }], 24);

  await saveSearchCache(file);

  assert.equal((await stat(file)).mode & 0o777, 0o600, "written for this user only");

  searchCache.clear();
  resetSearchCacheLoad();

  await loadSearchCache(file);

  assert.deepEqual(searchCache.get(pathA, "1:10"), [
    { role: "user", text: "find the quokka", at: 5 },
  ]);

  assert.deepEqual(searchCache.get(pathB, "2:20"), [{ role: "assistant", text: "no time here" }]);

  assert.equal(searchCache.get(pathA, "9:99"), undefined, "a changed file is a miss");
}

// The least recently used entry is saved first and loaded first.
{
  searchCache.clear();
  searchCache.set("/p/old.jsonl", "1:1", [], 1);
  searchCache.set("/p/new.jsonl", "1:1", [], 1);

  assert.deepEqual(
    searchCache.snapshot().map(([path]) => path),
    ["/p/old.jsonl", "/p/new.jsonl"],
  );
}

// A torn file, another version, and an entry with no path load nothing; the good entry beside the
// bad one still loads.
{
  for (const text of ['{"version":1,"entries":[', '{"version":0,"entries":[]}', "[]"]) {
    await writeFile(file, text);
    searchCache.clear();
    resetSearchCacheLoad();

    await loadSearchCache(file);

    assert.equal(searchCache.size().entries, 0, text);
  }

  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      entries: [
        { path: "", stamp: "1:1", records: [] },
        { path: "/p/ok.jsonl", stamp: "1:1", records: [{ user: true, text: "ok" }] },
      ],
    }),
  );

  searchCache.clear();
  resetSearchCacheLoad();

  await loadSearchCache(file);

  assert.equal(searchCache.size().entries, 1);
  assert.deepEqual(searchCache.get("/p/ok.jsonl", "1:1"), [{ role: "user", text: "ok" }]);
}

// A missing file loads nothing and does not throw; the read is shared by later calls.
{
  searchCache.clear();
  resetSearchCacheLoad();

  const first = loadSearchCache(join(dir, "missing.json"));

  assert.equal(loadSearchCache(join(dir, "other.json")), first, "one read per process");

  await first;

  assert.equal(searchCache.size().entries, 0);
}

// A transcript deleted since it was searched is dropped at the next save, from memory and from the
// file; one deleted between a save and a load leaves the file on the save the load queues.
{
  const kept = join(dir, "kept.jsonl");
  const deleted = join(dir, "deleted.jsonl");

  await writeFile(kept, "");
  await writeFile(deleted, "");

  searchCache.clear();
  searchCache.set(kept, "1:1", [{ role: "user", text: "stays" }], 10);
  searchCache.set(deleted, "1:1", [{ role: "user", text: "a secret" }], 10);

  await rm(deleted);
  await saveSearchCache(file);

  assert.equal(searchCache.get(deleted, "1:1"), undefined, "dropped from memory");
  assert.ok(!(await readFile(file, "utf8")).includes("a secret"), "and from the file");
  assert.deepEqual(searchCache.get(kept, "1:1"), [{ role: "user", text: "stays" }]);

  await writeFile(deleted, "");
  searchCache.set(deleted, "1:1", [{ role: "user", text: "a secret" }], 10);
  await saveSearchCache(file);
  await rm(deleted);

  searchCache.clear();
  resetSearchCacheLoad();

  await loadSearchCache(file);

  assert.equal(searchSavePending(), true, "a load that finds a deleted transcript queues a save");
}

searchCache.clear();

resetSearchCacheLoad();

// A long transcript is read for its records in pieces, with the event loop running between them:
// read whole, one held every open session for as long as it took.
{
  const path = join(dir, "long.jsonl");
  const pad = "x".repeat(20_000);

  const rows = Array.from({ length: 200 }, (_, n) =>
    JSON.stringify({ type: "user", message: { role: "user", content: `ask ${n} ${pad}` } }),
  );

  await writeFile(path, rows.join("\n"));

  const { parse } = JSON;
  const perPass = new Map<number, number>();
  let pass = 0;
  let running = true;

  /** Counts the event loop's passes while the file is read. */
  const count = () => {
    pass += 1;

    if (running) {
      setImmediate(count);
    }
  };

  Object.defineProperty(JSON, "parse", {
    configurable: true,
    get() {
      perPass.set(pass, (perPass.get(pass) ?? 0) + 1);

      return parse;
    },
  });

  setImmediate(count);

  try {
    assert.equal((await searchRecordsAt(path))?.length, rows.length);
  } finally {
    running = false;
    Object.defineProperty(JSON, "parse", { configurable: true, writable: true, value: parse });
  }

  assert.ok(Math.max(...perPass.values()) < rows.length / 2, "no pass of the loop reads it whole");
  assert.equal(await searchRecordsAt(join(dir, "gone.jsonl")), undefined);
}

console.log("search-cache ok");
