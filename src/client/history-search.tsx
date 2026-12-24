// Ctrl+R in the composer: a search over the prompts typed before, the way the Claude Code
// terminal's history search works. A card opens above the composer with a search field; the
// rows are the prompts that match, newest first; Ctrl+S or Ctrl+Down cycles the scope (this session, the
// workspace, everywhere on the box); Enter sends the row, Tab writes it into the composer and
// Escape closes. The match rule is a pure function (`historyMatches`) so it is testable without
// a DOM; the component owns the key listener, the list and the fetch.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import { t, useLocale } from "./i18n.js";
import type { OmcKey } from "./i18n.js";
import { useHintFlag } from "./hints.js";
import { LiveNote } from "./live-note.js";
import { SearchField } from "./search-field.js";
import {
  ROUTE,
  T,
  boxParam,
  composing,
  inOwnComposer,
  isClaudeSession,
  meta,
  readJson,
  rowBtn,
  errorText,
} from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { isElement } from "./dom-guards.js";

/** The scope button beside the search field. `rowBtn` is a full-width list row; left at 100% here
 *  it took the whole line and squeezed the field to its 50 px of padding, hiding what was typed. */
export const SCOPE_BUTTON: CSSProperties = {
  ...rowBtn,
  width: "auto",
  flex: "none",
  fontSize: 12,
  padding: "4px 10px",
};

/** Where the search looks: one session, every transcript of the workspace, or the whole box. */
export type HistoryScope = "session" | "workspace" | "box";

/** The scopes in the order Ctrl+S and Ctrl+Down walk them, round and round; Ctrl+Up walks back. */
export const SCOPES: ReadonlyArray<HistoryScope> = ["session", "workspace", "box"];

/** The scope after `scope` in Ctrl+S's cycle; the last wraps to the first. */
export const nextScope = (scope: HistoryScope): HistoryScope =>
  SCOPES[(SCOPES.indexOf(scope) + 1) % SCOPES.length] ?? "session";

/** The scope before `scope`, for Ctrl+Up; the first wraps to the last. */
export const prevScope = (scope: HistoryScope): HistoryScope =>
  SCOPES[(SCOPES.indexOf(scope) + SCOPES.length - 1) % SCOPES.length] ?? "session";

/** One prompt as the history route answers it. */
export interface HistoryItem {
  text: string;
  time: number;
}

/** How many rows the card shows at once; more than this and the list scrolls. */
const SHOWN = 8;

/** The scope button's text, per scope. */
const SCOPE_KEY = {
  session: "main.history.scope.session",
  workspace: "main.history.scope.workspace",
  box: "main.history.scope.box",
} satisfies Record<HistoryScope, OmcKey>;

/**
 * The entries whose text holds every word of `query`, case-insensitively, in any order and at any
 * position, newest first as given. A query of nothing but spaces matches everything, so the card
 * opens on the full list. Each word is matched as a substring, not fuzzily: "fix test" finds
 * "run the test then fix it" and does not find "fixture", which keeps the rows predictable.
 */
export function historyMatches(
  entries: ReadonlyArray<HistoryItem>,
  query: string,
): Array<HistoryItem> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  if (words.length === 0) {
    return [...entries];
  }

  return entries.filter((e) => {
    const text = e.text.toLowerCase();

    return words.every((w) => text.includes(w));
  });
}

/** True for the keydown that opens the search: Ctrl+R alone, inside dsh's composer, outside an
 *  IME composition. Cmd+R on a Mac stays the browser's reload, as the terminal's binding is Ctrl. */
export const isOpenKey = (e: KeyboardEvent): boolean =>
  e.key.toLowerCase() === "r" &&
  e.ctrlKey &&
  !e.altKey &&
  !e.metaKey &&
  !e.shiftKey &&
  !e.isComposing &&
  isElement(e.target) &&
  e.target.closest("[data-composer-input]") !== null;

/** Puts the keyboard back in dsh's composer once the card closes. */
const focusComposer = () => document.querySelector<HTMLElement>("[data-composer-input]")?.focus();

/** The window event that opens the history card for the session named in its `detail`: the
 *  Rewind tab's touch-only button, since a phone has no Ctrl+R. */
export const OPEN_HISTORY_EVENT = "omc:open-history";

