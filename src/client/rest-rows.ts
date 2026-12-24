// Lets Chrome skip the finished parts of a long conversation that are off screen. dsh's own sheets
// make every element added to an answer restyle the whole conversation; a skipped part is left out.

import { changedElements, onBodyMutation } from "./dom.js";
import { isHTMLElement } from "./dom-guards.js";
import { touchScreen } from "./selection-actions.js";
import { whenContextGone } from "./shared.js";

/** On a finished answer, tool card or code block Chrome may skip while it is off screen. */
const REST_MARK = "data-omc-rest";

/** On our hidden sample of dsh's two text styles, answers and code. */
const SAMPLE_MARK = "data-omc-text-sample";

/** What can rest: the heavy parts. The user's messages and the turn's footer are small and open
 *  menus, which the clipping that comes with `content-visibility` would cut. */
const RESTABLE =
  '[data-chat-flow-kind="assistant-step"],[data-chat-flow-kind="tool-call"],.md-code-block';

/** The size rule is on before the mark: Chrome then remembers the size each part was drawn at, and a
 *  skipped part keeps it, so the page's height does not move. The number is never used, since a part
 *  rests only once it has been drawn. A part dsh folds away stays under dsh's own rule. */
export const REST_CSS = `body[data-omc-claude] [data-chat-flow] :is(${RESTABLE}){contain-intrinsic-size:auto 100px}body[data-omc-claude] [${REST_MARK}]:not([hidden]){content-visibility:auto}[${SAMPLE_MARK}]{position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;contain:layout style}[${SAMPLE_MARK}] div{width:max-content;white-space:nowrap;font:var(--dsw-font-markdown-base)}[${SAMPLE_MARK}] div+div{font:var(--dsw-font-markdown-code-block)}`;

/** The conversation and width the marks were made for; at another width a remembered size is wrong. */
let flow: Element | null = null;
let width = 0;

/** The parts the last pass saw, so all of them have been drawn since at their own size. */
let drawn = new WeakSet<Element>();

/** Takes a part's mark away, so Chrome draws it in the next frame and learns its size again. */
const wake = (part: Element): void => {
  part.removeAttribute(REST_MARK);
  drawn.delete(part);
};

/** Wakes every part of `root` that rests. */
const wakeAll = (root: ParentNode): void => {
  for (const part of root.querySelectorAll(`[${REST_MARK}]`)) {
    wake(part);
  }
};

/** Drops every mark and has each part drawn again before it rests: no remembered size holds now. */
const startOver = (): void => {
  wakeAll(document);
  drawn = new WeakSet();
};

/** Watches a hidden sample of dsh's text. Its size settings, another font and the phone's own text
 *  size all change heights at the same column width, and all of them change the sample. It sits
 *  outside the conversation and costs nothing until its size changes; the observer reports inside the
 *  frame, before its paint. */
const watchTextSize = (): void => {
  // One left by the bundle this one replaced reports to that bundle only.
  document.querySelector(`[${SAMPLE_MARK}]`)?.remove();

  // Each line is watched by itself: around both, the wider one would hide a change of the other.
  const sizes = new ResizeObserver(startOver);
  const sample = document.createElement("div");
  sample.setAttribute(SAMPLE_MARK, "");
  sample.setAttribute("aria-hidden", "true");

  // The first line has the style of answers, the second of code.
  for (let lines = 0; lines < 2; lines++) {
    const line = document.createElement("div");
    line.textContent = "abcdefghijklmnopqrstuvwxyz";
    sample.append(line);
    sizes.observe(line);
  }

  document.body.append(sample);
};

/** Wakes the part `el` is in, and a code block's row with it. */
const wakeAround = (el: Element): void => {
  for (
    let part = el.closest(`[${REST_MARK}]`);
    part !== null;
    part = part.parentElement?.closest(`[${REST_MARK}]`) ?? null
  ) {
    wake(part);
  }
};

/** A picture that arrives, or fails to, changes its part's height with no change to the page's tree. */
const wakeForPicture = (event: Event): void => {
  if (isHTMLElement(event.target)) {
    wakeAround(event.target);
  }
};

/** Wakes the parts something changed in, before the paint that shows the change. Off screen they would
 *  keep the old height until scrolled to: a turn that ended while its reader was further up left the
 *  page 2,680 px short. Without records the burst was too long to keep, so all of them wake. */
const wakeChanged = (records?: Array<MutationRecord>): void => {
  // Nothing was ever marked: no conversation yet, or a desktop.
  if (flow === null) {
    return;
  }

  if (records === undefined) {
    wakeAll(document);

    return;
  }

  for (const el of changedElements(records)) {
    wakeAround(el);
  }
};

/** Starts waking changed parts, until the bundle is replaced. */
export const watchRests = (): void => {
  onBodyMutation(wakeChanged);

  // Capture: neither event bubbles.
  document.addEventListener("load", wakeForPicture, true);
  document.addEventListener("error", wakeForPicture, true);
  // An equation has fonts of its own, which the sample does not show.
  document.fonts.addEventListener("loadingdone", startOver);
  whenContextGone(() => {
    document.removeEventListener("load", wakeForPicture, true);
    document.removeEventListener("error", wakeForPicture, true);
    document.fonts.removeEventListener("loadingdone", startOver);
  });
};

/** Marks the parts that can rest. Called by the once-a-second beat; a part is marked on the second
 *  call that finds it. The last part is left alone, with what holds it: it may still be growing, and
 *  a skipped part would keep its old height. Every mark goes when the column's width changes. */
export const restRows = (): void => {
  // Phones and tablets only. A part that may be skipped starts on a whole device pixel, which moved
  // the letters of a centred desktop column by under half a pixel; a phone's column is on one already.
  // And a hidden tab draws nothing, so nothing seen now would have a size to remember.
  if (document.hidden || !touchScreen()) {
    return;
  }

  const now = document.querySelector("[data-chat-flow]");
  const wide = now?.clientWidth ?? 0;

  if (flow === null && now !== null) {
    watchTextSize();
  }

  if (now !== flow || wide !== width) {
    flow = now;
    width = wide;
    startOver();
  }

  const parts = [...(now?.querySelectorAll(RESTABLE) ?? [])];
  const last = parts.at(-1);

  for (const part of parts) {
    if (part.hasAttribute(REST_MARK) || part.contains(last ?? null)) {
      continue;
    }

    if (drawn.has(part)) {
      part.setAttribute(REST_MARK, "");
    } else if (part.closest("[hidden]") === null) {
      drawn.add(part);
    }
  }
};
