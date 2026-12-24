import type { Message } from "@deepseek-ai/dsh-llm";
import type { SessionEvent } from "../dsh.js";
/** What waited in one session: when dsh dropped it, and the message ids in their order. */
interface Entry {
    at: number;
    ids: Array<string>;
    /** Nothing was going to run them: the person had stopped the session. */
    parked: boolean;
}
/** A message dsh threw away, the list it waited in and the `seq` of the splice that did it. */
interface Canceled {
    message: Message;
    target: "next-turn" | "next-step";
    seq: number;
}
/** Session id to what waited there. */
type Waiting = Record<string, Entry>;
/** What was written down in the last day, or nothing when the file is missing or damaged. */
export declare function readWaiting(dir: string): Waiting;
/** Add `ids` to what is waiting for a session; the last word on `parked` counts for all of them. */
export declare function noteWaiting(dir: string, sessionId: string, ids: ReadonlyArray<string>, parked: boolean): void;
/** Drop a session's entry once its messages are back in its queue. */
export declare function forgetWaiting(dir: string, sessionId: string): void;
/** Whether a `turn/end` says the turn was cut by dsh going down: `disposed` as dsh stops, and
 *  `interrupted` when the next load finds a turn without an end. */
export declare function cutByShutdown(data: {
    reason?: unknown;
}): boolean;
/** Whether the last turn that ended after `seq` was stopped: by a person, or a subagent's by its
 *  parent. */
export declare function stoppedSince(events: ReadonlyArray<SessionEvent>, seq: number): boolean;
/** Whether the session's last turn ended on a failure. A turn that only showed what Claude wrote by
 *  itself is passed over: it says nothing about the work before it, unless it was stopped. A log that holds no other ended
 *  turn counts as a failure: nothing says that the work went on. */
export declare function lastTurnFailed(events: ReadonlyArray<SessionEvent>): boolean;
/** Every message whose last word in the log is a cancel. One that was queued again since, or taken by a turn, is not among them. */
export declare function canceledMessages(events: ReadonlyArray<SessionEvent>): Array<Canceled>;
export {};