/**
 * Whether the history card is open for one Claude session's composer, and the setter. Ctrl+R in
 * the composer opens it, and so does OPEN_HISTORY_EVENT; the card itself closes it. Off with the
 * `historySearchOff` hint, and inert without the composer's `setDraft`, since the card could then
 * do nothing with a pick. A session switch closes it. Lives apart from the card so the dock,
 * which draws nothing while it has no cards, can see that this one wants drawing.
 */
export function useHistoryOpen({
  sessionId,
  ctx,
  setDraft,
}: {
  sessionId: string;
  ctx: ClientCtx;
  setDraft: ((text: string) => void) | undefined;
}): [boolean, (open: boolean) => void] {
  const [off] = useHintFlag("historySearchOff");
  const [open, setOpen] = useState(false);
  // A session switch closes the card, during the render that switches.
  const [openFor, setOpenFor] = useState(sessionId);

  if (openFor !== sessionId) {
    setOpenFor(sessionId);
    setOpen(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        !isOpenKey(e) ||
        !inOwnComposer(e.target, sessionId) ||
        !isClaudeSession(ctx, sessionId)
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    };

    /** Opens this session's card only: the Rewind button sends the event with the session id it
     *  targets, and another session's dock hears it too. */
    const onOpen = (e: Event) => {
      if ("detail" in e && e.detail === sessionId && isClaudeSession(ctx, sessionId)) {
        setOpen(true);
      }
    };

    // Off, or with no composer to fill, nothing opens the card; removing what was never added is a
    // no-op.
    if (!off && setDraft) {
      document.addEventListener("keydown", onKey, true);
      window.addEventListener(OPEN_HISTORY_EVENT, onOpen);
    }

    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener(OPEN_HISTORY_EVENT, onOpen);
    };
  }, [off, ctx, sessionId, setDraft]);

  return [open, setOpen];
}

/**
 * The ARIA a combobox field carries for the history rows: the field keeps the keyboard and points
 * at the picked row with `aria-activedescendant`, so a screen reader reads each row the arrows
 * reach. With no rows the list is collapsed and nothing is active. `picked` is clamped the way the
 * card clamps it, so a stale index after the rows shrink still names a row that exists.
 */
export function historyCombo(listId: string, count: number, picked: number) {
  return {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-controls": listId,
    "aria-expanded": count > 0,
    "aria-activedescendant":
      count > 0 ? historyOptionId(listId, Math.min(Math.max(0, picked), count - 1)) : undefined,
  } as const;
}

/** The id of row `i` in the list `listId`; the field's `aria-activedescendant` points at it. */
export function historyOptionId(listId: string, i: number): string {
  return `${listId}-${i}`;
}

/**
 * The polite line a screen reader hears when the matches change: the count, or that nothing
 * matches. Empty while the list is still loading, so the wait is not announced as "no match".
 */
export function historyCountText(loaded: boolean, count: number): string {
  if (!loaded) {
    return "";
  }

  if (count === 0) {
    return t("main.history.none");
  }

  return t(count === 1 ? "main.history.countOne" : "main.history.countOther", { n: count });
}

/**
 * The history card for one Claude session's composer, drawn while `open`. The list for a scope
 * is read when the card first opens on it and kept until a turn ends (or the session changes),
 * so typing in the field costs no request. Enter needs the composer's `submit`; without it Enter
 * fills the box like Tab. Gets wrong: a prompt longer than the card is cut to one line per row,
 * so two prompts with the same first words look alike until one is picked.
 */
