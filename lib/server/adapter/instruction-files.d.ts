import type { LooseMessage } from "./prompt.js";
/** The environment that switches Claude Code's own CLAUDE.md loading off. Deliberately the only
 *  variable: isolate's set also turns off memory, skills, checkpoints and telemetry, which this
 *  mode keeps native. */
export declare const CLAUDE_MDS_OFF: {
    readonly CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1";
};
/**
 * Whether this turn runs on dsh's instruction files. Never for a side call (a title, a compaction
 * has no conversation to instruct), a box over ssh (its Claude cannot be handed the variable) or
 * `isolate`, which already loads no CLAUDE.md and leaves the instructions to dsh.
 */
export declare function usesDshInstructions(hints: Record<string, boolean | number>, turn: {
    targetHost?: string | undefined;
    purpose?: string | undefined;
    isolate: boolean;
}): boolean;
/**
 * dsh's instructions as prompt text, from every instruction message the conversation holds: the
 * files dsh read for the first request, then the ones it found or saw change since. They go in the
 * system prompt because dsh writes the first message once: a conversation that was already open when
 * the switch moved, or one Claude has compacted, would have no instructions at all.
 *
 * `first` is the message a turn must then leave out. Later ones stay in their turn, since a running
 * Claude keeps the prompt it started with.
 */
export declare function dshRules(messages: ReadonlyArray<LooseMessage> | undefined): {
    text: string | undefined;
    first: LooseMessage | undefined;
};
/** Whether dsh has a personal instruction file on this computer that says something: its own, or the
 *  one agents share. dsh reads both. A file that cannot be read counts as none, as it does for dsh. */
export declare function hasPersonalFile(env?: NodeJS.ProcessEnv, home?: string): Promise<boolean>;
