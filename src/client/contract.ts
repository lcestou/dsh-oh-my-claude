// What this plugin assumes about dsh, in one list, checked against the live page.
//
// Every dsh upgrade that has broken this plugin broke it the same way: the thing kept its name and
// changed its shape. `sessionController.resolveAgent` went from answering an Agent to answering
// `{ agent } | { error }`. The access-shield menu moved from under its trigger to a portal on
// `document.body`. A chat anchor key went from `:input-message` to `${kind}:${turn}:${step}`. In
// every case nothing threw and nothing logged: a selector matched zero nodes, or a wrapper was
// used as the thing it wraps, and the feature quietly stopped. One of them was found days later by
// grepping a log for a line that had stopped appearing.
//
// The fix for each was small. The cost was the time to notice. So this module does not try to make
// the couplings unbreakable, which is not in our gift; it makes a break loud. Each assumption is a
// probe that answers found or missing, and the Diagnostics tab shows the tally.
//
// Two rules for a probe, both learned from those breaks:
//   - It must run only where the thing it looks for can exist. A probe for chat markup on a page
//     with no conversation open counts zero and would cry wolf; `scope` states that, and `needs`
//     narrows it further for a mark dsh draws only while something runs or a control is open.
//   - A count of zero is the failure being tested for. Never assert a shape a guess invented:
//     every selector below is one this plugin already depends on somewhere.
//   - It must be structural, not content-dependent. `[data-ref-chip]` is a hook this plugin really
//     uses and it was in this list until the first live run, where it read as missing simply
//     because the open conversation mentioned no skill and no file. A probe that depends on what
//     someone happened to type reports a breakage that is not one, and a check nobody trusts is
//     worse than no check. Measured on an open idle conversation, 2026-09-21: markdown 242 nodes,
//     ring 29, composer input 1, turn status 1, chips 0.
import { t } from "./i18n.js";
import { SPEED_ROOTS } from "./speed.js";

/** Where a probe is meaningful. A probe outside its context is skipped, not failed. */
export type ContractScope = "always" | "conversation";

export interface ContractProbe {
  /** Stable id, so a report can be compared between versions. */
  id: string;
  /** What breaks when this goes missing, in the owner's terms. */
  breaks: string;
  scope: ContractScope;
  /** How fragile it is: a generated class name is a hash dsh may rebuild, an ARIA role is not. */
  kind: "class" | "role" | "data";
  /** The selector this plugin already uses. */
  selector: string;
  /**
   * What a green answer is worth.
   *
   * `exact` means the selector picks out the very node the feature needs, so a count above zero
   * really is the hook still being there. `presence` means the selector is generic enough to match
   * other nodes too, so it catches the hook disappearing from the page and cannot catch it moving
   * to a node we no longer reach. That is the weaker half, and it is the half every past break
   * fell into, so a `presence` probe is a floor and not a guarantee. Prefer `exact`: use whatever
   * selector the feature itself uses, not a looser one that happens to match it.
   */
  detects: "exact" | "presence";
  /**
   * A selector that must match before this probe means anything; skipped while it matches nothing.
   * For a mark dsh draws only in some state (a running row, a scrolled-up chat), this is the thing
   * that guarantees dsh drew it, so a zero beside it is a real miss and not an idle page. It must
   * not be the probe's own selector, or a lost hook would read as "not on screen".
   */
  needs?: string;
}

/** The polite status region dsh draws in the conversation, and the only place the turn-status writer
 *  and its sheet may claim one. dsh gives the region no hook, so the pair of attributes is the
 *  whole match; the `[data-chat-flow]` ancestor keeps it off another plugin's status label in a
 *  sidebar tab or a panel, which the pair alone also matches (2026-11-13: a "Watching" label in the
 *  Desktop tab was painted with the running row's gradient). */
export const TURN_STATUS_SELECTOR = '[data-chat-flow] [role="status"][aria-live="polite"]';

/** What a conversation shows once a turn in it has finished: the row that turn closed on. Early in
 *  a session's first turn dsh has drawn no assistant prose, no ring, no cost stat and no closing
 *  row yet, so the probes for those wait on this; measured on a scratch dsh 0.2.3-alpha.3 and
 *  alpha.4 (2026-12-08), where all five read zero mid first turn and were found once it closed. */
const FINISHED_TURN = "button[data-turn-process]";

