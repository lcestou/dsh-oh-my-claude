import { StampedLru } from "./prompt-fold-cache.js";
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
/** Whether a save is waiting on its timer; for tests. */
export declare const searchSavePending: () => boolean;
/** Forgets the one read of the file and any pending save; for tests. */
export declare function resetSearchCacheLoad(): void;
