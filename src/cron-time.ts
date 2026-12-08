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

/** The lowest and highest value of the minute, hour, day-of-month and month fields. */
const FIELD_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
];

/**
 * When a one-shot cron with its minute, hour, day and month all pinned fires, in local time, for a
 * job made at `madeAt`; undefined for any other expression, a field out of range, or a day the
 * month does not have that year (Feb 31, Feb 29 outside a leap year), which `Date` would roll into
 * the next month. The CLI's guidance pins all four for a one-shot ("remind me at 2:30pm"). A
 * pinned time already past when the job was made is next year's.
 * shortcut: dsh's own timezone stands in for the CLI's; a box over SSH in another zone shifts a
 * one-shot's hold by the offset. Read the box's zone if one-shots on such boxes are ever cut short.
 */
export function pinnedFireAt(cron: string, madeAt: number): number | undefined {
  const fields = cron.trim().split(/\s+/);

  if (fields.length !== 5 || !fields.slice(0, 4).every((f) => /^\d+$/.test(f))) {
    return undefined;
  }

  const values = fields.slice(0, 4).map(Number);

  if (
    !values.every((v, i) => v >= (FIELD_RANGES[i]?.[0] ?? 0) && v <= (FIELD_RANGES[i]?.[1] ?? 0))
  ) {
    return undefined;
  }

  const [minute = 0, hour = 0, day = 1, month = 1] = values;

  /** The instant of the pinned time in `y`, or undefined when that year has no such day. */
  const at = (y: number) => {
    const d = new Date(y, month - 1, day, hour, minute);

    return d.getMonth() === month - 1 && d.getDate() === day ? d.getTime() : undefined;
  };

  const year = new Date(madeAt).getFullYear();
  const thisYear = at(year);

  if (thisYear === undefined) {
    return undefined;
  }

  return thisYear < madeAt ? at(year + 1) : thisYear;
}

/** How far the CLI's record times may run ahead of or behind dsh's clock and still count as made
 *  by a process dsh started at a given time. Same box: no skew; a box over SSH: a little. */
export const CLOCK_SLACK_MS = 60_000;

/** When a job stops existing in the CLI: a pinned one-shot once it fires, anything else at the
 *  30-day expiry (a one-shot on an open expression fires at its next match, which is not worked
 *  out here, so it is kept until then). */
export const jobEndsAt = (job: Pick<SessionJob, "cron" | "recurring" | "at">): number =>
  (job.recurring ? undefined : pinnedFireAt(job.cron, job.at)) ?? job.at + CRON_EXPIRY_MS;
