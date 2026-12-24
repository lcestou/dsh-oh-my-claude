// Helpers the panel tab files share: the motion and fit hooks, the hints store, the fold styles and its
// button, and the session, workspace, and path labels. This file imports no tab file.
import { useEffect, useLayoutEffect, useState } from "react";
import type { CSSProperties } from "react";
import { btn, sectionHead, nested, ROUTE, PANEL_INSET } from "../shared.js";
import { askHints } from "../hints.js";
import { t, useLocale } from "../i18n.js";
import { prefersReducedMotion } from "../reduced-motion.js";

/**
 * How long the panel fades and the Add form collapses. Short enough to stay out of the way of a
 * second click, and zero for a reader who asked the platform for no motion.
 */
export const easeMs = () => (prefersReducedMotion() ? 0 : 140);

/** Space the panel keeps from the edge of whatever clips it, the gap dsh's own menus leave. */
const FIT_MARGIN = 8;

/**
 * The panel's max height: `cap`, or the room between its bottom and the top of the nearest
 * ancestor that clips it, whichever is less. dsh's `useAnchoredMaxHeight` measures to the top of
 * the window instead, and dsh's conversation scroller starts 40 px down, under its top strip. On a
 * blank session in a short window the composer sits mid-screen, so the panel reached the window's
 * top and its first 36 px, the Restore search among them, were cut off. `over` is the card the panel
 * is drawn over: the panel itself hangs in the body layer, where nothing clips it. Remeasured on
 * open, on resize and on any scroll.
 */
export function useFitAbove(
  ref: { current: HTMLElement | null },
  cap: number,
  open: boolean,
  over: HTMLElement | null,
): number {
  const [maxHeight, setMaxHeight] = useState(cap);
  useLayoutEffect(() => {
    // The panel mounts as it opens, so the element is there to measure only while `open`.
    const el = open ? ref.current : null;

    return el === null ? undefined : watchFit(el, over ?? el.parentElement, cap, setMaxHeight);
  }, [ref, cap, open, over]);

  return maxHeight;
}

/** useFitAbove's measuring for one mounted panel: fits now, again on resize, on any scroll and
 *  when the card under it changes size (one fit per frame), and returns the cleanup that stops listening. */
function watchFit(
  el: HTMLElement,
  over: HTMLElement | null,
  cap: number,
  setMaxHeight: (height: number) => void,
): () => void {
  const fit = () => {
    // Off the screen for an approval: nothing to measure until it is back.
    if (over?.getClientRects().length === 0) {
      return;
    }

    let top = 0;

    for (let a = over; a; a = a.parentElement) {
      const c = getComputedStyle(a);

      if (c.overflowX !== "visible" || c.overflowY !== "visible") {
        top = Math.max(top, a.getBoundingClientRect().top);
      }
    }

    // A phone's soft keyboard shrinks only the visual viewport and scrolls it down; without this
    // the top of a 640 px panel sat above the visible band while the keyboard was up. Zero on a
    // desktop that is not pinch-zoomed, so the desktop fit is unchanged.
    top = Math.max(top, window.visualViewport?.offsetTop ?? 0);
    // max-height sizes the content box, so the panel's own padding and border come off too.
    const own = getComputedStyle(el);

    const frame =
      Number.parseFloat(own.paddingTop) +
      Number.parseFloat(own.paddingBottom) +
      Number.parseFloat(own.borderTopWidth) +
      Number.parseFloat(own.borderBottomWidth);

    const room = el.getBoundingClientRect().bottom - top - FIT_MARGIN - frame;
    setMaxHeight(Math.min(cap, Math.max(0, room)));
  };

  // The scroll listener is on the capture phase of the window, so it fires for every scroll of
  // every scroller, including the conversation following a streaming turn; each fit reads
  // layout up the whole ancestor chain. One fit per frame is all a screen can show.
  let queued = 0;

  const fitSoon = () => {
    if (queued !== 0) {
      return;
    }

    queued = requestAnimationFrame(() => {
      queued = 0;
      fit();
    });
  };

  fit();
  const size = new ResizeObserver(fitSoon);

  if (over) {
    size.observe(over);
  }

  window.addEventListener("resize", fitSoon);
  window.addEventListener("scroll", fitSoon, true);
  window.visualViewport?.addEventListener("resize", fitSoon);
  window.visualViewport?.addEventListener("scroll", fitSoon);

  return () => {
    if (queued !== 0) {
      cancelAnimationFrame(queued);
    }

    size.disconnect();
    window.removeEventListener("resize", fitSoon);
    window.removeEventListener("scroll", fitSoon, true);
    window.visualViewport?.removeEventListener("resize", fitSoon);
    window.visualViewport?.removeEventListener("scroll", fitSoon);
  };
}

/**
 * Ease the panel between heights instead of snapping. Its height is whatever the open tab's body
 * needs (capped by the viewport), so it changes on a tab switch and again when a body's data lands;
 * CSS cannot transition a height it never sets. A ResizeObserver reports each settled height and a
 * one-shot animation runs from the previous one to it, tabs at the bottom staying put while the
 * body above them grows or shrinks. Frames of a running animation are resizes too and are skipped.
 */
