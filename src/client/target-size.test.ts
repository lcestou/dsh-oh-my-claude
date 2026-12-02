// Offline self-check: bun src/client/target-size.test.ts. The switch and the box colour swatch
// take a tap over at least 24 by 24 px (WCAG 2.5.8) while drawing at their old size.
import assert from "node:assert/strict";
import { SWATCH } from "./box-colour-swatch.js";
import { SWITCH_FOCUS_CSS, SWITCH_HIT } from "./switch.js";
import { SMALL_BTN } from "./panel/skills.js";

// The switch pill is 20 px tall; its hit layer reaches 2 px past each edge.
assert.equal(SWITCH_HIT.position, "absolute");

assert.equal(SWITCH_HIT.inset, "-2px 0");

// The swatch input is 24 px with 4 px of transparent padding, so the drawn square stays 16 px,
// and its negative margin keeps the row's layout as it was.
{
  assert.equal(SWATCH.width, 24);

  assert.equal(SWATCH.height, 24);

  assert.equal(SWATCH.padding, 4);

  assert.equal(SWATCH.margin, -4);
}

// The switch's keyboard ring is dsh's own focus token, keyed on its hook.
assert.ok(SWITCH_FOCUS_CSS.startsWith("[data-omc-switch]:focus-visible{"));

assert.ok(SWITCH_FOCUS_CSS.includes("var(--dsw-focus-ring-color"));

// The panel's small row buttons (skill and plugin on/off, Remove) are at least 24 px tall.
assert.ok(Number(SMALL_BTN.minHeight) >= 24);

console.log("target-size: ok");
