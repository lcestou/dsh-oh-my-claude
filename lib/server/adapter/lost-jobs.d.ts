import type { SessionEvent } from "../dsh.js";
/** One job that has not ended: its dsh id, its command cut short, and the dsh process that ran it. */
export interface OpenJob {
    id: string;
    label: string;
    pid: number;
    /** When a boot first found it lost. Counted from there, since a job may run for days. */
    lostAt?: number;
}
/** What is read of dsh's `job/registered` and `job/settled` log lines. Mirrors:
 *  @deepseek-ai/dsh-jobs `JobRegisteredData` and `JobSettledData`. */
export interface JobLine {
    jobId?: unknown;
    owner?: unknown;
    label?: unknown;
    cause?: unknown;
    status?: unknown;
}
/** Session id to its jobs, in the order they started. */
type OpenJobs = Record<string, Array<OpenJob>>;
/** Every job on file, or nothing when the file is missing or damaged. */
export declare function readJobs(dir: string): OpenJobs;
/** Whether a `job/settled` line is an end its session knows of. Not when dsh ended the job because it
 *  closed the session, and not when a signal did, which reads `producer`: at a restart that is
 *  systemd stopping the job beside dsh. */
export declare const jobEnded: ({ cause, status }: JobLine) => boolean;
/** The jobs a session's log shows an end for that needs no telling. Beside `jobEnded` that is a job a
 *  signal ended whose notice dsh put in the inbox, and one dsh ended as it closed a subagent
 *  (`child`) that was done: its parent has the report, and a message would start it again. Whether
 *  it was done is read as of that end, since a cut one may have finished by the time this looks. */
export declare function endedJobs(events: ReadonlyArray<SessionEvent>, child?: boolean): ReadonlySet<string>;
/** Write down a job that has started. */
export declare function noteJob(dir: string, sessionId: string, id: string, command: string): void;
/** Drop jobs that ended, or that their session has been told about. */
export declare function forgetJobs(dir: string, sessionId: string, ids: ReadonlyArray<string>): void;
/** The jobs whose dsh is gone, by session, stamped on first sight and dropped after a day. A second
 *  dsh on this state folder that still runs keeps its own.
 *  shortcut: a dsh is known by its pid alone, so one whose pid was taken again is told only once
 *  that process ends; store the start time beside it if that ever shows. */
export declare function lostJobs(dir: string, now?: number): OpenJobs;
/** What a session reads about its lost jobs. */
export declare function lostJobsText(jobs: ReadonlyArray<OpenJob>): string;
/** Whether a message is that notice. It is said once, so unlike this plugin's other notices it has
 *  to outlive a second restart while it waits in a queue. */
export declare const isLostJobsText: (text: string) => boolean;
export {};
