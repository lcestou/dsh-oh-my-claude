import type { SessionEvent } from "../dsh.js";
import { hasPendingNotice } from "../state.js";
import { isRec } from "../decode.js";
import { endedJobs } from "./lost-jobs.js";
import { stoppedSince } from "./waiting-messages.js";
import { RECONNECT_TEXT, RELOAD_TEXT, RESTART_TEXT } from "./turn.js";

/** What a wake has to know of a subagent's session. */
export interface SubagentLink {
  parentId: string;
  /** A restart notice already waits in its inbox. */
  noticePending: boolean;
  /** Its last turn was stopped, by a person or by its parent. */
  stopped: boolean;
  /** Its last turn ran to its end, so it has reported to its parent. */
  finished: boolean;
  /** The dsh jobs its log shows an end for. */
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
  const last = log.findLast((e) => e.type === "turn/start" || e.type === "turn/end");
  const reason = last?.type === "turn/end" && isRec(last.data) ? last.data.reason : undefined;

  return {
    parentId: header.parentSession,
    stopped: stoppedSince(log, 0),
    finished: isRec(reason) && reason.kind === "completed",
    endedJobs: endedJobs(log),
    noticePending: hasPendingNotice(log, "dsh-oh-my-claude", [
      RESTART_TEXT,
      RECONNECT_TEXT,
      RELOAD_TEXT,
    ]),
  };
}
