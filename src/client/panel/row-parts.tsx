// The row parts the panel's status lists share (Claude processes, Tasks in Claude): the state dot,
// the compact and ghost buttons, the separated row, the duration words and the muted second line.
// One copy, so the two lists cannot drift apart.
import type { CSSProperties } from "react";
import { btn, meta, T } from "../shared.js";
import { t } from "../i18n.js";

/** A small button on a row's first line: same height as the 12 px text beside it. The phone rule
 *  (phone-style.ts) still lifts it to 44 px under 640 px. */
export const compactBtn: CSSProperties = {
  ...btn,
  flex: "0 0 auto",
  fontSize: 12,
  lineHeight: "18px",
  padding: "2px 8px",
};

/** A text-only button beside a section heading (End all idle, Stop all), in the brand colour. */
export const ghostBtn: CSSProperties = {
  ...btn,
  fontSize: 12,
  padding: "2px 6px",
  border: "none",
  background: "transparent",
  color: T.brand,
};

/** One list row: 12 px text, with a thin separator above every row but the first. */
export const rowStyle = (index: number): CSSProperties => ({
  padding: "6px 0",
  borderTop: index === 0 ? undefined : `1px solid ${T.border}`,
  fontSize: 12,
  lineHeight: "1.5",
});

/** A duration in the largest whole unit that fits: minutes, hours, then days; under a minute
 *  reads as such. Read at render, so a language switch re-reads it. */
export const span = (ms: number): string => {
  const min = Math.floor(ms / 60_000);

  if (min < 1) {
    return t("panel.load.dur.lt");
  }

  if (min < 60) {
    return t("panel.load.dur.min", { n: min });
  }

  return min < 1440
    ? t("panel.load.dur.h", { n: Math.floor(min / 60) })
    : t("panel.load.dur.d", { n: Math.floor(min / 1440) });
};

/** The 8 px state dot that opens a row. Decoration only: the state word on line 2 is what a
 *  screen reader hears, so it is hidden from them. */
export function StateDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ flex: "0 0 auto", width: 8, height: 8, borderRadius: "50%", background: color }}
    />
  );
}

/** A row's muted second line, indented under the title past the dot. Each part stays whole on one
 *  line, so a narrow row wraps only between parts: in Chinese a bare string broke "随 dsh 结束"
 *  before its last character. Parts are keyed by position, since two can read the same. */
export function MetaLine({ parts }: { parts: Array<string> }) {
  return (
    <div style={{ ...meta, paddingLeft: 16, whiteSpace: "normal" }}>
      {parts.map((part, n) => (
        <span key={n}>
          {n > 0 ? " · " : ""}
          <span style={{ whiteSpace: "nowrap" }}>{part}</span>
        </span>
      ))}
    </div>
  );
}
