// The cost line in dsh's footer stats row from the browser's side: the pill, the dialog behind it,
// and the turn-record readers that fill it. The entry splices this file's CSS constant into its sheet.
import { t, useLocale } from "./i18n.js";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bodyLayer, hideWithAnchor, useSettledOpen } from "./body-layer.js";
import { useDismissOnOutsidePointer } from "@deepseek-ai/dsh-client-ui-primitives";
import {
  ROUTE,
  fmtCost,
  fmtDuration,
  cacheShare,
  T,
  readJson,
  ACCENT,
  CLAUDE_MARK,
  activeClaudeSession,
  openSessionId,
  numberOr,
  useNarrow,
  whenContextGone,
} from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { lastTurns, pollEvery, seed, seedOnReturn, streamCovers, subscribe } from "./events.js";
import { visibleInterval } from "./visible-interval.js";
import type { TurnRecord, TurnsReply } from "./events.js";
import { paintSpeed, touchesSpeed, tokensPerSecond } from "./speed.js";
import { Spark, sparkNode } from "./spark.js";
import { useHintValue, useHintFlag } from "./hints.js";
import { onBodyMutation } from "./dom.js";
import { attachTip, hideTipFor, refreshTip } from "./tooltip.js";
import { BOXES_EVENT } from "./picker.js";
import { reportDebug } from "./console-report.js";

/** Cached tokens for the readout: `999`, `12.3K`, `2.1M`, and nothing at all for none. */
export const formatCacheRead = (tokens: number): string => {
  if (tokens <= 0) {
    return "";
  }

  if (tokens < 1000) {
    return String(Math.round(tokens));
  }

  const scaled = tokens < 1_000_000 ? tokens / 1000 : tokens / 1_000_000;
  const unit = tokens < 1_000_000 ? "K" : "M";

  return `${scaled.toFixed(1).replace(/\.0$/, "")}${unit}`;
};

/** `, 840ms to first token` for the tooltip; nothing when the turn was not measured. */
const fmtTtft = (ms?: number): string => {
  if (ms === undefined || ms <= 0) {
    return "";
  }

  const shown = ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;

  return t("main.cost.ttft", { shown });
};

/** `$18.21 · $0.42 last`: the session total and the newest turn. The Claude mark goes in front of
 *  it by whoever draws it: the spark SVG in the pill, the glyph in a text row.
 *
 *  The cached-token count used to close the line, which made this the longest pill in dsh's row,
 *  and dsh's own neighbouring pill already reports the session's tokens and cache hit rate. The
 *  dialog behind the pill still breaks the cache reads and writes out in full. */
const costText = (total: number, last: number) =>
  t("main.cost.pill", { total: fmtCost(total), last: fmtCost(last) });

/** The pill's accessible name: what it shows first, so a voice command that says the figure finds
 *  it (WCAG 2.5.3), then the breakdown. The hover bubble reads the breakdown alone. */
export const pillName = (text: string, title: string): string =>
  text ? `${text} · ${title}` : title;

/** A token count for the dialog: `0` rather than the readout's blank for none. */
const fmtTokens = (n: number): string => formatCacheRead(n) || "0";

/** What a turn adds to the money: its API-rate cost, or nothing when a router answered it. */
export const priced = (turn: TurnRecord): number => (turn.via === undefined ? turn.costUsd : 0);

/**
 * The rows of the cost dialog, label and value, from the session's turn records.
 * ponytail: the token rows are the result frame's `usage`, which is the main agent loop only.
 * a Task subagent's tokens are not in them, while the cost above them covers the whole pipeline.
 * The frame's `modelUsage` has the pipeline totals per model; read those instead the day the gap
 * between the money and the tokens beside it matters.
 */
export const costDetails = (turns: Array<TurnRecord>): Array<[string, string]> => {
  const sum = (pick: (r: TurnRecord) => number) => turns.reduce((s, r) => s + pick(r), 0);
  const last = turns.at(-1);

  const totals = {
    input: sum((r) => r.input),
    cacheRead: sum((r) => r.cacheRead),
    cacheWrite: sum((r) => r.cacheWrite),
  };

  const routed = turns.filter((r) => r.via !== undefined);

  const rows: Array<[string, string]> = [
    // A turn a router answered has no price here: the figure the CLI attaches is Claude's rate
    // for a model that is not Claude's.
    [
      t("main.cost.lastTurn"),
      last?.via === undefined
        ? fmtCost(last?.costUsd ?? 0)
        : t("main.cost.routedTurn", { host: last.via }),
    ],
    [t("main.cost.turns"), String(turns.length)],
    [t("main.cost.wallTime"), fmtDuration(sum((r) => r.durationMs))],
    [t("main.cost.apiTime"), fmtDuration(sum((r) => r.apiMs))],
    [t("main.cost.input"), fmtTokens(totals.input)],
    [t("main.cost.cacheRead"), fmtTokens(totals.cacheRead)],
  ];

  if (totals.cacheWrite > 0) {
    rows.push([t("main.cost.cacheWrite"), fmtTokens(totals.cacheWrite)]);
  }

  rows.push([t("main.cost.output"), fmtTokens(sum((r) => r.output))]);

  if (routed.length > 0) {
    rows.push([t("main.cost.routedTurns"), String(routed.length)]);
  }

  if (totals.input + totals.cacheRead + totals.cacheWrite > 0) {
    rows.push([t("main.cost.cacheHit"), `${Math.round(cacheShare(totals) * 100)}%`]);
  }

  if (last?.ttftMs !== undefined && last.ttftMs > 0) {
    rows.push([
      t("main.cost.firstToken"),
      last.ttftMs < 1000 ? `${Math.round(last.ttftMs)}ms` : `${(last.ttftMs / 1000).toFixed(1)}s`,
    ]);
  }

  return rows;
};

