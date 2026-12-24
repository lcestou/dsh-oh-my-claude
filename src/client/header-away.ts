// Whether the running turn's own line is off screen, which is when the dock strip above the composer
// shows it instead. Read when something can have moved it, never on a timer or a frame loop.
import { onBodyMutation } from "./dom.js";

/** The nearest ancestor that scrolls vertically, which clips `el` on top of the viewport; null when
 *  none does and the viewport is the only clip. */
const scrollerOf = (el: HTMLElement): HTMLElement | null => {
  // dsh marks the conversation's scrollport; finding it by that mark reads no style. The walk below
  // reads each ancestor's computed overflow, which forces a style recalc when the header is looked
  // up right after a session switch.
  const port = el.closest<HTMLElement>("[data-conversation-scroll]");

  if (port !== null) {
    return port;
  }

  for (let up = el.parentElement; up !== null; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) {
      return up;
    }
  }

  return null;
};

/** Whether any of `el` shows inside both the viewport and its scroller. A zero-height box (folded,
 *  `display: none`) counts as off screen, as it did for the IntersectionObserver this replaced. */
const onScreen = (el: HTMLElement, box: HTMLElement | null): boolean => {
  const r = el.getBoundingClientRect();

  if (r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight) {
    return false;
  }

  if (box === null) {
    return true;
  }

  const c = box.getBoundingClientRect();

  return r.bottom > c.top && r.top < c.bottom;
};

/** How long a starting turn waits for dsh to draw its header before the dock line takes its place. */
const DOCK_HEADER_GRACE_MS = 1000;

/** The check of the watch that is on, for the once-a-second beat; undefined while none is. */
let current: (() => void) | undefined;

/** Looks again now. The page's once-a-second beat calls it, so a move no trigger saw is put right
 *  within a second. Does nothing while no turn is watched. */
export const checkHeaderAway = (): void => current?.();

/**
 * Calls `tell` each time the running turn's line leaves or enters the screen, until the returned
 * function is called. It starts as on screen, and `tell` runs before the browser paints the frame the
 * line moved in, so the caller can show or hide in that same frame.
 *
 * A read on every animation frame did this until 2026-12-24. The read itself is cheap, but asking for
 * the next frame made Chrome draw the page 60 times a second for as long as Claude worked. An
 * IntersectionObserver is no substitute: it reports a frame after the paint that moved the line, so
 * both lines showed at once for a frame or two (owner, 2026-09-25). A scroll event and a
 * ResizeObserver both run inside the frame, before its paint.
 */
export const watchHeaderAway = (tell: (away: boolean) => void): (() => void) => {
  const startedAt = Date.now();
  let header: HTMLElement | null = null;
  let box: HTMLElement | null = null;
  let away = false;

  const check = () => {
    // The header's own verb line: the plugin wires it only on the running turn's newest header,
    // never on a completed turn (those are marked done) and never on dsh's 1px hidden announcer.
    // So this is the running turn's header when dsh drew it. Watching the process button instead
    // pointed at a completed turn on a long run, whose header sits below the running one, and
    // hid the dock at the wrong scroll position (owner, 2026-09-23). Looked up again once dsh's
    // virtual list drops the node; on a long turn dsh draws no running header until "Load
    // earlier", so none is found and the dock is the only place the verb shows.
    // On dsh 0.2 the header is the running row under the turn's content, so the dock shows only
    // once that row is scrolled out of view.
    if (header === null || !header.isConnected) {
      header = document.querySelector<HTMLElement>(
        "button[data-turn-process] [data-omc-turn-line], [data-chat-running] [data-omc-turn-line]",
      );
      box = header === null ? null : scrollerOf(header);
      sizes.disconnect();

      // The line's own size covers a fold; the column's covers all that grows or shrinks above it.
      for (const el of [header, box, header?.closest("[data-chat-flow]")]) {
        if (el) {
          sizes.observe(el);
        }
      }
    }

    // Right after a send dsh has not drawn the new turn's header yet, and reading that as "never
    // drawn" flashed the line before the header turned up on screen (owner, 2026-09-24). Only a
    // header still missing after the grace counts as not drawn.
    const next =
      header === null ? Date.now() - startedAt >= DOCK_HEADER_GRACE_MS : !onScreen(header, box);

    if (next !== away) {
      away = next;
      tell(next);
    }
  };

  const sizes = new ResizeObserver(check);
  // Capture: a scroll event does not bubble, and the column is not on the page yet at a turn's start.
  const scroll = { capture: true, passive: true };
  window.addEventListener("scroll", check, scroll);
  window.addEventListener("resize", check);
  document.addEventListener("visibilitychange", check);
  const offMutation = onBodyMutation(check);
  const grace = setTimeout(check, DOCK_HEADER_GRACE_MS);
  current = check;
  check();

  return () => {
    window.removeEventListener("scroll", check, scroll);
    window.removeEventListener("resize", check);
    document.removeEventListener("visibilitychange", check);
    offMutation();
    clearTimeout(grace);
    sizes.disconnect();

    if (current === check) {
      current = undefined;
    }
  };
};
