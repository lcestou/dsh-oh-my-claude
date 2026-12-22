// Where dsh's compaction summary for a Claude session comes from. dsh condenses its own copy of
// the conversation, which Claude never reads, through a `purpose: "compaction"` request this
// adapter serves. dsh measures that copy by the CLI's own reported prompt, so only compacting
// the CLI relieves it: the request is answered with Claude Code's compaction, at dsh's threshold.
/** Claude Code is inside a turn: running, held on relayed tool calls or a steer, or about to run a
 *  steer written to its stdin that no tool result took (`steerPending` outlives the turn's end
 *  until dsh's next step reads it). The CLI runs that steer as a turn of its own before a
 *  `/compact`, and a dsh tool called in it waits on a dsh that waits on the compaction (#411). */
export const cliMidTurn = (proc) => proc.busy || proc.relays.size > 0 || proc.parked !== undefined || proc.steerPending;
/** Pick the route; a pending CLI summary wins over the rest, since reusing it costs nothing and
 *  leaves the CLI alone. The two terminal checks come last: what they read stays set for the whole
 *  dsh turn an exchange lands in, so asked before `midTurn` they would run the one-shot summarizer
 *  ahead of every step of it, and that never lowers the figure dsh reads. */
export function compactionRoute(facts) {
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
        return { kind: "fallback", why: "the live process has not read the terminal's turns" };
    }
    return { kind: "cli" };
}
//# sourceMappingURL=cli-compaction.js.map