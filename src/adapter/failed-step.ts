// A turn that fails after Claude wrote something keeps that text in the chat. dsh drops the message
// of a step that ends in an error, so the step ends normally here and the failure goes to dsh at the
// turn's stop boundary (`agent/turn-stopping`), where a throw ends the turn with that error: the same
// row, the same `turn/end`, one step's message richer (read in dsh-agent-loop, 2026-12-23).
import type { FinishReason, LlmFailure } from "@deepseek-ai/dsh-llm";

/** The part of dsh's retry policy that decides whether it asks again by itself. */
export interface RetryRule {
  mode: "normal" | "always";
  retryableCodes?: ReadonlyArray<string>;
  maxDelayMs?: number;
}

/** What is known about the step as it ends. `waiting` is how many messages dsh would hand the same
 *  turn next, undefined when its agent is not at hand; `rule` is undefined when dsh names none. */
export interface StepEnd {
  sessionId: string;
  saidText: boolean;
  waiting: number | undefined;
  rule: RetryRule | undefined;
}

/** Failures not yet handed to dsh, by session. On `globalThis`, so that a hot reload between the
 *  step's end and the turn's leaves the new instance's listener the failure to report. */
const HELD = Symbol.for("dsh-oh-my-claude.failedSteps");

/** The shared map, made on first use. */
function held(): Map<string, LlmFailure> {
  const shared: typeof globalThis & { [HELD]?: Map<string, LlmFailure> } = globalThis;

  return (shared[HELD] ??= new Map<string, LlmFailure>());
}

/** Whether dsh's own retry would take this failure. It sees only a step that ended in the error, so
 *  such a step must end that way. A spent retry count is not known here and reads as a retry. */
export function dshRetries(
  failure: LlmFailure & { providerRetryAfterMs?: number },
  rule: RetryRule,
): boolean {
  if (rule.mode === "always") {
    return true;
  }

  return (
    rule.retryableCodes?.includes(failure.code) === true &&
    (failure.providerRetryAfterMs ?? 0) <= (rule.maxDelayMs ?? Infinity)
  );
}

/** The reason a step really ends with: `reason` itself, or a normal stop with the failure held for
 *  `takeFailure`. Held only when there is text to keep, dsh would not ask again, and nothing waits
 *  for the turn's next step: dsh skips the stop boundary for a waiting message and would run it as if
 *  nothing had failed. */
export function endStep(reason: FinishReason, end: StepEnd): FinishReason {
  held().delete(end.sessionId);

  if (
    reason.kind !== "error" ||
    !end.saidText ||
    end.waiting !== 0 ||
    end.rule === undefined ||
    dshRetries(reason.failure, end.rule)
  ) {
    return reason;
  }

  held().set(end.sessionId, reason.failure);

  return { kind: "stop" };
}

/** The failure held for a session, handed out once. */
export function takeFailure(sessionId: string): LlmFailure | undefined {
  const failure = held().get(sessionId);
  held().delete(sessionId);

  return failure;
}
