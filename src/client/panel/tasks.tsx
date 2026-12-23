// The tasks tab: durable tasks, the live ones read off the session transcript, and the goals dsh has run,
// with the row shapes and status words that draw them.
import { useEffect, useRef, useState } from "react";
import type { LiveTask } from "../events.js";
import {
  errText,
  stateText,
  sectionHead,
  nested,
  bodyFlow,
  meta,
  T,
  readJson,
  ROUTE,
  ago,
  boxParam,
  errorText,
  shownError,
} from "../shared.js";
import type { ClientCtx } from "../shared.js";
// The cost readout's token format (`48K`, `1.3M`), so every count in the panel reads alike.
import { formatCacheRead } from "../cost.js";
import { compactBtn, ghostBtn, MetaLine, rowStyle, span, StateDot } from "./row-parts.js";
import { sortTasks, taskTone } from "./tasks-rows.js";
import type { TaskTone } from "./tasks-rows.js";
import { t, useLocale, activeLocale } from "../i18n.js";
import type { OmcKey } from "../i18n.js";

/** One task from the durable file or the session transcript. */
interface Task {
  name: string;
  description?: string;
  schedule?: string;
  nextRunAt?: number;
  durable?: boolean;
}

/** Reply from GET /scheduled-tasks. */
interface ScheduledTasksReply {
  ok: true;
  durable: Array<Task>;
  session: Array<Task>;
  goal: { text: string; at: number } | null;
  dshGoals: Array<DshGoal>;
  path: string;
}

/** One of the session's dsh goals, as the route folds dsh's own log. */
interface DshGoal {
  id: string;
  objective: string;
  phase: string;
  roundsStarted: number;
  maxGoalRounds?: number;
  blockedReason?: string;
  createdAt: number;
  updatedAt: number;
}

/** How a goal's phase reads on its row: a mark a glance can take in, and dsh's word translated at
 *  render. The mark stays; only the word switches language. */
const PHASE = new Map<string, { glyph: string; key: OmcKey }>([
  ["active", { glyph: "●", key: "panel.tasks.phase.active" }],
  ["paused", { glyph: "‖", key: "panel.tasks.phase.paused" }],
  ["blocked", { glyph: "■", key: "panel.tasks.phase.blocked" }],
  ["complete", { glyph: "✓", key: "panel.tasks.phase.complete" }],
  ["cleared", { glyph: "○", key: "panel.tasks.phase.cleared" }],
]);

/** A goal phase as it reads on its row: the mark plus the translated word, or the raw phase for a
 *  value dsh added that this map has not caught up with. */
const phaseLabel = (phase: string): string => {
  const p = PHASE.get(phase);

  return p ? `${p.glyph} ${t(p.key)}` : phase;
};

/** A goal's rounds as text; a goal without a limit shows only how many it has started. */
const roundsText = (n: number, max: number | undefined): string => {
  if (max !== undefined) {
    return t("panel.tasks.roundsOf", { n, max });
  }

  return n === 1 ? t("panel.tasks.roundsOne") : t("panel.tasks.rounds", { n });
};

/** One dsh goal: its phase and objective, then rounds and age, and why it stopped when blocked. */
function DshGoalRow({ goal }: { goal: DshGoal }) {
  useLocale();

  const rounds = roundsText(goal.roundsStarted, goal.maxGoalRounds);

  return (
    <div
      data-omc-dsh-goal={goal.phase}
      style={{ padding: "4px 0", fontSize: 12, lineHeight: "1.5" }}
    >
      <div>
        <span style={{ color: goal.phase === "blocked" ? T.err : T.muted }}>
          {phaseLabel(goal.phase)}
        </span>{" "}
        · {goal.objective}
      </div>
      <div style={{ ...meta, fontSize: 11 }}>
        {rounds} · {t("panel.tasks.updated", { ago: ago(goal.updatedAt) })}
      </div>
      {goal.blockedReason ? (
        <div style={{ color: T.err, fontSize: 11, whiteSpace: "normal" }}>{goal.blockedReason}</div>
      ) : null}
    </div>
  );
}

/** Error from GET /scheduled-tasks. */
interface ScheduledTasksError {
  ok: false;
  error: string;
}

