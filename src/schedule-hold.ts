// The wakes a Claude Code process holds in its own memory: session cron jobs (CronCreate) and
// self-paced `/loop` wakes (ScheduleWakeup). They fire only while that process runs, and a
// ScheduleWakeup is not restored by `--resume`, so the idle reaper must not end a process that still
// has one pending. They are read from the CLI's stdout lines as they pass: the tool call adds a
// hold, a failed result takes it back, and a successful CronDelete drops one.
import { isRec, numberValue, stringOf } from "./decode.js";

/** Slack past a wake's due time, so the turn it starts is under way before the hold lapses. */
const GRACE_MS = 2 * 60_000;

/** The CLI deletes a recurring job after 30 days, so no cron hold outlasts that. */
export const CRON_EXPIRY_MS = 30 * 24 * 60 * 60_000;

/** The CLI clamps a ScheduleWakeup delay to this range, in seconds. */
const WAKE_MIN_S = 60;
const WAKE_MAX_S = 3600;

/** One pending wake, keyed by the tool call that made it. */
interface Hold {
  callId: string;
  kind: "cron" | "wake";
  until: number;
}

/** One tool call or result from a stdout line, with the few input fields a hold needs. */
type Block =
  | { kind: "call"; id: string; name: string; cron?: string; once: boolean; delayS?: number }
  | { kind: "result"; id: string; failed: boolean };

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
      });
    } else if (parsed.type === "user" && block.type === "tool_result" && answers) {
      blocks.push({ kind: "result", id: answers, failed: block.is_error === true });
    }
  }

  return blocks;
}

/**
 * When a one-shot cron with its minute, hour, day and month all pinned next fires in local time, or
 * undefined for any other expression. The CLI's guidance pins all four for a one-shot ("remind me
 * at 2:30pm"); a time already more than the grace past is read as next year's.
 */
export function pinnedFireAt(cron: string, now: number): number | undefined {
  const fields = cron.trim().split(/\s+/);

  if (fields.length !== 5 || !fields.slice(0, 4).every((f) => /^\d+$/.test(f))) {
    return undefined;
  }

  const [minute, hour, day, month] = fields.slice(0, 4).map(Number);
  const year = new Date(now).getFullYear();
  /** The instant of the pinned time in `y`. */
  const at = (y: number) => new Date(y, (month ?? 1) - 1, day, hour, minute).getTime();
  const thisYear = at(year);

  return Number.isFinite(thisYear)
    ? thisYear + GRACE_MS < now
      ? at(year + 1)
      : thisYear
    : undefined;
}

/** The wakes one process holds. Lives on the process: its jobs die with it. */
export class ScheduleHolds {
  private holds: Array<Hold> = [];
  /** CronDelete calls waiting on their result; a delete counts only once it succeeded. */
  private deletes = new Set<string>();

  /**
   * Read one stdout line. Most lines are skipped on a substring check before any parse. A
   * CronDelete names a job id the call's input alone cannot tie to a create, so a successful one
   * drops the cron hold that ends soonest: a wrong guess keeps a process longer than needed, never
   * shorter.
   */
  note(line: string, now = Date.now()): void {
    const asks =
      line.includes('"CronCreate"') ||
      line.includes('"CronDelete"') ||
      line.includes('"ScheduleWakeup"');

    const answers =
      line.includes('"tool_result"') &&
      [...this.holds.map((h) => h.callId), ...this.deletes].some((id) => line.includes(id));

    if (!asks && !answers) {
      return;
    }

    for (const block of blocksOf(line)) {
      if (block.kind === "call") {
        this.ask(block, now);
      } else {
        this.answer(block.id, block.failed);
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
      this.deletes.add(callId);
    } else if (call.name === "ScheduleWakeup") {
      const delayS = Math.min(Math.max(call.delayS ?? WAKE_MIN_S, WAKE_MIN_S), WAKE_MAX_S);
      this.holds.push({ callId, kind: "wake", until: now + delayS * 1000 + GRACE_MS });
    } else if (call.name === "CronCreate") {
      // A one-shot at a pinned time is held until then; any other one-shot and every recurring
      // job until the CLI's 30-day expiry or a CronDelete.
      const pinned = call.once && call.cron ? pinnedFireAt(call.cron, now) : undefined;
      const until = pinned === undefined ? now + CRON_EXPIRY_MS : pinned + GRACE_MS;
      this.holds.push({ callId, kind: "cron", until });
    }
  }

  /** Apply one tool result: a failed schedule is no hold, a successful delete drops one. */
  private answer(callId: string, failed: boolean): void {
    if (this.deletes.delete(callId)) {
      if (failed) {
        return;
      }

      const crons = this.holds
        .filter((h) => h.kind === "cron")
        .toSorted((a, b) => a.until - b.until);

      const first = crons[0];

      if (first) {
        this.holds = this.holds.filter((h) => h !== first);
      }

      return;
    }

    if (failed) {
      this.holds = this.holds.filter((h) => h.callId !== callId);
    }
  }

  /** Whether a wake is still due at `now`; drops the ones that have lapsed. */
  pending(now = Date.now()): boolean {
    this.holds = this.holds.filter((h) => h.until > now);

    return this.holds.length > 0;
  }
}
