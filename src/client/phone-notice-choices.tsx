// The Phone notices block's "which events" checkboxes and the opt-in detail switch. Both are
// box-wide hints, so a phone opening Settings finds them as the desk left them.
import { t, useLocale } from "./i18n.js";
import { T } from "./shared.js";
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

/** One event's checkbox. Checked while the event sends; unchecking stores `true` under its skip
 *  key, checking removes the key, so a box back on every event stores nothing at all. Each row
 *  reads its own hint and re-reads on HINTS_EVENT, so a change from another tab shows here. */
function EventRow({ event }: { event: ChosenEvent }) {
  const [skip, setSkip] = useHintValue(skipKey(event));

  return (
    <label
      style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 0", cursor: "pointer" }}
    >
      <input
        type="checkbox"
        data-omc-phone-event={event}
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

      <label
        style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, cursor: "pointer" }}
      >
        <input
          type="checkbox"
          data-omc-phone-detail=""
          checked={detail}
          onChange={(e) => setDetail(e.target.checked)}
          aria-describedby="omc-phone-detail-warn"
        />
        <span>{t("main.phone.detailLabel")}</span>
      </label>
      <div id="omc-phone-detail-warn" style={{ color: T.faint, fontSize: 12, marginTop: 2 }}>
        {t("main.phone.detailWarn")}
      </div>
    </>
  );
}
