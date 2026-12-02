// The Phone notices block's "which events" checkboxes and the opt-in detail switch. Both are
// box-wide hints, so a phone opening Settings finds them as the desk left them.
import { t, useLocale } from "./i18n.js";
import { ACCENT, T } from "./shared.js";
import { useHintFlag, useHintValue } from "./hints.js";
import { DETAIL_KEY, NOTIFY_EVENTS, skipKey } from "../notify-events.js";
import type { ChosenEvent } from "../notify-events.js";

/** Each event's label. Spelled out, not built from the event name, so every key is a literal the
 *  i18n checks can find. */
const eventLabel = (event: ChosenEvent): string =>
  ({
    finished: t("main.phone.event.finished"),
    failed: t("main.phone.event.failed"),
    approval: t("main.phone.event.approval"),
    question: t("main.phone.event.question"),
    plan: t("main.phone.event.plan"),
  })[event];

/** A checkbox row: the whole label is the hit area, 32 px tall here and 44 px at phone width
 *  (`[data-omc-phone-row]` in phone-style.ts). */
const rowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minHeight: 32,
  cursor: "pointer",
} as const;

/** The box itself, a little over the browser's 13 px, in the plugin's accent rather than the
 *  browser's blue. */
const boxStyle = { width: 16, height: 16, margin: 0, accentColor: ACCENT, flexShrink: 0 } as const;

/** One event's checkbox. Checked while the event sends; unchecking stores `true` under its skip
 *  key, checking removes the key, so a box back on every event stores nothing at all. Each row
 *  reads its own hint and re-reads on HINTS_EVENT, so a change from another tab shows here. */
function EventRow({ event }: { event: ChosenEvent }) {
  const [skip, setSkip] = useHintValue(skipKey(event));

  return (
    <label data-omc-phone-row="" style={rowStyle}>
      <input
        type="checkbox"
        data-omc-phone-event={event}
        style={boxStyle}
        checked={skip !== true}
        onChange={(e) => setSkip(e.target.checked ? null : true)}
      />
      <span>{eventLabel(event)}</span>
    </label>
  );
}

/** The event checkboxes and the detail switch, with the warning that detail text leaves the box. */
export function NoticeChoices() {
  useLocale();
  const [detail, setDetail] = useHintFlag(DETAIL_KEY);

  return (
    <>
      <fieldset
        data-omc-phone-events=""
        style={{ border: "none", margin: "10px 0 0", padding: 0, minWidth: 0 }}
      >
        <legend style={{ color: T.muted, fontSize: 12, padding: 0, marginBottom: 4 }}>
          {t("main.phone.eventsHead")}
        </legend>
        {NOTIFY_EVENTS.map((e) => (
          <EventRow key={e} event={e} />
        ))}
      </fieldset>

      <div
        data-omc-phone-detail-head=""
        style={{
          color: T.muted,
          fontSize: 12,
          marginTop: 14,
          paddingTop: 10,
          borderTop: `1px solid ${T.border}`,
        }}
      >
        {t("main.phone.detailHead")}
      </div>
      <label data-omc-phone-row="" style={rowStyle}>
        <input
          type="checkbox"
          data-omc-phone-detail=""
          style={boxStyle}
          checked={detail}
          onChange={(e) => setDetail(e.target.checked)}
          aria-describedby="omc-phone-detail-warn"
        />
        <span>{t("main.phone.detailLabel")}</span>
      </label>
      <div id="omc-phone-detail-warn" style={{ color: T.muted, fontSize: 12 }}>
        {t("main.phone.detailWarn")}
      </div>
    </>
  );
}
