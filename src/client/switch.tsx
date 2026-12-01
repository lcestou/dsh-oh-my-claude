// The plugin's toggle, shared by the Settings rows and anything nested under them.
import type { CSSProperties } from "react";
import { useReducedMotion } from "./reduced-motion.js";

/** A transparent layer two pixels past the pill's top and bottom: the pill stays 36 by 20 as dsh
 *  draws it, while the part that takes a tap is 36 by 24, the WCAG 2.5.8 minimum. Absolutely
 *  placed, so the row around the switch keeps its height. */
export const SWITCH_HIT: CSSProperties = { position: "absolute", inset: "-2px 0" };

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

  return (
    <button
      type="button"
      role="switch"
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
