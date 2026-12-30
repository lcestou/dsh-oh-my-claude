// The Shell choice on a row of Settings → Oh My Claude → Boxes: which of Claude Code's two shell
// tools Claude keeps on that Windows computer. Stored as a box-wide hint per computer
// (src/shell-choice.ts); the server reads it at each turn.
import { SHELL_CHOICES, shellChoiceOf, shellHint, shellKey } from "../shell-choice.js";
import type { ShellChoice } from "../shell-choice.js";
import { useHintValue } from "./hints.js";
import { t, useLocale } from "./i18n.js";
import { select } from "./shared.js";

/** Each choice's label, and what to know about it. */
const TEXTS = {
  "bash-only": { label: "boxShell.bashOnly", note: "boxShell.bashNote" },
  "powershell-only": { label: "boxShell.powershellOnly", note: "boxShell.powershellNote" },
} as const satisfies Record<ShellChoice, { label: string; note: string }>;

/** The dropdown among a row's buttons. `host` is the SSH box's address, undefined for the computer
 *  dsh runs on. Greyed out, and saying why, on a computer that is not Windows or has not said. */
export function BoxShellSelect({
  host,
  name,
  windows,
}: {
  host?: string;
  name: string;
  windows: boolean;
}) {
  useLocale();
  const [stored, setStored] = useHintValue(shellKey(host));

  return (
    <select
      data-omc-shell={host ?? ""}
      style={{
        ...select,
        color: "var(--dsw-alias-label-secondary, inherit)",
        ...(windows ? null : { opacity: 0.5, cursor: "not-allowed" }),
      }}
      disabled={!windows}
      aria-label={t(windows ? "boxShell.aria" : "boxShell.offAria", { name })}
      value={(windows && shellChoiceOf(stored)) || ""}
      onChange={(e) => setStored(shellHint(e.target.value))}
    >
      <option value="">{t(windows ? "boxShell.auto" : "boxShell.windowsOnly")}</option>
      {windows &&
        SHELL_CHOICES.map((value) => (
          <option key={value} value={value}>
            {t(TEXTS[value].label)}
          </option>
        ))}
    </select>
  );
}

/** The line under a Windows row that says what its choice means. */
export function BoxShellNote({ host }: { host?: string }) {
  useLocale();
  const choice = shellChoiceOf(useHintValue(shellKey(host))[0]);

  return (
    <span data-omc-shell-note={host ?? ""} aria-live="polite">
      {t(choice ? TEXTS[choice].note : "boxShell.autoNote")}
    </span>
  );
}
