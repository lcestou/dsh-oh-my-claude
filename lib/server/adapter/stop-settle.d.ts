import type { ClaudeProcess } from "../process.js";
/** Hold a new prompt until the CLI has answered the last Stop. Until then the stopped turn's last
 *  frames and its error `result` are still coming, and a turn that reads now takes them as its own:
 *  it drew the cut answer again and ended as failed while the real reply went unread. The wait runs
 *  before the turn marks the process busy, so `noteIdleResult` drops those frames. It ends at once
 *  when the process dies or this prompt is stopped too, and after a minute, so a CLI that never
 *  answers cannot hold the session. */
export declare function stopSettled(proc: Pick<ClaudeProcess, "alive" | "busy" | "interruptOwed"> | undefined, signal: AbortSignal | undefined, maxMs?: number): Promise<void>;
