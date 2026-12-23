import type { SessionEvent } from "../dsh.js";
import { hasPendingNotice } from "../state.js";
import { endedJobs } from "./lost-jobs.js";
import { stoppedSince } from "./waiting-messages.js";
import { LIMIT_TEXT, RECONNECT_TEXT, RELOAD_TEXT, RESTART_TEXT } from "./turn.js";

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
export function subagentLinkOf(
  header: { parentSession?: string; origin?: string },
  events: () => ReadonlyArray<SessionEvent>,
): SubagentLink | undefined {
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
