import { StampedLru } from "./prompt-fold-cache.js";
import type { SearchRecord } from "./search.js";
/** The records of transcripts searched before, by path, stamped `${mtimeMs}:${size}`. 64 MB covers
 *  every transcript on the owner's box; past it the least recently searched go first. */
export declare const searchCache: StampedLru<readonly {
    role: "user" | "assistant";
    text: string;
    at?: number;
}[]>;
/** Where the records are saved; a format change bumps `SEARCH_CACHE_VERSION`. */
export declare const SEARCH_CACHE_FILE: string;
/**
 * Reads the saved records into `searchCache`, once per process; later calls share the first read.
 * A missing, unreadable or foreign file adds nothing, and so does an entry with no path or stamp.
 * Entries go in least recently used first, the order they were saved in.
 */
export declare function loadSearchCache(file?: string): Promise<void>;
/** Writes `searchCache` to `file` a few seconds after the last call, so a burst of searches is one
 *  write. A failed write is dropped: the records are still in memory, and the next save tries
 *  again. */
export declare function saveSearchCacheSoon(file?: string, delayMs?: number): void;
/** Writes `searchCache` to `file` now, for this user only. A transcript deleted since it was
 *  searched is dropped first, from memory and from the file, so its text does not outlive it. */
export declare function saveSearchCache(file?: string): Promise<void>;
/** Whether grep found `word` absent from `path` while it had `stamp`. */
export declare function knownAbsent(path: string, stamp: string, word: string): boolean;
/** Records that grep found `word` absent from `path` at `stamp`, dropping the oldest word and the
 *  oldest transcript past their caps, and every word for a transcript that changed. */
export declare function markAbsent(path: string, stamp: string, word: string): void;
/** Every searchable record of a transcript on this PC, in order, read a piece at a time so the event loop runs
 *  between pieces: one of 308 MB read whole held it for 0.8 s (2026-12-22). Undefined when the
 *  file is gone or cannot be read, so a caller does not keep it as one with nothing to find. */
export declare function searchRecordsAt(path: string): Promise<Array<SearchRecord> | undefined>;
/**
 * Reads the records of `files` a search left unread past its cap, one file at a time and yielding
 * between files, so the next search over them answers from memory. One fill runs at a time; a
 * second asked while it runs is dropped, and the next search asks again for whatever is still
 * unread. Saves when done.
 */
export declare function fillSearchCache(files: Array<{
    path: string;
    stamp: string;
}>): void;
/** The fill running now, if any; for tests. */
export declare const searchFill: () => Promise<void> | undefined;
/** Whether a save is waiting on its timer; for tests. */
export declare const searchSavePending: () => boolean;
/** Forgets the one read of the file and any pending save; for tests. */
export declare function resetSearchCacheLoad(): void;
