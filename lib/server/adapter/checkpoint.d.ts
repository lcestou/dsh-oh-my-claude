import type { SessionEvent } from "../dsh.js";
import type { LooseMessage } from "./prompt.js";
/**
 * Answers, for a message of dsh's history, whether Claude's own session holds it and everything
 * before it. dsh's checkpoint names no route, but the replies folded into it stay in the log. What
 * the log cannot settle counts as not heard for a checkpoint, since a summary sent twice costs less
 * than another model's work Claude never learns of; Claude's own reply then counts as heard.
 * `read` gives the log and runs at most once, on the first question.
 */
export declare function heardIn(read: () => ReadonlyArray<SessionEvent>, own: string): (m: LooseMessage) => boolean;
