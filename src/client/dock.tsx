// The aside dock as this plugin draws it: the composer handle the Run button reads, the slot dsh
// hands it, the undo-steer restore hook, the bubble rows and the idle chip the entry mounts.
import { t, useLocale } from "./i18n.js";
import { useEffect, useRef, useState } from "react";
import {
  ROUTE,
  T,
  btn,
  ago,
  DOCK_ATTR,
  ACCENT,
  ACCENT_TEXT,
  isClaudeSession,
  claudeProviderOf,
  DOCK_CARD,
  errorText,
  shownError,
  readJson,
} from "./shared.js";
import type { ClientCtx } from "./shared.js";
import {
  newestWins,
  pollEvery,
  seed,
  seedOnReturn,
  streamCovers,
  streamHas,
  subscribe,
  wakeStream,
} from "./events.js";
import { visibleInterval } from "./visible-interval.js";
import type {
  AcceptNeed,
  AsideItem,
  IdleReply,
  LoginNeed,
  HeldSteerRow,
  SteerCardData,
  WaitingSteerRow,
} from "./events.js";
import { Spark } from "./spark.js";
import { compactThreshold } from "./nudge.js";
import { onProcessChange } from "./process-change.js";
import { startWatch, stepRestore, withdrawnSince } from "./steer-restore.js";
import type { RestoreWatch } from "./steer-restore.js";
import { useHintValue, useHintFlag } from "./hints.js";
import { useComposerRecall } from "./recall.js";
import { useEditLastPrompt } from "./edit-last.js";
import { HistorySearch, useHistoryOpen } from "./history-search.js";
import { Chevron } from "./boxes.js";
import { useFocusToComposer } from "./keep-focus.js";
import { windowLabel } from "./context-meter.js";
import type { ContextReply } from "./context-meter.js";
import {
  sameNeed,
  iconBtn,
  HEADER_TOGGLE,
  sameCard,
  useBindingLimit,
  SteerCard,
  CompactCard,
  LimitCard,
  SuggestionCard,
  LoginCard,
  ClaudeUpdateCard,
} from "./cards.js";
import type { ClaudeUpdateCardData } from "./cards.js";
import { StoppedTasksCard } from "./stopped-tasks-card.js";
import { TrustCard } from "./trust-card.js";
import type { UntrustedFolder } from "../adapter/trust.js";
import { AcceptCard, acceptKey, sameAccept } from "./accept-card.js";
import type { StoppedTasks } from "../adapter/stopped-tasks.js";

/** Keeps the current record when the next read brings the same one (same `at`), so a poll that
 *  changed nothing does not re-render the dock. */
const keepStopped = (next: StoppedTasks | null | undefined) => (cur: StoppedTasks | null) =>
  (cur?.at ?? null) === (next?.at ?? null) ? cur : (next ?? null);

/** The same for the trust card: a read naming the same folder and paths keeps the current one. */
const keepUntrusted = (next: UntrustedFolder | null | undefined) => (cur: UntrustedFolder | null) =>
  JSON.stringify(cur) === JSON.stringify(next ?? null) ? cur : (next ?? null);

/** The composer actions of the aside dock entry on screen, for the Run button, which is drawn
 *  outside any React tree. Null without a composer, so no button is offered. */
export let dockComposer: ComposerSlot["inputActions"] | null = null;

/** The composer state and actions dsh hands a `conversation.input.dock` entry: the slice the steer
 *  card's restore undo reads and writes. */
type ComposerSlot = {
  inputActions?: {
    setDraft: (text: string) => void;
    removeAttachment?: (id: string) => void;
    /** dsh 0.2.1: sends the draft the way Enter does (queued as a steer while a turn runs). */
    submit?: () => void;
  };
  useInput?: <T>(
    select: (state: { draft: string; attachmentIds?: ReadonlyArray<string> }) => T,
  ) => T;
};

/** A composer with no attachments, one identity so the selector does not churn. */
const NO_ATTACHMENTS: ReadonlyArray<string> = [];

/**
 * Undo dsh's composer restore of an attachment steer the card took back. dsh counts a send with a
 * file or image as unfinished until it lands in the chat; when a hold (Edit, Remove, Send now)
 * takes it out of the inbox first, dsh calls the send failed and, in the tab that sent it, puts its
 * attachments back at the head of the composer's row and its text back into an empty composer.
 * The card is the editor, so that copy is a duplicate one Enter away from going out twice. The
 * pairing is `stepRestore`'s; this feeds it every composer and steer-list update and applies what
 * it returns. Gets wrong: text typed before the restore keeps dsh from restoring the words (it only
 * fills an empty composer), and a later restore then brings both drafts back joined, which the
 * step does not recognise and leaves in place. Does nothing on a dsh without `removeAttachment`.
 */
