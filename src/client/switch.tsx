// The plugin's toggle, shared by the Settings rows and anything nested under them.
import type { CSSProperties } from "react";
import { useReducedMotion } from "./reduced-motion.js";

/** A transparent layer two pixels past the pill's top and bottom: the pill stays 36 by 20 as dsh
 *  draws it, while the part that takes a tap is 36 by 24, the WCAG 2.5.8 minimum. Absolutely
 *  placed, so the row around the switch keeps its height. */
export const SWITCH_HIT: CSSProperties = { position: "absolute", inset: "-2px 0" };

/** The keyboard ring, as dsh draws its own: `--dsw-focus-ring-*`, which dsh turns transparent
 *  while the pointer is in use, so a click shows no ring and a Tab does. Inside the plugin panel
 *  the panel sheet's ring outranks this one, so switches there match the rest of the panel. */
export const SWITCH_FOCUS_CSS =
  "[data-omc-switch]:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,var(--omc-accent,#D97757)));outline-offset:2px}";

/** The switch under forced colours (Windows contrast themes), which paint every background the
 *  page colour: pill and thumb were both gone, and on and off looked the same. System colours are
 *  kept there, so the pill gets an edge, the thumb a fill, and an on switch the highlight. */
export const SWITCH_FORCED_CSS =
  "@media (forced-colors:active){[data-omc-switch]{border:1px solid ButtonText!important;padding:1px!important}[data-omc-switch]>span:last-child{background:ButtonText!important}" +
  '[data-omc-switch][aria-checked="true"]{background:Highlight!important}[data-omc-switch][aria-checked="true"]>span:last-child{background:HighlightText!important}}';

const SWITCH_CSS = SWITCH_FOCUS_CSS + SWITCH_FORCED_CSS;

/** Write the switch's sheet into the page; rewritten on every call, so a hot reload never keeps an
 *  older rule. Switches render inside dsh's Settings dialog too, where the panel sheet may not be. */
function ensureSwitchStyle(): void {
  const existing = document.getElementById("omc-switch-style");
  const el = existing ?? document.createElement("style");
  el.id = "omc-switch-style";

  if (el.textContent !== SWITCH_CSS) {
    el.textContent = SWITCH_CSS;
  }

  if (!existing) {
    document.head.append(el);
  }
}

/** dsh's own settings switch, drawn with its measurements and colour tokens: a 36 by 20 pill with a
 *  16 px thumb that slides 16 px, brand-coloured when on. Its class names are generated per build,
 *  so the look is copied rather than the class borrowed. Disabled, it dims and ignores clicks.
 *  Under reduced motion the thumb jumps instead of sliding. */
export function Switch({
  on,
  onChange,
  label,
  disabled = false,
}: {
  on: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const motion = useReducedMotion() ? "none" : undefined;
  ensureSwitchStyle();

  return (
    <button
      type="button"
      role="switch"
      data-omc-switch=""
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      style={{
        boxSizing: "border-box",
        position: "relative",
        flex: "0 0 auto",
        width: 36,
        height: 20,
        padding: 2,
        border: 0,
        borderRadius: 10,
        background: on ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-border-l3)",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        transition: motion ?? "background 120ms ease",
      }}
    >
      <span aria-hidden="true" style={SWITCH_HIT} />
      <span
        style={{
          display: "block",
          width: 16,
          height: 16,
          borderRadius: "50%",
          background: "var(--dsw-alias-label-primary-foreground)",
          transform: on ? "translateX(16px)" : "none",
          transition: motion ?? "transform 120ms ease",
        }}
      />
    </button>
  );
}
