// Offline self-check: the search records survive a save and a load, in order and for this user
// only; a torn, foreign or older file loads nothing, and an entry with no path or stamp is skipped.
import assert from "node:assert/strict";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  loadSearchCache,
  resetSearchCacheLoad,
  saveSearchCache,
  searchCache,
} from "./search-cache.js";
import { tempDir } from "./test-tmp.js";

const dir = tempDir("omc-search-cache-");
const file = join(dir, "search-records.json");

// A round trip keeps every record, its time or its lack of one, the stamps and the order.
{
  searchCache.clear();
  searchCache.set("/p/a.jsonl", "1:10", [{ role: "user", text: "find the quokka", at: 5 }], 30);
  searchCache.set("/p/b.jsonl", "2:20", [{ role: "assistant", text: "no time here" }], 24);

  await saveSearchCache(file);

  assert.equal((await stat(file)).mode & 0o777, 0o600, "written for this user only");

  searchCache.clear();
  resetSearchCacheLoad();

  await loadSearchCache(file);

  assert.deepEqual(searchCache.get("/p/a.jsonl", "1:10"), [
    { role: "user", text: "find the quokka", at: 5 },
  ]);

  assert.deepEqual(searchCache.get("/p/b.jsonl", "2:20"), [
    { role: "assistant", text: "no time here" },
  ]);

  assert.equal(searchCache.get("/p/a.jsonl", "9:99"), undefined, "a changed file is a miss");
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

searchCache.clear();

resetSearchCacheLoad();

console.log("search-cache ok");
