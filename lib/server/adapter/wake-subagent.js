import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { hasPendingNotice, isNoticeOf } from "../state.js";
import { endedJobs } from "./lost-jobs.js";
import { stoppedSince } from "./waiting-messages.js";
import { LIMIT_TEXT, RECONNECT_TEXT, RELOAD_TEXT, RESTART_TEXT, THROTTLE_TEXT } from "./turn.js";
/** The notices that ask a session to go on. */
export const CONTINUATIONS = [RESTART_TEXT, RECONNECT_TEXT, RELOAD_TEXT, LIMIT_TEXT, THROTTLE_TEXT];
/** Start the turn of a notice that an earlier dsh queued and did not live to run. dsh brings the
 *  queue back but starts nothing for it, so the notice is taken out and sent again. False when the
 *  agent is at work, which takes the notice by itself, or holds none. */
export function startQueuedNotice(agent) {
    if (agent.status !== "idle") {
        return false;
    }
    const queued = agent.inbox?.nextTurn?.find((m) => isNoticeOf(m, "", CONTINUATIONS));
    if (!queued || !agent.inbox?.remove(queued.id)) {
        return false;
    }
    agent.followup(createUserMessage({ content: queued.content, source: queued.source }));
    return true;
}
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
        noticePending: ["next-turn", "next-step"].some((target) => hasPendingNotice(log, "", CONTINUATIONS, target)),
    };
}
//# sourceMappingURL=wake-subagent.js.map