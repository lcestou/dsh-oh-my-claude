// Background tasks a Claude process took with it when it ended. The CLI runs a background Bash or
// subagent inside its own process, so an exit (a crash, an out-of-memory kill, the idle reaper,
// an eviction for room, a respawn for a new model) ends them without any frame saying so. The
// session's card names them instead of letting them vanish from the Tasks tab.

import type { LiveTask } from "../translator.js";

/** The dock card's record: which tasks the last exit took, and when. */
export interface StoppedTasks {
  at: number;
  /** Task descriptions, oldest first, at most `STOPPED_TASKS_NAMED`. */
  tasks: Array<string>;
  /** Every task the exits stopped, named or not: `tasks` is capped, this is not. */
  count: number;
}

/** How many names one card keeps; a swarm of hundreds would otherwise fill the composer. */
export const STOPPED_TASKS_NAMED = 20;

/** Marks every row of `tasks` that has not ended and started before `before` as `stopped` at
 *  `now`, and returns their descriptions, oldest first. A row already ended is left alone, so a
 *  second call for the same exit returns nothing. Undefined (a session with no task frames)
 *  returns nothing. */
export function stopLiveTasks(
  tasks: Map<string, LiveTask> | undefined,
  now: number,
  before = Infinity,
): Array<string> {
  const live = [...(tasks?.values() ?? [])]
    .filter((row) => row.endedAt === undefined && row.at < before)
    .toSorted((a, b) => a.at - b.at);

  for (const row of live) {
    row.status = "stopped";
    row.endedAt = now;
    row.waiting = undefined;
  }

  return live.map((row) => row.description);
}

/** The card after one more exit: names from an earlier exit the person has not cleared stay
 *  ahead of the new ones, the newest `STOPPED_TASKS_NAMED` kept. Undefined when nothing stopped. */
export function mergeStopped(
  before: StoppedTasks | undefined,
  names: Array<string>,
  now: number,
): StoppedTasks | undefined {
  if (names.length === 0) {
    return before;
  }

  return {
    at: now,
    tasks: [...(before?.tasks ?? []), ...names].slice(-STOPPED_TASKS_NAMED),
    count: (before?.count ?? 0) + names.length,
  };
}
