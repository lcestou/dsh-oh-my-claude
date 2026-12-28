/** The session-header fields the fork-copy decision reads. A real dsh `SessionHeader` satisfies
 *  this; the fields are plain strings because the decision only compares and returns them. */
export interface ForkSourceHeader {
    /** The session that created this one: a fork's source, or a subagent's creator. */
    readonly parentSession?: string;
    /** `"subagent"` for a session the subagent runtime created, `"side"` for a side conversation, or
     *  `"rewind"` for a continuation that takes an archived source's place; absent for an ordinary
     *  fork. */
    readonly origin?: "side" | "subagent" | "rewind";
    /** Whether this session inherited the start of its parent's log: true for a fork, subagent or not
     *  (a subagent's can end inside the parent's open turn); false for a fresh subagent. */
    readonly isSeeded?: boolean;
}
/**
 * The parent session whose Claude transcript this session copies, or undefined when it copies
 * none. An ordinary fork names its source in `parentSession` and has no `origin`. A subagent's
 * `parentSession` is its creator, not a fork source, so only a fork subagent copies: dsh records
 * one as `isSeeded`, a session that "contains a fork-inherited event prefix", and that prefix is
 * the parent conversation the copied transcript has to match. A fresh subagent starts its own
 * conversation and is seeded from dsh's log instead. A rewind continuation takes its archived
 * source's place and copies its transcript like an ordinary fork. A header with no parent id is
 * never copied, and neither is a missing header.
 */
export declare function forkSourceOf(header: ForkSourceHeader | undefined): string | undefined;
/** Whether a tool call is one of dsh's `subagent` tools and gave a subagent `task`, which is the
 *  call's `prompt` with dsh's own words around it. `name` is as the transcript has it (`mcp__dsh__…`)
 *  or as dsh's log does. */
export declare function gaveTask(name: string, prompt: string | undefined, task: string): boolean;
/** The `prompt` in a tool call's arguments, which dsh logs as JSON text; undefined without one. */
export declare function promptArgument(json: string): string | undefined;
