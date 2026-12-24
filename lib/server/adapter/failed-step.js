/** Failures not yet handed to dsh, by session. On `globalThis`, so that a hot reload between the
 *  step's end and the turn's leaves the new instance's listener the failure to report. */
const HELD = Symbol.for("dsh-oh-my-claude.failedSteps");
/** The shared map, made on first use. */
function held() {
    const shared = globalThis;
    return (shared[HELD] ??= new Map());
}
/** Whether dsh's own retry would take this failure. It sees only a step that ended in the error, so
 *  such a step must end that way. A spent retry count is not known here and reads as a retry. */
export function dshRetries(failure, rule) {
    if (rule.mode === "always") {
        return true;
    }
    return (rule.retryableCodes?.includes(failure.code) === true &&
        (failure.providerRetryAfterMs ?? 0) <= (rule.maxDelayMs ?? Infinity));
}
/** The reason a step really ends with: `reason` itself, or a normal stop with the failure held for
 *  `takeFailure`. Held only when there is text to keep, dsh would not ask again, and nothing waits
 *  for the turn's next step: dsh skips the stop boundary for a waiting message and would run it as if
 *  nothing had failed. */
export function endStep(reason, end) {
    held().delete(end.sessionId);
    if (reason.kind !== "error" ||
        !end.saidText ||
        end.waiting !== 0 ||
        end.rule === undefined ||
        dshRetries(reason.failure, end.rule)) {
        return reason;
    }
    held().set(end.sessionId, reason.failure);
    return { kind: "stop" };
}
/** The failure held for a session, handed out once. */
export function takeFailure(sessionId) {
    const failure = held().get(sessionId);
    held().delete(sessionId);
    return failure;
}
//# sourceMappingURL=failed-step.js.map