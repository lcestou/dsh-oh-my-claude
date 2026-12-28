// Settings → Oh My Claude → Shell: which of Claude Code's two shell tools a session's Claude uses on
// Windows. The choice is a box-wide hint (src/shell-choice.ts); the server reads it at each turn.
import { useEffect, useState } from "react";
import type { SpawnModeInfo } from "../adapter/spawn-mode.js";
import { SHELL_CHOICES, SHELL_KEY, shellChoiceFrom, shellHint } from "../shell-choice.js";
import type { ShellChoice } from "../shell-choice.js";
import { useHintValue } from "./hints.js";
import { t, useLocale } from "./i18n.js";
import { ROUTE, T, readJson, select } from "./shared.js";

/** Each choice's label key. */
const LABELS = {
  "bash-only": "main.settingsUi.shellBashOnly",
  "bash-first": "main.settingsUi.shellBashFirst",
  "powershell-first": "main.settingsUi.shellPowershellFirst",
  "powershell-only": "main.settingsUi.shellPowershellOnly",
} as const satisfies Record<ShellChoice, string>;

/** The Shell row. Draws nothing until the server says dsh runs on Windows, and never elsewhere or
 *  under a server older than the choice, where it would do nothing. */
export function ShellRow() {
  useLocale();
  const [stored, setStored] = useHintValue(SHELL_KEY);
  const [windows, setWindows] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`${ROUTE}/spawn-mode`)
      .then((r) => readJson<SpawnModeInfo>(r))
      .then((info) => live && setWindows(info.windows === true))
      .catch(() => live && setWindows(false));

    return () => {
      live = false;
    };
  }, []);

  if (!windows) {
    return null;
  }

  const choice = stored === undefined ? undefined : shellChoiceFrom({ [SHELL_KEY]: stored });

  return (
    <div
      data-omc-shell-row=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 13,
        marginBottom: 12,
      }}
    >
      <div>
        <div>{t("main.settingsUi.shellTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.shellDesc")}</div>
        {choice && (
          <div data-omc-shell-note="" style={{ color: T.faint, fontSize: 12 }}>
            {choice.startsWith("bash")
              ? t("main.settingsUi.shellBashNote")
              : t("main.settingsUi.shellPowershellNote")}
          </div>
        )}
      </div>
      <select
        style={select}
        aria-label={t("main.settingsUi.shellTitle")}
        value={choice ?? ""}
        onChange={(e) => setStored(shellHint(e.target.value))}
      >
        <option value="">{t("main.settingsUi.shellAuto")}</option>
        {SHELL_CHOICES.map((value) => (
          <option key={value} value={value}>
            {t(LABELS[value])}
          </option>
        ))}
      </select>
    </div>
  );
}