export function useHeightEase(ref: { current: HTMLElement | null }, active: boolean) {
  useEffect(() => {
    const el = ref.current;

    return active && el ? easeHeights(el) : undefined;
  }, [ref, active]);
}

/** useHeightEase's watch on one element: animates each settled height change from the last one,
 *  and returns the cleanup that stops watching and cancels a running animation. */
function easeHeights(el: HTMLElement): () => void {
  let last = el.getBoundingClientRect().height;
  let anim: Animation | undefined;

  const ro = new ResizeObserver(() => {
    if (anim?.playState === "running") {
      return;
    }

    const next = el.getBoundingClientRect().height;

    if (Math.abs(next - last) < 1) {
      return;
    }

    const from = last;
    last = next;

    if (easeMs() === 0) {
      return;
    }

    anim = el.animate([{ height: `${from}px` }, { height: `${next}px` }], {
      duration: easeMs() * 1.5,
      easing: "ease",
    });
  });

  ro.observe(el);

  return () => {
    ro.disconnect();
    anim?.cancel();
  };
}

/** A session's display name. The server answers an empty string, not undefined, for a transcript
 *  it could not title, so this tests for emptiness rather than absence; the fallback is the first
 *  eight characters of the id, enough to tell sessions apart on one screen. */
export const sessionLabel = (s: { title?: string; id: string }): string =>
  s.title?.trim() ? s.title : t("panel.session.untitled", { id: s.id.slice(0, 8) });

/** The last path segment, which is the name a workspace shows in the sidebar; a Windows path
 *  splits on its backslashes. */
export const workspaceName = (cwd: string): string =>
  cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;

/**
 * One-time hints, kept on the box under the plugin's state (`GET`/`POST /hints`) so a hint shown
 * once stays shown across browsers, plugin updates and dsh updates. Read once per page; a failed
 * read answers nothing, so no hint fires on a box that cannot remember it fired.
 */
let hintsCache: Promise<Record<string, boolean | number> | null> | undefined;

/** Returns the cached `GET /hints` answer, fetched once and kept; resolves null on a failed
 *  read, so a box that cannot remember is treated as no hints rather than an error. */
export const readHints = (): Promise<Record<string, boolean | number> | null> =>
  (hintsCache ??= askHints().catch(() => null));

/** Record a numbered hint (a dismissal that names what it dismissed) the way `markHint` records a
 *  flag: the box remembers it, and this tab's cache sees it without a refetch. */
export const markHintValue = (key: string, value: number): void => {
  hintsCache = (hintsCache ?? Promise.resolve(null)).then((h) => ({ ...h, [key]: value }));
  void fetch(`${ROUTE}/hints`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [key]: value }),
  }).catch(() => {});
};

/** Mark a hint seen: POST it to the box, and add it to this tab's cached hints so the next read here
 *  sees it without a refetch. It is added, not swapped in: replacing the cache with the one key
 *  used to drop every other hint the tab had read, so a second mark brought the first one back. A
 *  failed POST is ignored. */
export const markHint = (key: string): void => {
  hintsCache = (hintsCache ?? Promise.resolve(null)).then((h) => ({ ...h, [key]: true }));
  void fetch(`${ROUTE}/hints`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [key]: true }),
  }).catch(() => {});
};

/** A path as the row shows it: relative to the workspace, or under `~`, whichever applies. A
 *  Windows path under the workspace is cut the same way and keeps its own separators. */
export const shortPath = (path: string, cwd: string): string =>
  path.startsWith(`${cwd}/`) || path.startsWith(`${cwd}\\`)
    ? `./${path.slice(cwd.length + 1)}`
    : path.replace(/^\/home\/[^/]+\//, "~/");

/**
 * Spread on the line that says why an action was refused. Such a line sits at the end of a form or
 * the top of a long tab, past the edge of the panel's scroller; this scrolls it into view as it
 * appears and has a screen reader say it. Not for a list's own load error, which a poll can raise
 * while the person reads something else.
 */
export const refusal = {
  role: "alert",
  ref: (el: HTMLElement | null) => {
    if (el) {
      // Clear of the scroller's edge, not flush against the tab strip's rule.
      el.style.scrollMarginBlock = `${PANEL_INSET}px`;
      el.scrollIntoView({ block: "nearest" });
    }
  },
} as const;

/** The body of an open fold: in behind the Settings rule, the line set under the marker. */
export const FOLD_BODY: CSSProperties = { ...nested, marginLeft: 3 };

/** A fold's own title: the section label, kept a list item so the browser still draws its marker. */
export const FOLD_HEAD: CSSProperties = { ...sectionHead, display: "list-item", cursor: "pointer" };

/**
 * The fold both readout lists share: eight rows, a button past that, and back to eight. Returns how
 * many to show, whether that is all of them, and the button to draw when there is more than a fold.
 */
export function useFold(total: number) {
  useLocale();
  const [shown, setShown] = useState(8);
  const allShown = shown >= total;

  const button =
    total > 8 ? (
      <button
        type="button"
        style={{ ...btn, fontSize: 12, margin: "2px 0" }}
        onClick={() => setShown(allShown ? 8 : total)}
      >
        {allShown ? t("panel.fold.showFewer") : t("panel.fold.showAll", { total })}
      </button>
    ) : null;

  return { shown, allShown, button };
}
