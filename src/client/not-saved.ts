// The line that says a setting could not be saved. Switches for box-wide settings sit in Settings, the
// panel and the dock, so it is drawn once over the page and not beside each of them.
import { t } from "./i18n.js";
import { T, errorText } from "./shared.js";

const ID = "omc-not-saved";

/** Long enough to read two short sentences. */
const SHOWN_MS = 10_000;

let hide: ReturnType<typeof setTimeout> | undefined;

/** Say why a setting was not saved, at the bottom of the page or of the open dialog, for ten seconds or
 *  until it is clicked. A second failure takes the place of the first. Inside the dialog because dsh
 *  hides the rest of the page from screen readers while one is open. */
export function showNotSaved(cause: unknown): void {
  document.getElementById(ID)?.remove();
  clearTimeout(hide);

  const line = document.createElement("div");
  line.id = ID;
  line.setAttribute("role", "alert");

  Object.assign(line.style, {
    position: "fixed",
    left: "50%",
    bottom: "16px",
    transform: "translateX(-50%)",
    zIndex: "1200",
    boxSizing: "border-box",
    width: "max-content",
    maxWidth: "min(480px, calc(100vw - 32px))",
    padding: "8px 12px",
    borderRadius: "8px",
    border: `1px solid ${T.err}`,
    // dsh's menu fill lets the page through, so its base colour goes under it.
    background:
      "linear-gradient(var(--dsw-specific-menu, Canvas), var(--dsw-specific-menu, Canvas)), var(--dsw-alias-bg-base, Canvas)",
    color: T.text,
    fontSize: "13px",
    lineHeight: "1.4",
  });

  (document.activeElement?.closest('[role="dialog"]') ?? document.body).append(line);
  // Filled after it is on the page: a screen reader announces an alert whose text changes.
  line.textContent = t("main.error.notSaved", { reason: errorText(cause) });
  line.addEventListener("click", () => line.remove());
  hide = setTimeout(() => line.remove(), SHOWN_MS);
}