export function HistorySearch({
  sessionId,
  ctx,
  open,
  onClose,
  setDraft,
  submit,
  running,
}: {
  sessionId: string;
  ctx: ClientCtx;
  open: boolean;
  onClose: () => void;
  setDraft: (text: string) => void;
  submit: (() => void) | undefined;
  running: boolean;
}) {
  useLocale();
  const listId = `omc-history-${useId().replaceAll(/[^\w-]/g, "")}`;
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<HistoryScope>("session");
  const [at, setAt] = useState(0);
  const [lists, setLists] = useState<Partial<Record<HistoryScope, Array<HistoryItem>>>>({});
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  // A turn ending adds a prompt, so every scope's list is stale; the next open re-reads.
  // An already empty cache is kept as is: a fresh object here on mount re-ran the fetch effect
  // and cancelled the first read a beat after it was sent.
  const clear = () => setLists((cur) => (Object.keys(cur).length === 0 ? cur : {}));
  // The turn ending and the session changing are both noticed during render.
  const [listsSession, setListsSession] = useState(sessionId);
  const [listsRunning, setListsRunning] = useState(running);

  if (listsSession !== sessionId || listsRunning !== running) {
    setListsSession(sessionId);
    setListsRunning(running);

    if (listsSession !== sessionId || !running) {
      clear();
    }
  }

  // Each open starts clean, and the field takes the keyboard, so typing filters at once.
  const [openSeen, setOpenSeen] = useState(false);

  if (openSeen !== open) {
    setOpenSeen(open);

    if (open) {
      setQuery("");
      setAt(0);
    }
  }

  useEffect(() => {
    if (open) {
      document.querySelector<HTMLElement>("[data-omc-history-query]")?.focus();
    }
  }, [open]);
  // The scope's list, read once per open scope; the empty list is a real answer and stays.
  const cwd = ctx.sessions.list.getSnapshot()?.byId[sessionId]?.cwd;
  const readDue = open && lists[scope] === undefined && cwd ? cwd : null;
  // A read starting clears the last one's error, during the render that makes it due.
  const [readSeen, setReadSeen] = useState({ due: readDue, lists, scope });

  if (readSeen.due !== readDue || readSeen.lists !== lists || readSeen.scope !== scope) {
    setReadSeen({ due: readDue, lists, scope });

    if (readDue !== null) {
      setError("");
    }
  }

  useEffect(() => {
    let live = true;

    if (open && lists[scope] === undefined && cwd) {
      fetch(
        `${ROUTE}/history?session=${encodeURIComponent(sessionId)}&cwd=${encodeURIComponent(cwd)}&scope=${scope}${boxParam(ctx, sessionId)}`,
      )
        .then((r) => readJson<{ prompts?: Array<HistoryItem> }>(r))
        .then((b) => live && setLists((cur) => ({ ...cur, [scope]: b.prompts ?? [] })))
        .catch((cause: unknown) => live && setError(errorText(cause)));
    }

    return () => {
      live = false;
    };
  }, [open, scope, lists, cwd, ctx, sessionId]);

  // Two ways out that do not depend on the keyboard being in the field. Zen and Arc take Ctrl+S
  // at the browser level and move the keyboard to their sidebar, outside the page, so the card
  // sat open with no Esc able to reach it (owner, 2026-11-04). The window losing focus is that
  // moment, and closing then hands the composer back when the page is clicked again. Esc on the
  // document (capture, before dsh's own Esc Esc stop) covers the keyboard landing elsewhere in
  // the page. The card is transient, so closing on a tab switch costs nothing. Declared above
  // the early return below, so a closed render runs the same hooks as an open one; the listeners
  // themselves exist only while the card is open.
  const close = useCallback(() => {
    onClose();
    focusComposer();
  }, [onClose]);

  useEffect(() => {
    const onBlur = () => close();

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || composing(e)) {
        return;
      }

      // An Escape meant for a dialog or menu someone opened over the card (a dsh dialog, the ✻
      // panel's Rewind) is theirs: taking it here closed the card and left that dialog open.
      if (isElement(e.target)) {
        const surface = e.target.closest('[role="dialog"], [role="menu"], [role="listbox"]');

        if (surface && !surface.closest("[data-omc-history-search]")) {
          return;
        }
      }

      e.preventDefault();
      e.stopPropagation();
      close();
    };

    if (open) {
      window.addEventListener("blur", onBlur);
      document.addEventListener("keydown", onKey, true);
    }

    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  if (!open) {
    return null;
  }

  const entries = lists[scope];
  const rows = historyMatches(entries ?? [], query);
  const placeOf = new Map(rows.map((row, i) => [row, i]));
  const picked = rows[Math.min(at, Math.max(0, rows.length - 1))];

  const fill = () => {
    if (picked) {
      setDraft(picked.text);
    }

    close();
  };

  const move = (step: number) => {
    if (rows.length === 0) {
      return;
    }

    const next = (Math.min(at, rows.length - 1) + step + rows.length) % rows.length;
    setAt(next);
    listRef.current
      ?.querySelector<HTMLElement>(`[data-omc-history-row="${next}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };

  const onKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (composing(e.nativeEvent)) {
      return;
    }

    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      fill();
    } else if (e.key === "Enter") {
      e.preventDefault();

      if (!picked) {
        return;
      }

      setDraft(picked.text);
      close();

      // On the next frame: dsh's composer takes the draft on its own render first.
      if (submit) {
        requestAnimationFrame(() => submit());
      }
    } else if (ctrl && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      // A second pair of scope keys: Zen and Arc take Ctrl+S at the browser level to toggle
      // their sidebar, so the card never sees it there (owner, 2026-11-04). No browser binds
      // Ctrl with an arrow, and the arrows alone already walk the rows, so the modifier reads
      // as the other axis. Before the plain arrow branches, which would otherwise take these.
      e.preventDefault();
      setScope(e.key === "ArrowDown" ? nextScope(scope) : prevScope(scope));
      setAt(0);
    } else if (e.key === "ArrowDown" || (ctrl && e.key.toLowerCase() === "r")) {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (ctrl && e.key.toLowerCase() === "s") {
      e.preventDefault();
      setScope(nextScope(scope));
      setAt(0);
    }
  };

  return (
    <section
      aria-label={t("main.history.title")}
      data-omc-history-search=""
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: "8px 10px",
        borderBottom: `1px solid ${T.border}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {/* The keys live on the field: it holds the focus while the card is open, and a row
            click closes the card, so nothing else here ever takes a keystroke. */}
        <SearchField
          value={query}
          onChange={(next) => {
            setQuery(next);
            setAt(0);
          }}
          onKeyDown={onKey}
          placeholder={t("main.history.placeholder")}
          label={t("main.history.title")}
          hook="data-omc-history-query"
          inputProps={historyCombo(listId, rows.length, at)}
          style={{ flex: 1 }}
        />
        <button
          type="button"
          data-omc-history-scope={scope}
          // The name starts with the visible scope (WCAG 2.5.3), so a voice command that says what
          // the button shows reaches it.
          aria-label={t("main.history.scopeLabel", { scope: t(SCOPE_KEY[scope]) })}
          title={t("main.history.scopeTip")}
          onClick={() => {
            setScope(nextScope(scope));
            setAt(0);
          }}
          style={SCOPE_BUTTON}
        >
          {t(SCOPE_KEY[scope])}
        </button>
      </div>
      <div
        ref={listRef}
        id={listId}
        data-omc-history-rows=""
        // The loading and no-match lines are not options, so the role comes with the rows.
        role={rows.length > 0 ? "listbox" : undefined}
        aria-label={rows.length > 0 ? t("main.history.title") : undefined}
        style={{ maxHeight: SHOWN * 28, overflowY: "auto" }}
      >
        {entries === undefined ? (
          <span style={{ ...meta, padding: "2px 0" }}>{t("loading")}</span>
        ) : rows.length === 0 ? (
          <span style={{ ...meta, padding: "2px 0" }}>{t("main.history.none")}</span>
        ) : (
          // Every entry is drawn and a key only hides the ones that do not match: a row added or taken
          // out restyles the whole conversation (body-layer.ts), a quarter of a second a key on a phone.
          entries.map((row) => {
            const i = placeOf.get(row);

            return (
              <button
                key={`${row.time}:${row.text}`}
                type="button"
                id={i === undefined ? undefined : historyOptionId(listId, i)}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native <option> lives only in a <select>, which cannot hold the field's keys or draw a styled row
                role="option"
                aria-selected={row === picked}
                data-omc-history-row={i}
                tabIndex={-1}
                onMouseEnter={() => setAt(i ?? 0)}
                onClick={() => {
                  setAt(i ?? 0);
                  setDraft(row.text);
                  close();
                }}
                style={{
                  ...rowBtn,
                  ...(i === undefined && { display: "none" }),
                  width: "100%",
                  height: 28,
                  padding: "0 8px",
                  fontSize: 13,
                  background: row === picked ? T.hover : "transparent",
                }}
              >
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    textAlign: "left",
                  }}
                >
                  {row.text}
                </span>
              </button>
            );
          })
        )}
      </div>
      {/* The field's aria-activedescendant reads each picked row; this line says how many match. */}
      <LiveNote text={historyCountText(entries !== undefined, rows.length)} />
      {/* Keyboard keys only: phone-style.ts hides the line on a touch screen. */}
      <div data-omc-history-keys="" style={{ ...meta, whiteSpace: "normal" }} aria-hidden="true">
        {t("main.history.keys")}
      </div>
      {error && <span style={{ ...meta, color: T.err }}>{error}</span>}
    </section>
  );
}
