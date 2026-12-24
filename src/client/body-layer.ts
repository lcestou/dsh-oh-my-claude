// The seat for cards this plugin draws over dsh's page: one element at the end of `<body>`.
//
// dsh's sheets hold `:has()` inside `:nth-child(… of …)`, and that makes Chrome restyle the whole
// conversation for every element added to or taken from the composer (4,000 elements, a quarter of
// a second on a phone, measured 2026-12-24). An element added here restyles itself only.

import { useEffect, useState } from "react";

const LAYER_ID = "dsh-oh-my-claude-layer";

/** Over the composer and dsh's header (at most 30), under its phone drawer (70, 71), its menus (100),
 *  dialogs (1000) and toasts (1100). One seat for every card, whatever a card's own z-index. */
const LAYER_STYLE = "position:relative;z-index:60";

/** The layer, made on first use and then kept: cards come and go inside it, since taking a child of
 *  `<body>` that has a neighbour after it restyles the whole page too. */
export const bodyLayer = (): HTMLElement => {
  const had = document.getElementById(LAYER_ID);

  if (had) {
    return had;
  }

  const layer = document.createElement("div");
  layer.id = LAYER_ID;
  layer.style.cssText = LAYER_STYLE;
  document.body.append(layer);

  return layer;
};

/** Past the panel's 140 ms fade, so the card is on screen first. */
const SETTLE_MS = 200;

/** Hands `set` the new `open` when it is time: late for an opened card, after one paint for a closed
 *  one. Returns the cancel, so of several quick changes only the last arrives. */
export const settle = (open: boolean, set: (open: boolean) => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  if (open) {
    timer = setTimeout(() => set(true), SETTLE_MS);
  } else {
    // A timer asked for in a frame runs after that frame is painted.
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => set(false), 0);
    });
  }

  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
};

/**
 * `open`, a moment late: for the marks a card leaves outside the layer, its trigger's `aria-expanded`
 * and the mark on `<body>`. Each of those restyles the whole conversation too, and set along with the
 * card they held it back by a quarter of a second on a phone. A close waits for one paint only: focus
 * is back on the trigger by then, and a screen reader would read it out as still expanded.
 */
export const useSettledOpen = (open: boolean): boolean => {
  const [settled, setSettled] = useState(open);
  useEffect(() => settle(open, setSettled), [open]);

  return settled;
};

/** Has the next Tab start where `anchor` stood, as if the focused control had been there. Without it
 *  the Tab after a hidden card goes on from the layer, off the end of the page, and past the approval
 *  that hid it. Focus itself ends on the page, where the browser puts it for any hidden control. */
const tabFrom = (anchor: HTMLElement | null) => {
  let place = anchor;

  while (place && place.getClientRects().length === 0) {
    place = place.parentElement;
  }

  if (!place) {
    return;
  }

  const had = place.getAttribute("tabindex");
  place.setAttribute("tabindex", "-1");
  place.focus({ preventScroll: true });
  place.blur();

  if (had === null) {
    place.removeAttribute("tabindex");
  } else {
    place.setAttribute("tabindex", had);
  }
};

/**
 * Hides `card` while the element it is anchored to has no box: an approval or a question takes the
 * composer off the screen without removing it, and a card with nothing to hang on lands past the
 * window's edge, open and still holding keyboard focus. Hidden, it takes no focus and is not read out,
 * and what was typed in it stays. `position-visibility` only stops the paint. The card also goes inert
 * with its anchor: dsh switches the conversation off under its open drawer, and the layer is not in it.
 * `anchorNow` is asked
 * each time, as dsh may put another element in its place; call `look` when it has. `stop` ends it.
 */
export const hideWithAnchor = (
  card: HTMLElement,
  anchorNow: () => HTMLElement | null,
): { look: () => void; stop: () => void } => {
  let watched: HTMLElement | null = null;
  const size = new ResizeObserver(() => look());

  const look = () => {
    const anchor = anchorNow();

    if (anchor !== watched) {
      size.disconnect();
      watched = anchor;

      if (anchor) {
        size.observe(anchor);
      }
    }

    const gone = !anchor || anchor.getClientRects().length === 0;

    if (gone && card.contains(document.activeElement)) {
      tabFrom(anchor);
    }

    card.style.visibility = gone ? "hidden" : "";
    const off = Boolean(anchor?.closest("[inert]"));

    // Only a change is written: the observer below hears this write too, and would never stop.
    if (card.inert !== off) {
      card.inert = off;
    }
  };

  const switched = new MutationObserver(look);
  switched.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["inert"] });

  look();

  return {
    look,
    stop: () => {
      size.disconnect();
      switched.disconnect();
    },
  };
};
