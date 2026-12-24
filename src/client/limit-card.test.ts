// The plan-limit card is a live status whose reset time is rewritten every minute. A screen reader
// said the whole line again each time; only the limit itself is worth interrupting for.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LimitCard } from "./cards.js";

/** The card's text a screen reader is told about when the reset is `minutes` away. */
const spoken = (minutes: number): string =>
  renderToStaticMarkup(
    createElement(LimitCard, {
      label: "5-hour",
      usedPercent: 93,
      resetsAt: Date.now() + minutes * 60_000,
      onDismiss: () => {},
    }),
  )
    .replaceAll(/<span aria-live="off".*?<\/span>/g, "")
    .replaceAll(/<[^>]*>/g, "");

assert.match(spoken(90), /93%/);

assert.equal(spoken(90), spoken(89), "a minute passing is not news");

console.log("limit card ok");
