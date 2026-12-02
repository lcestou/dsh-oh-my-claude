// The card above the composer after a Claude process ended with background work still running:
// it names what the exit stopped, since the CLI sends no frame for it and the Tasks tab would
// otherwise just lose the rows.
import { t, useLocale } from "./i18n.js";
import { btn, T } from "./shared.js";
import type { StoppedTasks } from "../adapter/stopped-tasks.js";

/** Names the tasks a process exit took with it. The server clears the record when the next
 *  prompt goes out; × hides this record in this tab only, and a later exit (a new `at`) shows
 *  again. Long descriptions wrap rather than widen the dock at phone width. */
export function StoppedTasksCard({
  stopped,
  onDismiss,
}: {
  stopped: StoppedTasks;
  onDismiss: () => void;
}) {
  useLocale();

  return (
    <div
      data-omc-stopped-tasks={stopped.count}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live notice, not a form result, which is what <output> is for
      role="status"
      style={{
        boxSizing: "border-box",
        background: "var(--dsw-specific-tip, var(--dsw-alias-bg-base, transparent))",
        border: "0.5px solid var(--dsw-alias-border-l1, rgba(217,119,87,.4))",
        borderRadius: "12px 12px 0 0",
        padding: "8px 10px",
        fontSize: 13,
        overflowWrap: "break-word",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <span style={{ flex: 1, minWidth: 0 }}>
          {t("main.stoppedTasks.title", { n: stopped.count })}
        </span>
        <button
          type="button"
          aria-label={t("close")}
          title={t("close")}
          data-omc-stopped-tasks-dismiss=""
          onClick={onDismiss}
          style={{ ...btn, background: "none", border: "none", padding: "0 2px", color: T.faint }}
        >
          ×
        </button>
      </div>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: T.faint, fontSize: 12 }}>
        {stopped.tasks.map((name, i) => (
          // Two tasks can share a description; the position keeps the keys apart.
          <li key={`${i}-${name}`}>{name}</li>
        ))}
        {stopped.count > stopped.tasks.length && (
          <li data-omc-stopped-tasks-more="">
            {t("main.stoppedTasks.more", { n: stopped.count - stopped.tasks.length })}
          </li>
        )}
      </ul>
    </div>
  );
}
