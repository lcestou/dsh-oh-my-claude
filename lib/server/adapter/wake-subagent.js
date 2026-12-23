import { hasPendingNotice } from "../state.js";
import { endedJobs } from "./lost-jobs.js";
import { stoppedSince } from "./waiting-messages.js";
import { LIMIT_TEXT, RECONNECT_TEXT, RELOAD_TEXT, RESTART_TEXT } from "./turn.js";
/** The parent of a subagent's session and whether a restart notice already waits in its inbox, or
 *  undefined for any other session: a fork carries a parent too, but dsh resumes it like a root.
 *  `events` is called only for a subagent's session, so a caller can pass a lazy read. */
export function subagentLinkOf(header, events) {
    if (header.origin !== "subagent" || !header.parentSession) {
        return undefined;
    }
    const log = events();
    return {
        parentId: header.parentSession,
        stopped: stoppedSince(log, 0),
        endedJobs: endedJobs(log, true),
        noticePending: hasPendingNotice(log, "dsh-oh-my-claude", [
            RESTART_TEXT,
            RECONNECT_TEXT,
            RELOAD_TEXT,
            LIMIT_TEXT,
        ]),
    };
}
//# sourceMappingURL=wake-subagent.js.map