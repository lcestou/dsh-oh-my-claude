// The wakes a Claude Code process holds in its own memory: session cron jobs (CronCreate) and
// self-paced `/loop` wakes (ScheduleWakeup). They fire only while that process runs, and a
// ScheduleWakeup is not restored by `--resume`, so the idle reaper must not end a process that still
// has one pending. They are read from the CLI's stdout lines as they pass: the tool call adds a
// hold, its result names the job (or takes the hold back when it failed), and a successful
// CronDelete drops the job it names. A process adopted after a dsh restart is seeded from its
// transcript instead, since the lines it wrote before the restart are not read again.
import { isRec, numberValue, stringOf } from "./decode.js";
import { CRON_EXPIRY_MS, durableJob, jobEndsAt, jobIdOf, pinnedFireAt } from "./cron-time.js";
import type { CronResult, SessionSchedules } from "./cron-time.js";

/** Slack past a wake's due time, so the turn it starts is under way before the hold lapses. */
const GRACE_MS = 2 * 60_000;

/** The longest a transcript seed counts as pending: past this one that never settled stops
 *  keeping the process. The reads run one after the other, 46 s for 37 sessions on a busy computer. */
const SEED_WAIT_MS = 5 * 60_000;

/** The CLI clamps a ScheduleWakeup delay to this range, in seconds. */
const WAKE_MIN_S = 60;
const WAKE_MAX_S = 3600;

/** One pending wake, keyed by the tool call that made it, and for a cron job by the job id its
 *  result named once that result arrived. */
interface Hold {
  callId: string;
  kind: "cron" | "wake";
  until: number;
  jobId?: string;
  /** When the create was seen; its result's `maxAgeMs` counts from here. */
  madeAt?: number;
  /** The create asked for a durable job. */
  askedDurable?: boolean;
}

/** One tool call or result from a stdout line, with the few fields a hold needs. */
type Block =
  | {
      kind: "call";
      id: string;
      name: string;
      cron?: string;
      once: boolean;
      delayS?: number;
      jobId?: string;
      durable: boolean;
    }
  | { kind: "result"; id: string; failed: boolean; text: string; cron?: CronResult };

/** The tool calls of an assistant line and the tool results of a user line, decoded; anything
 *  else, a line that is not JSON included, gives none. */
function blocksOf(line: string): Array<Block> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(line);
  } catch {
    return [];
  }

  if (!isRec(parsed) || (parsed.type !== "assistant" && parsed.type !== "user")) {
    return [];
  }

  const content = isRec(parsed.message) ? parsed.message.content : undefined;
  const blocks: Array<Block> = [];

  const results = Array.isArray(content)
    ? content.filter((b) => isRec(b) && b.type === "tool_result").length
    : 0;

  // The line's structured result (`tool_use_result`, CronCreate's `{ id, maxAgeMs, durable, … }`)
  // belongs to its one tool result; a line with several leaves it unclaimed.
  const tur = results === 1 && isRec(parsed.tool_use_result) ? parsed.tool_use_result : undefined;

  const cron: CronResult | undefined = tur && {
    id: stringOf(tur.id),
    maxAgeMs: numberValue(tur.maxAgeMs),
    durable: tur.durable === undefined ? undefined : tur.durable === true,
  };

  for (const block of Array.isArray(content) ? content : []) {
    if (!isRec(block)) {
      continue;
    }

    const input = isRec(block.input) ? block.input : {};
    const id = stringOf(block.id);
    const name = stringOf(block.name);
    const answers = stringOf(block.tool_use_id);

    if (parsed.type === "assistant" && block.type === "tool_use" && id && name) {
      blocks.push({
        kind: "call",
        id,
        name,
        cron: stringOf(input.cron),
        once: input.recurring === false,
        delayS: numberValue(input.delaySeconds),
        jobId: stringOf(input.id),
        durable: input.durable === true,
      });
    } else if (parsed.type === "user" && block.type === "tool_result" && answers) {
      blocks.push({
        kind: "result",
        id: answers,
        failed: block.is_error === true,
        // The CLI sends a result's content as a string or as text blocks.
        cron,
        text: Array.isArray(block.content)
          ? block.content.map((b) => (isRec(b) ? (stringOf(b.text) ?? "") : "")).join("\n")
          : (stringOf(block.content) ?? ""),
      });
    }
  }

  return blocks;
}

/** When a wake asked at `at` with `delayS` seconds is past, grace included. */
const wakeUntil = (at: number, delayS: number | undefined) =>
  at + Math.min(Math.max(delayS ?? WAKE_MIN_S, WAKE_MIN_S), WAKE_MAX_S) * 1000 + GRACE_MS;

/** The wakes one process holds. Lives on the process: its jobs die with it. */
export class ScheduleHolds {
  private holds: Array<Hold> = [];
  /** CronDelete calls waiting on their result, with the job id each names; a delete counts only
   *  once it succeeded. */
  private deletes = new Map<string, string | undefined>();
  /** Job ids a CronDelete cancelled while this process was watched, so a transcript seed that
   *  lands after the delete does not hold the job again. */
  private cancelled = new Set<string>();

