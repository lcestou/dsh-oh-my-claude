/** A session cron job a transcript shows as created and not deleted. */
export interface SessionJob {
    /** The job id the CLI gave it, which CronDelete names. */
    id: string;
    cron: string;
    prompt?: string;
    recurring: boolean;
    /** When the create's result came back, in ms. */
    at: number;
    /** How long the CLI keeps the job, from the create's structured result, when it gave one. */
    maxAgeMs?: number;
}
/** The fields of a CronCreate's structured result (`toolUseResult` in a transcript record,
 *  `tool_use_result` on a stream-json line) that the holds and the Tasks tab read. */
export interface CronResult {
    id?: string;
    maxAgeMs?: number;
    durable?: boolean;
}
/** A ScheduleWakeup (a self-paced `/loop`) a transcript shows: when it was asked and its delay. */
export interface SessionWake {
    at: number;
    delaySeconds: number;
}
/** What a transcript leaves standing: session cron jobs and `/loop` wakes. */
export interface SessionSchedules {
    jobs: Array<SessionJob>;
    wakes: Array<SessionWake>;
}
/** The job id in a CronCreate result's text, "Scheduled recurring job d582ba0b (Every hour at
 *  :07)…" on CLI 2.1, or undefined. The fold keeps only a result's text, so the id is read there. */
export declare const jobIdOf: (text: string) => string | undefined;
/** Whether a CronCreate made a durable job, kept on disk rather than in the process: what its
 *  structured result says, else asked as durable and not answered as session-only (CLI 2.1 takes
 *  `durable` and keeps the job in memory anyway, and says so). */
export declare const durableJob: (asked: boolean, result: CronResult | undefined, text: string) => boolean;
/** The CLI deletes a recurring job 30 days after it was made. */
export declare const CRON_EXPIRY_MS: number;
/**
 * When a one-shot cron with its minute, hour, day and month all pinned and any day of the week
 * fires, in local time, for a job made at `madeAt`: the first year from then that has the day
 * (Feb 29 waits for a leap year), up to LEAP_SPAN years on. Undefined for any other expression: a
 * field out of range, a day no month has (Feb 31, which `Date` would roll into March), or a
 * day-of-week (with both day fields set, cron fires on either, so the time is not pinned). The
 * CLI's guidance pins all four for a one-shot ("remind me at 2:30pm").
 * shortcut: dsh's own timezone stands in for the CLI's; a box over SSH in another zone shifts a
 * one-shot's hold by the offset. Read the box's zone if one-shots on such boxes are ever cut short.
 */
export declare function pinnedFireAt(cron: string, madeAt: number): number | undefined;
/** How far the CLI's record times may run ahead of or behind dsh's clock and still count as made
 *  by a process dsh started at a given time. Same box: no skew; a box over SSH: a little. */
export declare const CLOCK_SLACK_MS = 60000;
/** When a job stops existing in the CLI: a pinned one-shot once it fires, anything else at the
 *  30-day expiry (a one-shot on an open expression fires at its next match, which is not worked
 *  out here, so it is kept until then). Never past the `maxAgeMs` the create's result gave. */
export declare const jobEndsAt: (job: Pick<SessionJob, "cron" | "recurring" | "at" | "maxAgeMs">) => number;
