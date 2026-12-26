// The switches and fields on the Settings "Oh My Claude" card from the browser's side, plus the two
// dock components that read the same hints. The entry renders them inside the card it builds.
import { blankSessionTarget, loadSessionDefault } from "./new-session-default.js";
import type { RememberedModel } from "./new-session-default.js";
import { ColourInput } from "./colour-input.js";
import { t, useLocale } from "./i18n.js";
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ROUTE,
  T,
  btn,
  readJson,
  select,
  inputStyle,
  DOCK_ATTR,
  ACCENT_TEXT,
  isClaudeSession,
  claudeProviderOf,
  openSessionId,
  numberOr,
  guard,
  nested,
  DOCK_CARD,
  errorText,
} from "./shared.js";
import { sameRead } from "./same-read.js";
import type { ClientCtx } from "./shared.js";
import { themeOf } from "./theme.js";
import { StarNudge } from "./update-pill.js";
import { livingModelId } from "../model-ids.js";
import { ConfirmButton } from "./tune.js";
import { ClaudeUpdateDetails } from "./claude-updates.js";
import { COMPACT_AT, COMPACT_AT_CHOICES, compactThreshold } from "./nudge.js";
import { BOXES_EVENT, SETTINGS_EVENT } from "./picker.js";
import { LiveNote } from "./live-note.js";
import { useReducedMotion } from "./reduced-motion.js";
import { newestWins, seed, subscribe } from "./events.js";
import type { EventData } from "./events.js";
import { useViewRead } from "./view-read.js";
import { CustomModelsEditor, putCustomModels } from "./custom-models.js";
import type { CustomModelEntry } from "./custom-models.js";
import { SizeSelect } from "./model-size.js";
import { RouteLine, routeNote } from "./route-line.js";
import type { BoxRoute } from "./route-line.js";
import { Switch } from "./switch.js";
import { useDshFiles } from "./dsh-files.js";
import type { ToolMode, ToolModeInfo } from "../rows-probe.js";
import { RECAP_AWAY_MS, RECAP_AWAY_CHOICES, recapAwayIn } from "./notices.js";
import { SETTINGS_SCOPES, SCOPE_LABELS } from "./settings.js";
// Type only, so nothing from the server half reaches the bundle: the row renders what the route
// answered, and the route is the only thing that knows how to work the answer out.
import type { ClaudeMdState } from "../switches.js";
import { contextDrops, maskedRows, MASTER_KEY, OFF_KEY } from "../context-sources.js";
import type { ChatFlowNode } from "../context-sources.js";
import { HINTS_EVENT, loadHints, useHintValue, writeHints, useHintFlag } from "./hints.js";
import { BoxColoursList } from "./box-colour-swatch.js";
import { isStyleElement } from "./dom-guards.js";

/** What the starter route answers: this session's own saved opener and the shared fallback. */
interface StarterReply {
  session: string;
  fallback: string;
}

/** Session ids this tab already applied a remembered model to, so a re-render never re-selects. */
const appliedModel = new Set<string>();

/**
 * On a blank session, select the Claude mount, model and effort this workspace last ran.
 *
 * Up to dsh 0.1.6 a new session arrived on whatever the picker last held, so this only had to
 * choose which Claude model. 0.1.7 makes each workspace's blank session ahead of time on the
 * deployment default (llama on this box) with no selection of its own, so the memory now sets
 * the provider as well: a workspace whose last Claude turn ran on a box's mount reopens on that
 * box, a local one reopens local (owner, 2026-09-22: "it should remember the last one used per
 * workspace, not reset to llama"). A blank the person has already switched by hand is left
 * alone, since a picked provider is a `next` selection dsh records. A row written before the
 * provider was stored names the model only and still needs the session to be Claude already.
 * The effort rides with the model, and where the workspace remembers nothing the box default from
 * the "Default for new Claude sessions" row applies instead (`blankSessionTarget` holds the order).
 * Once per session id per tab, and never once the session has a message.
 */
