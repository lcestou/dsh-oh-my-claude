// The seat for cards this plugin draws over dsh's page: one element at the end of `<body>`.
//
// dsh's sheets hold `:has()` inside `:nth-child(… of …)`, and that makes Chrome restyle the whole
// conversation for every element added to or taken from the composer (4,000 elements, a quarter of
// a second on a phone, measured 2026-12-24). An element added here restyles itself only.

import { useEffect, useState } from "react";

const LAYER_ID = "dsh-oh-my-claude-layer";

/** The layer, made on first use and then kept: cards come and go inside it, since taking a child of
 *  `<body>` that has a neighbour after it restyles the whole page too. */
export const bodyLayer = (): HTMLElement => {
  const had = document.getElementById(LAYER_ID);

  if (had) {
    return had;
  }

  const layer = document.createElement("div");
  layer.id = LAYER_ID;
  document.body.append(layer);

  return layer;
};

/** Past the panel's 140 ms fade, so the card is on screen first. */
const SETTLE_MS = 200;

/**
 * `open`, a moment late: for the marks a card leaves outside the layer, its trigger's `aria-expanded`
 * and the mark on `<body>`. Each of those restyles the whole conversation too, and set along with the
 * card they held it back by a quarter of a second on a phone. A close waits for one paint only: focus
 * is back on the trigger by then, and a screen reader would read it out as still expanded.
 */
export const useSettledOpen = (open: boolean): boolean => {
  const [settled, setSettled] = useState(open);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;

    if (open) {
      timer = setTimeout(() => setSettled(true), SETTLE_MS);
    } else {
      // A timer asked for in a frame runs after that frame is painted.
      frame = requestAnimationFrame(() => {
        timer = setTimeout(() => setSettled(false), 0);
      });
    }

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [open]);

  return settled;
};