/** dsh's `stat-dialog.module.css` (ui-chat), rule for rule, on this plugin's own hooks: the hashed
 *  class names change with every dsh build, the design tokens do not.
 *
 *  The cap is 320px rather than dsh's own so the API-rate footnote wraps instead of setting the
 *  width: at 440 it was the widest line in the dialog and made this panel half again as wide as
 *  the stats dialog beside it (440 against 300, measured on dsh 0.1.6-alpha.2). */
export const COST_DIALOG_CSS =
  "[data-omc-cost-dialog]{z-index:1100;box-sizing:border-box;background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);width:max-content;min-width:min(300px,100vw - 24px);max-width:min(320px,100vw - 24px);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-secondary);cursor:default;border:0;border-radius:12px;padding:16px;font-size:12px;line-height:18px;position:fixed}" +
  // Placement is dsh's too: CSS anchors, as dsh's stat dialogs use from dsh master 2c990f0b14
  // (2026-11-02), which removed `useAnchoredPosition`; 0.2.2-rc.1 still has the hook. Above
  // the pill with an 8px gap and a 12px window inset, then the same fallbacks in the same order.
  "[data-omc-cost-dialog]{max-height:calc(100dvh - 12px - max(12px,var(--dsh-frame-overlay-top,12px)));overflow-x:hidden;overflow-y:auto;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:max(12px,calc(anchor(top) + 8px));left:max(12px,anchor(left));right:12px;position-try-fallbacks:--omc-cost-window,--omc-cost-opposite,--omc-cost-wide-opposite,--omc-cost-tall,--omc-cost-viewport;align-self:end;justify-self:start;height:fit-content;min-height:0;margin:0}" +
  "@position-try --omc-cost-window{position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:max(12px,calc(anchor(top) + 8px));left:12px;right:12px;margin:0;align-self:safe end;justify-self:safe end}" +
  "@position-try --omc-cost-opposite{top:max(12px,calc(anchor(bottom) + 8px));bottom:12px;align-self:start}" +
  "@position-try --omc-cost-wide-opposite{top:max(12px,calc(anchor(bottom) + 8px));bottom:12px;left:12px;right:12px;align-self:start;justify-self:safe end}" +
  "@position-try --omc-cost-tall{position-area:none;top:max(12px,var(--dsh-frame-overlay-top,12px));bottom:12px;left:max(12px,anchor(left));right:12px;margin:0;align-self:safe start;justify-self:start}" +
  "@position-try --omc-cost-viewport{position-area:none;inset:max(12px,var(--dsh-frame-overlay-top,12px)) 12px 12px;margin:0;align-self:safe start;justify-self:safe end}" +
  "[data-omc-cost-dialog]:focus{outline:none}" +
  "[data-omc-cost-title]{color:var(--dsw-alias-label-primary);justify-content:space-between;gap:16px;margin-bottom:8px;font-weight:500;display:flex}" +
  "[data-omc-cost-title-label]{align-items:center;gap:6px;min-width:0;display:inline-flex}" +
  "[data-omc-cost-title-label] svg{flex:none;width:14px;height:14px}" +
  "[data-omc-cost-title-value]{font-variant-numeric:tabular-nums}" +
  "[data-omc-cost-rule]{border-top:.5px solid var(--dsw-alias-border-l2);margin-bottom:10px}" +
  "[data-omc-cost-details]{color:var(--omc-label-quiet);grid-template-columns:minmax(76px,auto) minmax(0,1fr);gap:6px 16px;margin:0;display:grid}" +
  "[data-omc-cost-details] dt,[data-omc-cost-details] dd{min-width:0;margin:0}" +
  "[data-omc-cost-details] dd{color:var(--omc-label-value);font-variant-numeric:tabular-nums;text-align:right}" +
  // dsh's tooltip look (its bubble class is hashed, so the rules are copied onto our own hook,
  // on the same tokens): fixed, above the anchor, centred by the transform.
  "[data-omc-tip]{display:inline-flex;align-items:center;position:fixed;z-index:1100;width:max-content;max-width:50vw;padding:3px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-static-neutral-bluish-00);font-size:13px;line-height:20px;white-space:pre-line;overflow-wrap:break-word;pointer-events:none;transform:translate(-50%,-100%);animation:omc-tip-in .15s var(--ds-ease-in-out,ease-in-out)}" +
  // dsh's bubble fades in over 0.15 s on its own easing; ours did not, and read as a jump beside it.
  "@keyframes omc-tip-in{0%{opacity:0}}@media (prefers-reduced-motion:reduce){[data-omc-tip]{animation:none}}" +
  "[data-omc-tip][data-side=bottom]{transform:translate(-50%)}" +
  "[data-omc-cost-guard]{margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1);display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px}" +
  "[data-omc-cost-guard] label{display:inline-flex;align-items:center;gap:4px}" +
  "[data-omc-cost-guard] input{width:64px;font:inherit;color:inherit;background:var(--dsw-alias-bg-module-platform,rgba(128,128,128,.1));border:0;border-radius:6px;padding:2px 6px}" +
  "[data-omc-cost-guard] button{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:2px 8px;cursor:pointer}" +
  "[data-omc-cost-note]{flex-basis:100%;margin:4px 0 0;color:var(--omc-label-quiet)}" +
  // Two labels that hold 4.5:1 on dsh's menu surface in both themes and keep the dark look as it
  // was: dark keeps tertiary and secondary; light, where tertiary is 3.5:1, moves each up a step.
  // dsh marks its dark theme on body, so the light values are the default and dark overrides.
  "body{--omc-label-quiet:var(--dsw-alias-label-secondary);--omc-label-value:var(--dsw-alias-label-primary)}" +
  "body[data-ds-dark-theme]{--omc-label-quiet:var(--dsw-alias-label-tertiary);--omc-label-value:var(--dsw-alias-label-secondary)}";

