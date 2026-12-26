// Sessions that run on dsh's instruction files (`~/.dsh/AGENTS.md` and the workspace's `AGENTS.md`)
// with Claude Code's own CLAUDE.md loading off. The Settings switch decides, for the whole box.
import { DSH_FILES_KEY } from "../context-sources.js";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "../host-path.js";
import { textOf } from "./prompt.js";
import type { LooseMessage } from "./prompt.js";

/** The environment that switches Claude Code's own CLAUDE.md loading off. Deliberately the only
 *  variable: isolate's set also turns off memory, skills, checkpoints and telemetry, which this
 *  mode keeps native. */
export const CLAUDE_MDS_OFF = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" } as const;

/**
 * Whether this turn runs on dsh's instruction files. Never for a side call (a title, a compaction
 * has no conversation to instruct), a box over ssh (its Claude cannot be handed the variable) or
 * `isolate`, which already loads no CLAUDE.md and leaves the instructions to dsh.
 */
export function usesDshInstructions(
  hints: Record<string, boolean | number>,
  turn: { targetHost?: string | undefined; purpose?: string | undefined; isolate: boolean },
): boolean {
  return (
    hints[DSH_FILES_KEY] === true &&
    turn.purpose === undefined &&
    turn.targetHost === undefined &&
    !turn.isolate
  );
}

/**
 * dsh's instructions as prompt text, from every instruction message the conversation holds: the
 * files dsh read for the first request, then the ones it found or saw change since. They go in the
 * system prompt because dsh writes the first message once: a conversation that was already open when
 * the switch moved, or one Claude has compacted, would have no instructions at all.
 *
 * `first` is the message a turn must then leave out. Later ones stay in their turn, since a running
 * Claude keeps the prompt it started with.
 */
export function dshRules(messages: ReadonlyArray<LooseMessage> | undefined): {
  text: string | undefined;
  first: LooseMessage | undefined;
} {
  const all = (messages ?? []).filter((m) => m.source?.kind === "agent-instructions");
  const parts = all.map((m) => textOf(m.content)).filter((text) => text.trim() !== "");

  return { text: parts.length === 0 ? undefined : parts.join("\n\n"), first: all[0] };
}

/** Whether dsh has a personal instruction file on this computer that says something: its own, or the
 *  one agents share. dsh reads both. A file that cannot be read counts as none, as it does for dsh. */
export async function hasPersonalFile(env = process.env, home = homedir()): Promise<boolean> {
  const texts = await Promise.all(
    [env.DSH_HOME || join(home, ".dsh"), env.DSH_AGENTS_HOME || join(home, ".agents")].map((dir) =>
      readFile(join(dir, "AGENTS.md"), "utf8").catch(() => ""),
    ),
  );

  return texts.some((text) => text.trim() !== "");
}
