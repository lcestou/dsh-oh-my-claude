// What prompt history (Ctrl+R) and recall (Up in an empty composer) keep between requests, so a
// transcript or a dsh log that has not changed is not read and folded again.
//
// Before this, every history request read the 30 newest transcripts whole and folded each one on
// the event loop (about 2 s for 104 MB on one box, 1.3 s of it blocking every live stream), and
// every recall decompressed the session's whole dsh log. Each cache here is keyed on what tells a
// changed source from an unchanged one: a local transcript's size and mtime, a dsh log's `revision`
// (dsh's `stat` documents it for exactly this: equal revisions mean an unchanged log). What is kept
// is only what prompts need, never the fold itself, and both caches are bounded by entry count and
// by an estimate of their bytes, so a box with thousands of transcripts holds a few MB at most.
//
// A transcript that only grew is folded whole again, not from its old end: `foldTranscript` reads
// the whole text twice before it folds (`deliveredAsPrompt`, `userRowUuids`), so a line appended
// later can change how an earlier one folds, and the trailing turn it dropped as unfinished becomes
// a turn once its reply lands.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { isEnoent, readAt } from "./remote-fs.js";
import { foldTranscript } from "./transcript.js";
/**
 * A least-recently-used map whose entries carry a stamp: a `get` with a different stamp is a miss
 * and drops the entry. Evicts the oldest-used entries past `maxEntries` or past `maxBytes` of the
 * caller's own size estimate; an entry larger than a quarter of `maxBytes` is never kept, so one
 * huge source cannot push out everything else.
 */
export class StampedLru {
    maxEntries;
    maxBytes;
    entries = new Map();
    total = 0;
    /** Sets the bounds; nothing is allocated until the first `set`. */
    constructor(maxEntries, maxBytes) {
        this.maxEntries = maxEntries;
        this.maxBytes = maxBytes;
    }
    /** The value stored under `key` with this exact `stamp`, marked as just used; undefined on a
     *  miss, and a stale entry (same key, other stamp) is dropped on the way. */
    get(key, stamp) {
        const hit = this.entries.get(key);
        if (hit === undefined) {
            return undefined;
        }
        this.entries.delete(key);
        if (hit.stamp !== stamp) {
            this.total -= hit.bytes;
            return undefined;
        }
        this.entries.set(key, hit);
        return hit.value;
    }
    /** Stores `value`, replacing any entry under `key`, then evicts until both bounds hold. A value
     *  over a quarter of `maxBytes` is not stored (and the old entry under `key` is still dropped). */
    set(key, stamp, value, bytes) {
        const old = this.entries.get(key);
        if (old !== undefined) {
            this.entries.delete(key);
            this.total -= old.bytes;
        }
        if (bytes > this.maxBytes / 4) {
            return;
        }
        this.entries.set(key, { stamp, value, bytes });
        this.total += bytes;
        for (const [k, e] of this.entries) {
            if (this.entries.size <= this.maxEntries && this.total <= this.maxBytes) {
                break;
            }
            this.entries.delete(k);
            this.total -= e.bytes;
        }
    }
    /** How many entries and estimated bytes are held now; for tests and traces. */
    size() {
        return { entries: this.entries.size, bytes: this.total };
    }
    /** Drops every entry. */
    clear() {
        this.entries.clear();
        this.total = 0;
    }
}
/** Rough heap cost of strings: two bytes a UTF-16 unit plus a fixed overhead each. An estimate for
 *  the cache bound, not a measurement. */
export const stringBytes = (texts) => {
    let n = 0;
    for (const t of texts) {
        n += 2 * t.length + 48;
    }
    return n;
};
/** Each turn cut down to `PromptTurn`: the content blocks are shared with the fold, the steps
 *  collapse into one holding every call id (all `holdsAnyCall` asks is whether any id matches). */