export function WorkspaceModelMemory({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useEffect(() => {
    let live = true;
    applyWorkspaceModel(ctx, sessionId, () => live);

    return () => {
      live = false;
    };
  }, [ctx, sessionId]);

  return null;
}

/** WorkspaceModelMemory's work, started once per mount: `live` answers false once the component
 *  has unmounted or moved to another session, and every await checks it before going on. */
function applyWorkspaceModel(ctx: ClientCtx, sessionId: string, live: () => boolean): void {
  const entry = ctx.sessions.list.getSnapshot()?.byId[sessionId];

  if (!entry || entry.blank === false || !entry.cwd) {
    return;
  }

  const current = claudeProviderOf(ctx, sessionId);
  const picked = entry.projectionValues?.modelSelection?.next?.provider;

  if (appliedModel.has(sessionId)) {
    return;
  }

  appliedModel.add(sessionId);

  const runApply = async () => {
    const hints = await loadHints();

    if (!live()) {
      return;
    }

    // The workspace's own memory first, the box default after it; blankSessionTarget holds the
    // order. Memory off reads as "nothing remembered", so the default then applies everywhere.
    const q = `cwd=${encodeURIComponent(entry.cwd ?? "")}`;

    const [saved, def] = await Promise.all([
      hints.workspaceModelOff === true
        ? Promise.resolve(undefined)
        : fetch(`${ROUTE}/workspace-model?${q}`)
            .then((r) => readJson<Partial<RememberedModel>>(r))
            .then((r): RememberedModel | undefined =>
              r.model ? { model: r.model, provider: r.provider, effort: r.effort } : undefined,
            ),
      loadSessionDefault(),
    ]);

    if (!live()) {
      return;
    }

    // Read again here, not only at mount: the reads above are async, and a click in the picker
    // during them is a pick this must not overwrite.
    const pickedNow =
      ctx.sessions.list.getSnapshot()?.byId[sessionId]?.projectionValues?.modelSelection?.next
        ?.provider ?? picked;

    const target = blankSessionTarget({ current, picked: pickedNow, saved, def });

    if (!target) {
      return;
    }

    const dir = ctx.modelDirectories.directoryFor(sessionId);
    const now = dir.store.getSnapshot().current;

    // Strict on the effort too: a target with none means the model's default, so a blank that
    // came up on the same model at another effort is still switched.
    if (
      now?.provider === target.provider &&
      now.model === target.model &&
      now.reasoningEffort === target.reasoningEffort
    ) {
      return;
    }

    if (!dir.select) {
      return;
    }

    const done = await dir.select(target);

    // dsh answers a failed selection rather than throwing. An effort the model does not take is
    // the likely cause (a default set before a model lost a level), so the model alone is tried
    // once more and the blank still opens on it.
    if (done && !done.ok && target.reasoningEffort !== undefined) {
      await dir.select({ provider: target.provider, model: target.model });
    }
  };

  // A session dsh has not bound yet throws from directoryFor (see claudeProviderOf); a route
  // that is not there answers an error. Neither is this component's problem to report.
  void runApply().catch(() => {});
}

/**
 * Put a session whose model id the lineup no longer has onto the form it still offers. The CLI
 * renames its picker rows between releases (2.1.274 lists Fable as `claude-fable-5-1` where 2.1.273
 * listed `claude-fable-5-1[1m]`), and a session keeps the id it was given in its own log, so its
 * composer seat read `claude-code/claude-fable-5-1[1m]`: dsh names a selection by finding it in the
 * catalog and prints the raw pair when it is not there (owner, 2026-09-17). Same model, new
 * spelling, so the repair is a plain select; never while a turn runs, since a model change makes the
 * next turn respawn the process. An id with no living form is left alone, and so is every session
 * on a box whose Claude Code goes through a router, where a missing row means something else.
 */
export function StaleModelRepair({ sessionId, ctx }: { sessionId: string; ctx: ClientCtx }) {
  useEffect(() => watchStaleModel(ctx, sessionId), [ctx, sessionId]);

  return null;
}

/** StaleModelRepair's watch on one session. Returns the cleanup that drops its two subscriptions,
 *  or `undefined` for a session this tab has not bound, which has nothing to watch. */
function watchStaleModel(ctx: ClientCtx, sessionId: string): (() => void) | undefined {
  let dir: ReturnType<ClientCtx["modelDirectories"]["directoryFor"]>;

  try {
    dir = ctx.modelDirectories.directoryFor(sessionId);
  } catch {
    return undefined; // unbound in this tab (see claudeProviderOf)
  }

  let settled = false;

  const repair = guard(() => {
    if (settled) {
      return;
    }

    const snap = dir.store.getSnapshot();
    const cur = snap.current;

    if (!cur?.provider.startsWith("claude-code")) {
      return;
    }

    const offered = snap.groups?.find((g) => g.id === cur.provider)?.models.map((m) => m.id);

    if (!offered || offered.length === 0) {
      return;
    } // the catalog has not loaded yet

    if (offered.includes(cur.model)) {
      settled = true;

      return;
    }

    if (ctx.sessions.list.getSnapshot()?.byId[sessionId]?.running) {
      return;
    }

    settled = true;
    const living = livingModelId(cur.model, offered);

    if (!living || !dir.select) {
      return;
    }

    const pick = dir.select;
    // Only on a box that talks to Anthropic. Behind a router the list is the router's: a model
    // missing from it is set aside, not renamed, and moving the session to its family's alias
    // would put it on whatever the router sends that alias to, for good. Where the state
    // cannot be told nothing is moved either. An older server sends no state and is repaired
    // as before; a failed read repairs nothing, and the next open asks again.
    void (async () => {
      try {
        const b = await readJson<{ models?: Array<PickerBox> }>(
          await sameRead(`${ROUTE}/models?all=1`),
        );

        const route = b.models?.find((box) => box.provider === cur.provider)?.route;

        if (route !== undefined && route.state !== "direct") {
          return;
        }

        // The read took a moment, and a turn may have started or the model been changed in
        // it. Either way this repair is off: left unsettled, the next store change (the turn
        // ending) runs it again from the top.
        const now = dir.store.getSnapshot().current;
        const moved = now?.provider !== cur.provider || now.model !== cur.model;

        if (moved || ctx.sessions.list.getSnapshot()?.byId[sessionId]?.running) {
          settled = false;

          return;
        }

        await pick({ provider: cur.provider, model: living });
      } catch {
        // a failed read repairs nothing; the next open asks again
      }
    })();
  });

  repair();
  // The directory store for the catalog arriving, the list store for the turn ending: a session
  // found mid-turn is repaired the moment it stops running.
  const offDir = dir.store.subscribe(repair);
  const offList = ctx.sessions.list.subscribe?.(repair);

  return () => {
    offDir();
    offList?.();
  };
}

/**
 * The prompt starter: a card above the composer on a session that has not been used yet, offering the
 * opening line saved for this session, or on a brand-new tab the last one saved anywhere, and
 * writing it into the composer without sending it, so it can be edited first. The card also saves the
 * current draft as the opener, and forgets it again. It hides the moment the session has a message or
 * the composer has text, so it never sits between the user and a prompt they are already writing.
 */
export function StarterCard({
  sessionId,
  ctx,
  draft,
  setDraft,
}: {
  sessionId: string;
  ctx: ClientCtx;
  draft: string;
  setDraft: (text: string) => void;
}) {
  useLocale();
  const [starter, setStarter] = useState<StarterReply | null>(null);
  const [note, setNote] = useState("");

  // A save from any tab is pushed (`starter`), and the stream's snapshot carries the opener when it
  // opens for this session, so the mount read waits on it; the read on the tab's return to view
  // stays as the fallback for a stream that is down. A new default arrives tab-wide and moves only
  // `fallback`, so a read that went out before it keeps the newer default (`fallbackOrder`).
  const [fallbackOrder] = useState(newestWins);
  // Session frames since a save went out; the save's own re-set yields to a newer frame.
  const [frameOrder] = useState(newestWins);
  // The newest tab-wide default, kept for a read that lands before the card has a value to move.
  const pushedFallback = useRef<string | undefined>(undefined);

  const wrote = useViewRead(
    sessionId,
    (fresh) => {
      const fallbackFresh = fallbackOrder.ask();
      fetch(`${ROUTE}/starter?session=${encodeURIComponent(sessionId)}`)
        .then((r) => readJson<StarterReply>(r))
        .then(
          (b) =>
            fresh() &&
            setStarter((cur) => ({
              session: b.session,
              fallback: fallbackFresh()
                ? b.fallback
                : (cur?.fallback ?? pushedFallback.current ?? b.fallback),
            })),
        )
        .catch(() => {}); // no store yet: the card simply does not appear
    },
    "starter",
  );

  useEffect(
    () =>
      subscribe("starter", (s, data) => {
        if (s === sessionId && data.session !== undefined) {
          const { session } = data;
          frameOrder.pushed();
          wrote();
          setStarter({ session, fallback: data.fallback });
        } else if (s === null) {
          fallbackOrder.pushed();
          pushedFallback.current = data.fallback;
          setStarter((cur) => (cur === null ? cur : { ...cur, fallback: data.fallback }));
        }
      }),
    [sessionId, wrote, frameOrder, fallbackOrder],
  );

  // The session on screen now, for a save that answers after the card moved to another one.
  const shownSession = useRef(sessionId);

  useEffect(() => {
    shownSession.current = sessionId;
  }, [sessionId]);

  // The card says what the store did, not what the click did: a save that never reached the route
  // has to say so, or the opener is quietly gone by the next tab.
  const save = (text: string) => {
    wrote();
    setStarter({ session: text, fallback: text });
    setNote(t("main.settings.saving"));
    const noFrameSince = frameOrder.ask();
    // Never rejects: a save that failed to send says so in the note.
    void (async () => {
      try {
        const r = await fetch(`${ROUTE}/starter`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId, text }),
        });

        // A read sent while the save was out may have answered with the opener from before it.
        // Not after a switch to another session: this card then shows that session's opener.
        // Nor after the store's own value arrived on the stream, which is newer than this text.
        if (r.ok && shownSession.current === sessionId && noFrameSince()) {
          wrote();
          setStarter({ session: text, fallback: text });
        }

        setNote(r.ok ? t("main.starter.saved") : t("main.starter.saveFailed"));
      } catch {
        setNote(t("main.starter.saveFailed"));
      } finally {
        setTimeout(() => setNote(""), 1600);
      }
    })();
  };

  // Only on an unused session: dsh's own `blank` bit, which is false as soon as the session has a
  // message. `!== false` rather than `=== true` so a session missing from the snapshot (the moment a
  // tab opens) still counts as blank.
  const blank = ctx.sessions.list.getSnapshot()?.byId[sessionId]?.blank !== false;

  if (!blank || starter === null) {
    return null;
  }

  const opener = starter.session || starter.fallback;
  const busy = draft !== "" && draft !== opener; // they are writing something of their own

  const saveLabel =
    note !== "" ? note : busy ? t("main.starter.saveDraft") : t("main.starter.saved");

  const chip: CSSProperties = {
    ...btn,
    fontSize: 12,
    lineHeight: "16px",
    padding: "2px 8px",
    borderRadius: 999,
    border: `1px solid ${T.border}`,
    background: "transparent",
    flex: "none",
  };

  const clipped: CSSProperties = {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  };

  return (
    <div {...{ [DOCK_ATTR]: "1" }} style={DOCK_CARD}>
      <div
        // One row, always: the opener and the hint shrink with an ellipsis and the buttons keep
        // their width, so a long draft never wraps the row and shoves the buttons under it.
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "nowrap",
          fontSize: 12,
          color: T.faint,
          minWidth: 0,
          // Chip height (16 px line + 2 px padding and 1 px border each side) is the row's floor,
          // so the Save draft chip appearing on the first keystroke does not grow the row and
          // push the composer down.
          minHeight: 22,
        }}
      >
        {opener === "" || busy ? (
          <span style={clipped}>{t("main.starter.empty")}</span>
        ) : (
          <>
            <button
              type="button"
              style={{ ...chip, ...clipped, flex: "0 1 auto" }}
              onClick={() => setDraft(opener)}
              title={opener}
            >
              {opener}
            </button>
            <span style={clipped}>{t("main.starter.fills")}</span>
          </>
        )}
        <span style={{ flex: "1 1 auto" }} />
        <Slide open={draft !== ""}>
          <button
            type="button"
            style={chip}
            onClick={() => save(draft)}
            title={t("main.starter.saveTitle")}
            // Greyed while the composer already matches the saved opener, and while a save runs.
            disabled={!busy || note !== ""}
          >
            {/* Every label the chip can show shares one cell, so Saving… and Saved do not resize it. */}
            <span style={{ display: "inline-grid" }}>
              {[
                t("main.starter.saveDraft"),
                t("main.settings.saving"),
                t("main.starter.saved"),
                t("main.starter.saveFailed"),
              ].map((text) => (
                <span
                  key={text}
                  style={{
                    gridArea: "1 / 1",
                    visibility: text === saveLabel ? "visible" : "hidden",
                  }}
                >
                  {text}
                </span>
              ))}
            </span>
          </button>
        </Slide>
        {/* The chip's label swaps by visibility, which a screen reader does not hear change. */}
        <LiveNote text={note} />
        <Slide open={opener !== ""}>
          <ConfirmButton
            label={t("main.starter.forget")}
            style={chip}
            disabled={opener === ""}
            onAct={() => save("")}
          />
        </Slide>
      </div>
    </div>
  );
}

/** Width of one starter-row chip eased in and out. The wrapper is a one-column grid whose column
 *  goes 0fr to 1fr, which is animatable, so a chip appearing or leaving slides its neighbours over
 *  instead of shoving them. Closed, a negative margin swallows the row gap the empty wrapper would
 *  still claim, and `visibility` drops it from the tab order, delayed on close so the slide is seen. */
const SLIDE_MS = 200;

/** Reveal a starter-row chip with a slide animation, collapsing its neighbour via a zero-width
 *  column and dropping it from the tab order when closed. */
