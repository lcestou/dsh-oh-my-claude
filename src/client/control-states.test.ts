// Field focus in the plugin's Settings must beat the inline border every field sets, or keyboard
// focus is invisible (WCAG 2.4.7): the UI review on 2026-12-02 found no field showing it.
import { strict as assert } from "node:assert";
import { T, controlStatesCss } from "./shared.js";

const css = controlStatesCss("[data-omc-settings]");

assert.match(css, /input[^{]*:focus-visible[^{]*\{border-color:[^;}]*!important/);

// Faint text reaches 4.5:1 on white: dsh's tertiary (3.7:1) is mixed toward the primary label.
assert.ok(T.faint.startsWith("color-mix(in srgb, var(--dsw-alias-label-tertiary"));

assert.ok(T.faint.includes(" 85%, var(--dsw-alias-label-primary"));

type Rgb = readonly [number, number, number];

/** The relative luminance of an sRGB colour, as WCAG defines it. */
const luminance = (rgb: Rgb): number => {
  const [r = 0, g = 0, b = 0] = rgb
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The WCAG contrast ratio of two colours, whichever is the lighter. */
const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)];

  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** What a token draws for dsh's own `state` colour: that colour, mixed toward `label` by the share
 *  the token's first `color-mix` names, or as it is when the token has none. */
const drawn = (token: string, state: Rgb, label: number): Rgb => {
  const share = Number(/(\d+)%/.exec(token)?.[1] ?? 100) / 100;
  const mix = (v: number) => v * share + label * (1 - share);

  return [mix(state[0]), mix(state[1]), mix(state[2])];
};

// dsh's state colours and the surfaces their words sit on, read off dsh 0.2.3's page.
const LIGHT_CARD: Rgb = [245, 245, 246];
const DARK_CARD: Rgb = [44, 44, 46];

for (const [name, token, state] of [
  ["ok", T.ok, [34, 197, 94]],
  ["warn", T.warn, [245, 158, 11]],
  ["err", T.err, [236, 19, 19]],
] as const) {
  const ratio = contrast(drawn(token, state, 20), LIGHT_CARD);
  assert.ok(ratio >= 4.5, `${name} words in light mode read ${ratio.toFixed(2)}:1`);
}

const dark = contrast(drawn(T.err, [242, 90, 90], 250), DARK_CARD);

assert.ok(dark >= 4.5, `err words in dark mode read ${dark.toFixed(2)}:1`);

console.log("control-states ok");
