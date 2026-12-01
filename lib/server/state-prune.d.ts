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