function Slide({ open, children }: { open: boolean; children: ReactNode }) {
  const ms = useReducedMotion() ? 0 : SLIDE_MS;

  return (
    <span
      style={{
        display: "grid",
        gridTemplateColumns: open ? "1fr" : "0fr",
        opacity: open ? 1 : 0,
        visibility: open ? "visible" : "hidden",
        marginLeft: open ? 0 : -6,
        flex: "none",
        transition: `grid-template-columns ${ms}ms ease, opacity ${ms}ms ease, margin-left ${ms}ms ease, visibility 0s ${open ? 0 : ms}ms`,
      }}
    >
      <span style={{ minWidth: 0, overflow: "hidden", display: "flex" }}>{children}</span>
    </span>
  );
}

/** One theme group's checkbox: checked means on; the flag is the group's off key. */
function ThemeGroupBox({ flag, group, label }: { flag: string; group: string; label: string }) {
  const [off, setOff] = useHintFlag(flag);

  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
      <input
        type="checkbox"
        data-omc-theme-group={group}
        checked={!off}
        onChange={(e) => setOff(!e.target.checked)}
      />
      {label}
    </label>
  );
}

/** The settings row for plan limit warnings: one switch for both, and a Customize fold to keep one
 *  without the other. On by default; the flags live in the box's hints store like every switch. */
export function LimitWarningsSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("limitWarningsOff");
  const [ringOff, setRingOff] = useHintFlag("limitRingOff");
  const [noticeOff, setNoticeOff] = useHintFlag("limitNoticeOff");

  return (
    <>
      <div
        data-omc-limit-warnings=""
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
          <div>{t("main.settingsUi.limitTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.limitDesc")}</div>
        </div>
        <Switch
          on={!off}
          onChange={(next) => setOff(!next)}
          label={t("main.settingsUi.limitTitle")}
        />
      </div>
      {!off && (
        <details data-omc-limit-custom="" style={NESTED}>
          <summary style={{ cursor: "pointer", color: T.muted }}>
            {t("main.settingsUi.customize")}
          </summary>
          <div
            style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0 0 16px" }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                data-omc-limit-ring=""
                checked={!ringOff}
                onChange={(e) => setRingOff(!e.target.checked)}
              />
              {t("main.settingsUi.tintRing")}
              <span style={{ color: T.faint, fontSize: 12 }}>
                {t("main.settingsUi.tintRingHint")}
              </span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                data-omc-limit-notice=""
                checked={!noticeOff}
                onChange={(e) => setNoticeOff(!e.target.checked)}
              />
              {t("main.settingsUi.noticeComposer")}
              <span style={{ color: T.faint, fontSize: 12 }}>
                {t("main.settingsUi.noticeHint")}
              </span>
            </label>
          </div>
        </details>
      )}
    </>
  );
}

/** The star nudge under the heading, hidden for good once dismissed. The flag is box-wide, not
 *  per-browser: someone who hid this line meant to hide it, not to hide it on one laptop. */
export function StarLine() {
  const [off, setOff] = useHintFlag("starOff");

  if (off) {
    return null;
  }

  return <StarNudge onDismiss={() => setOff(true)} />;
}

/** The Claude look: the master switch first under the section title, then a fold with one checkbox
 *  per group and the accent colour. Box-wide in the hints store like the switches under it;
 *  applyTheme repaints on the hints event the setters dispatch, so nothing here touches the DOM. */
export function ThemeSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("themeOff");
  const [accent, setAccent] = useHintValue("themeAccent");
  const hints: Record<string, boolean | number> = {};

  if (accent !== undefined) {
    hints.themeAccent = accent;
  }

  const hex = themeOf(hints).accent;

  return (
    <>
      <div
        data-omc-theme-switch=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: off ? 12 : 4,
        }}
      >
        <div>
          <div>{t("main.settingsUi.themeTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.themeDesc")}</div>
        </div>
        <Switch
          on={!off}
          onChange={(next) => setOff(!next)}
          label={t("main.settingsUi.themeTitle")}
        />
      </div>
      {!off && (
        <details data-omc-theme-custom="" style={NESTED}>
          <summary style={{ cursor: "pointer", color: T.muted }}>
            {t("main.settingsUi.customize")}
          </summary>
          <div
            style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0 0 16px" }}
          >
            <ThemeGroupBox flag="themeRowOff" group="row" label={t("main.settingsUi.groupRow")} />
            <ThemeGroupBox
              flag="themeProseOff"
              group="prose"
              label={t("main.settingsUi.groupProse")}
            />
            <ThemeGroupBox
              flag="themeComposerOff"
              group="composer"
              label={t("main.settingsUi.groupComposer")}
            />
            <ThemeGroupBox
              flag="themeModelsOff"
              group="models"
              label={t("main.settingsUi.groupModels")}
            />
            <ThemeGroupBox
              flag="themeSendOff"
              group="send"
              label={t("main.settingsUi.groupSend")}
            />
            <ThemeGroupBox
              flag="themePanelOff"
              group="panel"
              label={t("main.settingsUi.groupPanel")}
            />
            <ThemeGroupBox
              flag="themeRainbowOff"
              group="rainbow"
              label={t("main.settingsUi.groupRainbow")}
            />
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              {t("main.settingsUi.accent")}
              <ColourInput
                data-omc-theme-accent=""
                label={t("main.settingsUi.accentColour")}
                value={hex}
                onPick={setAccent}
              />
              {accent !== undefined && (
                <button
                  type="button"
                  style={btn}
                  data-omc-theme-reset=""
                  onClick={() => setAccent(null)}
                >
                  {t("main.settingsUi.reset")}
                </button>
              )}
            </label>
            <BoxColoursList />
          </div>
        </details>
      )}
    </>
  );
}

/** The settings switch for Ask in the selection popover, under the prompt-starter switch.
 *  Box-wide, like it. */
