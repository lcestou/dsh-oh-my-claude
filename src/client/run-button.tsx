// The Run button on a shell code block in a Claude session. It mounts through dsh's code block
// slot, one layer per shell language. The composer it writes into belongs to the dock file.
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { t, useLocale } from "./i18n.js";
import { useActiveClaude } from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { belowDraft, typedDraft } from "./draft.js";
import { runDraft, SHELL_LANGS } from "./nudge.js";
import { attachTip, hideTipFor } from "./tooltip.js";
import { dockComposer } from "./dock.js";

const FENCE = "conversation.chat.markdown.fence";

/** The play glyph, drawn like dsh's own code-block icons (16-unit box, 1px `currentColor` stroke,
 *  14px on screen) so it reads as one of them. */
function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" strokeWidth="1">
      <path d="M4.5 2.5v11l8.5-5.5z" stroke="currentColor" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Clicking adds the snippet to the composer as a prompt, fenced under "Run this:", and leaves
 * sending to you: the owner found a button that sends at once too easy to hit for something that
 * tells Claude to run a command (2026-10-21). Nothing on the box runs from the click itself.
 * `look` is the class of dsh's own buttons beside it.
 */
function RunButton({ lang, code, look }: { lang: string; code: string; look: string }) {
  useLocale();
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;

    if (!button) {
      return undefined;
    }

    attachTip(button, () => t("main.run.title"));

    // A button taken away under the pointer never sees it leave.
    return () => hideTipFor(button);
  }, []);

  return (
    <button
      ref={ref}
      type="button"
      data-omc-run=""
      className={look}
      aria-label={t("main.run.button")}
      onClick={() => {
        const snippet = code.trimEnd();

        if (!dockComposer || snippet.trim() === "") {
          return;
        }

        dockComposer.setDraft(belowDraft(typedDraft(), runDraft(lang, snippet)));
        document.querySelector<HTMLElement>("[data-composer-input]")?.focus();
      }}
    >
      <PlayIcon />
    </button>
  );
}

/** dsh's code block with our button in its toolbar. The slot wraps the whole block and has no
 *  place for a button, so the toolbar is found inside this one block, by the banner's hook; with
 *  no banner the block shows as dsh drew it. */
function RunLayer({
  ctx,
  sessionId,
  lang,
  code,
  children,
}: {
  ctx: ClientCtx;
  sessionId: string;
  lang: string;
  code: string;
  children: ReactNode;
}) {
  const claude = useActiveClaude(ctx, sessionId);
  const block = useRef<HTMLDivElement>(null);
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  // After every render: dsh draws the banner late while a reply streams, and may draw it anew. The
  // same element set again ends it, so this never loops.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- no dependency says when dsh redraws
  useLayoutEffect(() => {
    setToolbar(
      block.current?.querySelector("[data-code-block-banner] button")?.parentElement ?? null,
    );
  });

  return (
    <div ref={block} style={{ display: "contents" }}>
      {children}
      {claude && toolbar
        ? createPortal(
            <RunButton
              lang={lang}
              code={code}
              look={toolbar.querySelector("button")?.className ?? ""}
            />,
            toolbar,
          )
        : null}
    </div>
  );
}

/** Puts the Run button on every shell code block of the chat. */
export function mountRunButtons(ctx: ClientCtx): void {
  ctx.slots.inject(FENCE, () => {
    for (const key of SHELL_LANGS) {
      ctx.slots.register({ name: FENCE, key, id: `oh-my-claude-run-${key}` }, (props) => (
        <RunLayer ctx={ctx} sessionId={props.sessionId ?? ""} lang={key} code={props.code ?? ""}>
          {props.children}
        </RunLayer>
      ));
    }

    return null;
  });
}
