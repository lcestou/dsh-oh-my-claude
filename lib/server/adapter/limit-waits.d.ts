import type { StoredWait } from "../state.js";
/** Between two sessions that go on. Every one starts a Claude, and after a weekly limit all of them
 *  are due at the same instant (14 notices in 10 ms, 10 Claudes at once, seen 2026-12-23). */
export declare const LIMIT_PACE_MS = 5000;
/** What became of a session whose wait is over: its notice is `sent`, there is nothing to continue
 *  (`gone`), it `waits` again, a turn of its is running (`busy`), or no agent took the notice
 *  (`unsent`). */
export type LimitOutcome = "sent" | "gone" | "waits" | "busy" | "unsent";
/** What the waits need from the adapter they belong to. */
export interface LimitHost {
    /** False once a reload replaced this adapter: the new one has read the same waits from disk. */
    active: () => boolean;
    /** Whether the session was moved to another mount: its wait here is over. */
    elsewhere: (sessionId: string) => boolean;
    parentOf: (sessionId: string) => Promise<string | undefined>;
    proceed: (sessionId: string) => Promise<LimitOutcome>;
    /** The reset of a window that still holds the session, `open` when none does, or `unknown`.
     *  With `named`, the reset a refusal named, figures a little behind it count as full. */
    standing: (sessionId: string, named?: number) => Promise<number | "open" | "unknown">;
    /** Keep the wait for the next dsh, or forget it. */
    save: (sessionId: string, wait: StoredWait | undefined) => void;
    note: (line: string) => void;
}
interface Wait {
    resetAt: number;
    timer: NodeJS.Timeout;
    /** The time is over and the session is in line to go on. */
    due: boolean;
    /** The limit was seen to stand, so a later look that finds it gone means it was lifted. A wait
     *  whose limit the usage figures never show is left to its own time. */
    seen: boolean;
    /** The figures showed the limit at its cap, so from then on less than that means it was lifted. */
    full: boolean;
    /** `resetAt` is a guess: the refusal named no time. */
    blind: boolean;
    tries: number;
    /** Its lead already heard that it goes on. */
    named: boolean;
    /** Which throttled turn in a row this wait follows; 0 for a usage limit. */
    throttled: number;
}
type ArmOptions = {
    atLeastMs?: number;
} & Partial<Pick<Wait, "seen" | "full" | "blind" | "tries" | "named" | "throttled">>;
/** `ids` family by family, a lead after its subagents: its notice then names the ones that already
 *  go on, and it does not start their work again. Families keep the order of their first member. */
export declare function familyOrder(ids: ReadonlyArray<string>, parents: ReadonlyMap<string, string>): Array<string>;
/** The waits of one adapter. */
export declare class LimitWaits {
    private readonly host;
    private waits;
    /** Refusals in a row that named no time, by session. */
    private blindTries;
    /** Throttled turns in a row, by session. */
    private throttles;
    /** The time a session was let go on for, until its turn begins: refused after all, with no time
     *  named, it waits for that one again. */
    private wentFor;
    /** The lead of each subagent that was throttled or stood in the line. */
    private parents;
    private running;
    private look;
    /** When the planned look comes; Infinity with none planned. */
    private lookAt;
    /** Looks in a row that did not show a limit not seen yet. */
    private misses;
    /** Holds nothing yet: the adapter arms what the last dsh left on disk. */
    constructor(host: LimitHost);
    /** Continue the session once `resetAt` (plus a grace) has passed, in place of any wait it had. */
    arm(sessionId: string, resetAt: number, options?: ArmOptions): void;
    /** Write the wait down for the next dsh, with what its look at the usage has to know. */
    private keep;
    /** How long the session would wait if its turn was throttled now; undefined when it would not go on
     *  by itself: it was tried often enough, or it waits for a usage limit already. */
    throttleDelay(sessionId: string): number | undefined;
    /** The API throttled the session's turn: try again after `throttleDelay`. Once there is none, the
     *  count starts over, for the turn a person's message opens. */
    throttled(sessionId: string): void;
    /** Note whose subagent the session is, for `childrenInLine`; nothing for any other session. */
    private meetLead;
    /** Whether the session waits for a throttled API and not for a usage limit. */
    isThrottled(sessionId: string): boolean;
    /** Wait again after a refusal. `resetAt` is the time it named; without one, `before` (the wait this
     *  turn replaced) still holds when it is ahead, and otherwise the session tries again after a
     *  while, later each time. */
    refused(sessionId: string, resetAt: number | undefined, before: number | undefined): void;
    /** The time the session waits for, or was just let go on for; undefined when it does neither. */
    until(sessionId: string): number | undefined;
    /** The reset the session waits for while the usage figures have not shown it at its cap yet. */
    lagging(sessionId: string): number | undefined;
    /** Forget the session's wait and answer the time it was for, as `until` does. */
    clear(sessionId: string): number | undefined;
    /** The subagents of `leadId` that are in line to go on, or go on soon after a throttled turn, and
     *  that it has not been told of (`name`). */
    childrenInLine(leadId: string): Array<string>;
    /** The lead of this subagent in line has been told that it goes on. */
    name(sessionId: string): void;
    /** Whether its lead was told already, so that the lead's next notice leaves this subagent out. */
    isNamed(sessionId: string): boolean;
    /** The session's turn was answered: the next refusal without a time, or throttled turn, starts from
     *  the first try. */
    answered(sessionId: string): void;
    /** The session is due: put it in line. */
    private fall;
    /** Continue every session in line, one after the other. A second call while one runs only adds to
     *  the line. */
    private run;
    /** Continue one session when its moment comes, unless a message or a reload was quicker. */
    private next;
    /** Look at the usage in `ms`, unless a look is planned that comes sooner. */
    private lookIn;
    /** Look at the usage and plan the next look while a session still waits. Never rejects. */
    private lookAndPlan;
    /** Let sessions go on whose limit was lifted before its time, and give a guessed wait the real
     *  time once the usage figures name it. True when a limit not seen yet was not shown. */
    private lookNow;
}
export {};