export function SelectionSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("selectionOff");

  return (
    <div
      data-omc-selection-switch=""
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
        <div>{t("main.settingsUi.selectionTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.selectionDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(next) => setOff(!next)}
        label={t("main.settingsUi.selectionTitle")}
      />
    </div>
  );
}

/** The settings switch for the prompt-starter dock, under the Claude look switch. */
export function StarterSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("starterOff");

  return (
    <div
      data-omc-starter-switch=""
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
        <div>{t("main.settingsUi.starterTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.starterDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(next) => setOff(!next)}
        label={t("main.settingsUi.starterTitle")}
      />
    </div>
  );
}

/** What each dsh block cost on the last turn in this workspace, in characters. Read once when the
 *  card renders, which is when Settings opens; nothing polls. A workspace that has not run a turn
 *  yet answers nothing, and a row with no number shows no number rather than a zero: zero would
 *  claim dsh sent nothing, and not knowing is not the same claim. */
function useContextSizes(ctx: ClientCtx): Record<string, number> | null {
  const [sizes, setSizes] = useState<Record<string, number> | null>(null);
  const snap = ctx.sessions.list.getSnapshot();
  const open = openSessionId(ctx);
  const cwd = (open ? snap?.byId[open]?.cwd : "") ?? "";
  useEffect(() => {
    let live = true;

    const run = async () => {
      const reply = await readJson<{ sizes?: Record<string, number> }>(
        await fetch(`${ROUTE}/context-sizes?cwd=${encodeURIComponent(cwd)}`),
      );

      if (live) {
        setSizes(reply.sizes ?? null);
      }
    };

    // A box whose server predates this route answers an error; the card is still usable without
    // the numbers, so it stays quiet rather than showing the owner a failure they cannot act on.
    if (cwd) {
      void run().catch(() => {});
    }

    return () => {
      live = false;
    };
  }, [cwd]);

  return sizes;
}

/** What Claude Code loads for itself in this workspace, and whether anything turns it off. Read
 *  once beside the sizes, from the same open. The whole answer is worked out on the box: the count
 *  and total come from the files, and the on/off from that box's settings files plus, for a local
 *  box, dsh's own environment. Null while it is in flight, on a card with no session behind it, or
 *  on a box whose server predates the route, and the row reads as loaded in all three: that is what
 *  a Claude Code session does on a fresh box. */
function useClaudeMd(ctx: ClientCtx): ClaudeMdState | null {
  const [state, setState] = useState<ClaudeMdState | null>(null);
  const snap = ctx.sessions.list.getSnapshot();
  const id = openSessionId(ctx) ?? "";
  const cwd = (id ? snap?.byId[id]?.cwd : "") ?? "";
  // A second account or a named ssh box keeps its own settings files, so the box has to be named;
  // `cwd` alone resolves a remote workspace but not which instance the session is bound to.
  const provider = id ? (claudeProviderOf(ctx, id) ?? "") : "";
  useEffect(() => {
    let live = true;

    const run = async () => {
      const onBox = provider ? `&provider=${encodeURIComponent(provider)}` : "";

      const reply = await readJson<ClaudeMdState>(
        await fetch(`${ROUTE}/claude-md?cwd=${encodeURIComponent(cwd)}${onBox}`),
      );

      if (live) {
        setState(reply);
      }
    };

    // The settings editor and the Claude updates card on the same page write the files this answer
    // is worked out from (`CLAUDE_CODE_DISABLE_CLAUDE_MDS` in `env`), so read again after either.
    const again = () => void run().catch(() => {});

    if (cwd) {
      again();
      window.addEventListener(SETTINGS_EVENT, again);
    }

    return () => {
      live = false;
      window.removeEventListener(SETTINGS_EVENT, again);
    };
  }, [cwd, provider]);

  return state;
}

/** The sentence beside the CLAUDE.md row. Long only where it has to be: almost nobody disables
 *  these files, so the loaded state says the one thing a reader needs and the off states, which are
 *  the ones worth acting on, name the variable and where it was set. The key is named rather than
 *  linked on purpose: the settings editor below this card is mounted once per box, so a jump would
 *  have to guess which, and the name is greppable on a box this panel is not open on. */
function claudeMdWhy(state: ClaudeMdState | null): string {
  const by = state?.disabledBy;

  if (by === undefined) {
    return t("main.settingsUi.claudeMdLoaded");
  }

  const scope = SETTINGS_SCOPES.find((s) => s === by);

  return scope === undefined
    ? t("main.settingsUi.claudeMdOffEnv")
    : t("main.settingsUi.claudeMdOffScope", { scope: SCOPE_LABELS[scope] });
}

/** One measured size, beside the row it belongs to. Thousands are rounded to one decimal because
 *  the exact character count of a block nobody can edit is noise; the order of magnitude is the
 *  decision. */
function ContextSize({
  source,
  chars,
  files,
}: {
  source: string;
  chars: number | undefined;
  /** Shown before the size where one block is really several files. It is the whole explanation for
   *  a total larger than the file the reader is thinking of, without listing paths the Instructions
   *  tab already lists. */
  files?: number;
}) {
  useLocale();

  if (chars === undefined) {
    return null;
  }

  const shown = chars >= 1000 ? `${(chars / 1000).toFixed(1)}k` : String(chars);

  const howMany =
    files === undefined
      ? ""
      : t(files === 1 ? "main.settingsUi.filesOne" : "main.settingsUi.filesOther", { n: files });

  return (
    <span data-omc-context-size={source} style={{ color: T.faint, fontSize: 12 }}>
      {" "}
      {howMany}
      {t("main.settingsUi.chars", { n: shown })}
    </span>
  );
}

/** One block the switches can withhold: checked means dsh sends it, and the flag is that block's
 *  off key, so a box that has never opened this card behaves as it did before the card existed. */
function ContextBox({
  source,
  label,
  flag,
  chars,
}: {
  source: string;
  label: string;
  flag: string;
  chars: number | undefined;
}) {
  const [off, setOff] = useHintFlag(flag);

  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
      <input
        type="checkbox"
        data-omc-context={source}
        checked={!off}
        onChange={(e) => setOff(!e.target.checked)}
      />
      <span>
        {label}
        <ContextSize source={source} chars={chars} />
      </span>
    </label>
  );
}

/** A block this card cannot move, drawn disabled with the reason beside it rather than in a title,
 *  so it is not mouse-only. Listing it is the point: a block that vanishes from the list is worse
 *  than one the owner can see and not turn off. Checked means it reaches Claude Code; the one row
 *  that draws clear is dsh's system prompt, which the adapter has always dropped. It is backed by
 *  no hint key at all, so there is nothing here for a later edit to wire up by mistake. */
function ContextFixed({
  source,
  label,
  why,
  chars,
  files,
  checked = true,
}: {
  source: string;
  label: string;
  why: string;
  chars: number | undefined;
  files?: number;
  checked?: boolean;
}) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: T.muted }}>
      <input
        type="checkbox"
        data-omc-context={source}
        checked={checked}
        disabled
        aria-disabled="true"
        readOnly
      />
      <span>
        {label}
        <ContextSize source={source} chars={chars} files={files} />
        <span style={{ color: T.faint, fontSize: 12 }}>: {why}</span>
      </span>
    </label>
  );
}

/** What dsh adds to every prompt besides what the owner typed: the master switch, then a fold with
 *  one checkbox per block the plugin can withhold and one disabled row per block it cannot. The
 *  keys go to the box's hints store, and the adapter reads them when it assembles a turn, so a
 *  session already running keeps whatever it was sent before the switch moved. */
export function ContextSwitch({ ctx }: { ctx: ClientCtx }) {
  useLocale();
  const [on, setOn] = useHintFlag(MASTER_KEY);
  const off = !on;
  const sizes = useContextSizes(ctx);
  const claudeMd = useClaudeMd(ctx);
  const onDshFiles = useDshFiles(ctx, openSessionId(ctx))?.on === true;

  // The switchable blocks and nothing else; on dsh's files the instructions are not one. The runtime snapshot, the tools guidance and the
  // CLAUDE.md copy are all still sent (or already dropped) whatever this switch says, so counting
  // them here would promise a saving the switch cannot deliver.
  const instructions = onDshFiles ? undefined : sizes?.instructions;

  const savable =
    instructions !== undefined || sizes?.skills !== undefined
      ? (instructions ?? 0) + (sizes?.skills ?? 0)
      : undefined;

  return (
    <>
      <div
        data-omc-context-switch=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: off ? 12 : 4,
        }}
      >
        <div>
          <div>{t("main.settingsUi.contextTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.contextDesc")}</div>
          {/* The sizes are measured before any switch drops a block, so the number holds in both
              states and only the tense changes: off, it is what the switch is already keeping out.
              "Going by" rather than "on", because the switch may have moved since that turn ran. */}
          {savable !== undefined && (
            <div style={{ color: T.faint, fontSize: 12, marginTop: 2 }}>
              {off ? t("main.settingsUi.offIsSaving") : t("main.settingsUi.offWouldSave")}
              <ContextSize source="total" chars={savable} />
              {t("main.settingsUi.aTurnGoingBy")}
            </div>
          )}
        </div>
        <Switch on={on} onChange={setOn} label={t("main.settingsUi.contextTitle")} />
      </div>
      {!off && (
        <details data-omc-context-custom="" style={NESTED}>
          <summary style={{ cursor: "pointer", color: T.muted }}>
            {t("main.settingsUi.customize")}
          </summary>
          <div
            style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0 0 16px" }}
          >
            <div style={{ color: T.muted, fontSize: 12 }}>{t("main.settingsUi.whatDshAdds")}</div>
            {onDshFiles ? (
              <ContextFixed
                source="instructions"
                label={t("main.settingsUi.ctxInstructions")}
                why={t("main.settingsUi.ctxInstructionsWhy")}
                chars={sizes?.instructions}
              />
            ) : (
              <ContextBox
                source="instructions"
                flag={OFF_KEY.instructions}
                label={t("main.settingsUi.ctxInstructions")}
                chars={sizes?.instructions}
              />
            )}
            <ContextBox
              source="skills"
              flag={OFF_KEY.skills}
              label={t("main.settingsUi.ctxSkills")}
              chars={sizes?.skills}
            />
            <ContextFixed
              source="runtime"
              label={t("main.settingsUi.ctxRuntime")}
              why={t("main.settingsUi.ctxRuntimeWhy")}
              chars={sizes?.runtime}
            />
            <ContextFixed
              source="tools"
              label={t("main.settingsUi.ctxTools")}
              why={t("main.settingsUi.ctxToolsWhy")}
              chars={sizes?.tools}
            />
            <div style={{ color: T.muted, fontSize: 12, marginTop: 6 }}>
              {t("main.settingsUi.whatClaudeLoads")}
            </div>
            <ContextFixed
              source="claudemd"
              label={t("main.settingsUi.ctxClaudeMd")}
              why={onDshFiles ? t("main.settingsUi.claudeMdOffDsh") : claudeMdWhy(claudeMd)}
              chars={claudeMd?.chars}
              files={claudeMd?.files}
              checked={claudeMd?.disabledBy === undefined && !onDshFiles}
            />
            <div style={{ color: T.muted, fontSize: 12, marginTop: 6 }}>
              {t("main.settingsUi.whatDshWritesNeverSends")}
            </div>
            <ContextFixed
              source="system"
              label={t("main.settingsUi.ctxSystem")}
              why={t("main.settingsUi.ctxSystemWhy")}
              chars={undefined}
              checked={false}
            />
            <div style={{ color: T.faint, fontSize: 12, marginTop: 6 }}>
              {t("main.settingsUi.ctxCaption")}
            </div>
          </div>
        </details>
      )}
    </>
  );
}

/** The part of dsh's chat publication the row mask reads: the render order, and a keyed reader for
 *  the rows. dsh ships the full contract to its own packages only, so the shape is named here. */
type ChatFlow = {
  readonly order: ReadonlyArray<string>;
  readonly nodes: { get: (key: string) => ChatFlowNode | undefined };
};

const ROW_MASK_STYLE_ID = "dsh-oh-my-claude-context-rows";

/** Per mount and session, whether its turns pass dsh's system prompt on: the mount's
 *  `systemPrompt: dsh`, or engine mode for the session's dsh mode. Dropped on `HINTS_EVENT`, since a
 *  mode ticked or cleared there moves its sessions in or out of engine mode. */
const promptModes = new Map<string, Promise<boolean>>();

/** The newest exact system-prompt frame per session. The row that asks mounts with the chat's
 *  rows, usually after the stream's snapshot went by, so the frame is kept for it here. The server
 *  sends only exact frames (none for a blank session under engine mode, which reads). Cleared with
 *  `promptModes` on `HINTS_EVENT`. A hot reload brings a new module and a new stream registry. */