export const promptTurnsOf = (turns) => turns.map((t) => {
    const out = {
        id: t.id,
        time: t.time,
        content: t.content,
        steps: [{ calls: t.steps.flatMap((s) => s.calls.map((c) => ({ id: c.id }))) }],
    };
    if (t.steer === true) {
        out.steer = true;
    }
    return out;
});
/** Estimated bytes of one transcript's prompt turns, for `StampedLru`. */
const turnsBytes = (turns) => stringBytes(turns.flatMap((t) => [
    t.id,
    ...t.content.map((c) => c.text),
    ...t.steps.flatMap((s) => s.calls.map((c) => c.id)),
]));
// 500 transcripts and 24 MB: the 30 history reads plus a few hundred recalled sessions fit, and on
// a 16 GB laptop 24 MB is noise. Typed prompts are small; a transcript's tool output is not kept.
const transcripts = new StampedLru(500, 24 * 1024 * 1024);
/**
 * The prompt turns of the transcript at `path` on `box`, from the cache when the file's size and
 * mtime are what they were at the last fold. Undefined when there is no such file. A remote box
 * is read and folded every time: its listing reaches us over SSH and a size and mtime read there
 * would cost a round trip of its own, close to what the read costs. The file is stat'ed before it
 * is read, so a write landing between the two leaves an entry stamped older than its text, which
 * the next request re-reads; never the reverse.
 * @throws what `readAt` throws for a box that cannot be reached.
 */
export async function transcriptPromptTurns(box, path) {
    if (box.sshHost) {
        const file = await readAt(box, path);
        return file === null ? undefined : promptTurnsOf(foldTranscript(file.text).turns);
    }
    // A stat that fails for any reason but absence (a permission flip) leaves the stamp empty: the
    // read below then answers or throws as it did before the cache, and nothing is kept.
    let stamp = "";
    try {
        const info = await stat(path);
        stamp = `${info.size}:${info.mtimeMs}`;
    }
    catch (error) {
        if (isEnoent(error)) {
            return undefined;
        }
    }
    const hit = stamp === "" ? undefined : transcripts.get(path, stamp);
    if (hit !== undefined) {
        return hit;
    }
    const file = await readAt(box, path);
    if (file === null) {
        return undefined;
    }
    const turns = promptTurnsOf(foldTranscript(file.text).turns);
    if (stamp !== "") {
        transcripts.set(path, stamp, turns, turnsBytes(turns));
    }
    return turns;
}
/** `sessionTranscript`'s lookup (the Claude id first, then the session's own) for prompt turns:
 *  the first of the two files that exists, folded through the cache. */
export async function sessionPromptTurns(box, dir, sessionId, claudeIdOf) {
    for (const id of [claudeIdOf(sessionId), sessionId]) {
        const turns = await transcriptPromptTurns(box, join(dir, `${id}.jsonl`));
        if (turns !== undefined) {
            return turns;
        }
    }
    return undefined;
}
/** Drops every cached transcript fold; for tests. */
export const clearTranscriptCache = () => transcripts.clear();
/** How much the transcript cache holds; for tests. */
export const transcriptCacheSize = () => transcripts.size();
/** How long one `list()` answer serves the requests after it. A burst (a second tab, Ctrl+S cycled
 *  through scopes, recall right after a turn) shares one; a session made since is seen within this
 *  long. */
export const LIST_MEMO_MS = 2000;
/**
 * `list` wrapped so the calls within `LIST_MEMO_MS` of the one that asked share its answer. History
 * and recall use it for the owners map, which only maps transcript ids to sessions; a log's own
 * changes are seen through `stat`, not through this. A call that rejects is not kept: the next
 * call asks again. `now` is injectable for tests.
 */
export function memoizedList(list, now = Date.now) {
    let memo;
    return () => {
        const at = now();
        if (memo !== undefined && at - memo.at < LIST_MEMO_MS) {
            return memo.pending;
        }
        const pending = list();
        const mine = { at, pending };
        memo = mine;
        pending.catch(() => {
            if (memo === mine) {
                memo = undefined;
            }
        });
        return pending;
    };
}
//# sourceMappingURL=prompt-fold-cache.js.map