// Pure row helpers for the Tasks in Claude list, kept out of the component so a test can run them
// without a DOM.
import type { LiveTask } from "../events.js";

/** How a row's dot and state word read: `working` while it runs or waits on its agents, `paused`,
 *  `done` after a clean end, `error` after a failure or a kill, `other` for a status a later CLI
 *  adds (shown as its own word). */
export type TaskTone = "working" | "paused" | "done" | "stopped" | "error" | "other";

/** The tone of one row. `killed` and `stopped` are a stop (a person's or an exit's), not a fault. */
export const taskTone = (task: LiveTask): TaskTone => {
  if (task.endedAt === undefined) {
    return task.status === "paused"
      ? "paused"
      : task.status === "running" || task.waiting
        ? "working"
        : "other";
  }

  return task.status === "completed"
    ? "done"
    : task.status === "failed"
      ? "error"
      : task.status === "killed" || task.status === "stopped"
        ? "stopped"
        : "other";
};

/** Live rows first, newest first; then ended rows, the most recently ended first. Returns a new
 *  array. */
export const sortTasks = (tasks: Array<LiveTask>): Array<LiveTask> =>
  tasks.toSorted((a, b) => {
    const aLive = a.endedAt === undefined;
    const bLive = b.endedAt === undefined;

    if (aLive !== bLive) {
      return aLive ? -1 : 1;
    }

    return aLive ? b.at - a.at : (b.endedAt ?? 0) - (a.endedAt ?? 0);
  });
