// Messages that waited for a session when dsh was stopped. dsh cancels every agent on its way down,
// and that cancel empties the agent's queue in the session's log, so nothing is left to deliver at
// the next boot. The ids are written down here at that moment, and the messages are read back from
// the log, which still holds the lines that queued them.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "@deepseek-ai/dsh-llm";
import { isRec, stringOf } from "../decode.js";
import type { SessionEvent } from "../dsh.js";

/** Session id to message ids, in the order they waited. */
type Waiting = Record<string, Array<string>>;

/** Beside the busy file, so each mounted account keeps its own. */
const fileIn = (dir: string): string => join(dir, "waiting-messages.json");

/** What was written down, or nothing when the file is missing or damaged. */
export function readWaiting(dir: string): Waiting {
  const waiting: Waiting = {};

  try {
    const stored: unknown = JSON.parse(readFileSync(fileIn(dir), "utf8"));

    for (const [sessionId, ids] of isRec(stored) ? Object.entries(stored) : []) {
      if (Array.isArray(ids)) {
        waiting[sessionId] = ids.flatMap((id) => stringOf(id) ?? []);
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

/** Add `ids` to what is waiting for a session. */
export function noteWaiting(dir: string, sessionId: string, ids: ReadonlyArray<string>): void {
  const waiting = readWaiting(dir);
  waiting[sessionId] = [...new Set([...(waiting[sessionId] ?? []), ...ids])];
  store(dir, waiting);
}

/** Drop a session's entry once its messages are back in its queue, or cannot be put back. */
export function forgetWaiting(dir: string, sessionId: string): void {
  const { [sessionId]: gone, ...rest } = readWaiting(dir);

  if (gone) {
    store(dir, rest);
  }
}

/** Whether a logged row is a message dsh can be handed again. */
const isMessage = (row: unknown): row is Message =>
  isRec(row) && row.role === "user" && stringOf(row.id) !== undefined && Array.isArray(row.content);

/** Every message whose last word in the log is a cancel, with the `seq` of the splice that did it.
 *  One that was queued again since, or taken by a turn, is not among them. */
export function canceledMessages(
  events: ReadonlyArray<SessionEvent>,
): Array<{ message: Message; seq: number }> {
  const queues = new Map<string, Array<unknown>>();
  const canceled = new Map<string, { message: Message; seq: number }>();

  for (const { type, seq, data } of events) {
    if (type !== "agent/inbox/spliced" || !isRec(data)) {
      continue;
    }

    const target = stringOf(data.target) ?? "";
    const queue = queues.get(target) ?? [];
    queues.set(target, queue);
    const inserted: ReadonlyArray<unknown> = Array.isArray(data.inserted) ? data.inserted : [];
    const removed = queue.splice(Number(data.start), Number(data.removedCount ?? 0), ...inserted);

    for (const row of data.outcome === "canceled" ? removed : []) {
      if (isMessage(row)) {
        canceled.set(String(row.id), { message: row, seq });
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
