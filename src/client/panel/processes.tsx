// The Claude processes section of the Diagnostics tab: every live Claude this dsh runs, what each
// holds in memory, and an End for the idle ones, so a box under a subagent swarm is not a black box.
import { useEffect, useRef, useState } from "react";
import { btn, errText, errorText, meta, readJson, ROUTE, sectionHead, T } from "../shared.js";
import { t, useLocale } from "../i18n.js";
import { rowMem, shortId, sortRows } from "./processes-rows.js";
import type { LoadReply, LoadRow, LoadState } from "../../adapter/load.js";

/** How often the open section re-reads the list; it reads nothing while the tab is hidden. */
const POLL_MS = 5000;

/** Bytes in binary units, labelled as such: whole MiB under a GiB, GiB with one decimal above.
 *  Binary because RAM is sold and reported that way (`free -h`, a "48 GB" box is 48 GiB); every
 *  figure in the section goes through here so the rows, the total and the box line agree. The
 *  no-break space keeps a number on the same line as its unit at phone width. */
const size = (bytes: number): string =>
  bytes < 2 ** 30
    ? `${Math.round(bytes / 2 ** 20)}\u00A0MiB`
    : `${(bytes / 2 ** 30).toFixed(1)}\u00A0GiB`;

/** A duration in the largest whole unit that fits: minutes, hours, then days; under a minute reads as such. */
const span = (ms: number): string => {
  const min = Math.floor(ms / 60_000);

  if (min < 1) {
    return t("panel.load.dur.lt");
  }

  if (min < 60) {
    return t("panel.load.dur.min", { n: min });
  }

  return min < 1440
    ? t("panel.load.dur.h", { n: Math.floor(min / 60) })
    : t("panel.load.dur.d", { n: Math.floor(min / 1440) });
};

/** The colour token each state's dot takes: idle the quiet one, a turn the brand colour, a park
 *  (waiting on a relayed tool or a steer, which needs someone) the warning colour, and a background
 *  task (Claude working on its own) the success colour. The dot is decoration; the state word on
 *  line 2 is what a screen reader hears. */
const STATE_COLOR: Record<LoadState, string> = {
  busy: T.brand,
  parked: T.warn,
  background: T.ok,
  idle: T.faint,
};

/** The state word that opens a row's second line, with the time since the process was last used
 *  where that time means something (idle for how long, working for how long). */
const stateWord = (row: LoadRow): string =>
  row.state === "idle" || row.state === "busy"
    ? t(`panel.load.state.${row.state}`, { time: span(row.idleMs) })
    : t(`panel.load.state.${row.state}`);

/** Both labels of the End button in one grid cell, the inactive one hidden: the button is always as
 *  wide as the longer label in the current language, so turning into the confirm moves nothing.
 *  `visibility: hidden` also keeps the inactive label out of the accessible name. */
function EndLabel({ asking }: { asking: boolean }) {
  useLocale();

  return (
    <span style={{ display: "inline-grid" }}>
      <span style={{ gridArea: "1 / 1", visibility: asking ? "hidden" : "visible" }}>
        {t("panel.load.end")}
      </span>
      <span style={{ gridArea: "1 / 1", visibility: asking ? "visible" : "hidden" }}>
        {t("panel.load.endConfirm")}
      </span>
    </span>
  );
}

/**
 * The section itself. Reads `GET /claude-processes` on mount and every POLL_MS while the page is
 * visible; the tab unmounts when the panel closes, which stops the poll. End on an idle row ends it
 * at once; on any other row the first click turns the button into a confirm and only the second
 * sends `force`, so a mid-turn process never ends from one stray click. End all idle never forces.
 */
