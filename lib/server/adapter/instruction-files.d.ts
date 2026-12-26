import type { ContextSource } from "../context-sources.js";
/**
 * Whether this turn runs with Claude Code's own instruction-file loading off: the config asks for
 * dsh's instruction files and the turn is not a side call on this machine. A side call (title,
 * compaction) carries no conversation to instruct, and a box's Claude Code cannot be handed the
 * variable, so both keep the default arrangement.
 */
export declare function usesDshInstructions(config: {
    instructionFiles: "claude" | "dsh";
}, targetHost: string | undefined, purpose: string | undefined): boolean;
/**
 * What the mode adds to the child's environment: the one variable above, or undefined when the
 * loading stays on. Under `isolate` the variable is already in `ISOLATED_ENV`, so nothing is added
 * there and isolate's environment stays exactly what it was.
 */
export declare function instructionEnvFor(usesDsh: boolean, isolated: boolean): Record<string, string> | undefined;
/**
 * Which dsh blocks this turn withholds: the switches' own decision, except that in the mode dsh's
 * instruction block is always forwarded, whatever the master or per-source switch says, while the
 * skills block keeps following them.
 */
export declare function instructionDropsFor(hints: Record<string, boolean | number>, usesDsh: boolean): Set<ContextSource>;