/** Every DOM assumption this plugin makes about dsh's own markup. */
export const DSH_CONTRACT: ReadonlyArray<ContractProbe> = [
  {
    id: "markdown-body",
    get breaks() {
      return t("contract.markdownBody");
    },
    scope: "conversation",
    kind: "class",
    selector: '[class*="_markdown"]',
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "composer-input",
    get breaks() {
      return t("contract.composerInput");
    },
    scope: "always",
    kind: "data",
    selector: "[data-composer-input]",
    detects: "exact",
  },
  {
    id: "ring-button",
    get breaks() {
      return t("contract.ringButton");
    },
    scope: "conversation",
    kind: "role",
    // The ring's own arc, not merely a button that opens a dialog. Measured side by side on a
    // live page, 2026-09-21: the loose form matches 28 nodes and this one matches 1, so the loose
    // form would have reported the hook found while the ring had moved out from under us. This is
    // the selector the reader itself uses (`RING_ARC` in shared.ts). It waits on a finished turn
    // because dsh draws the ring only once a session has context, so a blank session or one still
    // in its first turn must skip it rather than report the ring missing.
    selector: 'button[aria-haspopup="dialog"] > svg > circle + circle[stroke-dasharray]',
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "turn-status",
    get breaks() {
      return t("contract.turnStatus");
    },
    scope: "conversation",
    kind: "role",
    // dsh gives its turn-status element no hook of its own, so this is the pair the watcher looks
    // for, inside the conversation. Any polite status region in the conversation satisfies it, which
    // is why this one is `presence`: it catches the element going away, not the row moving to an
    // element we no longer style.
    selector: TURN_STATUS_SELECTOR,
    detects: "presence",
  },
  {
    id: "turn-process",
    get breaks() {
      return t("contract.turnProcess");
    },
    scope: "conversation",
    kind: "data",
    // The row every finished turn closes on, where the closing line and its timer are drawn. It
    // waits for a sent prompt (the anchor key ultrathink reads) on a page with no running turn:
    // then at least one turn has closed. Page-wide, because dsh nests a second `data-chat-flow`
    // inside a step, which never holds the running row. Mid first turn dsh already shows the cost
    // stat and the ring, so neither can stand in for that.
    selector: "button[data-turn-process]",
    needs: 'body:not(:has([data-chat-running])) [data-chat-anchor-key*=":input-message"]',
    detects: "exact",
  },
  {
    id: "composer-stat",
    get breaks() {
      return t("contract.composerStat");
    },
    scope: "conversation",
    kind: "data",
    // The anchor the cost pill sits beside (`STATS_ANCHOR` in cost.tsx); dsh draws it once the
    // session has a priced turn, which any conversation on screen has.
    selector: "span[data-composer-stat]",
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "chat-anchor-key",
    get breaks() {
      return t("contract.chatAnchorKey");
    },
    scope: "conversation",
    kind: "data",
    // Every message row carries one; ultrathink finds the sent prompt by its `:input-message` key.
    selector: "[data-chat-anchor-key]",
    detects: "exact",
  },
  {
    id: "text-interaction-surface",
    get breaks() {
      return t("contract.textSurface");
    },
    scope: "conversation",
    kind: "data",
    selector: "[data-text-interaction-surface]",
    detects: "exact",
  },
  {
    id: "speed-roots",
    get breaks() {
      return t("contract.speedRoots");
    },
    scope: "conversation",
    kind: "data",
    // `SPEED_ROOTS` in speed.ts: the activity stat in the composer, or its details dialog when open.
    selector: SPEED_ROOTS,
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "to-bottom-slot",
    get breaks() {
      return t("contract.toBottom");
    },
    scope: "conversation",
    kind: "class",
    // dsh draws the slot only while the reader is scrolled up, so the probe waits for the button it
    // holds: a labelled button in a div beside the chat's overscroll container, which is where
    // dsh puts the slot on 0.2.3-alpha.3 and alpha.4 (measured live on alpha.4, 2026-12-08: zero
    // at the bottom, one scrolled up). Structure, not the label, so any language is checked.
    selector: '[class*="_toBottomSlot"]',
    needs: "[data-conversation-overscroll] ~ div > button[aria-label]",
    detects: "exact",
  },
  {
    id: "running-row",
    get breaks() {
      return t("contract.runningRow");
    },
    scope: "always",
    kind: "data",
    // A sidebar or session panel row the plugin marked as running Claude's work must hold dsh's
    // running glyph, the node the accent rule in turn-status.tsx paints. dsh 0.2.3-alpha.3 drew it
    // as an svg and alpha.4 as a span; only the attribute pair survived, so that is the match.
    selector: '[role="treeitem"][data-omc-claude] [data-state="ongoing"][aria-hidden="true"]',
    // A row that waits for an answer shows dsh's warning dot instead of the running glyph.
    needs: `[role="treeitem"][data-omc-claude]:not(:has([data-state="warning"]))`,
    detects: "exact",
  },
  {
    id: "running-panel-subagent",
    get breaks() {
      return t("contract.runningRow");
    },
    scope: "always",
    kind: "data",
    // dsh 0.3 draws the session panel's subagents as activity rows keyed by session id; a row the
    // plugin marked as a running Claude subagent must hold the same running glyph.
    selector: '[data-activity-row][data-omc-claude] [data-state="ongoing"][aria-hidden="true"]',
    needs: "[data-activity-row][data-omc-claude]",
    detects: "exact",
  },
  {
    id: "panel-glow",
    get breaks() {
      return t("contract.panelGlow");
    },
    scope: "always",
    kind: "data",
    // The glow dsh 0.2.3-alpha.4 circles the session panel toggle with while work runs: the
    // toggle's last child, hidden from assistive tech. alpha.3 has no glow and no `data-running`
    // on the toggle, so there the probe skips.
    selector: '[data-session-panel-toggle] > [aria-hidden="true"]:last-child',
    needs: "[data-session-panel-toggle][data-running]",
    detects: "exact",
  },
  {
    id: "send-button",
    get breaks() {
      return t("contract.sendButton");
    },
    scope: "always",
    kind: "class",
    selector: '[data-composer-card] button[class*="_primary"]',
    needs: "[data-composer-input]",
    detects: "exact",
  },
  {
    id: "code-banner",
    get breaks() {
      return t("contract.codeBanner");
    },
    scope: "conversation",
    kind: "data",
    selector: ".md-code-block [data-code-block-banner]",
    needs: '[class*="_markdown"] pre',
    detects: "exact",
  },
  {
    id: "chat-row-kind",
    get breaks() {
      return t("contract.chatRowKind");
    },
    scope: "conversation",
    kind: "data",
    selector: "[data-chat-flow-kind]",
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "chat-row-key",
    get breaks() {
      return t("contract.chatRowKey");
    },
    scope: "conversation",
    kind: "data",
    selector: "[data-chat-flow-key]",
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "turn-clock",
    get breaks() {
      return t("contract.turnClock");
    },
    scope: "conversation",
    kind: "data",
    selector: '[data-turn-tail] [data-clock="end"]',
    needs: FINISHED_TURN,
    detects: "exact",
  },
  {
    id: "conversation-frame",
    get breaks() {
      return t("contract.conversationFrame");
    },
    scope: "conversation",
    kind: "data",
    // The three marks the selection buttons and the closing line find their own conversation by.
    selector: "[data-conversation-session] [data-conversation-scroll]:has([data-composer-seat])",
    needs: FINISHED_TURN,
    detects: "exact",
  },
] as const;

