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
/** Whether dsh's own retry would take this failure. It sees only a step that ended in the error, so
 *  such a step must end that way. A spent retry count is not known here and reads as a retry. */
export declare function dshRetries(failure: LlmFailure & {
    providerRetryAfterMs?: number;
}, rule: RetryRule): boolean;
/** The reason a step really ends with: `reason` itself, or a normal stop with the failure held for
 *  `takeFailure`. Held only when there is text to keep, dsh would not ask again, and nothing waits
 *  for the turn's next step: dsh skips the stop boundary for a waiting message and would run it as if
 *  nothing had failed. */
export declare function endStep(reason: FinishReason, end: StepEnd): FinishReason;
/** The failure held for a session, handed out once. */
export declare function takeFailure(sessionId: string): LlmFailure | undefined;