let statusOnce: Promise<boolean> | undefined;

/** Whether this box's Claude is logged in with a claude.ai plan, read once and shared by every
 *  pill until BOXES_EVENT clears it. A failed read answers false (priced as API use). */
export function subscriptionStatus(): Promise<boolean> {
  statusOnce ??= fetch(`${ROUTE}/status`)
    .then((r) => readJson<{ authMethod?: string | null }>(r))
    .then((s) => s.authMethod === "claude.ai")
    .catch(() => false);

  return statusOnce;
}

/**
 * Wraps `apply` so only the newest of several overlapping reads lands: a reply that comes back
 * after a later read started is dropped. A login change can start a second /status read while the
 * first is still out, and the first answering last would otherwise put the old plan back.
 */
export function newestOnly<T>(apply: (value: T) => void): (read: Promise<T>) => void {
  let latest = 0;

  return (read) => {
    const mine = ++latest;
    void read.then((v) => mine === latest && apply(v));
  };
}

/** Forgets the shared answer; a read already out still settles for whoever waits on it. */
const dropStatus = () => {
  statusOnce = undefined;
};

/**
 * Drops the cached plan answer on a login or logout, here or in another tab (BOXES_EVENT), so the
 * next read asks again. Call it from `apply`, before any pill mounts: the drop has to run before a
 * pill's own listener re-reads. It ends with the bundle; at import it stayed on `window` for good,
 * and every hot reload left one more old bundle in memory.
 */
export function watchPlanLogin(): void {
  window.addEventListener(BOXES_EVENT, dropStatus);
  whenContextGone(() => window.removeEventListener(BOXES_EVENT, dropStatus));
}

/** The hashed half of a CSS-module class changes with every dsh build, the suffix does not. */
const MODULE_ROOT = /(?:^|\s)[\w-]*_root(?:\s|$)/;

/** dsh's `StatsLine` separator: a direct child of the row, `aria-hidden`, and a literal bar. */
const STATS_SEP = ':scope > span[aria-hidden="true"][class$="_sep"]';

/** The readout's own wrapper in dsh's row, so a later hook can clear an earlier one's node. */
const COST_SLOT = "data-omc-cost-slot";

/** `localStorage["omc-debug"] === "1"`, read once at load: the check used to run on every frame
 *  the cost hook fired, which is every dirty frame of a streaming turn while the row is lost. */
const COST_DEBUG = (() => {
  try {
    return localStorage.getItem("omc-debug") === "1";
  } catch {
    return false;
  }
})();

/** One of dsh's stats pills as the row holds it: an anchor span wrapping a popover button. The
 *  plugin's own composer button has the same shape, a span around a dialog trigger, so while no
 *  stats row is on screen (a session switched back to from a subagent, before its row draws) the
 *  cost pill was hooked in beside it, took its grey class and stayed there until a refresh. */
const STATS_PILL = ':scope > span > button[aria-haspopup="dialog"]:not([data-omc-panel-trigger])';

/** dsh 0.1.7's compact stats draw each stat as a bare `span` pill in the row, with no anchor span
 *  around it and no button; its detailed stats keep the anchor-and-button pair `STATS_PILL` finds.
 *  Its own class is what the cost pill copies there, and the plugin's own node is excluded by the
 *  slot attribute it carries. dsh 0.2.1 puts the anchor span back around that bare pill and marks
 *  the anchor `data-composer-stat`, which is the second half of the list. */
const STATS_PILL_SPAN =
  ':scope > span[class*="pill" i]:not([data-omc-cost-slot]), :scope > span[data-composer-stat] > span[class*="pill" i]';

/** One of dsh 0.2.1's stats pills. From that version there is no row element of dsh's own: each
 *  pill is registered into the composer dock's slot, so the row is whatever holds the marked
 *  anchors. Without this the Compact pills, which carry no button, went unseen and the dock around
 *  them answered as the row because the context meter in it has the anchor-and-button shape. */
const STATS_ANCHOR = ":scope > span[data-composer-stat]";

/** What `isStatsRow` reads off a candidate row: whether it is on the page, its child count, its
 *  class and text, and one match's text. A real `HTMLElement` is one; a test passes a plain object. */
export type StatsRowCandidate = Pick<Element, "isConnected" | "className" | "textContent"> & {
  readonly children: { readonly length: number };
  querySelector(selectors: string): Pick<Element, "textContent"> | null;
};

