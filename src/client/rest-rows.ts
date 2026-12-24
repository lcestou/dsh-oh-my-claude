// Lets Chrome skip the finished parts of a long conversation that are off screen. dsh's own sheets
// make every element added to an answer restyle the whole conversation; a skipped part is left out.

import { changedElements, onBodyMutation } from "./dom.js";
import { touchScreen } from "./selection-actions.js";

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
export const REST_CSS = `body[data-omc-claude] [data-chat-flow] :is(${RESTABLE}){contain-intrinsic-size:auto 100px}body[data-omc-claude] [${REST_MARK}]:not([hidden]){content-visibility:auto}[${SAMPLE_MARK}]{position:fixed;top:0;left:0;width:max-content;visibility:hidden;pointer-events:none;contain:layout style}[${SAMPLE_MARK}] div{white-space:nowrap;font:var(--dsw-font-markdown-base)}[${SAMPLE_MARK}] div+div{font:var(--dsw-font-markdown-code-block)}`;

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

/** Watches a hidden sample of dsh's text. Its size setting, another font, a web font that arrives late
 *  and the phone's own text size all change heights at the same column width, and all of them change
 *  the sample. It sits outside the conversation and costs nothing until its size changes; the observer
 *  reports inside the frame, before its paint. */
const watchTextSize = (): void => {
  // One left by the bundle this one replaced reports to that bundle only.
  document.querySelector(`[${SAMPLE_MARK}]`)?.remove();

  const sample = document.createElement("div");
  sample.setAttribute(SAMPLE_MARK, "");
  sample.setAttribute("aria-hidden", "true");

  for (const text of ["Sample of the text 0123", "Sample of the code 0123"]) {
    const line = document.createElement("div");
    line.textContent = text;
    sample.append(line);
  }

  document.body.append(sample);
  new ResizeObserver(startOver).observe(sample);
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
    for (
      let part = el.closest(`[${REST_MARK}]`);
      part !== null;
      part = part.parentElement?.closest(`[${REST_MARK}]`) ?? null
    ) {
      wake(part);
    }
  }
};

/** Starts waking changed parts; the shared page observer drops it with the bundle. */
export const watchRests = (): void => {
  onBodyMutation(wakeChanged);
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
