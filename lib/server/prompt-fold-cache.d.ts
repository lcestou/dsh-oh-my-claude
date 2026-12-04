import type { FsBox } from "./remote-fs.js";
import type { FoldedTurn } from "./transcript.js";
/** The part of a folded turn prompt history and recall read: its prompt, its time, whether a
 *  person sent it mid-turn, and the ids of its tool calls (how a log is matched against it). A
 *  `FoldedTurn` is one; `promptTurnsOf` cuts a fold down to this. */
export interface PromptTurn {
    id: string;
    time: number;
    content: ReadonlyArray<{
        type: "text";
        text: string;
    }>;
    steps: ReadonlyArray<{
        calls: ReadonlyArray<{
            id: string;
        }>;
    }>;
    steer?: true;
}
/**
 * A least-recently-used map whose entries carry a stamp: a `get` with a different stamp is a miss
 * and drops the entry. Evicts the oldest-used entries past `maxEntries` or past `maxBytes` of the
 * caller's own size estimate; an entry larger than a quarter of `maxBytes` is never kept, so one
 * huge source cannot push out everything else.
 */
export declare class StampedLru<V> {
    private readonly maxEntries;
    private readonly maxBytes;
    private readonly entries;
    private total;
    /** Sets the bounds; nothing is allocated until the first `set`. */
    constructor(maxEntries: number, maxBytes: number);
    /** The value stored under `key` with this exact `stamp`, marked as just used; undefined on a
     *  miss, and a stale entry (same key, other stamp) is dropped on the way. */
    get(key: string, stamp: string): V | undefined;
    /** Stores `value`, replacing any entry under `key`, then evicts until both bounds hold. A value
     *  over a quarter of `maxBytes` is not stored (and the old entry under `key` is still dropped). */
    set(key: string, stamp: string, value: V, bytes: number): void;
    /** Every entry as `[key, stamp, value, bytes]`, least recently used first, so setting them back
     *  in order rebuilds the same order. */
    snapshot(): Array<[string, string, V, number]>;
    /** How many entries and estimated bytes are held now; for tests and traces. */
    size(): {
        entries: number;
        bytes: number;
    };
    /** Drops the entry under `key`, if any. */
    delete(key: string): void;
    /** Drops every entry. */
    clear(): void;
}
/** Rough heap cost of strings: two bytes a UTF-16 unit plus a fixed overhead each. An estimate for
 *  the cache bound, not a measurement. */
export declare const stringBytes: (texts: Iterable<string>) => number;
/** Each turn cut down to `PromptTurn`: the content blocks are shared with the fold, the steps
 *  collapse into one holding every call id (all `holdsAnyCall` asks is whether any id matches). */
export declare const promptTurnsOf: (turns: ReadonlyArray<FoldedTurn>) => Array<PromptTurn>;
/**
 * The prompt turns of the transcript at `path` on `box`, from the cache when the file's size and
 * mtime are what they were at the last fold. Undefined when there is no such file. A remote box
 * is read and folded every time: its listing reaches us over SSH and a size and mtime read there
 * would cost a round trip of its own, close to what the read costs. The file is stat'ed before it
 * is read, so a write landing between the two leaves an entry stamped older than its text, which
 * the next request re-reads; never the reverse.
 * @throws what `readAt` throws for a box that cannot be reached.
 */
export declare function transcriptPromptTurns(box: FsBox, path: string): Promise<Array<PromptTurn> | undefined>;
/** `sessionTranscript`'s lookup (the Claude id first, then the session's own) for prompt turns:
 *  the first of the two files that exists, folded through the cache. */
export declare function sessionPromptTurns(box: FsBox, dir: string, sessionId: string, claudeIdOf: (id: string) => string): Promise<Array<PromptTurn> | undefined>;
/** Drops every cached transcript fold; for tests. */
export declare const clearTranscriptCache: () => void;
/** How much the transcript cache holds; for tests. */
export declare const transcriptCacheSize: () => {
    entries: number;
    bytes: number;
};