export function ClaudeProcesses() {
  useLocale();
  const [reply, setReply] = useState<LoadReply | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const mounted = useRef(true);

  // The effect's own read, kept so an End re-reads at once instead of at the next tick.
  const reload = useRef(() => {});

  useEffect(() => {
    mounted.current = true;

    /** One read of the list; a failure keeps the last list and shows why. */
    const load = async () => {
      try {
        const b = await readJson<LoadReply>(await fetch(`${ROUTE}/claude-processes`));

        if (mounted.current) {
          setReply(b);
          setError("");
        }
      } catch (error_) {
        if (mounted.current) {
          setError(errorText(error_));
        }
      }
    };

    reload.current = () => void load();
    void load();

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void load();
      }
    }, POLL_MS);

    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);

  /** Posts one end request; a refusal or failure lands on the section's note, then the list re-reads. */
  const post = async (
    path: string,
    body: string,
  ): Promise<{ ok?: boolean; ended?: number; error?: string }> => {
    try {
      return await readJson(
        await fetch(`${ROUTE}/claude-processes/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
      );
    } catch (error_) {
      return { ok: false, error: errorText(error_) };
    } finally {
      reload.current();
    }
  };

  /** Ends one row: idle at once, anything else only on the confirming second click. */
  const end = async (row: LoadRow) => {
    const force = row.state !== "idle";

    if (force && confirming !== row.sessionId) {
      setConfirming(row.sessionId);

      return;
    }

    setConfirming(null);
    const b = await post("end", JSON.stringify({ session: row.sessionId, force }));

    if (mounted.current) {
      setNote(b.ok ? "" : (b.error ?? ""));
    }
  };

  /** Ends every idle row in one request and says how many went. */
  const endIdle = async () => {
    const b = await post("end-idle", "{}");

    if (mounted.current) {
      setNote(b.ok ? t("panel.load.ended", { n: b.ended ?? 0 }) : (b.error ?? ""));
    }
  };

  const rows = sortRows(reply?.rows ?? []);
  const idle = rows.filter((r) => r.state === "idle").length;
  const total = rows.reduce((sum, r) => sum + rowMem(r), 0);
  // One RSS row makes the sum an upper bound, and the line says so.
  const anyRss = rows.some((r) => r.measure === "rss");

  const count =
    rows.length === 1 ? t("panel.load.countOne") : t("panel.load.count", { n: rows.length });

  // "4 processes · 1.3 GiB PSS · 18.8 GiB free of 47.0 GiB"; memory only where it was read.
  const summary =
    reply === null
      ? []
      : [
          rows.length === 0 ? t("panel.load.empty") : count,
          reply.memAvailable && rows.length > 0
            ? `${size(total)} ${t(anyRss ? "panel.load.measure.rss" : "panel.load.measure.pss")}`
            : undefined,
        ].filter((part) => part !== undefined);

  return (
    <section data-omc-claude-processes="" aria-labelledby="omc-claude-processes-head">
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <h3 id="omc-claude-processes-head" style={{ ...sectionHead, flex: 1 }}>
          {t("panel.load.head")}
        </h3>
        {idle > 1 && (
          <button
            type="button"
            style={{
              ...btn,
              fontSize: 12,
              padding: "2px 6px",
              border: "none",
              background: "transparent",
              color: T.brand,
            }}
            data-omc-claude-processes-end-idle=""
            onClick={() => void endIdle()}
          >
            {t("panel.load.endAllIdle", { n: idle })}
          </button>
        )}
      </div>
      <output
        aria-live="polite"
        data-omc-claude-processes-total=""
        data-omc-memory-measure={anyRss ? "rss" : "pss"}
        title={t(anyRss ? "panel.load.measureHint.rss" : "panel.load.measureHint.pss")}
        style={{ ...meta, display: "block", padding: "0 0 4px", whiteSpace: "normal" }}
      >
        {reply === null && error === "" ? t("loading") : summary.join(" · ")}
        {reply && (
          <span data-omc-box-memory="">
            {`${summary.length > 0 ? " · " : ""}${t("panel.load.free", {
              free: size(reply.memory.free),
              total: size(reply.memory.total),
            })}`}
            {!reply.memAvailable && rows.length > 0 ? ` ${t("panel.load.rssNA")}` : ""}
          </span>
        )}
        {note !== "" && <span data-omc-claude-processes-note="">{` · ${note}`}</span>}
      </output>
      {error !== "" && <span style={errText}>{t("panel.load.unreadable", { error })}</span>}
      {rows.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {rows.map((row, i) => {
            const id = shortId(row.sessionId);
            const title = row.title ?? t("panel.load.untitled");
            const mem = rowMem(row);
            const asking = confirming === row.sessionId;

            return (
              <li
                key={row.sessionId}
                data-omc-claude-process={row.sessionId}
                data-omc-claude-process-state={row.state}
                style={{
                  padding: "6px 0",
                  borderTop: i === 0 ? undefined : `1px solid ${T.border}`,
                  fontSize: 12,
                  lineHeight: "1.5",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      flex: "0 0 auto",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: STATE_COLOR[row.state],
                    }}
                  />
                  <span
                    title={row.title}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      color: T.text,
                    }}
                  >
                    {title}
                    {row.title === undefined && (
                      <span style={{ ...meta, marginLeft: 6, fontFamily: T.mono }}>{id}</span>
                    )}
                  </span>
                  {row.mem !== undefined && (
                    <span
                      data-omc-claude-process-mem=""
                      style={{
                        flex: "0 0 auto",
                        fontVariantNumeric: "tabular-nums",
                        color: T.text,
                      }}
                    >
                      {size(mem)}
                    </span>
                  )}
                  <button
                    type="button"
                    style={{
                      ...btn,
                      flex: "0 0 auto",
                      fontSize: 12,
                      lineHeight: "18px",
                      padding: "2px 8px",
                      color: asking ? T.err : undefined,
                    }}
                    data-omc-claude-process-end={row.sessionId}
                    data-omc-confirming={asking ? "" : undefined}
                    aria-label={t(asking ? "panel.load.endConfirmLabel" : "panel.load.endLabel", {
                      title: row.title ?? `${title} ${id}`,
                    })}
                    onClick={() => void end(row)}
                    onBlur={() => asking && setConfirming(null)}
                  >
                    <EndLabel asking={asking} />
                  </button>
                </div>
                <div style={{ ...meta, paddingLeft: 16, whiteSpace: "normal" }}>
                  {[
                    stateWord(row),
                    t("panel.load.up", { age: span(row.ageMs) }),
                    row.childMem
                      ? t("panel.load.childMem", { kids: size(row.childMem) })
                      : undefined,
                    row.box === "" ? undefined : row.box,
                    row.keeper ? undefined : t("panel.load.endsWithDsh"),
                    row.subagent ? t("panel.load.subagent") : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