  /**
   * Read one stdout line. Most lines are skipped on a substring check before any parse. A
   * successful CronDelete drops the job it names; when no hold carries that id it drops the one
   * cron hold whose create never named its job, and none when there are several, so a process is
   * kept longer than needed rather than let go with a live job.
   */
  note(line: string, now = Date.now()): void {
    const asks =
      line.includes('"CronCreate"') ||
      line.includes('"CronDelete"') ||
      line.includes('"ScheduleWakeup"');

    const answers =
      line.includes('"tool_result"') &&
      [...this.holds.map((h) => h.callId), ...this.deletes.keys()].some((id) => line.includes(id));

    if (!asks && !answers) {
      return;
    }

    for (const block of blocksOf(line)) {
      if (block.kind === "call") {
        this.ask(block, now);
      } else {
        this.answer(block.id, block.failed, block.cron, block.text);
      }
    }
  }

  /**
   * Hold what a transcript shows standing for a process this plugin did not watch start: one
   * adopted after a dsh restart. Jobs and wakes already past are skipped, and so is a job a delete
   * read live has already cancelled (the seed's transcript read can land after it).
   */
  seed(schedules: SessionSchedules, now = Date.now()): void {
    for (const job of schedules.jobs) {
      const until = jobEndsAt(job) + GRACE_MS;

      if (
        until > now &&
        !this.cancelled.has(job.id) &&
        !this.holds.some((h) => h.jobId === job.id)
      ) {
        this.holds.push({ callId: `seed:${job.id}`, kind: "cron", until, jobId: job.id });
      }
    }

    for (const [i, wake] of schedules.wakes.entries()) {
      const until = wakeUntil(wake.at, wake.delaySeconds);

      if (until > now) {
        this.holds.push({ callId: `seed:wake:${i}`, kind: "wake", until });
      }
    }
  }

  /** Record one tool call. A call seen twice (a repeated frame) is kept once. */
  private ask(call: Extract<Block, { kind: "call" }>, now: number): void {
    const callId = call.id;

    if (this.holds.some((h) => h.callId === callId)) {
      return;
    }

    if (call.name === "CronDelete") {
      this.deletes.set(callId, call.jobId);
    } else if (call.name === "ScheduleWakeup") {
      this.holds.push({ callId, kind: "wake", until: wakeUntil(now, call.delayS) });
    } else if (call.name === "CronCreate") {
      // A one-shot at a pinned time is held until then; any other one-shot and every recurring
      // job until the CLI's 30-day expiry or a CronDelete.
      const pinned = call.once && call.cron ? pinnedFireAt(call.cron, now) : undefined;
      const until = pinned === undefined ? now + CRON_EXPIRY_MS : pinned + GRACE_MS;
      this.holds.push({ callId, kind: "cron", until, madeAt: now, askedDurable: call.durable });
    }
  }

  /** Apply one tool result: a failed schedule is no hold, a create's result names its job and may
   *  shorten or drop its hold (`maxAgeMs`, a durable job the process does not hold), a successful
   *  delete drops one. */
  private answer(
    callId: string,
    failed: boolean,
    cron: CronResult | undefined,
    text: string,
  ): void {
    if (this.deletes.has(callId)) {
      const jobId = this.deletes.get(callId);
      this.deletes.delete(callId);

      if (failed) {
        return;
      }

      if (jobId !== undefined) {
        this.cancelled.add(jobId);
      }

      // Only the hold naming the job. A delete whose id no hold carries (a repeat delete, or a
      // job whose create never named it) drops nothing: a guess could let a live job's process go,
      // and a hold kept too long only keeps an idle process until its own end.
      const target = this.holds.find(
        (h) => h.kind === "cron" && jobId !== undefined && h.jobId === jobId,
      );

      this.holds = this.holds.filter((h) => h !== target);

      return;
    }

    if (failed) {
      this.holds = this.holds.filter((h) => h.callId !== callId);

      return;
    }

    const hold = this.holds.find((h) => h.callId === callId && h.kind === "cron");

    if (hold && durableJob(hold.askedDurable === true, cron, text)) {
      // Kept on disk by the CLI, not in this process: ending the process does not lose it.
      this.holds = this.holds.filter((h) => h !== hold);

      return;
    }

    if (hold) {
      const named = cron?.id ?? jobIdOf(text);
      hold.jobId = named;

      if (cron?.maxAgeMs !== undefined && hold.madeAt !== undefined) {
        hold.until = Math.min(hold.until, hold.madeAt + cron.maxAgeMs + GRACE_MS);
      }

      // A replayed line after a restart names a job the seed already holds: keep one hold for it.
      if (named !== undefined) {
        this.holds = this.holds.filter((h) => h === hold || h.jobId !== named);
      }
    }
  }

  /** Until when a transcript seed under way counts as pending; 0 when none is. */
  private seedingUntil = 0;

  /** A transcript seed has started: until it settles (or SEED_WAIT_MS passes) the process counts
   *  as holding a wake, so a sweep that lands first does not end it. */
  seedStarted(now = Date.now()): void {
    this.seedingUntil = now + SEED_WAIT_MS;
  }

  /** The seed settled, whether it found anything or not. */
  seedSettled(): void {
    this.seedingUntil = 0;
  }

  /** Whether a wake is still due at `now`, or a seed is still under way; drops the lapsed. */
  pending(now = Date.now()): boolean {
    this.holds = this.holds.filter((h) => h.until > now);

    return this.holds.length > 0 || this.seedingUntil > now;
  }
}
