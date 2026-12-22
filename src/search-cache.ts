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
import z from "@deepseek-ai/schemastery";
import { join } from "./host-path.js";
import { parsedWith } from "./schema-fits.js";
import { StampedLru, stringBytes } from "./prompt-fold-cache.js";
import { eachLineAt } from "./remote-fs.js";
import { recordText } from "./search.js";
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

/** How many words a transcript remembers grep not finding in it, and how many transcripts. */
const ABSENT_WORDS_MAX = 16;
const ABSENT_PATHS_MAX = 20_000;

/** Per transcript, the words grep found it does not hold, at the stamp it was grepped at. A search
 *  across every project greps each transcript it has no records for, about 175 ms over 4.9 GB on
 *  the owner's box (2026-12-04), so a repeat of the same word skips the ones that did not have it.
 *  Kept in memory only: it is a small speed-up, not worth a file. */
const absent = new Map<string, { stamp: string; words: Set<string> }>();

/** Whether grep found `word` absent from `path` while it had `stamp`. */
export function knownAbsent(path: string, stamp: string, word: string): boolean {
  const seen = absent.get(path);

  return seen?.stamp === stamp && seen.words.has(word);
}

/** Records that grep found `word` absent from `path` at `stamp`, dropping the oldest word and the
 *  oldest transcript past their caps, and every word for a transcript that changed. */
export function markAbsent(path: string, stamp: string, word: string): void {
  const seen = absent.get(path);
  const words = seen?.stamp === stamp ? seen.words : new Set<string>();

  words.delete(word);
  words.add(word);

  if (words.size > ABSENT_WORDS_MAX) {
    words.delete(words.values().next().value ?? "");
  }

  absent.delete(path);
  absent.set(path, { stamp, words });

  if (absent.size > ABSENT_PATHS_MAX) {
    absent.delete(absent.keys().next().value ?? "");
  }
}

/** Every searchable record of a transcript on this PC, in order, read a piece at a time so the event loop runs
 *  between pieces: one of 308 MB read whole held it for 0.8 s (2026-12-22). Undefined when the
 *  file is gone or cannot be read, so a caller does not keep it as one with nothing to find. */
export async function searchRecordsAt(path: string): Promise<Array<SearchRecord> | undefined> {
  const out: Array<SearchRecord> = [];

  const found = await eachLineAt({}, path, (line) => {
    const record = recordText(line);

    if (record) {
      out.push(record);
    }
  }).catch(() => false);

  return found ? out : undefined;
}

/** The background read of matches a search left unread, if one is running. */
let filling: Promise<void> | undefined;

/**
 * Reads the records of `files` a search left unread past its cap, one file at a time and yielding
 * between files, so the next search over them answers from memory. One fill runs at a time; a
 * second asked while it runs is dropped, and the next search asks again for whatever is still
 * unread. Saves when done.
 */
export function fillSearchCache(files: Array<{ path: string; stamp: string }>): void {
  if (filling !== undefined || files.length === 0) {
    return;
  }

  // Nothing in the read throws today, but an unhandled rejection takes dsh down with it, so a
  // failed fill is dropped: the next search reads what is still missing.
  filling = readRest(files)
    .catch(() => {})
    .finally(() => {
      filling = undefined;
    });
}

/** The reads `fillSearchCache` runs, in order, with a turn of the event loop between files. */
async function readRest(files: Array<{ path: string; stamp: string }>): Promise<void> {
  for (const { path, stamp } of files) {
    if (searchCache.get(path, stamp) === undefined) {
      const records = await searchRecordsAt(path);

      if (records) {
        searchCache.set(path, stamp, records, stringBytes(records.map((r) => r.text)));
      }
    }

    await new Promise<void>((done) => {
      setImmediate(done);
    });
  }

  saveSearchCacheSoon();
}

/** The fill running now, if any; for tests. */
export const searchFill = (): Promise<void> | undefined => filling;

/** Whether a save is waiting on its timer; for tests. */
export const searchSavePending = (): boolean => saveTimer !== undefined;

/** Forgets the one read of the file and any pending save; for tests. */
export function resetSearchCacheLoad(): void {
  loaded = undefined;
  absent.clear();

  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
}
