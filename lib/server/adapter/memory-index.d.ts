/** The largest auto-memory index appended, in bytes: where Claude Code cuts its own. A larger index
 *  is cut at a line boundary; when not even its first line fits, only the notice is sent. */
export declare const MEMORY_INDEX_MAX_BYTES: number;
/** The most lines appended, also Claude Code's own cut (measured on 2.1.358). */
export declare const MEMORY_INDEX_MAX_LINES = 200;
/** What one memory-index read produced. A missing or empty index is `{ ok: false }` with no
 *  problem: "no memory yet" is normal, and only a real read error is worth a log line. */
export type MemoryIndexRead = {
    ok: true;
    text: string;
} | {
    ok: false;
    problem?: string;
};
/** The block appended to Claude Code's prompt: a heading, one sentence naming the index file and
 *  where it comes from, then the index text. */
export declare function memoryIndexBlock(path: string, text: string): string;
/**
 * Read the UTF-8 `MEMORY.md` index in `dir` and trim it. A missing file or one that is empty after
 * trimming is the normal "no memory yet" case; any other read error is reported in `problem` and
 * the turn goes on without the index. A text over either limit keeps the longest run of
 * whole lines that fits and ends with a line saying it was cut and where the rest is.
 */
export declare function readMemoryIndex(dir: string): Promise<MemoryIndexRead>;
