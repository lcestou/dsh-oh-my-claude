// The restore tab: the transcript picker for a blank session, the transcripts and feature-switch hooks the
// rewind and diagnostics tabs read, the retention note, and the repairs notice.
import { useEffect, useState } from "react";
import {
  btn,
  rowBtn,
  errText,
  bodyFlow,
  meta,
  T,
  readJson,
  ROUTE,
  ago,
  isOwnedActive,
  matchesQuery,
  openHere,
  errorText,
  boxParam,
} from "../shared.js";
import type { ClientCtx, SessionData } from "../shared.js";
import { t, useLocale } from "../i18n.js";
import { SearchField } from "../search-field.js";
import type { FeatureSwitches } from "../../switches.js";
import { readHints, markHintValue, sessionLabel, workspaceName } from "./shared.js";

/** One-row transcript pick inside the compact restore list. A failed open keeps the panel up and
 *  shows the route's sentence under the row: the click used to drop the rejection, so a 500 looked
 *  exactly like a click that did nothing (#246). */
function TranscriptRow({
  s,
  cwd,
  ctx,
  onClose,
}: {
  s: SessionData;
  cwd: string;
  ctx: ClientCtx;
  onClose: () => void;
}) {
  useLocale();
  const label = sessionLabel(s);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Opens the transcript here and closes the panel. Never rejects: a failure is the row's error. */
  const restore = async () => {
    setBusy(true);
    setError("");

    try {
      await openHere(ctx, s, cwd);
      onClose();
    } catch (error_) {
      setError(
        t("panel.restore.failed", {
          error: errorText(error_),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-omc-restore-row={s.id}>
      <button
        type="button"
        data-omc-restore-open={s.id}
        aria-busy={busy}
        disabled={busy}
        style={{
          ...rowBtn,
          overflow: "hidden",
        }}
        onClick={() => void restore()}
      >
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
        <span style={{ ...meta, flex: "none", marginLeft: 8 }}>{ago(s.modifiedAt)}</span>
      </button>
      {error && (
        <span
          data-omc-restore-error=""
          role="alert"
          style={{ ...errText, display: "block", padding: "2px 10px" }}
        >
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * The settings and environment that switch off something this panel offers, as
 * `GET /feature-switches` reports them. Null until the first answer; a failed read stays null,
 * since a warning nobody could read is not worth an error line over a feature that still works.
 */
export function useFeatureSwitches(
  ctx: ClientCtx,
  sessionId: string,
  cwd: string | undefined,
): FeatureSwitches | null {
  const [switches, setSwitches] = useState<FeatureSwitches | null>(null);
  const box = boxParam(ctx, sessionId);
  useEffect(() => {
    let live = true;

    if (cwd) {
      fetch(
        `${ROUTE}/feature-switches?cwd=${encodeURIComponent(cwd)}&session=${encodeURIComponent(sessionId)}${box}`,
      )
        .then((r) => readJson<FeatureSwitches>(r))
        .then((b) => live && setSwitches(b))
        .catch(() => {});
    }

    return () => {
      live = false;
    };
  }, [cwd, sessionId, box]);

  return switches;
}

/** How a transcript list says what will empty it. Same sentence wherever transcripts are listed. */
export const retentionNote = (s: FeatureSwitches | null): string =>
  s === null
    ? ""
    : s.retention.scope === null
      ? t("panel.retention.default", { days: s.retention.days })
      : t("panel.retention.scoped", { days: s.retention.days, scope: s.retention.scope });

/**
 * The workspace's Claude Code transcripts, as `GET /sessions?cwd=` lists them; empty until the
 * answer lands, and dropped when the composer unmounts on a session switch. Shared by the Restore
 * tab and the composer button, which reads it to know whether a blank session has anything to
 * restore before the panel is ever opened.
 */
export function useTranscripts(cwd: string | undefined): {
  list: Array<SessionData> | undefined;
  /** Why the list could not be read; `list` is then empty, which is not the same as "none". */
  error: string;
  retry: () => void;
} {
  // `undefined` while the workspace's answer is still on its way, so a caller can tell "not known
  // yet" from "none": the panel used to read the in-flight list as empty and open a blank session
  // on the last tab instead of Restore when the flower was clicked before the answer landed
  // (owner, 2026-11-04). No cwd is a known empty list, nothing is ever read for it.
  const [transcripts, setTranscripts] = useState<Array<SessionData> | undefined>(
    cwd ? undefined : [],
  );

  // The list is the workspace's: a switch to another workspace (or to a session with no cwd yet)
  // clears it before the new answer lands, so the Restore tab never shows the last workspace's
  // transcripts under the new one's name (owner, 2026-10-21, on a new session in IC-Saves). The
  // clear happens during the render that switches.
  const [listedFor, setListedFor] = useState(cwd);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);

  if (listedFor !== cwd) {
    setListedFor(cwd);
    setError("");
    setTranscripts(cwd ? undefined : []);
  }

  useEffect(() => {
    let live = true;

    if (cwd) {
      fetch(`${ROUTE}/sessions?cwd=${encodeURIComponent(cwd)}`)
        .then((r) => readJson<{ sessions?: Array<SessionData> }>(r))
        .then((body) => live && setTranscripts(body.sessions ?? []))
        .catch((cause: unknown) => {
          if (live) {
            setTranscripts([]);
            setError(errorText(cause));
          }
        });
    }

    return () => {
      live = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `tries` is what Retry changes to have the list read again
  }, [cwd, tries]);

  /** Read the list again, showing it as on its way. */
  const retry = () => {
    setTranscripts(undefined);
    setError("");
    setTries((n) => n + 1);
  };

  return { list: transcripts, error, retry };
}

/** The tab the panel opens on. A blank session opens on Restore when the workspace has a
 *  transcript to restore, and also while the list is still unknown: the answer usually lands
 *  within the first paint, and a click that beats it must not land on the last tab and make
 *  the default look random. A blank session with a known empty list, or a session with content,
 *  opens on the tab used last; Restore is not offered there, so that choice falls back to Memory. */
export function panelOpenTab(args: {
  blank: boolean;
  restorable: number;
  unknown: boolean;
  lastTab: string;
}): string {
  const { blank, restorable, unknown, lastTab } = args;

  if (blank && (restorable > 0 || unknown)) {
    return "Restore";
  }

  return lastTab === "Restore" ? "Memory" : lastTab;
}

/** The line under the plugin's version that says what the heal did to this box's session logs
 *  since the last dismissal: healed logs, and the ones still refused for a reason the plugin
 *  cannot mend. Dismissal is a box-wide hint holding the newest entry's time, so a later heal
 *  shows again and an older one stays dismissed on every browser. Nothing while there is nothing
 *  to say. */
export function SessionRepairsNotice({
  repairs,
  ctx,
  cwd,
}: {
  repairs:
    | {
        healed: number;
        unknown: number;
        rolledBack: number;
        at: number;
        refused?: Array<{ id: string }>;
      }
    | undefined;
  ctx: ClientCtx;
  cwd: string;
}) {
  useLocale();
  const [seen, setSeen] = useState<number | undefined>(undefined);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  /** The person's click: the route moves the refused log to .bak and seeds the session again
   *  from its transcript; on success the tab opens it the way the Restore tab does, and the
   *  route's sentence shows under the row otherwise. */
  const reseed = async (id: string) => {
    setBusyId(id);
    setRowError(null);

    try {
      const seeded = await readJson<{ transcriptId?: string }>(
        await fetch(`${ROUTE}/reseed`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        }),
      );

      // The open helper posts the transcript's id to `/open` and adopts the session under its
      // dsh id, as the Restore tab's rows do; the route names the transcript for that.
      await openHere(ctx, { id: seeded.transcriptId ?? id, dsh: { id } }, cwd);
    } catch (error) {
      setRowError({ id, text: errorText(error) });
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      const h = await readHints();

      if (!live) {
        return;
      }

      const v = h?.sessionRepairsSeen;
      // A flag or nothing reads as never dismissed; only a number names a dismissal.
      setSeen(v === undefined || v === true || v === false ? 0 : v);
    })();

    return () => {
      live = false;
    };
  }, []);

  if (!repairs || seen === undefined) {
    return null;
  }

  const refused = repairs.unknown + repairs.rolledBack;

  if (repairs.healed + refused === 0 || repairs.at <= seen) {
    return null;
  }

  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live notice, not a form result, which is what <output> is for
    <div data-omc-session-repairs="" role="status" style={{ padding: "4px 0" }}>
      {repairs.healed > 0 && (
        <div data-omc-session-repairs-healed="">
          {t("panel.repairs.healed", { n: String(repairs.healed) })}
        </div>
      )}
      {refused > 0 && (
        <div data-omc-session-repairs-unknown="" style={{ color: T.warn }}>
          {t("panel.repairs.unknown", { n: String(refused) })}
        </div>
      )}
      {(repairs.refused ?? []).map((r) => (
        <div
          key={r.id}
          data-omc-session-repairs-row={r.id}
          style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}
        >
          <span
            style={{
              flex: 1,
              fontFamily: T.mono,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {r.id}
          </span>
          <button
            type="button"
            data-omc-session-repairs-reseed={r.id}
            aria-label={t("panel.repairs.reseedLabel")}
            title={t("panel.repairs.reseedLabel")}
            style={btn}
            disabled={busyId === r.id}
            onClick={() => void reseed(r.id)}
          >
            {t("panel.repairs.reseed")}
          </button>
          {rowError?.id === r.id && (
            <span
              role="alert"
              data-omc-session-repairs-error=""
              style={{ ...errText, flexBasis: "100%" }}
            >
              {rowError.text}
            </span>
          )}
        </div>
      ))}
      <button
        type="button"
        data-omc-session-repairs-dismiss=""
        style={btn}
        onClick={() => {
          markHintValue("sessionRepairsSeen", repairs.at);
          setSeen(repairs.at);
        }}
      >
        {t("panel.repairs.dismiss")}
      </button>
    </div>
  );
}

/** "Restore Claude session" body inside the Oh My Claude dialog. Nothing when the session
 * already has content or the workspace has no directory to restore into. */
export function RestoreBody({
  sessionId,
  ctx,
  onClose,
}: {
  sessionId: string;
  ctx: ClientCtx;
  onClose: () => void;
}) {
  useLocale();
  const entry = ctx.sessions.list.getSnapshot()?.byId[sessionId];
  const cwd = entry?.cwd;
  const { list: loaded, error, retry } = useTranscripts(cwd);
  // Still on its way: the panel now opens on this tab before the list lands, so the empty line
  // must not stand in for "loading" (it flashed "nothing to restore" and then the rows).
  const loading = loaded === undefined;
  const transcripts = loaded ?? [];
  const [query, setQuery] = useState("");
  // How many rows show: eight to start, twenty more per click. A workspace with 146 transcripts
  // showed eight and nothing said there were more (owner, 2026-09-22); the search is for finding
  // one, not for reaching the ninth. Reset with the query, so a narrowed list starts short again.
  const [shown, setShown] = useState(8);
  const switches = useFeatureSwitches(ctx, sessionId, cwd);

  // Hide when the session already has content or the workspace is unknown.
  if (!cwd || entry?.blank === false) {
    return null;
  }

  const owned = transcripts.filter(isOwnedActive);
  const candidates = transcripts.filter((s) => !isOwnedActive(s));
  const name = workspaceName(cwd);
  const matches = candidates.filter((s) => matchesQuery(s, query));
  const rest = matches.slice(0, shown);
  const more = matches.length - rest.length;

  return (
    <div style={bodyFlow}>
      {/* Eight rows show; the search is how the rest are reached, so it appears once there are more. */}
      {candidates.length > 8 && (
        <SearchField
          hook="data-omc-restore-search"
          style={{ marginBottom: 4 }}
          value={query}
          placeholder={t("panel.restore.searchPlaceholder", { count: candidates.length, name })}
          label={t("panel.restore.searchLabel")}
          onChange={(next) => {
            setQuery(next);
            setShown(8);
          }}
        />
      )}
      {loading && (
        <div data-omc-restore-loading="" aria-busy="true" aria-label={t("loading")}>
          <div data-omc-skeleton="" style={{ height: 12, width: "55%", margin: "6px 0" }} />
          <div data-omc-skeleton="" style={{ height: 12, width: "80%", margin: "6px 0" }} />
          <div data-omc-skeleton="" style={{ height: 12, width: "65%", margin: "6px 0" }} />
        </div>
      )}
      {error !== "" && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span role="alert" data-omc-restore-list-error="" style={errText}>
            {error}
          </span>
          <button
            type="button"
            data-omc-restore-retry=""
            style={btn}
            onClick={() => {
              // The button goes while the list loads; the keyboard goes to the tab, not to nowhere.
              document.querySelector<HTMLElement>("#omc-tab-Restore")?.focus();
              retry();
            }}
          >
            {t("main.update.retryShort")}
          </button>
        </div>
      )}
      {!loading && error === "" && candidates.length === 0 && (
        <span data-omc-restore-empty="" style={{ ...meta, padding: "2px 0", whiteSpace: "normal" }}>
          {t("panel.restore.empty", { name })}
        </span>
      )}
      {candidates.length > 0 && rest.length === 0 && (
        <span style={{ ...meta, padding: "2px 0" }}>{t("panel.restore.noMatch")}</span>
      )}
      {rest.map((s) => (
        <TranscriptRow key={s.id} s={s} cwd={cwd} ctx={ctx} onClose={onClose} />
      ))}
      {more > 0 && (
        <button
          type="button"
          data-omc-restore-more=""
          onClick={() => setShown((n) => n + 20)}
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            padding: "4px 0",
            textAlign: "left",
            font: "inherit",
            fontSize: 12,
            color: T.muted,
          }}
        >
          {t("panel.restore.showMore", { n: Math.min(20, more), left: more })}
        </button>
      )}
      {owned.length > 0 && (
        <span style={{ fontSize: 11, color: T.faint, padding: "2px 0" }}>
          {t("panel.restore.alreadyOpen", { n: owned.length })}
        </span>
      )}
      <span style={{ ...meta, padding: "2px 0", whiteSpace: "normal" }}>
        {retentionNote(switches)}
      </span>
    </div>
  );
}
