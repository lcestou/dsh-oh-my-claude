// The card above the composer after Claude Code refused a moved or newly installed program (`git`,
// `bwrap`) and asked for `claude accept-program`. dsh users have no terminal, so the button runs it
// on the machine the session's turns run on. The click is the person's consent; the path is the
// one the CLI named, which the server holds, so the card only says which.
import { useState } from "react";
import type { AcceptNeed } from "./events.js";
import { t, useLocale } from "./i18n.js";
import { Spark } from "./spark.js";
import { ROUTE, T, btn, errorText, readJson } from "./shared.js";

/** What the route answers: the program is accepted, or the CLI's words for why not. */
interface AcceptReply {
  ok: boolean;
  accepted: boolean;
  output: string;
}

/** What a dismissal remembers: the program, so a refusal of another one shows again. */
export const acceptKey = (need: AcceptNeed): string => `${need.label}\0${need.path ?? ""}`;

/** `cur` when `next` names the same program on the same machine, else `next`: a poll that brings
 *  the same need back keeps the card's state (its output, its phase) instead of re-rendering. */
export const sameAccept = (cur: AcceptNeed | null, next: AcceptNeed | null): AcceptNeed | null =>
  cur && next && acceptKey(cur) === acceptKey(next) ? cur : next;

/** Where the card is in its run: waiting for the click, running, or showing what came back. */
type Phase = "idle" | "busy" | "accepted" | "listed" | "failed" | "listFailed";

/** The accept-program card for one session. `onDismiss` hides it in this tab; a turn that succeeds,
 *  or an accepted program, clears it on the server. */
export function AcceptCard({
  need,
  sessionId,
  onDismiss,
}: {
  need: AcceptNeed;
  sessionId: string;
  onDismiss: () => void;
}) {
  useLocale();
  const [phase, setPhase] = useState<Phase>("idle");
  const [output, setOutput] = useState("");

  /** Ask the server to run the command: with the named path, or bare to list what changed. */
  const run = (list: boolean) => {
    setPhase("busy");
    void fetch(`${ROUTE}/accept-program`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionId, list }),
    })
      .then((r) => readJson<AcceptReply>(r))
      .then((r) => {
        setOutput(r.output);

        return setPhase(r.accepted ? "accepted" : r.ok ? "listed" : list ? "listFailed" : "failed");
      })
      .catch((cause: unknown) => {
        setOutput(errorText(cause));
        setPhase(list ? "listFailed" : "failed");
      });
  };

  const text =
    phase === "accepted"
      ? t("main.acceptCard.accepted")
      : phase === "listFailed"
        ? t("main.acceptCard.listFailed")
        : phase === "failed"
          ? t("main.acceptCard.failed")
          : need.path
            ? t("main.acceptCard.named", { path: need.path, where: need.label })
            : t("main.acceptCard.unnamed", { where: need.label });

  return (
    <div
      data-omc-accept-card={need.path ?? ""}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live notice, not a form result, which is what <output> is for
      role="status"
      aria-live="polite"
      style={{
        boxSizing: "border-box",
        background: "var(--dsw-specific-tip, var(--dsw-alias-bg-base, transparent))",
        border: "0.5px solid var(--dsw-alias-border-l1, rgba(217,119,87,.4))",
        borderRadius: "12px 12px 0 0",
        padding: "8px 10px",
        fontSize: 13,
      }}
    >
      {/* The stopped-tasks card's shape: the sentence and × on top, the buttons wrapping below,
          so a phone never squeezes the sentence beside them (390 px wrapped it a letter a line). */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <Spark size={14} />
        <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{text}</span>
        <button
          type="button"
          aria-label={t("main.acceptCard.dismissAria")}
          title={t("main.acceptCard.dismiss")}
          onClick={onDismiss}
          style={{ ...btn, background: "none", border: "none", padding: "0 2px", color: T.faint }}
        >
          ×
        </button>
      </div>
      {phase !== "accepted" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
          {need.path && (
            <button
              type="button"
              style={btn}
              disabled={phase === "busy"}
              aria-busy={phase === "busy" ? "true" : undefined}
              data-omc-accept-run=""
              onClick={() => run(false)}
            >
              {phase === "busy" ? t("main.acceptCard.running") : t("main.acceptCard.accept")}
            </button>
          )}
          {phase !== "busy" && (
            <button type="button" style={btn} data-omc-accept-list="" onClick={() => run(true)}>
              {t("main.acceptCard.list")}
            </button>
          )}
        </div>
      )}
      {output && phase !== "accepted" && (
        <pre
          data-omc-accept-output=""
          style={{
            margin: "6px 0 0",
            fontSize: 12,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            color: T.muted,
          }}
        >
          {output}
        </pre>
      )}
    </div>
  );
}
