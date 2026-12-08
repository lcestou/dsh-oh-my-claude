/** A session cron job a transcript shows as created and not deleted. */
export interface SessionJob {
    /** The job id the CLI gave it, which CronDelete names. */
    id: string;
    cron: string;
    prompt?: string;
    recurring: boolean;
    /** When the create's result came back, in ms. */
    at: number;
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
/** The CLI deletes a recurring job 30 days after it was made. */
export declare const CRON_EXPIRY_MS: number;
/**
 * When a one-shot cron with its minute, hour, day and month all pinned fires, in local time, for a
 * job made at `madeAt`; undefined for any other expression. The CLI's guidance pins all four for a
 * one-shot ("remind me at 2:30pm"). A pinned time already past when the job was made is next year's.
 */
export declare function pinnedFireAt(cron: string, madeAt: number): number | undefined;
/** When a job stops existing in the CLI: a pinned one-shot once it fires, anything else at the
 *  30-day expiry (a one-shot on an open expression fires at its next match, which is not worked
 *  out here, so it is kept until then). */
export declare const jobEndsAt: (job: Pick<SessionJob, "cron" | "recurring" | "at">) => number;
