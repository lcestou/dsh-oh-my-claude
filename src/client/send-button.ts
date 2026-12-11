import { ACCENT, SHIMMER } from "./shared.js";
import { gated } from "./theme.js";
import { isStyleElement } from "./dom-guards.js";

const STYLE_ID = "dsh-oh-my-claude-send";

/** The mark the old once-a-second scan left on a button it painted inline. */
const OLD_MARK = "data-omc-send";

/**
 * Paint the composer's send/stop button in the accent while the open session is Claude and the
 * "send" theme group is on, from a stylesheet keyed off the body flag. dsh fills the button from
 * `--dsw-alias-button-info-*`; setting those two variables on it recolours the resting and hover
 * states together. A once-a-second scan used to set them inline per element, and dsh swaps the
 * button when a turn starts, so the stop button showed in dsh's blue for up to a second before the
 * next pass caught it (owner, 2026-11-17). A rule matches the new element on its first frame. The
 * composer's button is the `_primary` one inside dsh's `[data-composer-card]`; a settings view has
 * a `_primary` button too, outside it. `_primary` is a CSS-module suffix, the way the scan matched
 * it: this is dsh's own button, so a `data-omc-*` hook of ours could only be set a tick after it
 * mounts, which is the lag this rule removes. The card used to be found as the `_card` that `:has()`
 * a contenteditable, and that made Chrome track every `_card` on the page for it (2026-12-11). The Playwright theme checks find it by ancestry. Rewritten on every call, so a hot reload
 * replaces the rule, and inline paint left by an older bundle is cleared once.
 */
export function ensureSendButtonStyle(): void {
  const existing = document.getElementById(STYLE_ID);
  const el = isStyleElement(existing) ? existing : document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = `${gated("send", '[data-composer-card] button[class*="_primary"]')} { --dsw-alias-button-info-fill: ${ACCENT}; --dsw-alias-button-info-hover: ${SHIMMER}; }`;

  if (el !== existing) {
    document.head.append(el);
  }

  for (const old of document.querySelectorAll<HTMLElement>(`[${OLD_MARK}]`)) {
    old.style.removeProperty("--dsw-alias-button-info-fill");
    old.style.removeProperty("--dsw-alias-button-info-hover");
    old.removeAttribute(OLD_MARK);
  }
}
