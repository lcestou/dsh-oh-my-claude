// The Claude processes section of the Diagnostics tab: every live Claude this dsh runs, what each
// holds in memory, and an End for the idle ones, so a box under a subagent swarm is not a black box.
import { useEffect, useRef, useState } from "react";
import { btn, errText, errorText, meta, readJson, ROUTE, sectionHead, T } from "../shared.js";
import { t, useLocale } from "../i18n.js";
import { subscribe } from "../events.js";
import { confirmKey, confirmShown, rowMem, shortId, sortRows } from "./processes-rows.js";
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

/** A working process silent this long gets a "quiet" note on its row. */
const QUIET_MS = 2 * 60_000;

/** The words that open a row's second line: the state, with a time only where it can be named
 *  truly (how long idle), and a separate "quiet" note for a working process that has written
 *  nothing for over QUIET_MS. */
const stateWord = (row: LoadRow): Array<string> => {
  // `idleMs` is the time since the CLI last wrote anything. For an idle process that is how long it
  // has been idle. For a working one it is not working time but silence, worth showing only once
  // it is long enough to suggest a stuck turn. A park or a background task has no time we can name.
  if (row.state === "idle") {
    return [t("panel.load.state.idle", { time: span(row.idleMs) })];
  }

  if (row.state === "busy" && row.idleMs > QUIET_MS) {
    return [t("panel.load.state.busy"), t("panel.load.quiet", { time: span(row.idleMs) })];
  }

  return [t(`panel.load.state.${row.state}`)];
};

/** A row's second line as its parts in order: the state words, the age, children's memory when
 *  there is any, then the exceptions only (an SSH box, no keeper, a subagent). */
const metaParts = (row: LoadRow): Array<string> => {
  const parts = [...stateWord(row), t("panel.load.up", { age: span(row.ageMs) })];

  if (row.childMem) {
    parts.push(t("panel.load.childMem", { kids: size(row.childMem) }));
  }

  if (row.box !== "") {
    parts.push(row.box);
  }

  if (!row.keeper) {
    parts.push(t("panel.load.endsWithDsh"));
  }

  if (row.subagent) {
    parts.push(t("panel.load.subagent"));
  }

  return parts;
};

/** The note a failed End or End all idle leaves, translated: the route's codes and anything else
 *  (a network failure, a 501) mapped to a fixed line, so no raw code or English error reaches the
 *  screen. */
const endNote = (error: string | undefined): string =>
  error === "busy"
    ? t("panel.load.note.busy")
    : error === "missing"
      ? t("panel.load.note.missing")
      : t("panel.load.note.failed");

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
          // Disarm a confirm whose process left the list or went idle, so it never comes back
          // armed if that row turns busy again.
          setConfirming((armed) => (b.rows.some((r) => confirmShown(armed, r)) ? armed : null));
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

    // A spawn, exit, End from another tab, reaper kill or turn change re-reads within ~300 ms rather
    // than at the next tick. The server already coalesces; this debounce absorbs a burst of them.
    let soon: ReturnType<typeof setTimeout> | undefined;

    const off = subscribe("processes", () => {
      clearTimeout(soon);
      soon = setTimeout(() => {
        if (document.visibilityState === "visible") {
          void load();
        }
      }, 300);
    });

    return () => {
      mounted.current = false;
      clearInterval(timer);
      clearTimeout(soon);
      off();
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

    if (force && !confirmShown(confirming, row)) {
      setConfirming(confirmKey(row));

      return;
    }

    setConfirming(null);
    const b = await post("end", JSON.stringify({ session: row.sessionId, force }));

    if (mounted.current) {
      setNote(b.ok ? "" : endNote(b.error));

      // It turned busy between the last read and this click: the next click confirms.
      if (b.error === "busy") {
        setConfirming(confirmKey(row));
      }
    }
  };

  /** Ends every idle row in one request and says how many went. */
  const endIdle = async () => {
    const b = await post("end-idle", "{}");

    if (mounted.current) {
      setNote(b.ok ? t("panel.load.ended", { n: b.ended ?? 0 }) : endNote(b.error));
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
            const asking = confirmShown(confirming, row);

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
                      // A real space, so a copy or a screen reader gets "Untitled session 1a2b3c4d".
                      <span style={{ ...meta, fontFamily: T.mono }}>{` ${id}`}</span>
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
                  {/* Each part whole on one line, so a narrow row wraps only between parts: in Chinese
                      a bare string broke "随 dsh 结束" before its last character. */}
                  {metaParts(row).map((part, n) => (
                    // By position: parts can repeat (an SSH box named "subagent" beside the tag).
                    <span key={n}>
                      {n > 0 ? " · " : ""}
                      <span style={{ whiteSpace: "nowrap" }}>{part}</span>
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