/**
 * dsh's own stats row, the div the cost line is appended to. dsh builds it in `StatsLine` as a
 * `_root` div of `<span>` groups joined by `_sep` bars, which is the handle used here: the groups
 * themselves come from the `stats.counts` message and read differently in another locale. The
 * English text stays as a last resort for a row that has one group and therefore no bar yet.
 */
export const isStatsRow = (el: StatsRowCandidate): boolean => {
  if (!el.isConnected || el.children.length < 1) {
    return false;
  }

  if (el.querySelector(STATS_ANCHOR)) {
    return true;
  }

  // dsh 0.1.6-alpha.2 draws the same pills and dropped the marker, so the row is recognised by the
  // shape instead: anchor spans holding one popover pill each. Asked for as direct children, which
  // is what keeps the footer that wraps the row from matching too. Appending into that footer is
  // how the readout ended up outside the row, as loose text behind a bar.
  if (el.querySelector(STATS_PILL)) {
    return true;
  }

  // The class comes before the text, and the text is only read for a div that has it. Both old and
  // new dsh draw the row as a `_root` module div, and `textContent` on a div that is not one builds
  // the whole subtree's text: over every div in a long conversation that alone was 20 ms a call.
  if (el.children.length < 2 || !MODULE_ROOT.test(el.className)) {
    return false;
  }

  // Three other dsh components draw an empty `_sep` span inside a row; only this one is a bar.
  if (el.querySelector(STATS_SEP)?.textContent === "|") {
    return true;
  }

  return /\d+ turns · \d+ steps/.test(el.textContent ?? "");
};

