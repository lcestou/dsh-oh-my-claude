import { setTimeout as sleep } from "node:timers/promises";
import type { ClaudeProcess } from "../process.js";
import { INTERRUPT_GRACE_MS } from "./turn.js";

/** How often a waiting prompt looks again. The CLI answers an interrupt in tens of milliseconds. */
const SETTLE_POLL_MS = 20;

/** Hold a new prompt until the CLI has answered the last Stop. Until then the stopped turn's last
 *  frames and its error `result` are still coming, and a turn that reads now takes them as its own:
 *  it drew the cut answer again and ended as failed while the real reply went unread. The wait runs
 *  before the turn marks the process busy, so `noteIdleResult` drops those frames. It ends at once
 *  when the process dies or this prompt is stopped too, and after the grace a Stop gives, so a CLI
 *  that never answers cannot hold the session. */
export async function stopSettled(
  proc: Pick<ClaudeProcess, "alive" | "busy" | "interruptOwed"> | undefined,
  signal: AbortSignal | undefined,
): Promise<void> {
  const until = Date.now() + INTERRUPT_GRACE_MS;

  /** Read afresh at every look: the CLI's answer, an exit and a Stop all arrive meanwhile. */
  const owed = () =>
    proc?.interruptOwed === true && proc.alive && !proc.busy && signal?.aborted !== true;

  while (owed() && Date.now() < until) {
    await sleep(SETTLE_POLL_MS);
  }
}
