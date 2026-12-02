// Field focus in the plugin's Settings must beat the inline border every field sets, or keyboard
// focus is invisible (WCAG 2.4.7): the UI review on 2026-12-02 found no field showing it.
import { strict as assert } from "node:assert";
import { controlStatesCss } from "./shared.js";

const css = controlStatesCss("[data-omc-settings]");

assert.match(css, /input[^{]*:focus-visible[^{]*\{border-color:[^;}]*!important/);

console.log("control-states ok");
