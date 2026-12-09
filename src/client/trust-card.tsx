// The card above the composer when a session's folder is trusted by neither Claude Code nor this
// plugin: its last spawn left the project's settings out (`adapter/trust.ts`), and Trust adds the
// folder to the plugin's list so the next turn loads them.
import { useState } from "react";
import { t, useLocale } from "./i18n.js";
import { ROUTE, T, btn, readJson } from "./shared.js";
import type { UntrustedFolder } from "../adapter/trust.js";

/** Names the folder and what was left out, with Trust and ×. Trust posts the session id only; the
 *  server trusts the folder its own card names, clears the card and tells every tab. A refused
 *  click says why in the card. × hides this folder's card in this tab only. */
export function TrustCard({
  sessionId,
  untrusted,
  onDismiss,
}: {
  sessionId: string;
  untrusted: UntrustedFolder;
  onDismiss: () => void;
}) {
  useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Posts the Trust click; the card goes when the server's asides event drops it. */
  const trust = async () => {
    setBusy(true);
    setError("");

    try {
      await readJson(
        await fetch(`${ROUTE}/trust-folder`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId }),
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-omc-trust-card={untrusted.folder}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live notice, not a form result, which is what <output> is for
      role="status"
      style={{
        boxSizing: "border-box",
        background: "var(--dsw-specific-tip, var(--dsw-alias-bg-base, transparent))",
        border: `0.5px solid var(--dsw-alias-border-l1, ${T.border})`,
        borderRadius: "12px 12px 0 0",
        padding: "8px 10px",
        fontSize: 13,
        overflowWrap: "break-word",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <span style={{ flex: 1, minWidth: 0 }}>
          {t("main.trustCard.title", {
            name: untrusted.folder.split(/[\\/]/).findLast(Boolean) ?? untrusted.folder,
          })}
        </span>
        <button
          type="button"
          style={btn}
          disabled={busy}
          data-omc-trust-card-trust=""
          onClick={() => void trust()}
        >
          {t("main.trustCard.trust")}
        </button>
        <button
          type="button"
          aria-label={t("close")}
          title={t("close")}
          data-omc-trust-card-dismiss=""
          onClick={onDismiss}
          style={{ ...btn, background: "none", border: "none", padding: "0 2px", color: T.faint }}
        >
          ×
        </button>
      </div>
      {/* One line, cut with an ellipsis at phone width; the title and the text itself (which a
          screen reader reads whole) keep the full path. */}
      <div
        data-omc-trust-card-path=""
        title={untrusted.shown}
        style={{
          marginTop: 2,
          color: T.faint,
          fontSize: 12,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {untrusted.shown}
      </div>
      <div style={{ marginTop: 4, color: T.faint, fontSize: 12 }}>
        {t(untrusted.ships.length > 0 ? "main.trustCard.detail" : "main.trustCard.detailEmpty")}
      </div>
      {untrusted.ships.length > 0 && (
        // The server writes each path short: relative inside the folder, `~` for home above it.
        <ul
          data-omc-trust-card-ships=""
          style={{ margin: "4px 0 0", paddingLeft: 18, color: T.faint, fontSize: 12 }}
        >
          {untrusted.ships.map((path) => (
            <li key={path}>{path}</li>
          ))}
        </ul>
      )}
      {error && (
        <div role="alert" data-omc-trust-card-error="" style={{ marginTop: 4, fontSize: 12 }}>
          {error}
        </div>
      )}
    </div>
  );
}
