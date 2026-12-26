// Claude's own background work in dsh's Session panel. dsh lists its subagents and jobs there and
// lights the panel's button while one runs; Claude's background commands and built-in subagents
// were only on our Tasks tab, so nothing on screen said they were running. dsh draws the rows,
// the count, the glow and the two-press Stop; this module only says what is there.
import { OpenPanelEvent } from "./edit-last.js";
import { subscribe } from "./events.js";
import type { LiveTask } from "./events.js";
import { t } from "./i18n.js";
import { sortTasks, taskTone } from "./panel/tasks-rows.js";
import type { TaskTone } from "./panel/tasks-rows.js";
import { ROUTE, readJson } from "./shared.js";
import type { ClientCtx, SessionActivityItem } from "./shared.js";
import { Spark } from "./spark.js";

const ACTIVITY = "oh-my-claude-tasks";
const NONE: ReadonlyArray<SessionActivityItem> = [];

const STATUS: Record<TaskTone, SessionActivityItem["status"]> = {
  working: "running",
  paused: "waiting",
  done: "done",
  stopped: "canceled",
  error: "failed",
  other: "inactive",
};

/** Asks Claude to stop one task. False when Claude refused; rejects when the request failed, and
 *  dsh's row shows its failure hint for both. */
async function stop(session: string, taskId: string): Promise<boolean> {
  const reply = await readJson<{ ok: boolean }>(
    await fetch(`${ROUTE}/live-tasks/stop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session, taskId }),
    }),
  );

  return reply.ok;
}

/** The panel's rows for one session's tasks. Left out: a command Claude waits for in the chat,
 *  which the chat already shows, and a subagent that ended, which the Tasks tab lists under
 *  Earlier subagents. An ended command stays, since its output can still be read. */
export function activityItems(
  session: string,
  tasks: Array<LiveTask>,
): ReadonlyArray<SessionActivityItem> {
  const shown = sortTasks(tasks).filter((task) =>
    task.subagentType ? task.endedAt === undefined : task.backgrounded,
  );

  return shown.length === 0
    ? NONE
    : shown.map((task) => {
        const live = task.endedAt === undefined;

        return {
          id: task.id,
          status: STATUS[taskTone(task)],
          text: task.description,
          time: task.endedAt ?? task.at,
          // dsh folds the lightest sections first when the panel is full.
          weight: live ? undefined : 0,
          action: {
            kind: "goto",
            onClick: () => window.dispatchEvent(new OpenPanelEvent({ tab: "Tasks" })),
          },
          onStop: live ? () => stop(session, task.id) : undefined,
          details: {
            description: task.subagentType ? [task.subagentType] : undefined,
            usage: {
              tokens: task.tokens,
              durationMs: task.endedAt === undefined ? undefined : task.endedAt - task.at,
            },
          },
        };
      });
}

/** Lists Claude's tasks in dsh's Session panel for as long as dsh provides it. Fed only by the
 *  event stream, never by a poll: dsh watches the open session all the time its button is on
 *  screen, and a phone would pay for every read. */
export function mountSessionTasks(ctx: ClientCtx): void {
  const rows = new Map<string, ReadonlyArray<SessionActivityItem>>();
  const listeners = new Set<() => void>();

  // Apart from dsh's service below: a list that arrives before dsh offers the panel is kept for it.
  ctx.effect?.(
    () =>
      subscribe("live-tasks", (session, data) => {
        if (session === null) {
          return;
        }

        rows.set(session, activityItems(session, data.tasks));

        for (const fn of listeners) {
          fn();
        }
      }),
    "session-tasks-list",
  );

  ctx.inject?.(["sessionPanelActivities"], (scope) => {
    scope.effect(() => {
      const gone = ctx.get?.("sessionPanelActivities")?.register({
        id: ACTIVITY,
        // Right under dsh's own Background jobs (300).
        order: 310,
        title: () => t("panel.tasks.live"),
        observe: (sessionId) => ({
          getSnapshot: () => rows.get(sessionId) ?? NONE,
          subscribe: (fn) => {
            listeners.add(fn);

            return () => listeners.delete(fn);
          },
        }),
      });

      return () => gone?.();
    }, "session-tasks");
  });

  ctx.slots.inject("conversation.session.panel.activity.icon", () => {
    ctx.slots.register(
      { name: "conversation.session.panel.activity.icon", key: ACTIVITY },
      TasksIcon,
    );

    return null;
  });
}

/** Claude's mark on the panel's button while a task runs, in the button's own grey. 13px in the 16px
 *  dsh gives the slot: dsh's marks beside it leave that margin, and this one is drawn to its edge. */
function TasksIcon() {
  return (
    <span style={{ display: "grid", placeItems: "center", width: 16, height: 16 }}>
      <Spark size={13} color="currentColor" />
    </span>
  );
}
