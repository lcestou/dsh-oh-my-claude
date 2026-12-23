import type { Agent, SessionEvent } from "../dsh.js";
/** The notices that ask a session to go on. */
export declare const CONTINUATIONS: string[];
/** Start the turn of a notice that an earlier dsh queued and did not live to run. dsh brings the
 *  queue back but starts nothing for it, so the notice is taken out and sent again. False when the
 *  agent is at work, which takes the notice by itself, or holds none. */
export declare function startQueuedNotice(agent: Agent): boolean;
/** What a wake has to know of a subagent's session. */
export interface SubagentLink {
    parentId: string;
    /** A restart notice already waits in its inbox. */
    noticePending: boolean;
    /** Its last turn was stopped, by a person or by its parent. */
    stopped: boolean;
    /** The dsh jobs its log shows an end for (`endedJobs`). */
    endedJobs: ReadonlySet<string>;
}
/** The parent of a subagent's session and whether a restart notice already waits in its inbox, or
 *  undefined for any other session: a fork carries a parent too, but dsh resumes it like a root.
 *  `events` is called only for a subagent's session, so a caller can pass a lazy read. */
export declare function subagentLinkOf(header: {
    parentSession?: string;
    origin?: string;
}, events: () => ReadonlyArray<SessionEvent>): SubagentLink | undefined;
