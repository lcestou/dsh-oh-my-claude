import type { SessionSchedules } from "./cron-time.js";
/** The wakes one process holds. Lives on the process: its jobs die with it. */
export declare class ScheduleHolds {
    private holds;
    /** CronDelete calls waiting on their result, with the job id each names; a delete counts only
     *  once it succeeded. */
    private deletes;
    /** Job ids a CronDelete cancelled while this process was watched, so a transcript seed that
     *  lands after the delete does not hold the job again. */
    private cancelled;
    /**
     * Read one stdout line. Most lines are skipped on a substring check before any parse. A
     * successful CronDelete drops the job it names; when no hold carries that id it drops the one
     * cron hold whose create never named its job, and none when there are several, so a process is
     * kept longer than needed rather than let go with a live job.
     */
    note(line: string, now?: number): void;
    /**
     * Hold what a transcript shows standing for a process this plugin did not watch start: one
     * adopted after a dsh restart. Jobs and wakes already past are skipped, and so is a job a delete
     * read live has already cancelled (the seed's transcript read can land after it).
     */
    seed(schedules: SessionSchedules, now?: number): void;
    /** Record one tool call. A call seen twice (a repeated frame) is kept once. */
    private ask;
    /** Apply one tool result: a failed schedule is no hold, a create's result names its job and may
     *  shorten or drop its hold (`maxAgeMs`, a durable job the process does not hold), a successful
     *  delete drops one. */
    private answer;
    /** Until when a transcript seed under way counts as pending; 0 when none is. */
    private seedingUntil;
    /** A transcript seed has started: until it settles (or SEED_WAIT_MS passes) the process counts
     *  as holding a wake, so a sweep that lands first does not end it. */
    seedStarted(now?: number): void;
    /** The seed settled, whether it found anything or not. */
    seedSettled(): void;
    /** Whether a wake is still due at `now`, or a seed is still under way; drops the lapsed. */
    pending(now?: number): boolean;
}