const promptFrames = new Map<string, EventData["system-prompt"]>();

subscribe("system-prompt", (session, data) => {
  if (session === null) {
    return;
  }

  if (data.exact) {
    promptFrames.set(session, data);
  } else {
    promptFrames.delete(session);
  }
});

/** Whether `frame` says mount `provider` sends dsh's system prompt. */
const promptSentIn = (frame: EventData["system-prompt"], provider: string): boolean =>
  (Object.hasOwn(frame.modes, provider) ? frame.modes[provider] : frame.fallback) === "dsh";

/** Whether session `sessionId` on mount `provider` sends dsh's system prompt to Claude; false until
 *  the answer lands, and false on a failed read, which keeps the row folded as it always was.
 *  Asked only once the session has rows (`started`): a blank session has no mode on the server
 *  yet, so an earlier answer would be the mount's alone. Re-read when the hints store changes, so
 *  ticking the session's mode for engine mode shows. */
function useSystemPromptSent(
  provider: string | undefined,
  sessionId: string | undefined,
  started: boolean,
): boolean {
  // The answer is kept with the key it is for, so a tab that moves to another session never shows
  // the last one's until its own read lands.
  const [sent, setSent] = useState<{ key: string; value: boolean } | undefined>();
  const key = `${provider}\n${sessionId}`;
  useEffect(() => {
    let live = true;
    // Newest read wins: a hints change starts a fresh read, and the one still out from before it
    // must not land after and put the old answer back.
    let latest = 0;

    /** The read the stream answers in its place, while one waits on the opening stream. */
    let cancelRead: (() => void) | undefined;

    /** Puts this key's answer on screen, asking the server only when no read is cached. While the
     *  stream is opening for the session, its snapshot answers instead (see the subscription). */
    const show = () => {
      if (provider === undefined || sessionId === undefined || !started) {
        return;
      }

      latest += 1;
      const mine = latest;
      const cached = promptModes.get(key);

      if (cached !== undefined) {
        void cached.then((value) => live && mine === latest && setSent({ key, value }));

        return;
      }

      const frame = promptFrames.get(sessionId);

      if (frame !== undefined) {
        const value = promptSentIn(frame, provider);
        promptModes.set(key, Promise.resolve(value));
        setSent({ key, value });

        return;
      }

      cancelRead?.();
      cancelRead = seed("system-prompt", sessionId, (fresh) => {
        const q = `provider=${encodeURIComponent(provider)}&session=${encodeURIComponent(sessionId)}`;

        const read = fetch(`${ROUTE}/system-prompt?${q}`)
          .then((r) => readJson<{ mode?: string }>(r))
          .then((r) => r.mode === "dsh")
          .catch(() => {
            promptModes.delete(key);

            return false;
          });

        promptModes.set(key, read);
        void read.then((value) => live && mine === latest && fresh() && setSent({ key, value }));
      });
    };

    const changed = () => {
      promptModes.clear();
      promptFrames.clear();
      show();
    };

    // The snapshot answers for every mount; this row takes its own. Only once the session has
    // rows: a blank session has no preset yet, so the answer would be the mount's alone.
    const offSnapshot = subscribe("system-prompt", (session, data) => {
      if (session !== sessionId || provider === undefined || !started || !data.exact || !live) {
        return;
      }

      const value = promptSentIn(data, provider);
      latest += 1;
      promptModes.set(key, Promise.resolve(value));
      setSent({ key, value });
    });

    show();
    window.addEventListener(HINTS_EVENT, changed);

    return () => {
      live = false;
      cancelRead?.();
      offSnapshot();
      window.removeEventListener(HINTS_EVENT, changed);
    };
  }, [provider, sessionId, key, started]);

  return sent?.key === key && sent.value;
}

/**
 * Fold away the chat rows that describe context Claude Code never received. dsh logs every block it
 * assembled and draws a row per block, so a session with the switches off still shows an
 * "Instructions from" row and a "System prompt" row for text this plugin dropped at the seam. That
 * reads as a receipt and it is not one.
 *
 * Renderless, and it writes one sheet rather than touching dsh's DOM: the rows are named by
 * `data-chat-flow-key`, the key dsh's own projection put on the row, so nothing here depends on a
 * generated class name or on the row's text. Only a session running on this plugin's provider is
 * masked; dsh sends all of it to everyone else, and their rows are true.
 */

export function ContextRowMask({
  sessionId,
  ctx,
  useChat,
}: {
  sessionId?: string;
  ctx: ClientCtx;
  useChat?: ChatHook;
}) {
  // Without dsh's chat hook there are no rows to read, so nothing to mask.
  return useChat ? <ChatRowMask sessionId={sessionId} ctx={ctx} useChat={useChat} /> : null;
}

/** dsh's hook onto the conversation's rows, handed to the dock slot. */
type ChatHook = <S>(pick: (chat: ChatFlow) => S, eq?: (a: S, b: S) => boolean) => S;

/** ContextRowMask once dsh has handed it the chat hook: writes the sheet that hides the rows for
 *  context this plugin kept from the CLI, and clears it on unmount. */