function useUndoSteerRestore(
  waiting: Array<WaitingSteerRow>,
  held: Array<HeldSteerRow>,
  { inputActions, useInput }: ComposerSlot,
) {
  // oxlint-disable-next-line react/hooks -- dsh hands its selector hooks in as slot props (SessionStandardProps), and one slot mount always gets the same hook.
  const ids = useInput?.((state) => state.attachmentIds) ?? NO_ATTACHMENTS;
  // oxlint-disable-next-line react/hooks -- dsh hands its selector hooks in as slot props (SessionStandardProps), and one slot mount always gets the same hook.
  const draft = useInput?.((state) => state.draft) ?? "";
  const watch = useRef<RestoreWatch>(startWatch(ids, waiting, draft));
  useEffect(() => {
    const at = Date.now();
    const withdrawn = withdrawnSince(at);

    for (const h of held) {
      withdrawn.add(h.id);
    }

    const { next, remove, clearDraft } = stepRestore(watch.current, {
      ids,
      rows: waiting,
      draft,
      at,
      withdrawn,
    });

    watch.current = next;
    const drop = inputActions?.removeAttachment;

    if (!inputActions || !drop) {
      return;
    }

    for (const id of remove) {
      drop(id);
    }

    if (clearDraft) {
      inputActions.setDraft("");
    }
  }, [waiting, held, ids, draft, inputActions]);
}

/**
 * The `/btw` aside bubble: a Claude-orange card docked above the composer, in the same slot and at
 * the same width as dsh's todo and goal panels, that shows each side question and the answer the
 * CLI returns off the transcript. Pending cards read as thinking; each is dismissed on its own. The
 * server keeps only the last few per session, so the list stays short.
 */
/** Render this session's aside items as a collapsible stack, polling `/side-questions` every few
 *  seconds: questions, a login need and a Claude update card, or nothing when the poll is empty. */
