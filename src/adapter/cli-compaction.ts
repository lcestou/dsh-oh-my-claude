// Where dsh's compaction summary for a Claude session comes from. dsh condenses its own copy of
// the conversation, which Claude never reads, through a `purpose: "compaction"` request this
// adapter serves. dsh measures that copy by the CLI's own reported prompt, so only compacting
// the CLI relieves it: the request is answered with Claude Code's compaction, at dsh's threshold.
import { commandNameOf } from "./lane.js";
import { textOf } from "./prompt.js";
import type { LooseMessage } from "./prompt.js";
import { afterLastAssistant } from "./turn.js";

/** How one dsh compaction request is answered. `reuse`: the summary of a compaction the CLI made
 *  that dsh has not taken yet. `cli`: run `/compact` on the session's CLI now. `refuse`: fail the
 *  request, which dsh logs and steps past; `owe` asks for the compaction once the agent is idle.
 *  `fallback`: the one-shot summarizer, as before this existed. `why` goes to resume.log. */
export type CompactionRoute =
  | { kind: "reuse"; summary: string }
  | { kind: "cli" }
  | { kind: "refuse"; why: string; owe: boolean; say: "compactAlreadyDone" | "compactAfterTurn" }
  | { kind: "fallback"; why: string };

export type CompactionFacts = {
  enabled: boolean;
  /** A CLI compaction summary dsh has not taken yet. */
  pending: string | undefined;
  /** The provider the session runs its next request on; another one means the session is moving
   *  away from Claude, and the model it moves to reads dsh's copy, so that copy needs a summary. */
  provider: string | undefined;
  ownProvider: string;
  /** An exchange held in a terminal is being shown in this session, or waits to be. */
  exchange: boolean;
  /** The live process is due to be replaced: a terminal wrote turns it never read, or its login or
   *  program was refused. A prompt would replace it; `revive` hands it back as it is, and a
   *  `/compact` there would run on the old context or login. */
  stale: boolean;
  /** A live process, or a turn since dsh started whose spec can start one, to run `/compact` on. */
  reachable: boolean;
  /** Claude Code is inside a turn: running, held on relayed tool calls or a steer, or about to run
   *  a steer still queued on its stdin. A `/compact` written now would queue behind that turn. */
  midTurn: boolean;
  /** The CLI compacted since its last request. dsh still prices the prompt that request reported
   *  until the next one reports, so it asks again for a compaction that already happened. */
  justCompacted: boolean;
  /** A model picked since the last request: dsh may be compacting ahead of the switch, and a
   *  failed compaction there fails the switch. */
  switchPending: boolean;
};

/** Claude Code is inside a turn: running, held on relayed tool calls or a steer, or about to run a
 *  steer written to its stdin that no tool result took (`steerPending` outlives the turn's end
 *  until dsh's next step reads it). The CLI runs that steer as a turn of its own before a
 *  `/compact`, and a dsh tool called in it waits on a dsh that waits on the compaction (#411). */
export const cliMidTurn = (proc: {
  busy: boolean;
  relays: { size: number };
  parked: string | undefined;
  steerPending: boolean;
}): boolean => proc.busy || proc.relays.size > 0 || proc.parked !== undefined || proc.steerPending;

/** Pick the route; a pending CLI summary wins over the rest, since reusing it costs nothing and
 *  leaves the CLI alone. `exchange` and `stale` come last: they stay set for the whole dsh
 *  turn they arise in, so asked before `midTurn` they would run the one-shot summarizer ahead of
 *  every step of it, and that never lowers the figure dsh reads. */
export function compactionRoute(facts: CompactionFacts): CompactionRoute {
  if (!facts.enabled) {
    return { kind: "fallback", why: "cliCompaction off" };
  }

  if (facts.pending !== undefined) {
    return { kind: "reuse", summary: facts.pending };
  }

  if (facts.provider !== undefined && facts.provider !== facts.ownProvider) {
    return { kind: "fallback", why: `switching to ${facts.provider}` };
  }

  if (!facts.reachable) {
    return { kind: "fallback", why: "no live process or turn on record" };
  }

  if (facts.switchPending && (facts.midTurn || facts.justCompacted)) {
    return { kind: "fallback", why: "model switch pending" };
  }

  if (facts.justCompacted) {
    return {
      kind: "refuse",
      why: "Claude Code compacted this session already; dsh's figure catches up after the next request",
      say: "compactAlreadyDone",
      owe: false,
    };
  }

  if (facts.midTurn) {
    return {
      kind: "refuse",
      why: "Claude Code is mid-turn; this Claude session compacts with Claude Code's own /compact once the turn ends",
      say: "compactAfterTurn",
      owe: true,
    };
  }

  if (facts.exchange) {
    return { kind: "fallback", why: "a terminal exchange is on its way into dsh" };
  }

  if (facts.stale) {
    return { kind: "fallback", why: "the live process is due to be replaced" };
  }

  return { kind: "cli" };
}

/** Whether a person's message is a `/compact` line, with or without instructions. */
export const isCompactLine = (m: LooseMessage): boolean =>
  m.source?.kind === "user" && commandNameOf(textOf(m.content)) === "compact";

/** `messages` without a `/compact` that got no reply when something else the person typed goes out
 *  with it: one a Stop took back, or whose turn failed. Joined into one prompt, Claude Code reads
 *  everything after `/compact` as instructions for the summary, and the other message would never be
 *  answered. Alone, or beside a notice only, it stays. */
export function withoutOvertakenCompact<T extends LooseMessage>(messages: Array<T>): Array<T> {
  const fresh = new Set<LooseMessage>(afterLastAssistant(messages));
  const typed = [...fresh].filter((m) => m.source?.kind === "user");

  return typed.every(isCompactLine)
    ? messages
    : messages.filter((m) => !(fresh.has(m) && isCompactLine(m)));
}
