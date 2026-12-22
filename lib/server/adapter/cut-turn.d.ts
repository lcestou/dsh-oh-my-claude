import type { SessionEvent } from "../dsh.js";
/** The keys (`steerKey`) of the messages the turn before the open one was given. For a turn a dsh
 *  that went down never closed with a reply: dsh puts those messages in the next request again, and
 *  a Claude that outlived that dsh has them already. */
export declare function keysOfTurnBefore(events: ReadonlyArray<SessionEvent>): Array<string>;
