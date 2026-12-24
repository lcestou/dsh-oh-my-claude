// Messages that waited for a session when dsh closed it: every session on dsh's way down, a single
// one when dsh unloads it. dsh cancels the agent then, and that cancel empties its queue in the
// session's log, so nothing is left to deliver at the next load. The ids are written down here at that moment, and the messages are read back from
// the log, which still holds the lines that queued them.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "@deepseek-ai/dsh-llm";
import { isRec, numberValue, stringOf } from "../decode.js";
import type { SessionEvent } from "../dsh.js";
import { isNoticeOf } from "../state.js";
import { WAKE_TEXT } from "./turn.js";

/** What waited in one session: when dsh dropped it, and the message ids in their order. */
interface Entry {
  at: number;
  ids: Array<string>;
  /** Nothing was going to run them: the person had stopped the session. */
  parked: boolean;
}

/** A message dsh threw away, the list it waited in and the `seq` of the splice that did it. */
interface Canceled {
  message: Message;
  target: "next-turn" | "next-step";
  seq: number;
}

/** Session id to what waited there. */
type Waiting = Record<string, Entry>;

/** How long an entry counts. A message that turns up days later is one the person has long sent
 *  again, and an entry nobody claims (its session deleted, say) has to go some time. */
const KEPT_MS = 24 * 60 * 60 * 1000;

/** The abort kinds that mean "do not go on". dsh's own shutdown is `disposed`. */
const STOPS = new Set<unknown>(["user", "parent"]);

/** Beside the busy file, so each mounted account keeps its own. */
const fileIn = (dir: string): string => join(dir, "waiting-messages.json");

/** What was written down in the last day, or nothing when the file is missing or damaged. */
export function readWaiting(dir: string): Waiting {
  const waiting: Waiting = {};

  try {
    const stored: unknown = JSON.parse(readFileSync(fileIn(dir), "utf8"));

    for (const [sessionId, entry] of isRec(stored) ? Object.entries(stored) : []) {
      const at = isRec(entry) ? numberValue(entry.at) : undefined;

      if (isRec(entry) && Array.isArray(entry.ids) && at && Date.now() - at < KEPT_MS) {
        waiting[sessionId] = {
          at,
          ids: entry.ids.flatMap((id) => stringOf(id) ?? []),
          parked: entry.parked === true,
        };
      }
    }
  } catch {
    // none written, or cut short: nothing to put back
  }

  return waiting;
}

/** Synchronous, since dsh is on its way down when a queue is written and may not wait for a disk. */
function store(dir: string, waiting: Waiting): void {
  mkdirSync(dir, { recursive: true });
  const tmp = `${fileIn(dir)}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(waiting));
  renameSync(tmp, fileIn(dir));
}

/** Add `ids` to what is waiting for a session; the last word on `parked` counts for all of them. */
export function noteWaiting(
  dir: string,
  sessionId: string,
  ids: ReadonlyArray<string>,
  parked: boolean,
): void {
  const waiting = readWaiting(dir);
  waiting[sessionId] = {
    at: Date.now(),
    ids: [...new Set([...(waiting[sessionId]?.ids ?? []), ...ids])],
    parked,
  };
  store(dir, waiting);
}

/** Drop a session's entry once its messages are back in its queue. */
export function forgetWaiting(dir: string, sessionId: string): void {
  const { [sessionId]: gone, ...rest } = readWaiting(dir);

  if (gone) {
    store(dir, rest);
  }
}

/** Whether a logged row is a message dsh can be handed again. */
const isMessage = (row: unknown): row is Message =>
  isRec(row) && row.role === "user" && stringOf(row.id) !== undefined && Array.isArray(row.content);

/** Whether a `turn/end` says the turn was cut by dsh going down: `disposed` as dsh stops, and
 *  `interrupted` when the next load finds a turn without an end. */
export function cutByShutdown(data: { reason?: unknown }): boolean {
  const reason = isRec(data.reason) ? data.reason : {};

  return (
    reason.kind === "interrupted" ||
    (reason.kind === "aborted" && isRec(reason.reason) && reason.reason.kind === "disposed")
  );
}

/** Whether the last turn that ended after `seq` was stopped: by a person, or a subagent's by its
 *  parent. */
export function stoppedSince(events: ReadonlyArray<SessionEvent>, seq: number): boolean {
  const end = events.findLast((e) => e.type === "turn/end" && e.seq > seq);
  const reason = isRec(end?.data) && isRec(end.data.reason) ? end.data.reason : {};

  return reason.kind === "aborted" && isRec(reason.reason) && STOPS.has(reason.reason.kind);
}

/** Whether the session's last turn ended on a failure. A turn that only showed what Claude wrote by
 *  itself is passed over: it says nothing about the work before it, unless it was stopped. A log that holds no other ended
 *  turn counts as a failure: nothing says that the work went on. */
export function lastTurnFailed(events: ReadonlyArray<SessionEvent>): boolean {
  let reason: unknown;

  for (const { type, data } of events.toReversed()) {
    if (type === "turn/end") {
      if (reason !== undefined) {
        break;
      }

      reason = isRec(data) && isRec(data.reason) ? data.reason.kind : undefined;
    } else if (
      type === "user/message" &&
      reason !== "aborted" &&
      isNoticeOf(data, "", [WAKE_TEXT])
    ) {
      reason = undefined;
    }
  }

  return reason === undefined || reason === "error";
}

/** Every message whose last word in the log is a cancel. One that was queued again since, or taken by a turn, is not among them. */
export function canceledMessages(events: ReadonlyArray<SessionEvent>): Array<Canceled> {
  const queues = new Map<string, Array<unknown>>();
  const canceled = new Map<string, Canceled>();

  for (const { type, seq, data } of events) {
    if (type !== "agent/inbox/spliced" || !isRec(data)) {
      continue;
    }

    const target = data.target === "next-step" ? "next-step" : "next-turn";
    const queue = queues.get(target) ?? [];
    queues.set(target, queue);
    const inserted: ReadonlyArray<unknown> = Array.isArray(data.inserted) ? data.inserted : [];
    const removed = queue.splice(Number(data.start), Number(data.removedCount ?? 0), ...inserted);

    for (const row of data.outcome === "canceled" ? removed : []) {
      if (isMessage(row)) {
        canceled.set(String(row.id), { message: row, target, seq });
      }
    }

    for (const row of inserted) {
      if (isMessage(row)) {
        canceled.delete(String(row.id));
      }
    }
  }

  return [...canceled.values()];
}
