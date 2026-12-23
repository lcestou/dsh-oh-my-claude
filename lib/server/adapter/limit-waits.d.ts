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
    /** The reset of a window that still holds the session, `open` when none does, or `unknown`. */
    standing: (sessionId: string) => Promise<number | "open" | "unknown">;
    /** Keep the wait for the next dsh, or forget it. */
    save: (sessionId: string, resetAt: number | undefined) => void;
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
    /** `resetAt` is a guess: the refusal named no time. */
    blind: boolean;
    tries: number;
    /** Its lead already heard that it goes on. */
    named: boolean;
}
type ArmOptions = {
    atLeastMs?: number;
} & Partial<Pick<Wait, "seen" | "blind" | "tries" | "named">>;
/** `ids` family by family, a lead after its subagents: its notice then names the ones that already
 *  go on, and it does not start their work again. Families keep the order of their first member. */
export declare function familyOrder(ids: ReadonlyArray<string>, parents: ReadonlyMap<string, string>): Array<string>;
/** The waits of one adapter. */
export declare class LimitWaits {
    private readonly host;
    private waits;
    /** Refusals in a row that named no time, by session. */
    private blindTries;
    /** The time a session was let go on for, until its turn begins: refused after all, with no time
     *  named, it waits for that one again. */
    private wentFor;
    /** The lead of each subagent met in the line, until it goes on. */
    private parents;
    private running;
    private look;
    /** Holds nothing yet: the adapter arms what the last dsh left on disk. */
    constructor(host: LimitHost);
    /** Continue the session once `resetAt` (plus a grace) has passed, in place of any wait it had. */
    arm(sessionId: string, resetAt: number, options?: ArmOptions): void;
    /** Wait again after a refusal. `resetAt` is the time it named; without one, `before` (the wait this
     *  turn replaced) still holds when it is ahead, and otherwise the session tries again after a
     *  while, later each time. */
    refused(sessionId: string, resetAt: number | undefined, before: number | undefined): void;
    /** The time the session waits for, or was just let go on for; undefined when it does neither. */
    until(sessionId: string): number | undefined;
    /** Forget the session's wait and answer the time it was for, as `until` does. */
    clear(sessionId: string): number | undefined;
    /** The subagents of `leadId` that are in line to go on. */
    childrenInLine(leadId: string): Array<string>;
    /** The lead of this subagent in line has been told that it goes on. */
    name(sessionId: string): void;
    /** Whether its lead was told already, so that the lead's next notice leaves this subagent out. */
    isNamed(sessionId: string): boolean;
    /** The session's turn was answered: the next refusal without a time starts from the first try. */
    answered(sessionId: string): void;
    /** The session is due: put it in line. */
    private fall;
    /** Continue every session in line, one after the other. A second call while one runs only adds to
     *  the line. */
    private run;
    /** Continue one session when its moment comes, unless a message or a reload was quicker. */
    private next;
    /** Look at the usage in `ms`, unless a look is already planned. */
    private lookIn;
    /** Let sessions go on whose limit was lifted before its time, and give a guessed wait the real
     *  time once the usage figures name it. */
    private lookNow;
}
export {};
