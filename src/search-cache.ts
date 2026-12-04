// The searchable records of transcripts, kept between searches and across dsh restarts.
//
// A search reads and parses every transcript it has no records for: about 5 s for one word over
// this checkout's 340 transcripts on the owner's box (2026-12-04), paid again after every restart
// because the records lived only in memory. They are about 1% of the transcripts' bytes, so they
// are saved under the state dir a few seconds after a search adds some, and read back once, on the
// first search or by the boot warm-up. Each entry keeps the stamp it was read at; one whose file
// has changed since is a miss, as in memory. The file holds a copy of transcript text, so it is
// written for this user only.
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import z from "@deepseek-ai/schemastery";
import { parsedWith } from "./schema-fits.js";
import { StampedLru, stringBytes } from "./prompt-fold-cache.js";
import type { SearchRecord } from "./search.js";
import { STATE_DIR, writeJson } from "./state.js";

/** The records of transcripts searched before, by path, stamped `${mtimeMs}:${size}`. 64 MB covers
 *  every transcript on the owner's box; past it the least recently searched go first. */
export const searchCache = new StampedLru<ReadonlyArray<SearchRecord>>(10_000, 64 * 1024 * 1024);

/** Where the records are saved; a format change bumps `SEARCH_CACHE_VERSION`. */
export const SEARCH_CACHE_FILE = join(STATE_DIR, "search-records.json");

/** The saved file's format; a file with any other version is ignored and written over. */
const SEARCH_CACHE_VERSION = 1;

/** How long after the last search that added records the file is written. */
const SAVE_DELAY_MS = 5000;

/** The one read of the saved file per process, shared by every caller. */
let loaded: Promise<void> | undefined;

/** The pending save, if any. */
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** The saved file. A record's `at` is absent when the transcript line had no time. */
const SavedRecords = z.object({
  version: z.number(),
  entries: z.array(
    z.object({
      path: z.string(),
      stamp: z.string(),
      records: z.array(
        z.object({ user: z.boolean(), text: z.string(), at: z.number().required(false) }),
      ),
    }),
  ),
});

/** One record as saved: `at` is left out when the record has no time. */
type SavedRecord = { user: boolean; text: string; at?: number };

/** A saved record as a search record. */
const recordFrom = (r: SavedRecord): SearchRecord => {
  const out: SearchRecord = { role: r.user ? "user" : "assistant", text: r.text };

  if (r.at !== undefined) {
    out.at = r.at;
  }

  return out;
};

/** A search record as saved. */
const savedFrom = (r: SearchRecord): SavedRecord => {
  const out: SavedRecord = { user: r.role === "user", text: r.text };

  if (r.at !== undefined) {
    out.at = r.at;
  }

  return out;
};

/**
 * Reads the saved records into `searchCache`, once per process; later calls share the first read.
 * A missing, unreadable or foreign file adds nothing, and so does an entry with no path or stamp.
 * Entries go in least recently used first, the order they were saved in.
 */
export function loadSearchCache(file = SEARCH_CACHE_FILE): Promise<void> {
  loaded ??= readSaved(file);

  return loaded;
}

/** The read `loadSearchCache` makes once. Never rejects. */
async function readSaved(file: string): Promise<void> {
  const text = await readFile(file, "utf8").catch(() => "");
  const saved = parsedWith(SavedRecords, text);

  if (saved?.version !== SEARCH_CACHE_VERSION) {
    return;
  }

  for (const entry of saved.entries) {
    if (!entry.path || !entry.stamp) {
      continue;
    }

    const records = entry.records.map(recordFrom);
    searchCache.set(entry.path, entry.stamp, records, stringBytes(records.map((r) => r.text)));
  }

  // A transcript deleted since the save leaves the file on the next one, not only from memory.
  if ((await gone(saved.entries.map((e) => e.path))).length > 0) {
    saveSearchCacheSoon(file);
  }
}

/** The paths among `paths` whose file no longer exists. */
async function gone(paths: Array<string>): Promise<Array<string>> {
  const missing = await Promise.all(
    paths.map((p) =>
      access(p).then(
        () => undefined,
        () => p,
      ),
    ),
  );

  return missing.filter((p): p is string => p !== undefined);
}

/** Writes `searchCache` to `file` a few seconds after the last call, so a burst of searches is one
 *  write. A failed write is dropped: the records are still in memory, and the next save tries
 *  again. */
export function saveSearchCacheSoon(file = SEARCH_CACHE_FILE, delayMs = SAVE_DELAY_MS): void {
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
  }

  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void saveSearchCache(file);
  }, delayMs);

  saveTimer.unref?.();
}

/** Writes `searchCache` to `file` now, for this user only. A transcript deleted since it was
 *  searched is dropped first, from memory and from the file, so its text does not outlive it. */
export async function saveSearchCache(file = SEARCH_CACHE_FILE): Promise<void> {
  for (const path of await gone(searchCache.snapshot().map(([p]) => p))) {
    searchCache.delete(path);
  }

  const entries = searchCache
    .snapshot()
    .map(([path, stamp, records]) => ({ path, stamp, records: records.map(savedFrom) }));

  await writeJson(
    file,
    { version: SEARCH_CACHE_VERSION, entries },
    { mode: 0o600, ours: true },
  ).catch(() => {});
}

/** Whether a save is waiting on its timer; for tests. */
export const searchSavePending = (): boolean => saveTimer !== undefined;

/** Forgets the one read of the file and any pending save; for tests. */
export function resetSearchCacheLoad(): void {
  loaded = undefined;

  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
}
