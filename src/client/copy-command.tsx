// A command the person has to run once outside dsh (installing Claude Code), shown with a Copy
// button so nothing has to be typed or selected by hand. The outcome is announced for screen
// readers, since the button's own text change is the only visible sign.
import { useState } from "react";
import { t, useLocale } from "./i18n.js";
import { btn, codeInline } from "./shared.js";

/** The install command for the box's platform: PowerShell's on Windows, the shell one elsewhere. */
export const installCommand = (platform: string | undefined): string =>
  platform === "win32"
    ? "irm https://claude.ai/install.ps1 | iex"
    : "curl -fsSL https://claude.ai/install.sh | bash";

/** `command` in code type with a Copy button; "Copied" or "Copy blocked" shows for 1.5 s after a
 *  click. A browser with no clipboard access (plain http off localhost) reads as blocked. */
export function CopyCommand({ command, id }: { command: string; id: string }) {
  useLocale();
  const [said, setSaid] = useState<"" | "copied" | "blocked">("");

  /** Show the outcome, then clear it. */
  const say = (what: "copied" | "blocked") => {
    setSaid(what);
    setTimeout(() => setSaid(""), 1500);
  };

  /** Put the command on the clipboard. */
  const copy = () => {
    if (!navigator.clipboard) {
      say("blocked");

      return;
    }

    navigator.clipboard.writeText(command).then(
      () => say("copied"),
      () => say("blocked"),
    );
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <code
        id={id}
        style={{ ...codeInline, whiteSpace: "pre-wrap", overflowWrap: "anywhere", minWidth: 0 }}
      >
        {command}
      </code>
      <button
        type="button"
        style={btn}
        data-omc-copy-command={id}
        aria-describedby={id}
        onClick={copy}
      >
        {said === "copied"
          ? t("main.copyCommand.copied")
          : said === "blocked"
            ? t("main.copyCommand.blocked")
            : t("main.copyCommand.copy")}
      </button>
      <span
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live notice, not a form result, which is what <output> is for
        role="status"
        aria-live="polite"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          clipPath: "inset(50%)",
        }}
      >
        {said === "copied"
          ? t("main.copyCommand.copied")
          : said === "blocked"
            ? t("main.copyCommand.blocked")
            : ""}
      </span>
    </span>
  );
}