/** One scheduled task, the same row whether it survives a restart or not. */
function TaskRow({ task }: { task: Task }) {
  useLocale();

  return (
    <div style={{ ...nested, padding: "4px 0 4px 12px", fontSize: 12, lineHeight: "1.5" }}>
      <div style={{ fontWeight: 600 }}>{task.name}</div>
      {task.description ? <div style={{ ...meta, fontSize: 11 }}>{task.description}</div> : null}
      {task.schedule ? (
        <div style={{ ...meta, fontSize: 11 }}>
          {t("panel.tasks.schedule", { schedule: task.schedule })}
        </div>
      ) : null}
      {task.nextRunAt === undefined ? null : (
        <div style={{ ...meta, fontSize: 11 }}>
          {t("panel.tasks.nextRun", {
            date: new Date(task.nextRunAt).toLocaleString(activeLocale()),
          })}
        </div>
      )}
    </div>
  );
}

/** An earlier dsh goal as one line (phase, objective cut to fit, age) that opens on a click to
 *  the full row, so a session with many past goals stays a short list. */
function PastGoalRow({ goal }: { goal: DshGoal }) {
  useLocale();
  const [open, setOpen] = useState(false);

  return (
    <div data-omc-dsh-goal-past={goal.phase}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          width: "100%",
          padding: "3px 0",
          background: "none",
          border: "none",
          font: "inherit",
          fontSize: 12,
          color: "inherit",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <span style={{ color: T.faint, flex: "0 0 auto" }}>{open ? "▾" : "▸"}</span>
        <span style={{ color: goal.phase === "blocked" ? T.err : T.muted, flex: "0 0 auto" }}>
          {phaseLabel(goal.phase)}
        </span>
        <span
          style={{
            flex: "1 1 auto",
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {goal.objective}
        </span>
        <span style={{ ...meta, flex: "0 0 auto" }}>{ago(goal.updatedAt)}</span>
      </button>
      {open ? (
        <div style={{ ...nested, margin: "0 0 4px 3px", fontSize: 12, lineHeight: "1.5" }}>
          <div style={{ whiteSpace: "normal" }}>{goal.objective}</div>
          <div style={{ ...meta, fontSize: 11 }}>
            {roundsText(goal.roundsStarted, goal.maxGoalRounds)}
          </div>
          {goal.blockedReason ? (
            <div style={{ color: T.err, fontSize: 11, whiteSpace: "normal" }}>
              {goal.blockedReason}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The dot colour per tone: working the brand colour, as a busy Claude process; paused the
 *  warning colour; a clean end and an unknown status the quiet one; a failure or a stop the error
 *  colour. */
const TONE_COLOR: Record<TaskTone, string> = {
  working: T.brand,
  paused: T.warn,
  done: T.faint,
  stopped: T.err,
  error: T.err,
  other: T.faint,
};

/** A row's state merged with its time: "Running 2 min", "Done 1 min ago", "Waiting on its agents".
 *  A status a later CLI adds shows as its own word, which is still true. Read at render, so a
 *  language switch re-reads it. */
const stateLine = (task: LiveTask, now: number): string => {
  const ended = task.endedAt === undefined ? "" : ago(task.endedAt);

  switch (taskTone(task)) {
    case "working":
      return task.waiting
        ? t("panel.tasks.state.waiting")
        : t("panel.tasks.state.running", { time: span(now - task.at) });
    case "paused":
      return t("panel.tasks.state.paused");
    case "done":
      return t("panel.tasks.state.done", { ago: ended });
    case "error":
      return t("panel.tasks.state.failed", { ago: ended });
    case "stopped":
      return t("panel.tasks.state.stopped", { ago: ended });
    default:
      return [task.status, ended].filter(Boolean).join(" ");
  }
};

/**
 * Claude's own background tasks and subagents, polled every 3 s while the tab is open, each with
 * Stop (the CLI's `stop_task`) and Output (the last 8 KiB of a shell or Monitor task). The CLI's
 * refusal, for a subagent asked for output or a task it no longer has, lands on the row's note
 * line; a network failure lands there too. Renders nothing without tasks, so the tab reads as before.
 */
function LiveTasksSection({ sessionId }: { sessionId: string }) {
  useLocale();
  const [tasks, setTasks] = useState<Array<LiveTask>>([]);
  // The session's running total, rows the list already dropped included; 0 until a task reports.
  const [spent, setSpent] = useState(0);
  const [output, setOutput] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  // The tasks a Stop or Output is out for: a second Stop would be refused, and say so on the row.
  const [acting, setActing] = useState<Array<string>>([]);
  // A Stop or Output click outlives the tab when the panel closes before the route answers; the
  // answer then has no row to land on, and is dropped rather than set on a gone section.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let live = true;

    const load = () =>
      fetch(`${ROUTE}/live-tasks?session=${encodeURIComponent(sessionId)}`)
        .then((r) =>
          readJson<{ ok: true; tasks: Array<LiveTask>; tokens?: number } | { ok: false }>(r),
        )
        .then((b) => {
          if (live && b.ok) {
            setTasks(b.tasks);
            setSpent(b.tokens ?? 0);
          }

          return undefined;
        })
        .catch(() => {});

    void load();

    // A hidden tab keeps the timer and skips the read, the way the aside card's poll does.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void load();
      }
    }, 3000);

    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [sessionId]);

  /** Stops a task or reads its output. Never rejects: a refusal or a failure is the row's note. */
  const act = async (task: LiveTask, kind: "stop" | "output") => {
    setActing((cur) => [...cur, task.id]);

    try {
      const b = await readJson<{ ok: boolean; output?: string; error?: string }>(
        await fetch(`${ROUTE}/live-tasks/${kind}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId, taskId: task.id }),
        }),
      );

      if (!mounted.current) {
        return;
      }

      if (kind === "output" && b.ok) {
        setOutput((cur) => ({ ...cur, [task.id]: b.output ?? "" }));
      } else if (kind === "stop" && b.ok)
      // The server marked the row stopped on the CLI's ok and keeps it, so its output can
      // still be read; the next poll would show the same, up to 3 s later.
      {
        setTasks((cur) =>
          cur.map((row) =>
            row.id === task.id ? { ...row, status: "stopped", endedAt: Date.now() } : row,
          ),
        );
      } else {
        setNote((cur) => ({
          ...cur,
          [task.id]: shownError(b.error ?? t("panel.tasks.refused")),
        }));
      }
    } catch (error_) {
      if (mounted.current) {
        setNote((cur) => ({ ...cur, [task.id]: errorText(error_) }));
      }
    } finally {
      if (mounted.current) {
        setActing((cur) => cur.filter((id) => id !== task.id));
      }
    }
  };

  // An ended subagent has nothing left to offer here (no Stop, no Output); the Earlier subagents
  // section lists it with Open. Ended shell tasks stay for their Output.
  const shown = sortTasks(tasks.filter((task) => task.endedAt === undefined || !task.subagentType));

  if (shown.length === 0 && spent === 0) {
    return null;
  }

  // Stop all, the terminal's Ctrl+X Ctrl+K, only once there are two to stop: one row has its own.
  const live = shown.filter((task) => task.endedAt === undefined);
  // oxlint-disable-next-line react/purity -- elapsed times are meant to move; the poll re-renders this every 3 s
  const now = Date.now();

  // "3 running · 51.7K tokens in background work"; each part only when it has something to say.
  const summary = [
    live.length > 0 ? t("panel.tasks.running", { n: live.length }) : "",
    spent > 0 ? t("panel.tasks.spentLine", { n: formatCacheRead(spent) }) : "",
  ].filter(Boolean);

  return (
    <section data-omc-live-tasks="" aria-labelledby="omc-live-tasks-head">
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <h3 id="omc-live-tasks-head" style={{ ...sectionHead, flex: 1 }}>
          {t("panel.tasks.live")}
        </h3>
        {live.length > 1 && (
          <button
            type="button"
            style={ghostBtn}
            data-omc-live-tasks-stop-all=""
            disabled={live.some((task) => acting.includes(task.id))}
            onClick={() => {
              for (const task of live) {
                void act(task, "stop");
              }
            }}
          >
            {t("panel.tasks.stopAll")}
          </button>
        )}
      </div>
      <output
        aria-live="polite"
        data-omc-live-tasks-summary=""
        data-omc-live-tasks-spent={spent}
        style={{ ...meta, display: "block", padding: "0 0 4px", whiteSpace: "normal" }}
      >
        {summary.join(" · ")}
      </output>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {shown.map((task, i) => (
          <li
            key={task.id}
            data-omc-live-task={task.id}
            data-omc-live-task-state={taskTone(task)}
            data-omc-live-task-waiting={task.waiting ? "" : undefined}
            style={rowStyle(i)}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <StateDot color={TONE_COLOR[taskTone(task)]} />
              <span
                title={task.description}
                data-omc-live-task-title=""
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: T.text,
                }}
              >
                {task.description}
              </span>
              {task.tokens ? (
                <span
                  data-omc-live-task-tokens={task.tokens}
                  title={t("panel.tasks.tokensUsed", { n: formatCacheRead(task.tokens) })}
                  style={{
                    flex: "0 0 auto",
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                    color: T.text,
                  }}
                >
                  {t("panel.tasks.tokens", { n: formatCacheRead(task.tokens) })}
                </span>
              ) : null}
              {/* Output reads a shell or Monitor task's tail; the CLI refuses it for a subagent,
                  so a subagent row does not offer it. */}
              {task.subagentType ? null : (
                <button
                  type="button"
                  style={compactBtn}
                  data-omc-live-task-output=""
                  aria-label={`${t("panel.tasks.output")}: ${task.description}`}
                  disabled={acting.includes(task.id)}
                  onClick={() => void act(task, "output")}
                >
                  {t("panel.tasks.output")}
                </button>
              )}
              {/* An ended row has nothing to stop; it stays for its output, with when it ended. */}
              {task.endedAt === undefined ? (
                <button
                  type="button"
                  style={compactBtn}
                  data-omc-live-task-stop=""
                  aria-label={`${t("panel.tasks.stop")}: ${task.description}`}
                  disabled={acting.includes(task.id)}
                  onClick={() => void act(task, "stop")}
                >
                  {t("panel.tasks.stop")}
                </button>
              ) : null}
            </div>
            {/* "background" is every task's normal case and goes unsaid; only a foreground one is named. */}
            <MetaLine
              parts={[
                stateLine(task, now),
                task.backgrounded ? "" : t("panel.tasks.foreground"),
                task.subagentType ?? "",
                note[task.id] ?? "",
              ].filter(Boolean)}
            />
            {output[task.id] !== undefined ? (
              <pre
                data-omc-live-task-output-text=""
                style={{
                  ...meta,
                  fontFamily: T.mono,
                  fontSize: 11,
                  whiteSpace: "pre-wrap",
                  margin: "4px 0 0",
                }}
              >
                {output[task.id] || t("panel.tasks.outputEmpty")}
              </pre>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One finished subagent as the route lists it. */
interface SubagentRun {
  agentId: string;
  description: string;
  subagentType?: string;
  time: number;
}

/** The subagents this session already ran, newest first, from the transcripts the CLI keeps beside
 *  the session's own. The CLI folds a subagent's work away once it ends; Open reads the whole run
 *  back as Markdown. Read once per tab open: a run that ends while the tab is open shows next time. */
function EarlierSubagentsSection({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useLocale();
  const [runs, setRuns] = useState<Array<SubagentRun>>([]);
  const [open, setOpen] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    fetch(
      `${ROUTE}/subagent-runs?session=${encodeURIComponent(sessionId)}${boxParam(ctx, sessionId)}`,
    )
      .then((r) => readJson<{ ok: true; runs: Array<SubagentRun> }>(r))
      .then((b) => live && setRuns(b.runs))
      .catch(() => {});

    return () => {
      live = false;
    };
  }, [ctx, sessionId]);

  const toggle = (run: SubagentRun) => {
    if (open[run.agentId] !== undefined) {
      setOpen((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k !== run.agentId)));

      return;
    }

    fetch(
      `${ROUTE}/subagent-run?session=${encodeURIComponent(sessionId)}&agent=${encodeURIComponent(run.agentId)}${boxParam(ctx, sessionId)}`,
    )
      .then((r) => readJson<{ ok: true; markdown: string } | { ok: false; error: string }>(r))
      .then((b) => setOpen((cur) => ({ ...cur, [run.agentId]: b.ok ? b.markdown : b.error })))
      .catch((cause: unknown) => setOpen((cur) => ({ ...cur, [run.agentId]: errorText(cause) })));
  };

  if (runs.length === 0) {
    return null;
  }

  return (
    <section data-omc-earlier-subagents="" aria-labelledby="omc-earlier-subagents-head">
      <h3 id="omc-earlier-subagents-head" style={sectionHead}>
        {t("panel.tasks.earlier")}
      </h3>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {runs.map((run, i) => (
          <li key={run.agentId} data-omc-earlier-subagent={run.agentId} style={rowStyle(i)}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <StateDot color={T.faint} />
              <span
                title={run.description}
                data-omc-earlier-subagent-title=""
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: T.text,
                }}
              >
                {run.description}
              </span>
              <button
                type="button"
                style={compactBtn}
                aria-expanded={open[run.agentId] !== undefined}
                aria-label={`${open[run.agentId] === undefined ? t("panel.tasks.open") : t("panel.tasks.hide")}: ${run.description}`}
                data-omc-earlier-subagent-open=""
                onClick={() => toggle(run)}
              >
                {open[run.agentId] === undefined ? t("panel.tasks.open") : t("panel.tasks.hide")}
              </button>
            </div>
            <MetaLine
              parts={[
                run.time > 0 ? t("panel.tasks.state.done", { ago: ago(run.time) }) : "",
                run.subagentType ?? "",
              ].filter(Boolean)}
            />
            {open[run.agentId] !== undefined ? (
              <pre
                data-omc-earlier-subagent-text=""
                style={{
                  ...meta,
                  fontFamily: T.mono,
                  fontSize: 11,
                  whiteSpace: "pre-wrap",
                  margin: "4px 0 0",
                  maxHeight: "50vh",
                  overflow: "auto",
                }}
              >
                {open[run.agentId]}
              </pre>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Both goals and the scheduled tasks, each section only when it has something: dsh's goal and its
 *  past ones from dsh's own log, the CLI's goal from its transcript, then the tasks. Read-only;
 *  dsh's goal is changed from dsh's own controls. With nothing at all, one line says so. */
export function TasksBody({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useLocale();
  const [data, setData] = useState<ScheduledTasksReply | ScheduledTasksError | null>(null);
  const [pastOpen, setPastOpen] = useState(false);

  useEffect(() => {
    // dsh's goal is there with or without a running CLI; the CLI's half is empty without one.
    let live = true;
    fetch(
      `${ROUTE}/scheduled-tasks?session=${encodeURIComponent(sessionId)}${boxParam(ctx, sessionId)}`,
    )
      .then((r) => readJson<ScheduledTasksReply | ScheduledTasksError>(r))
      .then((b) => live && setData(b))
      .catch((cause: unknown) => live && setData({ ok: false, error: errorText(cause) }));

    return () => {
      live = false;
    };
  }, [sessionId, ctx]);

  const dshGoals = data?.ok ? data.dshGoals : [];

  const current =
    dshGoals[0] && ["active", "paused", "blocked"].includes(dshGoals[0].phase)
      ? dshGoals[0]
      : undefined;

  const past = current ? dshGoals.slice(1) : dshGoals;

  return (
    <div style={bodyFlow}>
      <LiveTasksSection sessionId={sessionId} />
      <EarlierSubagentsSection sessionId={sessionId} ctx={ctx} />
      {data === null ? (
        <span style={stateText}>{t("loading")}</span>
      ) : !data.ok ? (
        <span style={errText}>{data.error}</span>
      ) : (
        <>
          {dshGoals.length === 0 &&
          !data.goal &&
          data.durable.length === 0 &&
          data.session.length === 0 ? (
            <span data-omc-tasks-empty="" style={stateText}>
              {t("panel.tasks.empty")}
            </span>
          ) : null}
          {dshGoals.length > 0 ? <span style={sectionHead}>{t("panel.tasks.dshGoal")}</span> : null}
          {current ? (
            <DshGoalRow goal={current} />
          ) : dshGoals.length > 0 ? (
            <div style={{ ...meta, padding: "4px 0", fontSize: 12 }}>
              {t("panel.tasks.noGoalRunning")}
            </div>
          ) : null}
          {past.length > 0 ? (
            <div data-omc-dsh-goals-past="">
              <button
                type="button"
                aria-expanded={pastOpen}
                onClick={() => setPastOpen((v) => !v)}
                style={{
                  background: "none",
                  border: "none",
                  padding: "2px 0",
                  font: "inherit",
                  fontSize: 12,
                  color: T.muted,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {`${pastOpen ? "▾" : "▸"}\u00a0${t("panel.tasks.pastGoals")}`}
                <span style={meta}> · {past.length}</span>
              </button>
              {pastOpen && past.map((g) => <PastGoalRow key={g.id} goal={g} />)}
            </div>
          ) : null}

          {/* The CLI's own /goal: rarely set from dsh, so the section only appears when it is. */}
          {data.goal ? (
            <>
              <span style={sectionHead}>{t("panel.tasks.cliGoal")}</span>
              <div
                data-omc-cli-goal=""
                style={{ padding: "4px 0", fontSize: 12, lineHeight: "1.5" }}
              >
                <div style={{ marginBottom: 4 }}>{data.goal.text}</div>
                <div style={{ ...meta, fontSize: 11 }}>
                  {t("panel.tasks.proposed", { ago: ago(data.goal.at) })}
                </div>
              </div>
            </>
          ) : null}

          {/* Like the CLI goal, the tasks only take room when there are some. */}
          {data.durable.length > 0 ? (
            <>
              <span style={sectionHead}>{t("panel.tasks.durable")}</span>
              {data.durable.map((task) => (
                <TaskRow key={task.name} task={task} />
              ))}
              <div style={{ ...meta, padding: "2px 0", fontSize: 11, fontFamily: T.mono }}>
                {data.path}
              </div>
            </>
          ) : null}

          {data.session.length > 0 ? (
            <>
              <span style={sectionHead}>{t("panel.tasks.sessionOnly")}</span>
              {data.session.map((task) => (
                <TaskRow key={task.name} task={task} />
              ))}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
