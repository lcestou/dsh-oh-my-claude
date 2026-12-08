// Session cron jobs and `/loop` wakes as plain values, and the time rules the CLI applies to them:
// a pinned one-shot fires once, a recurring job expires after 30 days. No I/O here, so the process
// layer (`schedule-hold.ts`) and the Tasks tab's reader (`scheduled-tasks.ts`) can both use it.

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
export const jobIdOf = (text: string): string | undefined => /\bjob ([\w-]+)/.exec(text)?.[1];

/** The CLI deletes a recurring job 30 days after it was made. */
export const CRON_EXPIRY_MS = 30 * 24 * 60 * 60_000;

/**
 * When a one-shot cron with its minute, hour, day and month all pinned fires, in local time, for a
 * job made at `madeAt`; undefined for any other expression. The CLI's guidance pins all four for a
 * one-shot ("remind me at 2:30pm"). A pinned time already past when the job was made is next year's.
 */
export function pinnedFireAt(cron: string, madeAt: number): number | undefined {
  const fields = cron.trim().split(/\s+/);

  if (fields.length !== 5 || !fields.slice(0, 4).every((f) => /^\d+$/.test(f))) {
    return undefined;
  }

  const [minute, hour, day, month] = fields.slice(0, 4).map(Number);
  const year = new Date(madeAt).getFullYear();
  /** The instant of the pinned time in `y`. */
  const at = (y: number) => new Date(y, (month ?? 1) - 1, day, hour, minute).getTime();
  const thisYear = at(year);

  if (!Number.isFinite(thisYear)) {
    return undefined;
  }

  return thisYear < madeAt ? at(year + 1) : thisYear;
}

/** When a job stops existing in the CLI: a pinned one-shot once it fires, anything else at the
 *  30-day expiry (a one-shot on an open expression fires at its next match, which is not worked
 *  out here, so it is kept until then). */
export const jobEndsAt = (job: Pick<SessionJob, "cron" | "recurring" | "at">): number =>
  (job.recurring ? undefined : pinnedFireAt(job.cron, job.at)) ?? job.at + CRON_EXPIRY_MS;
