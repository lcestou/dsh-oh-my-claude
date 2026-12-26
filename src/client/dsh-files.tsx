// The switch that puts Claude on dsh's instruction files (AGENTS.md) and off its own, and what the
// other views ask about it: whether the session on screen runs that way.
import { useEffect, useState } from "react";
import { DSH_FILES_KEY } from "../context-sources.js";
import type { ClaudeMdState } from "../switches.js";
import { useHintFlag } from "./hints.js";
import { t, useLocale } from "./i18n.js";
import { claudeProviderOf, openSessionId, readJson, ROUTE, T } from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { Switch } from "./switch.js";

/** What the server says about dsh's files for a session, null while the switch is off, until it
 *  answers, and for a session on an SSH box, which keeps its own files. Read again when the switch
 *  moves, another session is on screen, or the person comes back to the window, where they may have
 *  just written the file the warning asks for. */
export function useDshFiles(
  ctx: ClientCtx,
  sessionId: string | null | undefined,
): NonNullable<ClaudeMdState["dshFiles"]> | null {
  const [on] = useHintFlag(DSH_FILES_KEY);
  const cwd = (sessionId ? ctx.sessions.list.getSnapshot()?.byId[sessionId]?.cwd : "") ?? "";
  const provider = sessionId ? (claudeProviderOf(ctx, sessionId) ?? "") : "";
  const query = new URLSearchParams({ cwd, session: sessionId ?? "", provider }).toString();
  // Kept with the question it answers, so another session never shows the last one's answer.
  const [answer, setAnswer] = useState<{ query: string; state: ClaudeMdState } | null>(null);

  useEffect(() => {
    if (!on || !cwd) {
      return undefined;
    }

    let live = true;

    const ask = () => {
      fetch(`${ROUTE}/claude-md?${query}`)
        .then((r) => readJson<ClaudeMdState>(r))
        .then((state) => live && setAnswer({ query, state }))
        // No answer leaves the views as they are.
        .catch(() => {});
    };

    ask();
    window.addEventListener("focus", ask);

    return () => {
      live = false;
      window.removeEventListener("focus", ask);
    };
  }, [on, cwd, query]);

  return on && answer?.query === query ? (answer.state.dshFiles ?? null) : null;
}

/** The Settings row. Box-wide, off by default. On with no personal file for dsh, it says so: the
 *  person's own CLAUDE.md stops reaching Claude, and nothing takes its place. */
export function DshFilesSwitch({ ctx }: { ctx: ClientCtx }) {
  useLocale();
  const [on, setOn] = useHintFlag(DSH_FILES_KEY);
  const files = useDshFiles(ctx, openSessionId(ctx));

  return (
    <div
      data-omc-dsh-files-switch=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 13,
        marginBottom: 12,
      }}
    >
      <div>
        <div>{t("main.settingsUi.dshFilesTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.dshFilesDesc")}</div>
        <output style={{ color: T.warn, fontSize: 12, display: "block" }}>
          {files !== null && !files.personal && t("main.settingsUi.dshFilesNone")}
        </output>
      </div>
      <Switch on={on} onChange={setOn} label={t("main.settingsUi.dshFilesTitle")} />
    </div>
  );
}
