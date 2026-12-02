// Field focus in the plugin's Settings must beat the inline border every field sets, or keyboard
// focus is invisible (WCAG 2.4.7): the UI review on 2026-12-02 found no field showing it.
import { strict as assert } from "node:assert";
import { T, controlStatesCss } from "./shared.js";

const css = controlStatesCss("[data-omc-settings]");

assert.match(css, /input[^{]*:focus-visible[^{]*\{border-color:[^;}]*!important/);

// Faint text reaches 4.5:1 on white: dsh's tertiary (3.7:1) is mixed toward the primary label.
assert.ok(T.faint.startsWith("color-mix(in srgb, var(--dsw-alias-label-tertiary"));

assert.ok(T.faint.includes(" 85%, var(--dsw-alias-label-primary"));

console.log("control-states ok");
