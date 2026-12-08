// Scheduled tasks and the CLI's goal, read for the panel's Tasks tab. Durable tasks come from the
// project's own `.claude/scheduled_tasks.json`; session-only ones are never written anywhere, so
// the only trace of them is the CronCreate call in the transcript. This is an I/O boundary: the
// file and the folded transcript are decoded here, and every field is defaulted.
import { isRec } from "./decode.js";
import { join } from "node:path";
import { readTextAt } from "./remote-fs.js";
import type { FsBox } from "./remote-fs.js";
import type { FoldedTranscript } from "./transcript.js";

/** One scheduled task, from either the durable file or the session transcript. */
export interface ScheduledTask {
  name: string;
  description?: string;
  schedule?: string;
  nextRunAt?: number;
  durable?: boolean;
}

/** One dsh goal as its latest `goal/change` record left it. dsh's own phases are active, paused,
 *  complete and blocked; `cleared` is this fold's name for a goal a clear record removed. */
export interface DshGoal {
  id: string;
  objective: string;
  phase: string;
  roundsStarted: number;
  maxGoalRounds?: number;
  blockedReason?: string;
  createdAt: number;
  updatedAt: number;
}

/** The body of GET /scheduled-tasks. */
export interface ScheduledTasksReply {
  ok: true;
  durable: Array<ScheduledTask>;
  session: Array<ScheduledTask>;
  goal: { text: string; at: number } | null;
  /** dsh's own goals for the session, newest first; the first is current unless it has ended. */
  dshGoals: Array<DshGoal>;
  path: string;
}

/** The same route when it could not answer. */
export interface ScheduledTasksError {
  ok: false;
  error: string;
}

type Rec = Record<string, unknown>;

/** The first of these keys the record carries as a string, else undefined. */
const str = (rec: Rec, ...keys: Array<string>): string | undefined => {
  for (const key of keys) {
    const value = rec[key];

    if (typeof value === "string" && value !== "") {
      return value;
    }
  }

  return undefined;
};

/** The first finite number among the keys, or the millisecond instant of an ISO string under one
 *  of them. */