/** Cost readout in dsh's footer stats row: only when the open session is a Claude mount. */
export function CostLine({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useLocale();
  // A session opened again starts from its last known records, so the pill goes up with the page and
  // not a second later (see `lastTurns`).
  const [turns, setTurns] = useState<Array<TurnRecord>>(() => lastTurns.get(sessionId) ?? []);
  // What the poll compares against without listing `turns` as a dependency of its effect.
  const turnsRef = useRef<Array<TurnRecord>>([]);
  const visibleRef = useRef(true);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

  useEffect(() => {
    // No `activeClaudeSession` gate here. It reads the session's provider binding, which is briefly
    // undefined during a restart or a rebind; an effect that ran in that window returned before
    // installing the interval, with `[ctx, sessionId]` stable, never ran again. So the cost never
    // appeared for that tab until it was reloaded. This is the same fault the `/btw` card had (#210).
    // The route is per-session and the render below decides whether to draw, so polling unconditionally
    // costs one request per ten seconds and removes the dead window.
    let alive = true;

    /** Never rejects: a refused or failed read keeps the turns on screen. An answer is taken only
     *  while `fresh` says no newer push landed after the read went out. */
    const fetchTurns = async (fresh: () => boolean = () => true) => {
      try {
        const body = await readJson<TurnsReply | { error: string }>(
          await fetch(`${ROUTE}/turns?session=${encodeURIComponent(sessionId)}`),
        );

        if ("error" in body) {
          return;
        }

        // An empty answer is "no records to hand out right now", not "this session cost nothing":
        // the route reads an in-memory map that is empty for a moment after dsh restarts, and
        // zeroing the total took the cost off the row under the pointer. Only records replace records.
        const next = body.turns ?? [];

        if (alive && fresh() && (next.length > 0 || turnsRef.current.length === 0)) {
          setTurns(next);
        }
      } catch {
        // network error: keep previous turns
      }
    };

    // While the stream is opening for this session its snapshot carries the records.
    let cancelFirst = seed("turns", sessionId, (fresh) => void fetchTurns(fresh));

    // A new record arrives on the event stream when a turn ends; the read is the fallback, every
    // 10 s while the stream is down. The same rule as the read: only
    // records replace records, so an empty list never zeroes the row.
    const offTurns = subscribe("turns", (session, data) => {
      if (session !== sessionId || !alive) {
        return;
      }

      const next = data.turns ?? [];

      if (next.length > 0 || turnsRef.current.length === 0) {
        setTurns(next);
      }
    });

    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = () => {
      // An empty list is read again even then: after a dsh restart the stored records come back
      // without an event.
      const covered = turnsRef.current.length > 0 && streamCovers("turns", sessionId);

      if (visibleRef.current && !covered) {
        void fetchTurns();
      }

      timer = setTimeout(tick, pollEvery(false, 10_000, 10_000));
    };

    timer = setTimeout(tick, 10_000);

    const onVisibility = () => {
      visibleRef.current = document.visibilityState === "visible";

      cancelFirst();

      if (visibleRef.current) {
        cancelFirst = seedOnReturn("turns", sessionId, (fresh) => void fetchTurns(fresh));
      }
    };

    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      alive = false;
      cancelFirst();
      offTurns();

      if (timer !== undefined) {
        clearTimeout(timer);
      }

      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sessionId]);

  const [boxLine] = useHintValue("spendWarnUsd");

  const [sessionLine, setSessionLine] = useHintValue(
    `spendWarnUsd${sessionId.replaceAll("-", "")}`,
  );

  const line = numberOr(sessionLine) ?? numberOr(boxLine);
  // The footer pill is on unless the box turned it off, so an absent key still shows it. Only the
  // readout goes: the turn records behind it are collected either way, and the figure is back the
  // moment the switch returns.
  const [costOff] = useHintFlag("costOff");

  // dsh's current session blinks: a child session takes the slot for a moment, and a model
  // directory mid-rebind answers no provider at all. A blank answer used to read as "not mine" and
  // took the cost off the row under the pointer, so only another session's id gives it up.
  // Latched in state during render: React throws renders away, and a ref latched by one that never
  // reached the screen left the cost of this session on the row of another. A render-time update
  // is thrown away with its render.
  const [mineSeen, setMineSeen] = useState(false);
  const current = openSessionId(ctx);

  const mine =
    activeClaudeSession(ctx) === sessionId
      ? true
      : current && current !== sessionId
        ? false
        : mineSeen;

  if (mine !== mineSeen) {
    setMineSeen(mine);
  }

  // Money is Claude's turns only: a turn a router answered is not priced (`TurnRecord.via`).
  const total = turns.reduce((s, r) => s + priced(r), 0);
  const last = turns.at(-1);
  // A phone's stats row has room for one figure, so under 640 px the pill shows the session total
  // alone; the last turn stays in its aria-label and in the dialog's Last turn row. The full text
  // was cut to "$0.0…" at 390 px.
  const narrow = useNarrow();

  const text =
    mine && !costOff && total > 0 && last
      ? narrow
        ? fmtCost(total)
        : costText(total, priced(last))
      : "";

  // Past the line the pill turns orange and the tooltip leads with the fact; every wording says
  // API-rate, since a subscription login is not billed by this figure.
  const over = mine && total > 0 && line !== undefined && total >= line;

  const base =
    mine && total > 0 && last
      ? t(turns.length === 1 ? "main.cost.tooltipOne" : "main.cost.tooltipOther", {
          total: fmtCost(total),
          last: fmtCost(priced(last)),
          n: turns.length,
          ttft: fmtTtft(last.ttftMs),
        })
      : "";

  const title =
    over && line !== undefined ? t("main.cost.tooltipOver", { line: fmtCost(line), base }) : base;

  const [subscription, setSubscription] = useState(false);
  useEffect(() => {
    let live = true;
    const show = newestOnly<boolean>((v) => live && setSubscription(v));
    /** Ask for the plan (shared across pills) and show it while this pill is mounted. */
    const load = () => show(subscriptionStatus());
    load();
    // A login change elsewhere re-reads, so the pill follows it without a refresh.
    window.addEventListener(BOXES_EVENT, load);

    return () => {
      live = false;
      window.removeEventListener(BOXES_EVENT, load);
    };
  }, []);
  const lineText = numberOr(sessionLine) === undefined ? "" : String(sessionLine);
  const [guardDraft, setGuardDraft] = useState(lineText);
  // A line saved here, in another tab or on another device replaces the draft as it arrives.
  const [guardDraftOf, setGuardDraftOf] = useState(lineText);

  if (guardDraftOf !== lineText) {
    setGuardDraftOf(lineText);
    setGuardDraft(lineText);
  }

  const saveGuard = () => {
    const v = guardDraft.trim();

    if (v === "") {
      setSessionLine(null);

      return;
    }

    const n = Number(v);

    if (Number.isFinite(n) && n >= 0) {
      setSessionLine(n);
    } else {
      setGuardDraft(lineText);
    }
  };

  // The pill's dialog, the same seat dsh's own pills use (`useStatDialog`, ui-chat): the injected
  // anchor span is the trigger root and carries the CSS `anchor-name`, the panel is placed above it
  // by `COST_DIALOG_CSS` and closes on an outside pointer or Escape. Portaled to `document.body`
  // the way dsh's own are: dsh's composer seat carries `will-change: transform` from 0.2.2-alpha.3,
  // which makes it the containing block for a fixed descendant, and the dialog drew 770px below
  // the pill, off the bottom of the screen (owner, 2026-11-03). The window insets need the viewport.
  const [open, setOpen] = useState(false);
  const settled = useSettledOpen(open);
  // What the pill's `aria-expanded` says, once the dialog is up.
  const openRef = useRef(settled);
  const pillRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const anchorName = `--omc-cost-${useId().replaceAll(/[^\w-]/g, "")}`;
  useDismissOnOutsidePointer(pillRef, open, setOpen, panelRef);
  useEffect(() => {
    // Escape hands focus back to the pill; the move into the dialog is the effect below.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") {
        return;
      }

      setOpen(false);
      pillRef.current?.querySelector("button")?.focus({ preventScroll: true });
    };

    // Only while the dialog is open; removing what was never added is a no-op.
    if (open) {
      document.addEventListener("keydown", onKeyDown);
    }

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
  // The dialog is portaled to the end of the body, so the Tab after the pill used to land in the
  // composer and the warn field was out of keyboard reach. Focus moves into it on open.
  useEffect(() => {
    if (open) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [open]);
  // Has the dialog look again at whether its pill is on screen; the hook below calls it for a new pill.
  const seatRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    if (!open || !panelRef.current) {
      return undefined;
    }

    const seat = hideWithAnchor(panelRef.current, () => pillRef.current);
    seatRef.current = seat.look;

    return () => {
      seat.stop();
      seatRef.current = () => {};
    };
  }, [open]);
  // dsh's Back-to-bottom button steps aside while the dialog is open. A mark on the body stands in for `body:has([data-omc-cost-dialog])`: a `:has()` on the body made Chrome
  // restyle the whole page whenever dsh drew a button anywhere, several times a session switch
  // (2026-12-11).
  useLayoutEffect(() => {
    if (!settled) {
      return undefined;
    }

    // The pill's state in the same step, not with the next repaint of the pill: each of the two
    // restyles the whole conversation.
    const tell = (is: boolean) => {
      document.body.toggleAttribute("data-omc-cost-open", is);
      pillRef.current?.querySelector("button")?.setAttribute("aria-expanded", String(is));
    };

    tell(true);

    return () => tell(false);
  }, [settled]);

  // A cost that left the row takes its dialog with it.
  if (!text && open) {
    setOpen(false);
  }

  // dsh's stats row is one div of groups; a slot entry can only be its sibling and lands on its
  // own line. Append into that div instead, the way the context meter hooks its popover.
  // ponytail: the row is found by its shape, not by a slot dsh offers; swap for a slot the day
  // dsh's stats line grows one.
  const anchorRef = useRef<HTMLSpanElement>(null);
  // On a session opened again the text is known from the first draw, a frame before the hook: starting
  // as hooked keeps the plain text below off the page until `tryHook` finds no row for it.
  const [hooked, setHooked] = useState(text !== "");
  // What the injected nodes say, held in a ref: a new cost arriving mid-hover used to tear the
  // whole hook down and build it again, which is the blink the row was reported to have. The
  // nodes now stay where they are and only their text is rewritten.
  // Same reason as `mineRef`: these feed nodes injected into dsh's own row, and `tryHook` writes
  // `textRef.current` straight onto the screen. Written in a layout effect, so what lands there
  // comes from a render React committed. This effect is declared before the hook's below, so the
  // sync still sees the new text.
  const textRef = useRef(text);
  const titleRef = useRef(title);
  const overRef = useRef(false);
  const syncRef = useRef<() => void>(() => {});

  // A changed figure, tooltip, open state or warn colour repaints the injected nodes on the next
  // frame (`syncRef` queues one).
  useLayoutEffect(() => {
    textRef.current = text;
    titleRef.current = title;
    openRef.current = settled;
    overRef.current = over;
    syncRef.current();
    // The refs keep one identity for the component's life, so listing them reruns nothing.
  }, [text, title, settled, over, textRef, titleRef, openRef, overRef]);
  // A layout effect, so the frame it asks for is the one that first paints the session.
  useLayoutEffect(() => {
    let inline: HTMLSpanElement | undefined;
    let body: HTMLSpanElement | undefined;
    let trigger: HTMLButtonElement | undefined; // the pill itself, in the pill row only
    let pad = ` ${CLAUDE_MARK} `; // between the bar and the text, with the mark; nothing in a pill
    let lastRow: HTMLElement | undefined;
    let lastHost: HTMLElement | undefined; // the footer the row hangs in; it outlives the row

    // The row appears with the first settled step and is one of dsh's own divs anywhere in the
    // document; look for it until found (one conversation is on screen at a time).
    // `inline?.isConnected`, not `inline`: dsh re-renders this row on every step and React drops
    // the span we appended. Holding the detached node as proof it is hooked left the cost gone for
    // good. The row has to be hooked again each time it loses ours.
    // `localStorage.setItem("omc-debug", "1")` prints every hook, drop and repaint to the console;
    // the row lives in someone else's DOM, so this is the only way to watch what removed it.
    const debug = (message: string, detail?: Readonly<Record<string, string | undefined>>) => {
      try {
        if (COST_DEBUG) {
          reportDebug("[oh-my-claude cost]", message, detail);
        }
      } catch {
        // a browser that refuses localStorage simply has no debug output
      }
    };

    const paintOver = () => {
      const target = trigger ?? inline;

      if (target) {
        if (overRef.current) {
          target.setAttribute("data-omc-cost-over", "");
        } else {
          target.removeAttribute("data-omc-cost-over");
        }
      }
    };

    const tryHook = () => {
      if (!anchorRef.current?.isConnected) {
        return;
      }

      if (inline?.isConnected) {
        // Already in the row: rewrite what it says instead of building it again. Only what
        // changed: the observer above reports every childList mutation, and a `textContent` write
        // replaces the text node even when the string is the same, so an unconditional write here
        // called this back on every frame, 35 mutations a second under an idle pill, measured
        // 2026-09-10, for nothing.
        if (trigger) {
          const expanded = String(openRef.current);

          if (trigger.getAttribute("aria-label") !== pillName(textRef.current, titleRef.current)) {
            trigger.setAttribute("aria-label", pillName(textRef.current, titleRef.current));
            refreshTip(trigger, titleRef.current);
          }

          if (trigger.getAttribute("aria-expanded") !== expanded) {
            trigger.setAttribute("aria-expanded", expanded);
          }

          paintOver();
        } else if (inline.title !== titleRef.current) {
          inline.title = titleRef.current;
          paintOver();
        }

        const wanted = `${pad}${textRef.current}`;

        if (body && body.textContent !== wanted) {
          body.textContent = wanted;
        }

        // The cost reads last in the row, after dsh's own stats. dsh rebuilds those children
        // whenever their shape changes — switching Performance and usage between Compact and
        // Detailed is one such rebuild — and the new ones land after this node, which left the
        // cost reading first (owner, 2026-09-22). Moving it back is one append, and it only runs
        // on the frame a rebuild happened.
        const host = inline.parentElement;

        if (host && inline.nextElementSibling !== null) {
          host.append(inline);
        }

        // The same rebuild can change the class the pill borrows, so it is re-copied when dsh's
        // own pill no longer matches.
        const live = host?.querySelector(STATS_PILL) ?? host?.querySelector(STATS_PILL_SPAN);

        if (live && trigger && live.className !== trigger.className) {
          trigger.className = live.className;
          inline.className =
            live.parentElement === host ? "" : (live.parentElement?.className ?? "");
        }

        return;
      }

      if (inline) {
        debug("row dropped our span; hooking again");
      }

      // Three tries, cheapest first. The row dsh re-rendered is usually the same element with new
      // children, so the one it was last found in is tried first. When dsh replaces the element,
      // which it does on a settled step, and that is exactly when this runs, the footer it hangs
      // in is still the same node, so the second try searches that instead of the document. Only a
      // conversation that was never hooked, or a footer that went away, pays for the full walk.
      // dsh marks each pill, so ask for those first: one indexed attribute query against a
      // conversation where the `div` walk below is thousands of nodes. The row is the last marked
      // pill's parent.
      const rowIn = (root: ParentNode) => {
        const anchored = [...root.querySelectorAll<HTMLElement>("span[data-composer-stat]")].at(-1);

        if (anchored?.parentElement) {
          return anchored.parentElement;
        }

        const divs = [...root.querySelectorAll<HTMLDivElement>("div")];

        // A div holding dsh's own pills is the row itself; the containers around it can pass the
        // looser shape test, and appending into one of those is how the readout ended up beside
        // the row rather than in it. The looser test still answers for a dsh that draws no pills.
        return (
          divs.filter((div) => div.querySelector(STATS_PILL)).at(-1) ??
          divs.filter(isStatsRow).at(-1)
        );
      };

      // The anchor is rendered into the composer dock's slot, and the stats row is a child of that
      // same dock, so the dock is searched before the whole document: the document walk ran on
      // every dirty frame of a streaming turn for as long as the row was lost.
      const dock = anchorRef.current?.parentElement?.parentElement ?? undefined;

      const statsRow =
        lastRow && isStatsRow(lastRow)
          ? lastRow
          : ((lastHost?.isConnected === true ? rowIn(lastHost) : undefined) ??
            (dock ? rowIn(dock) : undefined) ??
            rowIn(document));

      lastRow = statsRow;
      lastHost = statsRow?.parentElement ?? lastHost;

      if (!statsRow) {
        debug("no stats row on screen");
        setHooked(false);

        return;
      }

      inline = document.createElement("span");
      // Named so a hook can clear what an earlier one left. `drop` only ever knew the node in
      // hand, so a readout appended into a row dsh then replaced, or into a container that read
      // as the row before the pills arrived, stayed in the page, out of sight, for the tab's life.
      inline.setAttribute(COST_SLOT, "");

      for (const stale of document.querySelectorAll(`[${COST_SLOT}]`)) {
        stale.remove();
      }

      inline.style.whiteSpace = "nowrap";
      body = document.createElement("span");
      // The pill row: an anchor span holding a pill (button or span) whose first span is the
      // label. Ours borrows the three class names from dsh's first pill, so it takes the same
      // padding, radius and colour whatever the module hash is in this build. It is a button, as
      // dsh's are: the hover rule is `button._pill:hover`, a span never lights up, and a phone has
      // no hover at all. The tap opens the dialog, which is where the detail lives.
      // 0.1.5 marks the row and its first pill is the first grandchild; 0.1.6-alpha.2 drops the
      // marker but draws the same anchor-and-pill pair, so an unmarked row is asked for the pill
      // by shape. Copying its classes is also what gives the readout dsh's own phone behaviour:
      // the label carries `overflow:hidden;text-overflow:ellipsis` under a button capped at the
      // row's width, so it shortens as the row narrows and ends as the icon alone.
      const proto = statsRow.querySelector(STATS_PILL);
      // 0.1.7's pill is the span itself, so there is no anchor class to copy and the pill class
      // goes on the trigger. Reading `firstElementChild.firstElementChild` as the prototype, which
      // is what ran before, picked up that pill's icon instead and dressed the cost readout in an
      // `svg` class: a bordered box with the mark above the figure (owner, 2026-09-22).
      const protoSpan = proto === null ? statsRow.querySelector(STATS_PILL_SPAN) : null;

      if (proto?.parentElement || protoSpan) {
        pad = "";
        // A bare 0.1.7 pill sits in the row itself and has no anchor to copy; 0.2.1's has one.
        const anchor = (proto ?? protoSpan)?.parentElement;
        inline.className = anchor && anchor !== statsRow ? anchor.className : "";
        trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = (proto ?? protoSpan)?.className ?? "";
        trigger.setAttribute("data-omc-cost-pill", "");
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-expanded", String(openRef.current));
        trigger.setAttribute("aria-label", pillName(textRef.current, titleRef.current));
        paintOver();
        trigger.addEventListener("click", () => setOpen((was) => !was));
        // dsh's own stat pills get no hover bubble in 0.2.2, so the cost figure's breakdown would
        // be reachable only through the dialog; the plugin's bubble reads the pill's label on
        // each hover, so it tracks the figure and the language without re-attaching.
        attachTip(trigger, () => titleRef.current, { delayMs: 200 });
        body.className = (proto ?? protoSpan)?.querySelector("span")?.className ?? "";
        body.textContent = textRef.current;
        // dsh's pills lead with a 14px icon in the pill's own text colour; ours is Claude's spark.
        trigger.append(sparkNode(14, "currentColor"), body);
        inline.append(trigger);
        inline.style.setProperty("anchor-name", anchorName);
        pillRef.current = inline;
      } else {
        pad = ` ${CLAUDE_MARK} `;
        inline.title = titleRef.current;
        paintOver();
        const sep = document.createElement("span");
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "|";
        body.textContent = `${pad}${textRef.current}`;
        inline.append(" ", sep, body);
      }

      statsRow.append(inline);
      seatRef.current();
      debug("hooked the stats row", { text: textRef.current });
      setHooked(true);
    };

    const drop = () => {
      // Nothing was ever put on screen: the first turn of a session runs this on every frame with
      // no cost to show yet. `lastRow` is what says a hook once succeeded, so a span dsh has since
      // dropped still clears the hooked flag.
      if (inline === undefined && lastRow === undefined) {
        return;
      }

      if (trigger) {
        hideTipFor(trigger);
      }

      inline?.remove();
      inline = undefined;
      body = undefined;
      trigger = undefined;
      pillRef.current = null;
      seatRef.current();
      lastRow = undefined; // a fresh hook looks the row up again rather than trusting an old pane
      setHooked(false);
    };

    // One pass per frame however many mutations dsh made: the observer watches the whole body, and
    // a streaming turn changes it many times a frame.
    let queued = false;
    // Whether the speed figure needs going over: dsh rewrote near it, or the fallback tick came.
    // Every keystroke mutates the page, and a whole-page lookup for the figure on each one cost
    // about 3 ms a key at phone speed (2026-12-04).
    let speedDirty = true;

    const sync = () => {
      queued = false;

      // dsh rewrites its own reading whenever its figure changes, so ours goes over it each time.
      if (speedDirty) {
        speedDirty = false;
        paintSpeed(tokensPerSecond(turnsRef.current));
      }

      if (!textRef.current) {
        if (inline) {
          debug("no cost to show; dropping the row");
        }

        drop();

        return;
      }

      tryHook();
    };

    syncRef.current = () => {
      if (!queued) {
        queued = true;
        requestAnimationFrame(sync);
      }
    };

    // The one shared body observer, not a second one of its own: every observer on `document.body`
    // is handed its own copy of each mutation record, and a streaming turn makes hundreds a second.
    // The shared one already coalesces to one pass per frame, which is what `sync` wanted.
    const off = onBodyMutation((records) => {
      speedDirty ||= touchesSpeed(records);
      syncRef.current();
    });

    // On the frame and not now: dsh is still measuring the page it just drew, and a node added in
    // between makes the browser lay the whole conversation out once more for it.
    syncRef.current();

    // Fallback for a change no mutation reports at all (a row moved by CSS, a bubble reused), and
    // for a new speed while dsh's figure stays put.
    const stopBeat = visibleInterval(() => {
      speedDirty = true;
      sync();
    }, 1000);

    return () => {
      stopBeat();
      off();
      syncRef.current = () => {};

      drop();
    };
  }, [anchorName, textRef, titleRef, openRef, overRef]);

  if (!text) {
    return <span ref={anchorRef} hidden />;
  }

  return (
    <>
      <span ref={anchorRef} style={hooked ? { display: "none" } : undefined}>
        {(() => {
          const overAttr: Record<string, string> = {};

          if (over) {
            overAttr["data-omc-cost-over"] = "";
          }

          return (
            <span
              title={title}
              style={{
                display: "inline",
                fontSize: 14,
                color: over ? ACCENT : T.faint,
                whiteSpace: "nowrap",
              }}
              {...overAttr}
            >
              <span aria-hidden="true">|</span> {CLAUDE_MARK} {text}
            </span>
          );
        })()}
      </span>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a non-modal popover; <dialog> hides unless open and brings its own box
            role="dialog"
            aria-label={t("main.cost.dialogLabel")}
            tabIndex={-1}
            data-omc-cost-dialog=""
            style={{ positionAnchor: anchorName }}
          >
            <div data-omc-cost-title="">
              <span data-omc-cost-title-label="">
                <Spark size={14} />
                {t("main.cost.dialogLabel")}
              </span>
              <span data-omc-cost-title-value="">{fmtCost(total)}</span>
            </div>
            <div data-omc-cost-rule="" aria-hidden="true" />
            <dl data-omc-cost-details="">
              {costDetails(turns).map(([label, value]) => (
                <Fragment key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </Fragment>
              ))}
            </dl>
            <div data-omc-cost-guard="">
              <label>
                {t("main.cost.warnAt")}
                <input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="decimal"
                  aria-label={t("main.cost.warnAria")}
                  data-omc-cost-guard-input=""
                  value={guardDraft}
                  placeholder={
                    numberOr(boxLine) === undefined
                      ? t("main.cost.offPlaceholder")
                      : String(boxLine)
                  }
                  onChange={(e) => setGuardDraft(e.target.value)}
                  onBlur={saveGuard}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      saveGuard();
                    }
                  }}
                />
              </label>
              {numberOr(sessionLine) !== undefined && (
                <button
                  type="button"
                  data-omc-cost-guard-clear=""
                  onClick={() => setSessionLine(null)}
                >
                  {t("main.cost.clear")}
                </button>
              )}
              {subscription && <p data-omc-cost-note="">{t("main.cost.subscriptionNote")}</p>}
            </div>
          </div>,
          bodyLayer(),
        )}
    </>
  );
}