export interface ContractResult {
  id: string;
  breaks: string;
  kind: ContractProbe["kind"];
  /** How many nodes the selector found. Zero with `skipped` false is the failure. */
  count: number;
  /** True when the page is not in a state where this could exist, so zero means nothing. */
  skipped: boolean;
}

/** What `checkContract` asks of the page: how many nodes match each probe's selector. A real
 *  `Document` is one; a test passes a plain object. */
export type ContractDocument = {
  querySelectorAll(selectors: string): { readonly length: number };
};

/**
 * Run every probe against a document.
 *
 * The conversation-scoped probes calibrate each other rather than trusting a flag from outside.
 * Whether a conversation is on screen cannot be asked of the panel: the nearest thing it knows is
 * which session is open, and a session that is open with no messages yet renders none of this
 * markup, so every probe would read as missing on a brand-new session. Nor can one probe vouch for
 * the rest, which would be circular.
 *
 * So the group is its own control. If every conversation probe finds nothing, there is no
 * conversation content on screen and they are all skipped. If any one of them finds something,
 * the page is rendering a conversation and a zero beside it is a real miss. That is only wrong in
 * the case where dsh moves all of them in one release, which reads as "nothing to check" rather
 * than as a false alarm, and is the safe way to be wrong.
 */
export function checkContract(
  doc: ContractDocument,
  probes: ReadonlyArray<ContractProbe> = DSH_CONTRACT,
): Array<ContractResult> {
  const counted = probes.map((probe) => ({
    probe,
    count: doc.querySelectorAll(probe.selector).length,
    unmet: probe.needs !== undefined && doc.querySelectorAll(probe.needs).length === 0,
  }));

  // Only an unconditional probe vouches for the conversation: one with `needs` counts zero on most
  // pages that do show one.
  const anyConversation = counted.some(
    (c) => c.probe.scope === "conversation" && c.probe.needs === undefined && c.count > 0,
  );

  return counted.map(({ probe, count, unmet }) => ({
    id: probe.id,
    breaks: probe.breaks,
    kind: probe.kind,
    count,
    skipped: unmet || (probe.scope === "conversation" && !anyConversation),
  }));
}

/** The ones that should have been found and were not. */
export const contractMisses = (results: ReadonlyArray<ContractResult>): Array<ContractResult> =>
  results.filter((r) => !r.skipped && r.count === 0);

/** One line for the panel: `dsh hooks: 5 of 5`, or the count that is missing. */
export function contractSummary(results: ReadonlyArray<ContractResult>): string {
  const checked = results.filter((r) => !r.skipped);
  const missing = contractMisses(results);
  const skipped = results.length - checked.length;
  const tail = skipped > 0 ? t("contract.notOnScreen", { n: skipped }) : "";

  if (checked.length === 0) {
    return t("contract.nothing");
  }

  return missing.length === 0
    ? t("contract.found", { n: checked.length, total: checked.length, tail })
    : t("contract.missing", { n: missing.length, total: checked.length, tail });
}