function ChatRowMask({
  sessionId,
  ctx,
  useChat,
}: {
  sessionId?: string;
  ctx: ClientCtx;
  useChat: ChatHook;
}) {
  const [on] = useHintFlag(MASTER_KEY);
  const [instructionsOff] = useHintFlag(OFF_KEY.instructions);
  const [skillsOff] = useHintFlag(OFF_KEY.skills);
  // oxlint-disable-next-line react/hooks -- dsh hands its selector hooks in as slot props (SessionStandardProps), and one slot mount always gets the same hook.
  const order = useChat((chat) => chat.order);
  // oxlint-disable-next-line react/hooks -- dsh hands its selector hooks in as slot props (SessionStandardProps), and one slot mount always gets the same hook.
  const nodes = useChat((chat) => chat.nodes);
  const mine = sessionId !== undefined && isClaudeSession(ctx, sessionId);
  const provider = sessionId === undefined ? undefined : claudeProviderOf(ctx, sessionId);
  const promptSent = useSystemPromptSent(provider, sessionId, order.length > 0);
  const onDshFiles = useDshFiles(ctx, mine ? sessionId : undefined)?.on === true;
  // The node map is a new object on every streamed chunk, and the walk below visits every row in
  // the conversation, so keying the memo on the map made a long turn quadratic in the length of
  // the transcript. What decides a row's masking is its source kind, fixed when the row is made,
  // so the walk re-runs when a row is added or removed (`order`) and not when one grows.
  const nodesRef = useRef(nodes);

  // Every chunk swaps the map; keeping the newest in the ref costs nothing, and the walk below
  // reads it from there.
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    const current = nodesRef.current;

    const masked = !mine
      ? []
      : maskedRows(
          order,
          (key) => current.get(key),
          contextDrops(
            {
              [MASTER_KEY]: on,
              [OFF_KEY.instructions]: instructionsOff,
              [OFF_KEY.skills]: skillsOff,
            },
            onDshFiles,
          ),
          promptSent,
        );

    const existing = document.getElementById(ROW_MASK_STYLE_ID);
    const el = isStyleElement(existing) ? existing : document.createElement("style");
    el.id = ROW_MASK_STYLE_ID;

    // A key is dsh's to shape, so it is escaped for the attribute string rather than trusted.
    const css =
      masked.length === 0
        ? ""
        : `${masked
            .map((key) => `[data-chat-flow-key="${key.replaceAll(/["\\]/g, String.raw`\$&`)}"]`)
            .join(",")}{display:none}`;

    if (el.textContent !== css) {
      el.textContent = css;
    }

    if (!existing) {
      document.head.append(el);
    }

    // Cleared rather than removed on unmount: leaving the rules behind would hide rows in whatever
    // session the tab moves to next, which may be another provider's.
    return () => {
      el.textContent = "";
    };
  }, [mine, order, on, instructionsOff, skillsOff, promptSent, onDshFiles]);

  return null;
}

/** The settings switch for the update notice. The flag lives in the box's hints store, which the
 *  server reads before it asks npm: off means no registry read at all, not a hidden pill. */
export function UpdateNoticeSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("updateCheckOff");

  return (
    <div
      data-omc-update-switch=""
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
        <div>{t("main.settingsUi.updateNoticeTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.updateNoticeDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(next) => setOff(!next)}
        label={t("main.settingsUi.updateNoticeTitle")}
      />
    </div>
  );
}

/** A fold nested under a Settings row: indented behind a thin rule, the look the update options
 *  have, so what belongs to the row above reads as its child. */
const NESTED: CSSProperties = { ...nested, marginBottom: 12, fontSize: 13 };

/** The settings switch for the whole Claude Code update feature, with its channel, auto-update and
 *  history under it while it is on. The flag lives in the box's hints store and the server reads it
 *  before every check: off means no pointer read, no card and no install, on every box. */
export function ClaudeUpdateSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("claudeUpdateOff");

  return (
    <>
      <div
        data-omc-claude-update-switch=""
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
          <div>{t("main.settingsUi.claudeUpdateTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>
            {t("main.settingsUi.claudeUpdateDesc")}
          </div>
        </div>
        <Switch
          on={!off}
          onChange={(next) => setOff(!next)}
          label={t("main.settingsUi.claudeUpdateTitle")}
        />
      </div>
      {!off && <ClaudeUpdateDetails />}
    </>
  );
}

/** Store the proxy answer as both hint keys in one write: `false` clears a key, so the pair only
 *  ever holds the chosen answer ("on", "off" or "auto", which clears both). */
const chooseProxyFirstParty = (next: string) =>
  writeHints({ proxyFirstParty: next === "on", proxyFirstPartyOff: next === "off" });

/**
 * The settings control for a proxy in front of api.anthropic.com: Auto, On or Off.
 *
 * Auto asks the base URL itself, so the common case needs no decision: a proxy that forwards
 * answers an unauthenticated request with Anthropic's own error and request id. The other two are
 * answers a person gave, and detection never overrides one: an endpoint that starts reading as
 * Anthropic must not turn this back on for someone who turned it off.
 */
export function ProxyFirstPartySwitch() {
  useLocale();
  const [on] = useHintFlag("proxyFirstParty");
  const [off] = useHintFlag("proxyFirstPartyOff");
  const mode = on ? "on" : off ? "off" : "auto";

  return (
    <>
      <div
        data-omc-proxy-first-party-switch=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: 4,
        }}
      >
        <div>
          <div>{t("main.settingsUi.proxyTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>
            {t("main.settingsUi.proxyDescBefore")}
            <a
              data-omc-headroom-link=""
              href="https://github.com/headroomlabs-ai/headroom"
              target="_blank"
              rel="noreferrer"
              style={{ color: ACCENT_TEXT }}
            >
              Headroom
            </a>
            {t("main.settingsUi.proxyDescAfter")}
          </div>
        </div>
        <select
          data-omc-proxy-first-party-mode=""
          aria-label={t("main.settingsUi.proxyTitle")}
          value={mode}
          onChange={(e) => chooseProxyFirstParty(e.target.value)}
          // `0 0 auto` because the row is flex and a shrinkable select collapsed here until only
          // the first letter of "Auto" showed; `fieldSizing: content` then takes the width from
          // the word on show rather than from the longest option, so Off sits narrower than Auto.
          // A browser without it falls back to sizing by the longest option, which is the old look.
          style={{ ...select, flex: "0 0 auto", fieldSizing: "content", minWidth: 0 }}
        >
          <option value="auto">{t("main.settingsUi.auto")}</option>
          <option value="on">{t("main.usage.on")}</option>
          <option value="off">{t("main.usage.off")}</option>
        </select>
      </div>
      <details data-omc-proxy-details="" style={NESTED}>
        <summary style={{ cursor: "pointer", color: T.muted }}>
          {t("main.settingsUi.details")}
        </summary>
        <div style={{ color: T.faint, fontSize: 12, padding: "8px 0 0 16px" }}>
          {t("main.settingsUi.proxyDetails")}
        </div>
      </details>
    </>
  );
}

/** The settings switch for remembering which Claude model a workspace last ran. */
export function WorkspaceModelSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("workspaceModelOff");

  return (
    <div
      data-omc-workspace-model-switch=""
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
        <div>{t("main.settingsUi.wsModelTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.wsModelDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(next) => setOff(!next)}
        label={t("main.settingsUi.wsModelTitle")}
      />
    </div>
  );
}

/** Settings > Oh My Claude: on by default, repeats the working line above the composer while the
 *  turn's own header line is off screen. Off leaves only dsh's header line. The switch stores the
 *  off state (`dockStatusOff`), so an unset box gets the line. */
export function DockStatusSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("dockStatusOff");

  return (
    <div
      data-omc-dock-status-switch=""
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
        <div>{t("main.settingsUi.dockStatusTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.dockStatusDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(next) => setOff(!next)}
        label={t("main.settingsUi.dockStatusTitle")}
      />
    </div>
  );
}

/**
 * The settings switch between dsh's native tool rows and inline text for Claude's tool activity.
 * A bridge setting, not a Claude Code one, which is why it sits here and not in the Tune tab.
 * Box-wide, through the plugin's own tool-mode route; the row says why rows are off on a dsh
 * that will not load them, and is disabled then.
 */
export function ToolRowsSwitch() {
  useLocale();
  const [info, setInfo] = useState<ToolModeInfo | null>(null);
  const [err, setErr] = useState("");

  // Nothing pushes the tool mode, so it is read again when the tab comes back into view: a flip
  // from another tab or device shows then.
  const wrote = useViewRead("tool-mode", (fresh) => {
    fetch(`${ROUTE}/tool-mode`)
      .then((r) => readJson<ToolModeInfo>(r))
      .then((b) => fresh() && setInfo(b))
      .catch(() => fresh() && setErr(t("tune.errToolMode")));
  });

  const locked = info?.rows.ok === false;

  const pick = async (mode: ToolMode) => {
    setErr("");

    try {
      const answer = await readJson<ToolModeInfo>(
        await fetch(`${ROUTE}/tool-mode`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode }),
        }),
      );

      wrote();
      setInfo(answer);
    } catch (error) {
      setErr(errorText(error));
    }
  };

  return (
    <div
      data-omc-tool-rows-switch=""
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
        <div>{t("main.settingsUi.toolRowsTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>
          {err
            ? err
            : locked
              ? t("tune.rowsLocked", { reason: info?.rows.reason ?? "" })
              : t("main.settingsUi.toolRowsDesc")}
        </div>
        {/* Only the outcome is read out: a live description line repeated itself on every open. */}
        <LiveNote text={err} />
      </div>
      <Switch
        on={info?.mode === "rows"}
        disabled={info === null || locked}
        onChange={(next) => void pick(next ? "rows" : "inline")}
        label={t("main.settingsUi.toolRowsTitle")}
      />
    </div>
  );
}

/** The settings switch for the cost pill in dsh's footer row. On unless it is turned off. */
export function CostSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("costOff");

  return (
    <div
      data-omc-cost-switch=""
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
        <div>{t("main.settingsUi.costTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.costDesc")}</div>
      </div>
      <Switch on={!off} onChange={(next) => setOff(!next)} label={t("main.settingsUi.costTitle")} />
    </div>
  );
}

/** The suggestions switch, inverted over the `promptSuggestionsOff` hint so a box with no hint
 *  reads as on, the way the Claude Code terminal has it (owner, 2026-10-21: match the CLI; the
 *  call is mostly cache reads). Applies at the next spawn of a session's Claude, which the
 *  description says. */
export function SuggestionSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("promptSuggestionsOff");

  return (
    <div
      data-omc-suggestion-switch=""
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
        <div>{t("main.settingsUi.suggestTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.suggestDesc")}</div>
      </div>
      <Switch on={!off} onChange={(on) => setOff(!on)} label={t("main.settingsUi.suggestTitle")} />
    </div>
  );
}

/** The prompt recall switch, inverted over the `recallOff` hint so a box with no hint reads as on,
 *  the way the Claude Code terminal's Up-arrow history is always there. Takes effect at once: the
 *  listener unmounts when the hint flips. */
export function RecallSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("recallOff");

  return (
    <div
      data-omc-recall-switch=""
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
        <div>{t("main.settingsUi.recallTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.recallDesc")}</div>
      </div>
      <Switch on={!off} onChange={(on) => setOff(!on)} label={t("main.settingsUi.recallTitle")} />
    </div>
  );
}

/** `off` is the picker leaving the row out because of where the box's traffic goes, whatever its
 *  switch says. `window` is the context window the row reports and `routers` the alias a router
 *  took over, set only on such a row; all three are absent from an older server. */
type PickerModel = {
  id: string;
  name: string;
  hidden: boolean;
  locked: boolean;
  off?: boolean;
  window?: number;
  routers?: string;
};

/** `custom` and `route` are absent from a server older than this client: the client hot-reloads,
 *  the server waits for a restart. */
type PickerBox = {
  provider: string;
  host: string | null;
  /** An account's name; null for this box's default login and for an SSH box. */
  name?: string | null;
  models: Array<PickerModel>;
  custom?: Array<CustomModelEntry>;
  route?: BoxRoute;
};

/** One model's row in the Models block: a switch over that box's `hideModel:<provider>:<id>` hint,
 *  on when the model is listed. A row the plugin config hides is shown off and disabled, with a note
 *  saying why, since a switch here cannot undo a config entry. A row the picker leaves out because
 *  of the box's route (`model.off`) is dimmed with a note saying when it comes back; its switch
 *  still works, since it is the row's own setting for when it does. Reports its live state up so
 *  the summary can count.
 *
 *  Two kinds of row also carry their context size, because nobody but the person at the box
 *  knows it: a router's alias, whose size is kept as a hint under the alias
 *  (`routerWindow:<provider>:<alias>`), and a model added in Settings, whose size is part of its
 *  entry. That entry is also where Remove lives, so an added model shows once. `onSaved`
 *  re-reads the block after a change to the box's added models. Every such change sends the
 *  box's whole list as this row last saw it, so two of them must not be in flight at once: a
 *  second one would carry the list from before the first. `frozen` is another row or the form
 *  saving, which holds this row's size and Remove until the block has re-read, and `onSaving`
 *  is how this row says the same to the others. */
function ModelRow({
  box,
  model,
  frozen,
  onState,
  onSaved,
  onSaving,
}: {
  box: PickerBox;
  model: PickerModel;
  frozen: boolean;
  onState: (key: string, hidden: boolean) => void;
  onSaved: () => void;
  onSaving: (on: boolean) => void;
}) {
  const key = `hideModel:${box.provider}:${model.id}`;
  const [off, setOff] = useHintFlag(key);
  const hidden = model.locked || off;
  useEffect(() => onState(key, hidden), [key, hidden, onState]);

  // Read for every row, used only on a router's: hooks cannot be conditional, and a key no row
  // writes costs one shared read of the hints store.
  const [routerSize, setRouterSize] = useHintValue(
    `routerWindow:${box.provider}:${model.routers ?? ""}`,
  );

  const [error, setError] = useState("");
  const saved = box.custom ?? [];
  const entry = saved.find((m) => m.model === model.id);

  /** Store the box's added models as `next`, then re-read the block; a refusal shows on the row. */
  const store = (next: Array<CustomModelEntry>) => {
    onSaving(true);
    setError("");
    // Released by the block once it has re-read (`ModelsBlock`), not here: until then every row
    // still holds the list from before this save.
    void putCustomModels(box.provider, next)
      .then(onSaved)
      .catch((cause: unknown) => {
        setError(errorText(cause));
        onSaving(false);
      });
  };

  const size =
    model.routers !== undefined ? (
      <SizeSelect
        name={model.name}
        value={Number.isInteger(routerSize) ? Number(routerSize) : undefined}
        onChange={(next) => setRouterSize(next ?? null)}
      />
    ) : entry ? (
      <SizeSelect
        name={model.name}
        value={entry.contextWindow}
        disabled={frozen}
        onChange={(next) => {
          const { contextWindow: _old, ...rest } = entry;
          const changed = next === undefined ? rest : { ...rest, contextWindow: next };
          store(saved.map((m) => (m.model === entry.model ? changed : m)));
        }}
      />
    ) : null;

  return (
    <div
      data-omc-model-row={model.id}
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}
    >
      <div style={{ minWidth: 0, color: hidden || model.off ? T.faint : undefined }}>
        <div>{model.name}</div>
        <div style={{ color: T.faint, fontSize: 11 }}>
          <span style={{ fontFamily: "monospace" }}>{model.id}</span>
          {model.locked ? ` · ${t("main.settingsUi.modelsLocked")}` : ""}
          {model.off && <span data-omc-model-off="">{` · ${routeNote(box.route)}`}</span>}
        </div>
        {error && (
          <div role="alert" data-omc-model-row-error="" style={{ fontSize: 12 }}>
            {error}
          </div>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flex: "none" }}>
        {size}
        {entry && (
          <button
            type="button"
            data-omc-custom-model-remove=""
            style={{ ...btn, fontSize: 12 }}
            disabled={frozen}
            aria-label={t("main.settingsUi.customRemoveNamed", { name: model.name })}
            onClick={() => store(saved.filter((m) => m.model !== entry.model))}
          >
            {t("main.settingsUi.customRemove")}
          </button>
        )}
        <Switch
          on={!hidden}
          disabled={model.locked}
          onChange={(on) => setOff(!on)}
          label={model.name}
        />
      </div>
    </div>
  );
}

/** "4 listed, 1 hidden", plus how many rows the route keeps out of the picker when any are. */
const modelsSummary = (all: number, hidden: number, out: number) =>
  t("main.settingsUi.modelsSummary", { shown: all - hidden - out, hidden }) +
  (out > 0 ? ` · ${t("main.settingsUi.modelsWaiting", { count: out })}` : "");

/** The Models block: a folded `details` whose summary counts what the pickers list and what is
 *  hidden, so a long lineup reads as one line until opened. Inside, one group per box (this one
 *  and every ssh box), each with every model its picker could list, hidden ones included, and a
 *  switch per model that hides it for that box alone through the hints store, so a box can keep a
 *  model another leaves out and every browser sees the same lists. A session already on a hidden
 *  model keeps running. */
export function ModelsBlock() {
  useLocale();
  const [boxes, setBoxes] = useState<Array<PickerBox> | undefined>();
  const [error, setError] = useState("");
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() => new Set());
  // The box whose added models are being saved, by provider. Each save sends the box's whole
  // list, so its rows and its form wait for one another: see `ModelRow`.
  const [saving, setSaving] = useState<string | undefined>();

  const onState = useCallback((key: string, hidden: boolean) => {
    setHiddenKeys((prev) => {
      if (prev.has(key) === hidden) {
        return prev;
      }

      const next = new Set(prev);

      if (hidden) {
        next.add(key);
      } else {
        next.delete(key);
      }

      return next;
    });
  }, []);

  // The block's own save: the form below calls it after the server took a change. The effect
  // below owns the read and puts it here.
  const rereadRef = useRef(() => {});
  const reread = useCallback(() => rereadRef.current(), []);

  useEffect(() => {
    let live = true;
    // Newest read wins: a save's re-read and the hints event it raises are out at once.
    let latest = 0;

    /** Reads the lineup and puts it on screen. Never rejects: a failure is the error line. */
    const load = async () => {
      const seq = ++latest;

      try {
        const b = await readJson<{ models?: Array<PickerBox> }>(
          await sameRead(`${ROUTE}/models?all=1`),
        );

        if (!live || seq !== latest) {
          return;
        }

        const next = b.models ?? [];

        // Rows report their state as they mount, and a row that stays mounted does not report
        // again, so only the keys of rows that are gone (a removed box, a model that left the
        // lineup) are dropped from the count; the rest keep what they said.
        const alive = new Set(
          next.flatMap((box) => box.models.map((m) => `hideModel:${box.provider}:${m.id}`)),
        );

        setHiddenKeys((prev) => new Set([...prev].filter((k) => alive.has(k))));
        setBoxes(next);
        setError("");
        // The rows now hold the list a save left behind, so the next save may go.
        setSaving(undefined);
      } catch (error_) {
        if (!live || seq !== latest) {
          return;
        }

        setError(errorText(error_));
        setSaving(undefined);
      }
    };

    const again = () => void load();
    rereadRef.current = again;
    again();
    // A box added or removed in the card above changes the groups here; the card announces it.
    window.addEventListener(BOXES_EVENT, again);
    // A model added or removed in another tab arrives as a hints event (the route publishes one);
    // a hide switch flipped anywhere does too, and costs this block one re-read.
    window.addEventListener(HINTS_EVENT, again);

    return () => {
      live = false;
      window.removeEventListener(BOXES_EVENT, again);
      window.removeEventListener(HINTS_EVENT, again);
    };
  }, []);

  const total = boxes?.reduce((n, b) => n + b.models.length, 0) ?? 0;

  /** A box's rows the picker leaves out for the route alone: not counting one switched off as
   *  well, which the "hidden" figure already has. */
  const waitingIn = (box: PickerBox) =>
    box.models.filter((m) => m.off && !hiddenKeys.has(`hideModel:${box.provider}:${m.id}`)).length;

  const waiting = boxes?.reduce((n, b) => n + waitingIn(b), 0) ?? 0;

  return (
    <details data-omc-models-block="" style={NESTED}>
      <summary style={{ cursor: "pointer" }}>
        {t("main.settingsUi.modelsTitle")}
        <span style={{ color: T.faint, fontSize: 12 }}>
          {boxes !== undefined
            ? ` · ${modelsSummary(total, hiddenKeys.size, waiting)}`
            : error
              ? null
              : ` · ${t("loading")}`}
        </span>
      </summary>
      <div style={{ padding: "8px 0 0 16px" }}>
        <div style={{ color: T.faint, fontSize: 12, marginBottom: 8 }}>
          {t("main.settingsUi.modelsDesc")}
        </div>
        {error ? (
          <div role="alert" style={{ color: T.faint, fontSize: 12 }}>
            {error}
          </div>
        ) : (
          (boxes ?? []).map((box) => {
            const prefix = `hideModel:${box.provider}:`;
            const hiddenHere = [...hiddenKeys].filter((k) => k.startsWith(prefix)).length;

            const rows = (
              <fieldset style={{ display: "grid", gap: 8, border: 0, margin: 0, padding: 0 }}>
                <legend
                  style={{
                    position: "absolute",
                    width: 1,
                    height: 1,
                    overflow: "hidden",
                    clip: "rect(0 0 0 0)",
                  }}
                >
                  {box.host ?? box.name ?? t("main.sessions.thisBox")}
                </legend>
                {box.models.map((m) => (
                  <ModelRow
                    key={m.id}
                    box={box}
                    model={m}
                    frozen={saving === box.provider}
                    onState={onState}
                    onSaved={reread}
                    onSaving={(on) => setSaving(on ? box.provider : undefined)}
                  />
                ))}
              </fieldset>
            );

            // Counted from the server's rows, not the live switches: whether the route sets a row
            // aside is the server's call, and the line explains the rows the reader can see.
            const line = (
              <RouteLine
                provider={box.provider}
                route={box.route}
                waiting={box.models.filter((m) => m.off).length}
              />
            );

            const added = (
              <CustomModelsEditor
                provider={box.provider}
                saved={box.custom ?? []}
                frozen={saving === box.provider}
                onSaved={reread}
                onSaving={(on) => setSaving(on ? box.provider : undefined)}
              />
            );

            // One box: its rows sit right under the description, the outer fold is enough. More
            // than one: each box is its own fold, shut by default, so opening one box's list keeps
            // the others at one line each.
            return (boxes ?? []).length === 1 ? (
              <div key={box.provider} data-omc-models-box={box.provider}>
                {line}
                {rows}
                {added}
              </div>
            ) : (
              <details
                key={box.provider}
                data-omc-models-box={box.provider}
                style={{ marginBottom: 8 }}
              >
                <summary style={{ cursor: "pointer", color: T.muted, fontSize: 13 }}>
                  {box.host ?? box.name ?? t("main.sessions.thisBox")}
                  <span style={{ color: T.faint, fontSize: 12 }}>
                    {` · ${modelsSummary(box.models.length, hiddenHere, waitingIn(box))}`}
                  </span>
                </summary>
                <div style={{ padding: "8px 0 0 16px" }}>
                  {line}
                  {rows}
                  {added}
                </div>
              </details>
            );
          })
        )}
      </div>
    </details>
  );
}

/** The Claude Code skills switch, inverted over the `claudeSkillsAnywhereOff` hint so a box with
 *  no hint reads as on. It governs the command bridge in sessions on another model: with it on, a
 *  skill or custom command only Claude Code has goes to that model with its instructions; off, the
 *  bridge refuses as it did before. A hint, not browser state, so every tab and phone agrees. */
export function ClaudeSkillsSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("claudeSkillsAnywhereOff");

  return (
    <div
      data-omc-claude-skills-switch=""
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
        <div>{t("main.settingsUi.claudeSkillsTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.claudeSkillsDesc")}</div>
      </div>
      <Switch
        on={!off}
        onChange={(on) => setOff(!on)}
        label={t("main.settingsUi.claudeSkillsTitle")}
      />
    </div>
  );
}

/** The settings switch for the context nudge and, with it on, the percent it speaks at. Both are
 *  hints like the suggestion switch above: the threshold is the box's, so every tab agrees on when
 *  to speak up. The default is stored as absence, so a box that never touched it follows a moved
 *  default. */
export function CompactNudgeSwitch() {
  useLocale();
  const [off, setOff] = useHintFlag("compactNudgeOff");
  const [stored, setStored] = useHintValue("compactNudgeAt");
  const at = compactThreshold(stored);

  return (
    <>
      <div
        data-omc-compact-switch=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: off ? 12 : 4,
        }}
      >
        <div>
          <div>{t("main.settingsUi.compactTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>
            {t("main.settingsUi.compactDesc", { percent: at })}
          </div>
        </div>
        <Switch
          on={!off}
          onChange={(on) => setOff(!on)}
          label={t("main.settingsUi.compactTitle")}
        />
      </div>
      {!off && (
        <label
          data-omc-compact-at=""
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            marginBottom: 12,
            paddingLeft: 16,
          }}
        >
          <span style={{ color: T.muted }}>{t("main.settingsUi.compactAtLabel")}</span>
          <select
            style={select}
            aria-label={t("main.settingsUi.compactAtAria")}
            value={String(at)}
            onChange={(e) => {
              const next = Number(e.target.value);
              setStored(next === COMPACT_AT ? null : next);
            }}
          >
            {COMPACT_AT_CHOICES.map((pct) => (
              <option key={pct} value={String(pct)}>
                {pct === COMPACT_AT
                  ? t("main.settingsUi.defaultSuffix", { text: `${pct}%` })
                  : `${pct}%`}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/**
 * The settings switch for the one-line recap on returning to a finished session, and the away bar
 * under it. Both are hints: the answer lands in the Asides ring, which is the box's, so whether to
 * spend the call is the box's question and not this browser's.
 */
export function ReturnRecapSwitch() {
  useLocale();
  const [on, setOn] = useHintFlag("recapOn");
  const [stored, setStored] = useHintValue("recapAwayMs");
  const away = recapAwayIn(stored);

  return (
    <>
      <div
        data-omc-recap-switch=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: on ? 4 : 12,
        }}
      >
        <div>
          <div>{t("main.settingsUi.recapTitle")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.recapDesc")}</div>
        </div>
        <Switch on={on} onChange={setOn} label={t("main.settingsUi.recapTitle")} />
      </div>
      {/* Only with the feature on: a bar for something that never fires is a question about nothing. */}
      {on && (
        <label
          data-omc-recap-away=""
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            fontSize: 13,
            marginBottom: 12,
            paddingLeft: 16,
          }}
        >
          <span style={{ color: T.muted }}>{t("main.settingsUi.awayAtLeast")}</span>
          <select
            style={select}
            aria-label={t("main.settingsUi.awayAria")}
            value={String(away)}
            // The default is stored as absence, so a box that never touched this reads the default
            // even if it moves later.
            onChange={(e) => {
              const next = Number(e.target.value);
              setStored(next === RECAP_AWAY_MS ? null : next);
            }}
          >
            {RECAP_AWAY_CHOICES.map((ms) => (
              <option key={ms} value={String(ms)}>
                {awayLabel(ms)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/** Minutes or hours, with the default named so picking it back is one choice rather than a button. */
const awayLabel = (ms: number): string => {
  const minutes = ms / 60_000;

  const text =
    minutes >= 60
      ? t("main.settingsUi.hour", { n: minutes / 60 })
      : t(minutes === 1 ? "main.settingsUi.minuteOne" : "main.settingsUi.minuteOther", {
          n: minutes,
        });

  return ms === RECAP_AWAY_MS ? t("main.settingsUi.defaultSuffix", { text }) : text;
};

/** Box-wide spend warning: a dollar figure that turns the cost pill orange once a session passes it. */
export function SpendGuardField() {
  useLocale();
  const [stored, setStored] = useHintValue("spendWarnUsd");
  const storedText = numberOr(stored) === undefined ? "" : String(stored);
  const [draft, setDraft] = useState(storedText);
  // A value saved here, in another tab or on another device replaces the draft as it arrives.
  const [draftOf, setDraftOf] = useState(storedText);

  if (draftOf !== storedText) {
    setDraftOf(storedText);
    setDraft(storedText);
  }

  const save = () => {
    const v = draft.trim();

    if (v === "") {
      setStored(null);

      return;
    }

    const n = Number(v);

    if (Number.isFinite(n) && n >= 0) {
      setStored(n);
    } else {
      setDraft(storedText);
    }
  };

  return (
    <div
      data-omc-spend-field=""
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
        <div>{t("main.settingsUi.spendTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.spendDesc")}</div>
      </div>
      <label
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          fontSize: 13,
        }}
      >
        $
        <input
          type="number"
          min={0}
          step={1}
          inputMode="decimal"
          aria-label={t("main.settingsUi.spendAria")}
          data-omc-spend-input=""
          style={{ ...inputStyle, width: 72 }}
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
    </div>
  );
}

/** The settings switch for terminal sync. Server-held, unlike the starter's client hint: it gates a
 *  watcher the adapter runs, so it reads and writes the plugin's `/terminal-sync` route. */
export function TerminalSyncSwitch() {
  useLocale();
  const [on, setOn] = useState<boolean | null>(null);
  const [err, setErr] = useState("");

  // Nothing pushes terminal sync, so it is read again when the tab comes back into view: a flip
  // from another tab or device shows then.
  const wrote = useViewRead("terminal-sync", (fresh) => {
    fetch(`${ROUTE}/terminal-sync`)
      .then((r) => readJson<{ enabled: boolean }>(r))
      .then((b) => fresh() && setOn(b.enabled))
      .catch(() => fresh() && setErr(t("main.settingsUi.terminalReadErr")));
  });

  const toggle = async (next: boolean) => {
    setErr("");

    try {
      const b = await readJson<{ enabled: boolean }>(
        await fetch(`${ROUTE}/terminal-sync`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: next }),
        }),
      );

      wrote();
      setOn(b.enabled);
    } catch (error) {
      setErr(errorText(error));
    }
  };

  return (
    <div
      data-omc-terminal-sync=""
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
        <div>
          {t("main.settingsUi.terminalTitle")}{" "}
          {/* Faint, not the error colour: experimental is a note, not a fault, and T.err read
              4.2:1 on the dark card. */}
          <span style={{ color: T.faint }}>{t("main.settingsUi.experimental")}</span>
        </div>
        <div style={{ color: T.faint, fontSize: 12 }}>
          {err || t("main.settingsUi.terminalDesc")}
        </div>
        {/* Only the outcome is read out: a live description line repeated itself on every open. */}
        <LiveNote text={err} />
      </div>
      <Switch
        on={on ?? false}
        onChange={(next) => void toggle(next)}
        label={t("main.settingsUi.terminalTitle")}
      />
    </div>
  );
}
