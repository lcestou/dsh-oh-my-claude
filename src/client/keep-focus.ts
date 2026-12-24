// Keyboard focus inside a surface whose controls switch themselves off. A button or select that is
// `disabled` while its request is out, or a row that is removed, drops focus to the page: the next
// Tab then starts from the panel's edge, after every single change made in it.
import { useEffect } from "react";
import { isHTMLElement } from "./dom-guards.js";

/** Watches the element in `ref` while `active` and gives focus back when a control in it was
 *  switched off or removed under the person. Focus they moved themselves is never pulled back. */
export function useKeepFocus(ref: { current: HTMLElement | null }, active: boolean): void {
  useEffect(() => {
    const el = ref.current;

    return active && el ? keepFocus(el) : undefined;
  }, [ref, active]);
}

/** useKeepFocus's watch on one element; returns the cleanup. A control that comes back on gets focus
 *  again; for one that is gone the selected tab takes it, and a surface without tabs is left be. */
function keepFocus(el: HTMLElement): () => void {
  let last: HTMLElement | null = null;

  const onIn = (e: FocusEvent) => {
    last = isHTMLElement(e.target) ? e.target : null;
  };

  // A control still there and still on lost focus because the person moved it. Asked a microtask
  // later: Chrome fires focusout on a control being removed while it is still in the page.
  const onOut = () => {
    const left = last;
    queueMicrotask(() => {
      if (last === left && left?.isConnected && !left.matches(":disabled")) {
        last = null;
      }
    });
  };

  const giveBack = () => {
    if (last === null || document.activeElement !== document.body) {
      return;
    }

    if (!last.isConnected) {
      last = null;
      el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    } else if (!last.matches(":disabled")) {
      last.focus({ preventScroll: true });
    }
  };

  const watch = new MutationObserver(giveBack);
  watch.observe(el, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
  el.addEventListener("focusin", onIn);
  el.addEventListener("focusout", onOut);

  return () => {
    watch.disconnect();
    el.removeEventListener("focusin", onIn);
    el.removeEventListener("focusout", onOut);
  };
}
