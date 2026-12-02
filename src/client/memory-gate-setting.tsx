// Settings → Oh My Claude → Memory: the opt-in switch that holds a new local Claude Code process
// while the machine is short of free memory, with its three numbers and the machine's free memory.
// The switch and numbers are box-wide hints the server reads at each spawn (src/adapter/memory-gate.ts),
// so a change here, in another tab or on another device applies to the next spawn with no restart.
import { useEffect, useState } from "react";
import { t, useLocale } from "./i18n.js";
import type { OmcKey } from "./i18n.js";
import { ROUTE, T, inputStyle, nested, numberOr, readJson } from "./shared.js";
import { useHintFlag, useHintValue } from "./hints.js";
import { Switch } from "./switch.js";
import { MEMORY_DEFAULTS, MEMORY_HINTS } from "../memory-hints.js";

/** What `GET /free-memory` answers; `availableMb` is null where the platform reports no free memory. */
type MemoryReading = { availableMb: number | null; totalMb: number; capMb: number };

/** How often the free-memory line re-reads while the block is on screen. */
const READ_EVERY_MS = 5000;

/** A size in MB as people read it: GB with one decimal from 1 GB up, whole MB below. */
function sizeText(mb: number): string {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(/\.0$/, "")} GB` : `${mb} MB`;
}

/**
 * The machine's free and total memory, read on mount and every READ_EVERY_MS while mounted and the
 * tab is visible (the block lives in Settings, so it polls only while Settings is open). Null until
 * the first answer; "error" when the read failed, kept until a later read succeeds.
 */
function useMemoryReading(): MemoryReading | "error" | null {
  const [reading, setReading] = useState<MemoryReading | "error" | null>(null);

  useEffect(() => {
    let live = true;

    const read = () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      void fetch(`${ROUTE}/free-memory`)
        .then((r) => readJson<MemoryReading>(r))
        .then((d) => live && setReading(d))
        .catch(() => live && setReading("error"));
    };

    read();
    const timer = setInterval(read, READ_EVERY_MS);

    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  return reading;
}

/**
 * One whole-number field backed by a hint. Shows the saved value, or the default when none is
 * saved; saves on blur or Enter. A blank field clears the hint (back to the default); anything that
 * is not a whole number at or above `min` is refused and the field goes back to the saved value.
 * A value saved in another tab replaces the draft as it arrives (useHintValue re-reads on
 * HINTS_EVENT).
 */
function NumberField({
  hint,
  fallback,
  min,
  label,
  field,
}: {
  hint: string;
  fallback: number;
  min: number;
  label: OmcKey;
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
        data-omc-memory-field={field}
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

/**
 * The Memory block: off by default. Switched on, it shows the reserve, per-process estimate and
 * longest wait, and a line naming what the reserve keeps free on this machine once the 8% cap is
 * applied. The free-memory line shows whether the switch is on or off, so someone deciding whether
 * to turn it on can see how close the machine runs.
 */
export function MemoryGateBlock() {
  useLocale();
  const [on, setOn] = useHintFlag(MEMORY_HINTS.on);
  const [reserve] = useHintValue(MEMORY_HINTS.reserveMb);
  const reading = useMemoryReading();
  const reserveMb = numberOr(reserve) ?? MEMORY_DEFAULTS.reserveMb;

  let freeLine = "";

  if (reading === "error") {
    freeLine = t("memory.freeErr");
  } else if (reading?.availableMb === null) {
    freeLine = t("memory.freeUnknown");
  } else if (reading) {
    freeLine = t("memory.freeNow", {
      free: sizeText(reading.availableMb),
      total: sizeText(reading.totalMb),
    });
  }

  const capped = reading !== null && reading !== "error" && reserveMb > reading.capMb;
  const keeps = capped ? reading.capMb : reserveMb;

  return (
    <div data-omc-memory-gate="" style={{ fontSize: 13, marginBottom: 12 }}>
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}
      >
        <div>
          <div>{t("memory.title")}</div>
          <div style={{ color: T.muted, fontSize: 12 }}>{t("memory.desc")}</div>
          {/* Not a live region: the figure re-reads every few seconds while Settings is open, and
              announcing each tick would bury everything else a screen reader says. */}
          {freeLine && (
            <div data-omc-memory-free="" style={{ color: T.muted, fontSize: 12, marginTop: 4 }}>
              {freeLine}
            </div>
          )}
        </div>
        <Switch on={on} onChange={setOn} label={t("memory.title")} />
      </div>
      {on && (
        <div data-omc-memory-numbers="" style={{ ...nested, marginTop: 8 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            <NumberField
              hint={MEMORY_HINTS.reserveMb}
              fallback={MEMORY_DEFAULTS.reserveMb}
              min={1}
              label="memory.reserveLabel"
              field="reserve"
            />
            <NumberField
              hint={MEMORY_HINTS.childMb}
              fallback={MEMORY_DEFAULTS.childMb}
              min={0}
              label="memory.childLabel"
              field="child"
            />
            <NumberField
              hint={MEMORY_HINTS.waitMin}
              fallback={MEMORY_DEFAULTS.waitMin}
              min={1}
              label="memory.waitLabel"
              field="wait"
            />
          </div>
          <div data-omc-memory-keeps="" style={{ color: T.muted, fontSize: 12, marginTop: 6 }}>
            {t(capped ? "memory.reserveCapped" : "memory.reserveNote", {
              amount: sizeText(keeps),
            })}
          </div>
        </div>
      )}
    </div>
  );
}
