import { isRec } from "../decode.js";
import type { SessionEvent } from "../dsh.js";
import { isCompactLine } from "./cli-compaction.js";
import type { LooseMessage } from "./prompt.js";
import { wakeOnlyTurn } from "./turn.js";

/** The message an event logged, or undefined for any other event. A reply sits under `message`; a
 *  user message is the event's data itself. */
function messageOf(e: SessionEvent | undefined): LooseMessage | undefined {
  if (e?.type !== "assistant/message" && e?.type !== "user/message") {
    return undefined;
  }

  const data = e.type === "assistant/message" ? e.data.message : e.data;

  return isRec(data) ? data : undefined;
}

/** Whether the reply at `at` came from a turn that only drained what Claude had written on its own.
 *  Such a turn hands Claude no prompt, and none of the turns another model made before it. */
function drainedOnly(events: ReadonlyArray<SessionEvent>, at: number): boolean {
  const start = events.findLastIndex((e, i) => i < at && e.type === "turn/start");
  const turn = events.slice(start + 1, at).flatMap((e) => messageOf(e) ?? []);

  return wakeOnlyTurn(turn.filter((m) => m.role !== "assistant"));
}

/** Whether Claude has everything up to `from`: the newest reply that a real prompt led to is its own
 *  (`own` names its route), because that prompt carried whatever another model had added before it.
 *  A person's prompt with no reply after it leaves it open, unless it is the `/compact` Claude ran. */
function heardUpTo(events: ReadonlyArray<SessionEvent>, from: number, own: string): boolean {
  let drained = false;

  for (let i = from; i >= 0; i--) {
    const m = messageOf(events[i]);

    if (m?.role !== "assistant") {
      if (!drained && m?.source?.kind === "user" && !isCompactLine(m)) {
        return false;
      }

      continue;
    }

    if (m.source?.provider !== own) {
      return false;
    }

    if (!drainedOnly(events, i)) {
      return true;
    }

    drained = true;
  }

  return drained;
}

/**
 * Answers, for a message of dsh's history, whether Claude's own session holds it and everything
 * before it. dsh's checkpoint names no route, but the replies folded into it stay in the log. What
 * the log cannot settle counts as not heard for a checkpoint, since a summary sent twice costs less
 * than another model's work Claude never learns of; Claude's own reply then counts as heard.
 * `read` gives the log and runs at most once, on the first question.
 */
export function heardIn(
  read: () => ReadonlyArray<SessionEvent>,
  own: string,
): (m: LooseMessage) => boolean {
  let log: ReadonlyArray<SessionEvent> | undefined;

  return (m) => {
    const events = (log ??= read());
    const at = events.findLastIndex((e) => m.id !== undefined && messageOf(e)?.id === m.id);

    if (m.role === "assistant") {
      return m.source?.provider === own && (at < 0 || heardUpTo(events, at, own));
    }

    const op = events[at]?.surfaceOp;

    return (
      op !== undefined &&
      op !== "append" &&
      heardUpTo(
        events,
        events.findLastIndex((e) => e.seq <= op.endSeq),
        own,
      )
    );
  };
}
