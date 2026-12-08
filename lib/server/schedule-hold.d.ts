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
     * successful CronDelete drops the job it names; when no hold carries that id (its create result
     * did not name it) it drops the cron hold that ends soonest, so a wrong guess keeps a process
     * longer than needed, never shorter.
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
    /** Apply one tool result: a failed schedule is no hold, a create's result names its job (`named`),
     *  a successful delete drops one. */
    private answer;
    /** Whether a wake is still due at `now`; drops the ones that have lapsed. */
    pending(now?: number): boolean;
}
