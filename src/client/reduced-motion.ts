// The platform's "reduce motion" setting, read live. A flag copied into a constant at module load
// or when an element is made kept the old answer until a reload, so someone who switched the OS
// setting mid-session still got the spinner, the rainbow shimmer and the drain bar.
import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

/** One query list per page, made on first use: `.matches` on it follows the setting by itself.
 *  Undefined where there is no `matchMedia` (a test runner), which reads as "motion allowed". */
let list: MediaQueryList | null | undefined;

/** The page's query list, or null without `matchMedia`; made once, then reused. */
function mediaList(): MediaQueryList | null {
  if (list === undefined) {
    list = globalThis.matchMedia?.(QUERY) ?? null;
  }

  return list;
}

/** Whether the person asked the platform for less motion, right now. Cheap enough to call on
 *  every animation beat. False where the platform has no `matchMedia`. */
export function prefersReducedMotion(): boolean {
  return mediaList()?.matches ?? false;
}

/** Calls `fn` whenever the setting flips; returns the unsubscribe. A no-op without `matchMedia`. */
function onReducedMotionChange(fn: () => void): () => void {
  const mql = mediaList();
  mql?.addEventListener("change", fn);

  return () => mql?.removeEventListener("change", fn);
}

/** The reduced-motion setting for a React component, re-rendering it when the setting flips. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(onReducedMotionChange, prefersReducedMotion, () => false);
}
