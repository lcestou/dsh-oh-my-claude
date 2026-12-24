// A whole-number Settings field backed by a box-wide hint: the Memory block's three numbers and the
// Finished subagents minutes. Saved on blur or Enter, so a half-typed number is never stored.
import { useState } from "react";
import { t } from "./i18n.js";
import type { OmcKey } from "./i18n.js";
import { T, inputStyle, numberOr } from "./shared.js";
import { useHintValue } from "./hints.js";

/**
 * One whole-number field backed by a hint. Shows the saved value, or the default when none is
 * saved; saves on blur or Enter. A blank field clears the hint (back to the default); anything that
 * is not a whole number at or above `min` is refused and the field goes back to the saved value.
 * A value saved in another tab replaces the draft as it arrives (useHintValue re-reads on
 * HINTS_EVENT).
 */
export function NumberField({
  hint,
  fallback,
  min,
  label,
  attr,
  field,
}: {
  hint: string;
  fallback: number;
  min: number;
  label: OmcKey;
  /** The `data-omc-*` attribute that names the field for checks, set to `field`. */
  attr: `data-omc-${string}`;
  field: string;
}) {
  const [stored, setStored] = useHintValue(hint);
  const storedText = String(numberOr(stored) ?? fallback);
  const [draft, setDraft] = useState(storedText);
  const [draftOf, setDraftOf] = useState(storedText);

  if (draftOf !== storedText) {
    setDraftOf(storedText);
    setDraft(storedText);
  }

  const save = () => {
    // Nothing typed, nothing saved: what shows can be the default because the read failed.
    if (draft === storedText) {
      return;
    }

    const v = draft.trim();

    if (v === "") {
      setStored(null);
      setDraft(String(fallback));

      return;
    }

    const n = Number(v);

    if (Number.isInteger(n) && n >= min) {
      setStored(n);
    } else {
      setDraft(storedText);
    }
  };

  return (
    <label
      style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: T.muted }}
    >
      {t(label)}
      <input
        type="number"
        min={min}
        step={1}
        inputMode="numeric"
        {...{ [attr]: field }}
        style={{ ...inputStyle, flex: "0 0 auto", width: 110 }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            save();
          }
        }}
      />
    </label>
  );
}