const num = (rec: Rec, ...keys: Array<string>): number | undefined => {
  for (const key of keys) {
    const value = rec[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    // A next run is as often an ISO string as a number of milliseconds.
    if (typeof value === "string") {
      const parsed = Date.parse(value);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
};

/** The name of the file the CLI persists durable tasks to, for a project directory. */
export const durableTasksPath = (cwd: string) => join(cwd, ".claude", "scheduled_tasks.json");

/**
 * One record of the durable file. The CLI's own key names are not part of any published contract,
 * so each field is looked for under the few names it plausibly carries and defaults when absent.
 */
const taskFrom = (raw: unknown, durable: boolean): ScheduledTask | undefined => {
  if (!isRec(raw)) {
    return undefined;
  }

  const name = str(raw, "name", "id", "taskId");

  if (!name) {
    return undefined;
  }

  return {
    name,
    description: str(raw, "description", "prompt", "task", "label"),
    schedule: str(raw, "schedule", "cron", "expression", "interval"),
    nextRunAt: num(raw, "nextRunAt", "nextRun", "nextFireAt", "runAt"),
    durable,
  };
};

/**
 * The durable tasks of a project, read from the box the session runs on. A missing file is no
 * tasks, which is the ordinary case; a file that exists and does not parse is an error the tab must
 * show, because silently reading it as empty would say "nothing is scheduled" about a file nobody
 * could read, and a box that cannot be reached throws for the same reason.
 */
export async function readDurableTasks(box: FsBox, cwd: string): Promise<Array<ScheduledTask>> {
  const text = await readTextAt(box, durableTasksPath(cwd));

  if (text === null) {
    return [];
  }

  // The value is used only through taskFrom, which checks every field it reads.
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${durableTasksPath(cwd)}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  // The file has been seen as a bare list and as an object holding one; accept either.
  const list: ReadonlyArray<unknown> = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed.tasks)
      ? parsed.tasks
      : [];

  const tasks: Array<ScheduledTask> = [];

  for (const raw of list) {
    const task = taskFrom(raw, true);

    if (task) {
      tasks.push(task);
    }
  }

  return tasks;
}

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

/**
 * The session cron jobs and `/loop` wakes a folded transcript leaves standing. Session jobs are
 * never written anywhere, so the CronCreate calls are their only trace. CronCreate's input carries
 * no id: the CLI names the job in the call's result, and CronDelete cancels by that id. A create
 * whose result failed or is missing made no job, and a failed delete cancelled nothing. A create
 * asked as durable whose result does not call it session-only is left to the durable file.
 */
export function sessionSchedulesFrom(folded: FoldedTranscript): SessionSchedules {
  const jobs = new Map<string, SessionJob>();
  const wakes: Array<SessionWake> = [];

  for (const turn of folded.turns) {
    for (const step of turn.steps) {
      for (const call of step.calls) {
        const input: Rec = call.arguments;
        const result = step.results.get(call.id);
        const text = result?.content.map((b) => b.text).join("\n") ?? "";

        if (!result || result.isError) {
          continue;
        }

        if (call.name === "CronDelete") {
          const id = str(input, "id");

          if (id) {
            jobs.delete(id);
          }
        } else if (call.name === "ScheduleWakeup") {
          const delaySeconds = num(input, "delaySeconds");

          if (delaySeconds !== undefined) {
            wakes.push({ at: result.time, delaySeconds });
          }
        } else if (call.name === "CronCreate") {
          // The structured result's id first; its text is the fallback for a record without one.
          const id = result.resultId ?? jobIdOf(text);
          const cron = str(input, "cron");

          if (!id || !cron || (input.durable === true && !/session-only/i.test(text))) {
            continue;
          }

          jobs.set(id, {
            id,
            cron,
            prompt: str(input, "prompt"),
            recurring: input.recurring !== false,
            at: result.time,
          });
        }
      }
    }
  }

  return { jobs: [...jobs.values()], wakes };
}

/** The session-only tasks a transcript shows, for the Tasks tab, named by their job id. Session
 *  jobs live in the CLI process, so only the ones made since the live process started (`since`)
 *  count, and none without a live process. A job past its end (a fired one-shot, an expired
 *  recurring job) is gone from the CLI and left out too. */
export function sessionTasksFrom(
  folded: FoldedTranscript,
  since: number | undefined,
  now = Date.now(),
): Array<ScheduledTask> {
  if (since === undefined) {
    return [];
  }

  const live = sessionSchedulesFrom(folded).jobs.filter(
    (job) => job.at >= since && jobEndsAt(job) > now,
  );

  return live.map((job) => ({
    name: job.id,
    description: job.prompt,
    schedule: job.cron,
    durable: false,
  }));
}

/**
 * Fold a dsh session's `goal/change` records into one entry per goal, newest first. dsh writes a
 * full snapshot on every change (create, edit, pause, resume, complete, block) and a separate clear
 * record naming the goal it removed, which marks that goal `cleared` here. A record of another shape
 * is skipped rather than trusted, since the log is dsh's and its format can move.
 */
export function dshGoalsFrom(
  events: ReadonlyArray<{ type: string; data?: unknown }>,
): Array<DshGoal> {
  const byId = new Map<string, DshGoal>();

  for (const e of events) {
    if (e.type !== "goal/change" || !isRec(e.data)) {
      continue;
    }

    const d = e.data;

    if (d.operation === "clear") {
      const ref = isRec(d.cleared) ? d.cleared : undefined;
      const held = typeof ref?.id === "string" ? byId.get(ref.id) : undefined;

      if (held) {
        held.phase = "cleared";

        if (typeof d.clearedAt === "number") {
          held.updatedAt = d.clearedAt;
        }
      }

      continue;
    }

    const g = isRec(d.goal) ? d.goal : undefined;

    if (!g || typeof g.id !== "string" || typeof g.objective !== "string") {
      continue;
    }

    if (typeof g.phase !== "string") {
      continue;
    }

    const entry: DshGoal = {
      id: g.id,
      objective: g.objective,
      phase: g.phase,
      roundsStarted: typeof d.roundsStarted === "number" ? d.roundsStarted : 0,
      createdAt: typeof d.createdAt === "number" ? d.createdAt : 0,
      updatedAt: typeof d.updatedAt === "number" ? d.updatedAt : 0,
    };

    if (typeof g.maxGoalRounds === "number") {
      entry.maxGoalRounds = g.maxGoalRounds;
    }

    if (typeof g.blockedReason === "string") {
      entry.blockedReason = g.blockedReason;
    }

    byId.set(g.id, entry);
  }

  return [...byId.values()].toSorted((a, b) => b.createdAt - a.createdAt);
}

/**
 * The goal the CLI is holding, which it keeps nowhere but the transcript: on resume it recovers one
 * by reading its own messages backwards. The last proposal wins, and its step's time is when it was
 * made. The tool's parameter names are not published, so the text is looked for under each name it
 * plausibly carries.
 */
export function goalFrom(folded: FoldedTranscript): { text: string; at: number } | null {
  let latest: { text: string; at: number } | null = null;

  for (const turn of folded.turns) {
    for (const step of turn.steps) {
      for (const call of step.calls) {
        if (!call.name.startsWith("Propose") || !call.name.endsWith("Goal")) {
          continue;
        }

        const text = str(call.arguments, "goal", "goalText", "text", "description");

        if (text) {
          latest = { text, at: step.time };
        }
      }
    }
  }

  return latest;
}
