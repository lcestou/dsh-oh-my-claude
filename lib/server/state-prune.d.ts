import type { HealHost } from "./session-heal.js";
/**
 * Drop the turn rows of sessions dsh no longer lists, in `stateDir`'s `turns.json` and in each
 * per-route state dir beside it. A list that throws, or answers no sessions at all, prunes
 * nothing: an empty answer is what a failed or not-yet-ready store looks like. Answers the
 * sessions dropped, or undefined when the list could not be read.
 */
export declare function pruneDeletedSessions(host: Pick<HealHost, "stateDir" | "log"> & {
    persistence: Pick<HealHost["persistence"], "list">;
}): Promise<number | undefined>;
/**
 * Delete the image copies under `dir` not used for `days` days. `keepImageCopy` touches a copy
 * each time a turn uses it, so the file time is the last use. A copy is needed past its turn only
 * when Claude opens the path its transcript names again; a turn that sends the image again writes
 * it back from dsh's own store. `days` of 0 or less keeps everything. Answers how many were
 * deleted; a missing dir or a file that will not stat or unlink is skipped.
 */
export declare function pruneImageCopies(dir: string, days: number, now?: number): Promise<number>;