export function AsideBubble({
  sessionId,
  ctx,
  inputActions,
  useInput,
}: { sessionId: string; ctx: ClientCtx } & ComposerSlot) {
  useLocale();
  const [items, setItems] = useState<Array<AsideItem>>([]);
  // What the poll compares its answer against, without listing `items` as a dependency of its effect.
  const itemsRef = useRef<Array<AsideItem>>([]);
  const [steers, setSteers] = useState<SteerCardData>({ waiting: [], held: [] });
  // The CLI's predicted next prompt, text only, so an unchanged poll answer is the same string
  // and React skips the render.
  const [suggestion, setSuggestion] = useState<string | null>(null);
  // This tab, this text: the next turn replaces the text anyway, so a box-wide store is more
  // than the job needs.
  const [suggestionHidden, setSuggestionHidden] = useState<string | null>(null);
  // What the poll compares its steers against, the same way `itemsRef` serves `items`.
  const steersRef = useRef<SteerCardData>({ waiting: [], held: [] });

  // Both refs follow what is on screen once it is committed, for the poll and the stream below.
  useEffect(() => {
    itemsRef.current = items;
    steersRef.current = steers;
  }, [items, steers]);

  // The poll itself, so the steer card can re-poll the moment an edit lands instead of in 3 s.
  const pollRef = useRef<() => void>(() => {});
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  /** The box whose login the last turn wanted, from the same poll; null once a turn or a login
   *  clears it on the server. Dismissal is this tab's alone. */
  const [need, setNeed] = useState<LoginNeed | null>(null);
  const [needDismissed, setNeedDismissed] = useState<string | null>(null);
  /** The program Claude Code refused until it is accepted, from the same poll and event. */
  const [accept, setAccept] = useState<AcceptNeed | null>(null);
  const [acceptDismissed, setAcceptDismissed] = useState<string | null>(null);
  const [stopped, setStopped] = useState<StoppedTasks | null>(null);
  // The `at` of the record × hid; a later exit has a new one and shows again.
  const [stoppedDismissed, setStoppedDismissed] = useState<number | null>(null);
  /** The folder this session last ran untrusted in, from the same poll and the asides event;
   *  null once trusted. × hides one folder's card in this tab only. */
  const [untrusted, setUntrusted] = useState<UntrustedFolder | null>(null);
  const [untrustedDismissed, setUntrustedDismissed] = useState<string | null>(null);
  /** A newer Claude Code for the box this session runs on, from the same poll; null once it is
   *  installed, skipped or set to install on its own. */
  const [claudeUpdate, setClaudeUpdate] = useState<ClaudeUpdateCardData | null>(null);
  // Once the card has been clicked it owns its own life: the server answers null the moment
  // `installed` moves, and the person still has to read what happened. Holds the release acted
  // on; the poll drops it when the server stops naming that release (installed, skipped) or names
  // a newer one, so a dismissal cannot flicker back on the one poll that raced the skip.
  const actedRef = useRef<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Only the newest card starts open; the rest fold to their header row, so a stack of answers costs
  // the composer one line each rather than a screen. A click flips a card either way.
  const [toggled, setToggled] = useState<Set<string>>(() => new Set());
  // Read on every render, so the check below runs once the provider binding (briefly undefined
  // during a restart) says Claude.
  const claude = isClaudeSession(ctx, sessionId);

  useEffect(() => {
    // Ask for this Claude session's folder trust once when it opens, before any message: the
    // answer arrives as the asides card, so a Trust there lets the first turn load everything.
    // A no-op on the server while the Settings switch is off.
    if (!claude) {
      return undefined;
    }

    // The stream runs the same check for a Claude session when it opens and says so with
    // `trust-checked`; it says nothing when the check did not run there or could not finish (no
    // folder for the session yet), and the dock runs it.
    if (streamHas("trust-checked", sessionId)) {
      return undefined;
    }

    return seed("trust-checked", sessionId, () => {
      void fetch(`${ROUTE}/trust-folder/check`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: sessionId }),
      }).catch(() => {});
    });
  }, [claude, sessionId]);

  useEffect(() => {
    // Poll this session's asides unconditionally. Do NOT gate on `activeClaudeSession`. That reads
    // the session's provider binding, which is briefly undefined during a restart/reattach; gating
    // the poll on it here meant that if the effect ran in that window the interval never installed
    // and, with deps `[ctx, sessionId]` stable, never retried, so the card died for good ("gone with
    // no way to get it back"). The card only mounts for the open composer's session and its data is
    // this session's own server-persisted asides, so an unconditional per-session poll is correct.
    let alive = true;
    // A read sent before an aside was dismissed can answer after the event that dropped it.
    const order = newestWins();
    /** When the last read went out, so the fallback below keeps its rate from any read. */
    let lastRead = 0;
    /** Whether the last read went out with the session's Claude mount known. */
    let readAsClaude = false;
    /** Whether the mount read is waiting on the stream's snapshot for the update card. */
    let updatePending = false;

    /** Puts an update card on screen for a Claude session, from the read or the stream. A card
     *  that was acted on stays until it says it is gone (its own countdown after a success, the
     *  close otherwise): the server stops naming the release the moment the install lands, and
     *  dropping the card on that poll left "Updated" on screen for a blink. Only a newer release
     *  takes it over. */
    const applyUpdate = (raw: ClaudeUpdateCardData | null) => {
      // The card names a box's Claude Code, so it belongs to a session that runs on Claude Code;
      // the route answers it for any session it is asked about, and a local-model session drew it
      // too (owner, 2026-09-23). Asked on every apply: the provider binding is briefly undefined
      // during a restart, and the next one has it back.
      const nextUpd = isClaudeSession(ctx, sessionId) ? raw : null;

      if (nextUpd !== null && nextUpd.latest !== actedRef.current) {
        actedRef.current = null;
      }

      setClaudeUpdate((cur) =>
        actedRef.current !== null ? cur : sameCard(cur, nextUpd) ? cur : nextUpd,
      );
    };

    const fetchItems = async () => {
      lastRead = Date.now();
      const fresh = order.ask();

      try {
        // `provider` is the mount the model picker names, so the update card reports the Claude
        // Code that was chosen rather than whichever box this session's turns happen to run on.
        // Switching model repoints the card on the next poll. The read is one store snapshot on a
        // poll that was already happening: no extra request, and the server answers it with a map
        // lookup against updaters its own tick keeps fresh, so nothing here probes a box.
        const picked = claudeProviderOf(ctx, sessionId);
        readAsClaude = picked !== undefined;

        // A refused read throws, and the catch below keeps the last items on screen.
        const body = await readJson<
          | {
              items: Array<AsideItem>;
              loginNeeded?: LoginNeed | null;
              acceptNeeded?: AcceptNeed | null;
              stoppedTasks?: StoppedTasks | null;
              untrusted?: UntrustedFolder | null;
              claudeUpdate?: ClaudeUpdateCardData | null;
              steers?: SteerCardData;
              suggestion?: { text: string } | null;
            }
          | { error: string }
        >(
          await fetch(
            `${ROUTE}/side-questions?session=${encodeURIComponent(sessionId)}${
              picked === undefined ? "" : `&provider=${encodeURIComponent(picked)}`
            }`,
          ),
        );

        if ("error" in body) {
          return;
        }

        // The fields the stream also carries are taken only if no event landed meanwhile;
        // `claudeUpdate` is the read's alone, so it is always taken.
        const current = alive && fresh();

        if (current) {
          const nextNeed = body.loginNeeded ?? null;
          setNeed((cur) => (sameNeed(cur, nextNeed) ? cur : nextNeed));
          setAccept((cur) => sameAccept(cur, body.acceptNeeded ?? null));
          setStopped(keepStopped(body.stoppedTasks));
          setUntrusted(keepUntrusted(body.untrusted));
          // The text alone: a fresh object on every poll would re-render the dock each time.
          setSuggestion(body.suggestion?.text ?? null);
        }

        if (alive) {
          applyUpdate(body.claudeUpdate ?? null);
        }

        // A fresh array every three seconds re-rendered the dock in every conversation forever,
        // answer or no answer; only a list that actually moved is worth a render.
        const next = body.items ?? [];

        if (current && JSON.stringify(next) !== JSON.stringify(itemsRef.current)) {
          setItems(next);
        }

        const nextSteers = body.steers ?? { waiting: [], held: [] };

        if (current && JSON.stringify(nextSteers) !== JSON.stringify(steersRef.current)) {
          setSteers(nextSteers);
        }
      } catch {
        // network error: keep the last items on screen
      }
    };

    // fetchItems never rejects: a failed read keeps the last items on screen.
    pollRef.current = () => void fetchItems();

    // The mount read, unless the stream opening for this session brings what it would: its
    // snapshot carries the asides fields (`asides`) and the update card (`claude-update`). Either
    // one missed, or a stream that is not opening, and the read goes out, once.
    let mountRead = false;

    /** The mount read, sent at most once however many of the two seeds ask for it. */
    const readOnce = () => {
      if (!mountRead) {
        mountRead = true;
        updatePending = false;
        void fetchItems();
      }
    };

    let cancelAsides = () => {};
    let cancelUpdate = () => {};

    /** Wait for the opening stream's snapshot, or read now when there is none on the way. */
    const seedBoth = () => {
      cancelAsides();
      cancelUpdate();
      mountRead = false;
      cancelAsides = seed("asides", sessionId, readOnce);
      cancelUpdate = seed("claude-update", sessionId, readOnce);

      // Both wait: the fallback clock starts now, so the keepalive read an open steer edit needs
      // (the hold's idle timer is re-armed by this read and by the snapshot) keeps its 30 s rate.
      if (!mountRead) {
        updatePending = true;
        lastRead = Date.now();
      }
    };

    seedBoth();

    // The snapshot's update card for every mount: this dock takes the one for the provider it
    // would have named in its read, `updateBoxOf`'s three cases. Once the dock's own read went out
    // (the part took longer than the grace, or the stream failed), that answer is the newer one and
    // a frame landing later is left alone; the 30 s read keeps the card current from then on.
    const offUpdate = subscribe("claude-update", (session, data) => {
      if (session !== sessionId || !alive || mountRead) {
        return;
      }

      const picked = claudeProviderOf(ctx, sessionId);

      const card =
        picked === undefined
          ? data.unnamed
          : Object.hasOwn(data.byProvider, picked)
            ? (data.byProvider[picked] ?? null)
            : data.local;

      readAsClaude = picked !== undefined;
      updatePending = false;
      applyUpdate(card);
    });

    // The items, the steers and the login card arrive on the event stream the moment they change;
    // `claudeUpdate` does not (the updater's tick lives on the route), so the read below stays as
    // the fallback: every 30 s while the stream is up, else every second during a running turn
    // and every three at rest. Self-scheduling so the rate follows the turn without a restart.
    const offAsides = subscribe("asides", (session, data) => {
      if (session !== sessionId || !alive) {
        return;
      }

      order.pushed();
      setNeed((cur) => (sameNeed(cur, data.loginNeeded) ? cur : data.loginNeeded));
      setAccept((cur) => sameAccept(cur, data.acceptNeeded));
      setStopped(keepStopped(data.stoppedTasks));
      setUntrusted(keepUntrusted(data.untrusted));
      setSuggestion(data.suggestion?.text ?? null);

      if (JSON.stringify(data.items) !== JSON.stringify(itemsRef.current)) {
        setItems(data.items);
      }

      if (JSON.stringify(data.steers) !== JSON.stringify(steersRef.current)) {
        setSteers(data.steers);
      }
    });

    /** Checked each second in view; reads only once the rate has passed since the last read. A first
     *  tick that always read a second after mount doubled the read on every session switch, while
     *  the stream it was the fallback for was already up (2026-12-11). */
    const tick = () => {
      const running = ctx.sessions.list.getSnapshot()?.byId[sessionId]?.running === true;

      const due = Date.now() - lastRead >= pollEvery(running, 1000, 3000);
      // The mount read can go out before the provider binding resolves (a dsh reconnect), and
      // only this read carries the Claude update card: read once more as soon as it resolves. That
      // read sets `readAsClaude`, so it goes out once, and never while the binding stays unknown.

      const late =
        !updatePending && !readAsClaude && claudeProviderOf(ctx, sessionId) !== undefined;

      if (due || late) {
        void fetchItems();
      }
    };

    const onVisibility = () => {
      if (!document.hidden) {
        // A stream that stayed up still leaves the read: it re-arms an open steer edit's hold.
        wakeStream();
        seedBoth();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    // After the listener above, whose read or wait is what the first beat back then counts from.
    const stopTick = visibleInterval(tick, 1000);

    return () => {
      alive = false;
      cancelAsides();
      cancelUpdate();
      offUpdate();
      offAsides();
      stopTick();

      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ctx, sessionId]);

  // Server-side `dismissed` (a closed card, which the route marks and keeps) and the local set (this
  // click, before the next poll confirms it) both hide a card here. The entry itself stays in the ring
  // for the panel's Asides tab.
  const limit = useBindingLimit(sessionId, ctx);
  const [warningsOff] = useHintFlag("limitWarningsOff");
  const [noticeOff] = useHintFlag("limitNoticeOff");
  const [limitDismissed, setLimitDismissed] = useHintValue("limitNoticeDismissed");

  const limitCard =
    limit?.level === "critical" &&
    !warningsOff &&
    !noticeOff &&
    // By the minute: a dismissal stored before the route rounded reset times holds a stray
    // fraction of a second, and an exact match brought the card back on the next read.
    // Unset reads as NaN through `Number`, which matches no minute.
    (limit.window.resetsAt === null ||
      Math.round(Number(limitDismissed) / 60_000) !== Math.round(limit.window.resetsAt / 60_000))
      ? limit.window
      : null;

  const shown = items.filter((it) => !it.dismissed && !dismissed.has(it.id));
  // No `activeClaudeSession` gate here either: the card shows this session's own persisted asides,
  // which only exist for a Claude session, so an empty list is the only reason to hide it. Reading
  // the provider binding at render blinked the card out whenever the binding reloaded.
  const loginCard = need && needDismissed !== need.host ? need : null;

  // Only with a composer to fill: dsh hands `inputActions` to dock entries, so a mount without it
  // (a dsh without the hook) has no Use to offer and shows nothing.
  const suggestionCard =
    suggestion !== null && inputActions && suggestionHidden !== suggestion ? suggestion : null;

  // The guess is what you might type; once you are typing something else it folds away (a short
  // fade, like the update card), and comes back if the box is cleared. Use's own text in the box
  // does not count as typing, so the card hides through `suggestionHidden` there instead.
  // oxlint-disable-next-line react/hooks -- dsh hands its selector hooks in as slot props (SessionStandardProps), and one slot mount always gets the same hook.
  const draft = useInput?.((state) => state.draft) ?? "";
  const typingElse = draft.trim() !== "" && draft !== suggestionCard;
  // Sending what was typed empties the box a beat before the server's clear takes the card down,
  // and the card unfolded for that beat (owner, 2026-10-21). So a fold outlasts the typing by a
  // moment: long enough for the clear to land, short enough that a box emptied by hand gets the
  // card back without a wait worth noticing.
  // And while the turn runs: the server drops the guess at the prompt write and the stream says
  // so, but dsh's own send empties the box first, and a card that unfolded in between read as
  // the guess coming back. Read at render; the poll re-renders this once a second while running.
  const running = ctx.sessions.list.getSnapshot()?.byId[sessionId]?.running === true;
  // Up and Down in the composer walk this session's earlier prompts; this entry has the composer.
  useComposerRecall({ sessionId, ctx, setDraft: inputActions?.setDraft, draft, running });
  // Esc Esc in the empty, idle composer opens the Rewind tab on the latest prompt.
  useEditLastPrompt({ sessionId, ctx, setDraft: inputActions?.setDraft, draft, running });
  // The context nudge: read once the turn is over (mid-turn the CLI declines the read), again at
  // each session switch, and when the session's context is compacted (dropped at once). The
  // tens bucket dismissed is this tab's memory, so the card returns at the next 10 % and not before. `loadContext` is the meter popover's cached read;
  // shortcut: up to 10 s stale after a turn, fresh enough for a threshold.
  const [compactOff] = useHintFlag("compactNudgeOff");
  // The threshold is a hint too (`compactNudgeAt`, percent), so a box can move it through
  // POST /hints; the switch card names the default.
  const [compactAtHint] = useHintValue("compactNudgeAt");
  const compactAt = compactThreshold(compactAtHint);
  const [context, setContext] = useState<{ percentage: number; totalTokens: number } | null>(null);
  const [compactDismissed, setCompactDismissed] = useState(-1);
  const [compactError, setCompactError] = useState("");
  /** Whether another process's change is a reason to read: no figure yet, as after a read that found no
   *  process, or a card on screen it could take down. A ref, as the effect below must not restart. */
  const compactAsk = useRef(true);
  useEffect(() => {
    let live = true;
    // Each compaction is pushed: a read sent before one answers with the figure it replaced.
    const order = newestWins();

    /** One read of the session's context use; never rejects, a failed read changes nothing. The
     *  route answers 200 with `ok: false` when there is no live process to ask. A reply to a read
     *  sent before the latest compaction is dropped. */
    const readContext = async () => {
      const fresh = order.ask();

      try {
        const r = await readJson<ContextReply>(
          await fetch(`${ROUTE}/context?session=${encodeURIComponent(sessionId)}`),
        );

        if (live && fresh()) {
          setContext(r.ok ? { percentage: r.percentage, totalTokens: r.totalTokens } : null);
        }
      } catch {
        // the card keeps what it showed
      }
    };

    // A beat after the turn ends, and past `loadContext`'s cache: the read taken at mount, before
    // any process was up, answered "no live process" and a cached copy of that hid the card for
    // the turn that followed (seen 2026-10-22 in the sweep check). Never mid-turn or switched off.
    let timer = compactOff || running ? undefined : setTimeout(() => void readContext(), 1500);

    // A compaction makes the figure read before it wrong. While it runs the CLI still answers
    // with the pre-compaction figure (probed 2026-12-03), and dsh's own compaction runs inside the
    // turn it checks before its step, when no read happens until the turn ends: the card kept
    // 87% over a session at 12% for the whole of that turn (2026-12-04). The server says when a
    // compaction ends, so the card drops the old figure then, and reads afresh when idle.
    const offCompacted = compactOff
      ? undefined
      : subscribe("compacted", (session) => {
          if (session !== sessionId) {
            return;
          }

          order.pushed();
          setContext(null);

          if (!running) {
            clearTimeout(timer);
            timer = setTimeout(() => void readContext(), 1500);
          }
        });

    // A Claude process that ends while the session is idle (the idle reaper, End in the panel)
    // leaves no live process to ask, and the route then answers `ok: false`, which hides the card.
    const offProcesses =
      compactOff || running
        ? undefined
        : onProcessChange(
            () => compactAsk.current,
            () => void readContext(),
          );

    return () => {
      live = false;
      clearTimeout(timer);
      offCompacted?.();
      offProcesses?.();
    };
  }, [sessionId, running, compactOff]);
  const compactBucket = context ? Math.floor(context.percentage / 10) : -1;

  const compactCard =
    !compactOff &&
    context !== null &&
    context.percentage >= compactAt &&
    compactBucket !== compactDismissed
      ? context
      : null;

  useEffect(() => {
    compactAsk.current = context === null || compactCard !== null;
  }, [context, compactCard]);

  // The Run button on shell snippets sits in the chat, outside this entry; it borrows this entry's
  // composer while the entry is on screen.
  useEffect(() => {
    dockComposer = inputActions ?? null;

    return () => {
      dockComposer = null;
    };
  }, [inputActions]);
  const [foldHold, setFoldHold] = useState(false);
  // Typing that stops starts the hold, noticed during render the moment `typingElse` flips; the
  // effect below lets it go 800 ms after the LATEST stop. Each stop bumps `holdStarts`, so a stop,
  // a resume and a second stop inside the 800 ms restart the timer instead of ending the hold early.
  const [wasTyping, setWasTyping] = useState(typingElse);
  const [holdStarts, setHoldStarts] = useState(0);

  if (wasTyping !== typingElse) {
    setWasTyping(typingElse);

    if (!typingElse) {
      setFoldHold(true);
      setHoldStarts((n) => n + 1);
    }
  }

  useEffect(() => {
    const timer = holdStarts === 0 ? undefined : setTimeout(() => setFoldHold(false), 800);

    return () => clearTimeout(timer);
  }, [holdStarts]);
  // Before the early return below, which is also how the last card goes.
  const keepFocus = useFocusToComposer();
  // Before the early return below: the card is gone once its last row goes, and so would be this.
  useUndoSteerRestore(steers.waiting, steers.held, { inputActions, useInput });

  // Ctrl+R's search card: its open state lives up here because the card has to draw even when
  // this entry has nothing else to show.
  const [historyOpen, setHistoryOpen] = useHistoryOpen({
    sessionId,
    ctx,
    setDraft: inputActions?.setDraft,
  });

  const anySteers = steers.waiting.length > 0 || steers.held.length > 0;
  const trustCard = untrusted && untrustedDismissed !== untrusted.folder ? untrusted : null;
  const stoppedCard = stopped && stoppedDismissed !== stopped.at ? stopped : null;

  const acceptCard = accept && acceptDismissed !== acceptKey(accept) ? accept : null;

  if (
    shown.length === 0 &&
    !trustCard &&
    !stoppedCard &&
    !acceptCard &&
    !loginCard &&
    !claudeUpdate &&
    !limitCard &&
    !anySteers &&
    !suggestionCard &&
    !compactCard &&
    !historyOpen
  ) {
    return null;
  }

  /** Sends Compact and puts the card away; a refusal brings it back with the reason: the route
   *  answers 200 with `ok: false` for a session it cannot reach. Never rejects. */
  const compact = async () => {
    setCompactError("");
    setCompactDismissed(compactBucket);

    try {
      const r = await readJson<{ ok: boolean; error?: string }>(
        await fetch(`${ROUTE}/compact`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session: sessionId }),
        }),
      );

      if (r.ok) {
        return;
      }

      setCompactError(r.error ?? t("common.unknownError"));
    } catch (error) {
      setCompactError(errorText(error));
    }

    setCompactDismissed(-1);
  };

  const dismissAside = (id: string) => {
    // Hide now, but tell the server to drop it so the next poll (or a remount) does not bring it back.
    setDismissed((prev) => new Set(prev).add(id));
    void fetch(`${ROUTE}/side-questions/dismiss`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionId, id }),
    }).catch(() => {});
  };

  const copy = (it: AsideItem) => {
    const text = it.answer ?? (it.error === undefined ? it.question : shownError(it.error));
    // A refused clipboard write shows no Copied mark and nothing else.
    void (async () => {
      try {
        // No `?.`: a page without the clipboard API (plain http off localhost) throws here and
        // shows no mark, the same as a refused write.
        await navigator.clipboard.writeText(text);
      } catch {
        return;
      }

      setCopied(it.id);
      setTimeout(() => setCopied((cur) => (cur === it.id ? null : cur)), 1200);
    })();
  };

  const toggle = (id: string) =>
    setToggled((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });

  const newest = shown.at(-1)?.id;

  return (
    // data-omc-dock-stack: on a phone the whole stack stops at 45% of the screen and scrolls
    // (phone-style.ts). Not DOCK_ATTR, which the selection's floating Ask panel also carries.
    <div {...{ [DOCK_ATTR]: "1" }} data-omc-dock-stack="" style={DOCK_CARD} {...keepFocus}>
      {/* First: Ctrl+R's search card sits right on the composer, where its rows land. */}
      {inputActions && (
        <HistorySearch
          sessionId={sessionId}
          ctx={ctx}
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          setDraft={inputActions.setDraft}
          submit={inputActions.submit}
          running={running}
        />
      )}
      {claudeUpdate && (
        <ClaudeUpdateCard
          update={claudeUpdate}
          sessionId={sessionId}
          onAct={() => {
            actedRef.current = claudeUpdate.latest;
          }}
          onGone={() => setClaudeUpdate(null)}
        />
      )}
      {loginCard && (
        <LoginCard need={loginCard} onDismiss={() => setNeedDismissed(loginCard.host)} />
      )}
      {trustCard && (
        <TrustCard
          sessionId={sessionId}
          untrusted={trustCard}
          onDismiss={() => setUntrustedDismissed(trustCard.folder)}
        />
      )}
      {acceptCard && (
        <AcceptCard
          // Another program starts a new card: the last one's result says nothing about it.
          key={acceptKey(acceptCard)}
          need={acceptCard}
          sessionId={sessionId}
          onDismiss={() => setAcceptDismissed(acceptKey(acceptCard))}
        />
      )}
      {stoppedCard && (
        <StoppedTasksCard
          stopped={stoppedCard}
          onDismiss={() => setStoppedDismissed(stoppedCard.at)}
        />
      )}
      {suggestionCard !== null && inputActions && (
        <SuggestionCard
          text={suggestionCard}
          folded={typingElse || foldHold || running}
          onUse={() => {
            inputActions.setDraft(suggestionCard);
            setSuggestionHidden(suggestionCard);
          }}
          onSend={
            inputActions.submit
              ? () => {
                  // Over any draft, like Use; dsh queues it as a steer while a turn runs.
                  inputActions.setDraft(suggestionCard);
                  inputActions.submit?.();
                  setSuggestionHidden(suggestionCard);
                }
              : undefined
          }
          onDismiss={() => setSuggestionHidden(suggestionCard)}
        />
      )}
      {compactCard !== null && (
        <CompactCard
          percent={compactCard.percentage}
          tokens={compactCard.totalTokens}
          error={compactError}
          onCompact={() => void compact()}
          onDismiss={() => setCompactDismissed(compactBucket)}
        />
      )}
      {limitCard && (
        <LimitCard
          label={windowLabel(limitCard)}
          usedPercent={limitCard.usedPercent}
          resetsAt={limitCard.resetsAt}
          // The reset time is the key: a later limit, or the same one after it resets, shows again.
          onDismiss={() => limitCard.resetsAt !== null && setLimitDismissed(limitCard.resetsAt)}
        />
      )}
      {shown.map((it) => {
        const open = (it.id === newest) !== toggled.has(it.id);

        return (
          <div
            key={it.id}
            style={{
              // Neutral theme tokens (not a solid-orange bubble) so it reads as a native dock card;
              // the orange lives only on the ✻ mark and label. Fallbacks cover a theme without them.
              boxSizing: "border-box",
              background: "var(--dsw-specific-tip, var(--dsw-alias-bg-base, transparent))",
              border: "0.5px solid var(--dsw-alias-border-l1, rgba(217,119,87,.4))",
              // Square bottom, rounded top: it is always the first card above the composer, so it
              // docks onto the message box like a tab (dsh's own QueueDock uses this same radius).
              borderRadius: "12px 12px 0 0",
              overflow: "hidden",
            }}
          >
            {/* The header row holds the fold toggle and, beside it, Copy and close, so no button sits
                inside another. The chevron ends the toggle, just before the actions, as on the
                update card. The toggle carries the old left padding so the bar is one click. */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, paddingRight: 8 }}>
              <button
                type="button"
                aria-expanded={open}
                data-omc-aside-toggle={it.id}
                data-omc-wrap=""
                onClick={() => toggle(it.id)}
                style={{ ...HEADER_TOGGLE, padding: "6px 0 6px 8px" }}
              >
                <Spark size={12} />
                <span
                  style={{
                    color: ACCENT_TEXT,
                    fontWeight: 600,
                    fontSize: 12,
                    flex: "0 0 auto",
                  }}
                >
                  {t("main.aside.title")}
                </span>
                {/* Question rides the bar, truncated, so a collapsed card still says what it asked.
                    On a phone it drops to a second line of its own, two lines at most. */}
                <span
                  data-omc-wrap-tail=""
                  style={{
                    color: T.muted,
                    fontSize: 12,
                    flex: "1 1 auto",
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {it.question || t("main.selection.explain")}
                </span>
                <span style={{ color: T.faint, fontSize: 11, flex: "0 0 auto" }}>
                  <Age at={it.at} />
                </span>
                {/* Up when collapsed, down when open, the same convention as the queue dock. */}
                <Chevron open={open} />
              </button>
              <button
                type="button"
                onClick={() => copy(it)}
                aria-label={t("main.aside.copyAria")}
                style={{
                  ...iconBtn,
                  color: copied === it.id ? ACCENT : T.muted,
                  fontSize: 11,
                }}
              >
                {copied === it.id ? t("copied") : t("copy")}
              </button>
              <button
                type="button"
                onClick={() => dismissAside(it.id)}
                aria-label={t("main.aside.dismissAria")}
                style={{ ...iconBtn, color: T.muted, fontSize: 12 }}
              >
                ✕
              </button>
            </div>
            {open ? (
              // A very tall answer scrolls inside the card rather than pushing the composer down.
              <div style={{ padding: "0 10px 8px 24px", maxHeight: "40vh", overflow: "auto" }}>
                {/* The passage a selection Ask asked about, a few lines, above its answer. */}
                {it.quote ? (
                  <blockquote
                    data-omc-aside-quote={it.id}
                    style={{
                      margin: "0 0 6px",
                      padding: "0 0 0 8px",
                      borderLeft: `2px solid ${T.border}`,
                      color: T.muted,
                      fontSize: 12,
                      whiteSpace: "pre-wrap",
                      maxHeight: "4.5em",
                      overflow: "hidden",
                    }}
                  >
                    {it.quote}
                  </blockquote>
                ) : null}
                {/* In the page from the question on, so a screen reader says the answer when it
                    takes the place of "thinking". */}
                <div data-omc-aside-answer={it.id} aria-live="polite">
                  {it.pending ? (
                    <div style={{ color: ACCENT_TEXT, fontSize: 12, fontStyle: "italic" }}>
                      {t("main.aside.thinking")}
                    </div>
                  ) : it.error ? (
                    <div style={{ color: T.err, fontSize: 12 }}>{shownError(it.error)}</div>
                  ) : (
                    <div style={{ color: T.text, fontSize: 13, whiteSpace: "pre-wrap" }}>
                      {it.answer}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      {anySteers && (
        <SteerCard steers={steers} sessionId={sessionId} refresh={() => pollRef.current()} />
      )}
    </div>
  );
}

/** How long ago `at` was, brought up to date each minute. The dock draws only when something in it
 *  changes, so a card left open said "1 min ago" for hours. */
function Age({ at }: { at: number }) {
  const [, redraw] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => redraw((n) => n + 1), 60_000);

    return () => clearInterval(timer);
  }, []);

  return ago(at);
}

/** Small chip that warns when the idle watchdog is about to kill the process. */
export function IdleChip({ sessionId }: { sessionId: string }) {
  useLocale();
  // How long the watchdog has left, worked out when a deadline arrives (about once a second while a
  // turn re-arms it) and each second of the last minute; null while there is none.
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const visibleRef = useRef(true);

  useEffect(() => {
    let alive = true;

    let count: ReturnType<typeof setTimeout> | undefined;

    /** Puts a deadline from the read or the stream on screen; none or 0 hides the chip. Counts down
     *  by itself from the last minute on: a silent process sends no new deadline, so the seconds
     *  stood still. */
    const show = (deadline: number | null | undefined) => {
      clearTimeout(count);
      const left = deadline ? deadline - Date.now() : null;
      setRemainingMs(left);

      if (left !== null && left > 0) {
        count = setTimeout(() => show(deadline), left > 60_000 ? left - 60_000 : 1000);
      }
    };

    /** Never rejects: a refused or failed read keeps the previous deadline. An answer is put on
     *  screen only while `fresh` says no newer push landed after the read went out. */
    const fetchIdle = async (fresh: () => boolean = () => true) => {
      try {
        const body = await readJson<IdleReply | { error: string }>(
          await fetch(`${ROUTE}/idle?session=${encodeURIComponent(sessionId)}`),
        );

        if ("error" in body) {
          return;
        }

        if (alive && fresh()) {
          show(body.deadline);
        }
      } catch {
        // network error: keep previous deadline
      }
    };

    // While the stream is opening for this session its snapshot carries the deadline.
    let cancelFirst = seed("idle", sessionId, (fresh) => void fetchIdle(fresh));

    // The deadline arrives on the event stream (once a second while a turn re-arms it); the read
    // is the fallback, every 5 s while the stream is down.
    const offIdle = subscribe("idle", (session, data) => {
      if (session === sessionId && alive) {
        show(data.deadline);
      }
    });

    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = () => {
      if (visibleRef.current && !streamCovers("idle", sessionId)) {
        void fetchIdle();
      }

      timer = setTimeout(tick, pollEvery(false, 5000, 5000));
    };

    timer = setTimeout(tick, 5000);

    const onVisibility = () => {
      visibleRef.current = document.visibilityState === "visible";

      cancelFirst();

      if (visibleRef.current) {
        cancelFirst = seedOnReturn("idle", sessionId, (fresh) => void fetchIdle(fresh));
      }
    };

    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      alive = false;
      cancelFirst();
      offIdle();
      clearTimeout(count);

      if (timer !== undefined) {
        clearTimeout(timer);
      }

      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sessionId]);

  if (remainingMs === null || remainingMs > 60_000) {
    return null;
  }

  const seconds = Math.max(0, Math.round(remainingMs / 1000));

  const extend = () => {
    // extend failed silently; next poll will reflect state
    fetch(`${ROUTE}/idle/extend`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session: sessionId }),
    }).catch(() => {});
  };

  return (
    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ fontSize: 11, color: T.warn, fontFamily: T.mono }}>
        {t("main.idle.stopping", { n: seconds })}
      </span>
      <button type="button" style={btn} onClick={extend}>
        {t("main.idle.extend")}
      </button>
    </span>
  );
}
