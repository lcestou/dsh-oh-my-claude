import type { StoredWait } from "../state.js";
import type { NearFull } from "../usage.js";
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
    /** `holds` turns false once a message or a new refusal ended the wait this is for. */
    proceed: (sessionId: string, holds: () => boolean) => Promise<LimitOutcome>;
    /** The reset of a window that still holds the session, `open` when none does, or `unknown`.
     *  `model` is the one it was refused on, for a session dsh has not loaded since. */
    standing: (sessionId: string, model: string | undefined, near: NearFull | undefined) => Promise<number | "open" | "unknown">;
    modelOf: (sessionId: string) => string | undefined;
    /** Keep the wait for the next dsh, or forget it. */
    save: (sessionId: string, wait: StoredWait | undefined) => void;
    note: (line: string) => void;
}
interface Wait {
    resetAt: number;
    timer: NodeJS.Timeout;
    /** When `timer` ends the wait, by the clock on the wall. */
    goAt: number;
    /** The time is over and the session is in line to go on. */
    due: boolean;
    /** When the refusal came. */
    since: number;
    /** How often in a row the session went on before `resetAt` and was refused again. */
    early: number;
    model: string | undefined;
    /** `resetAt` is a guess: the refusal named no time. */
    blind: boolean;
    tries: number;
    /** Its lead already heard that it goes on. */
    named: boolean;
    /** Which throttled turn in a row this wait follows; 0 for a usage limit. */
    throttled: number;
}
/** `retryMs` tries before `resetAt`, which stays the time to fall back on. */
type ArmOptions = {
    atLeastMs?: number;
    retryMs?: number;
} & Partial<Pick<Wait, "since" | "early" | "model" | "blind" | "tries" | "named" | "throttled">>;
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
    /** How often in a row each session went on before its reset, until a turn of its is answered. */
    private earlyTries;
    /** The lead of each subagent that was throttled or stood in the line. */
    private parents;
    private running;
    private look;
    /** When the planned look comes; Infinity with none planned. */
    private lookAt;
    /** Looks in a row that got no answer. */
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
    /** From which share on a window with the reset the session waits for still holds it, before that
     *  reset; undefined once its time is over, or when no refusal named it. */
    near(sessionId: string): NearFull | undefined;
    /** Whether the figures count for this wait yet: they are newer than the refusal, and the pause
     *  after starts that came too early is over. A clock set back does not prolong it. */
    private counts;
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
    /** Let every waiting session go on that no window holds any more, whatever time it was told, and
     *  give a guessed wait the real time once the figures name it. True when one got no answer. */
    private lookNow;
}
export {};
