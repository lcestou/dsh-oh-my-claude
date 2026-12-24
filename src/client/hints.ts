// The box-wide hints store from the browser's side: one memoised read, one window event, and the
// hooks the settings switches use. The import-time subscribe stays with the store it feeds.
import { useEffect, useState } from "react";
import { ROUTE, readJson } from "./shared.js";
import { subscribe } from "./events.js";
import { themeOf } from "./theme.js";
import { showNotSaved } from "./not-saved.js";

/** One flag from the box-wide `hints.json` store, live across components: a set here reaches every
 *  mounted reader through one window event, so the settings switch hides the dock without a remount. */
export const HINTS_EVENT = "omc-hints";

/** One read of the store shared by every hook on the page: a Settings open mounts five readers and
 *  every cost pill two, so the fetch is memoised until a write dispatches the event. */
let hintsOnce: Promise<Record<string, boolean | number>> | undefined;

/** The store as last read. A read that fails answers this: an empty store would show every switch on
 *  the page at its default. */
let lastHints: Record<string, boolean | number> = {};

// A hint written from another tab or browser lands here as an event carrying the whole store;
// hand it to every reader through the same event a local write dispatches, with no refetch.
// Module-level: a hot reload loads a new module whose subscriber map starts empty, so nothing stacks.
subscribe("hints", (_session, data) => {
  lastHints = data;
  hintsOnce = Promise.resolve(data);
  window.dispatchEvent(new Event(HINTS_EVENT));
});

/** Send the read and keep its answer as the store last read. A failure is not kept: the next reader
 *  asks again. */
async function fetchHints(): Promise<Record<string, boolean | number>> {
  try {
    lastHints = await readJson<Record<string, boolean | number>>(await fetch(`${ROUTE}/hints`));

    return lastHints;
  } catch (error) {
    hintsOnce = undefined;

    throw error;
  }
}

/** The page's one read of the store, for a caller that has to know it failed: rejects then. */
export const askHints = (): Promise<Record<string, boolean | number>> =>
  (hintsOnce ??= fetchHints());

/** The store, or after a failed read the store as last read. Never rejects. */
export const loadHints = (): Promise<Record<string, boolean | number>> =>
  askHints().catch(() => lastHints);

/** Post `next` to the store, say so when it was not saved, and have every reader read again: after a
 *  failure they go back to what the store holds. Never rejects. */
async function save(next: Record<string, boolean | number | null>): Promise<void> {
  try {
    // The answer is the whole store: kept, so a read that fails right after cannot undo the switch.
    lastHints = await readJson<Record<string, boolean | number>>(
      await fetch(`${ROUTE}/hints`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      }),
    );
  } catch (error) {
    showNotSaved(error);
  }

  hintsOnce = undefined; // every reader re-reads once, through one shared fetch
  window.dispatchEvent(new Event(HINTS_EVENT));
}

/** One box-wide hint and its setter. Undefined until the first load. The setter posts to the box,
 *  null clears the hint, and every other reader in this tab re-reads once it lands. */
export function useHintValue(
  key: string,
): [boolean | number | undefined, (next: boolean | number | null) => void] {
  const [value, setValue] = useState<boolean | number | undefined>(undefined);
  useEffect(() => {
    let live = true;

    const load = () => {
      void loadHints().then((h) => live && setValue(h[key]));
    };

    load();
    window.addEventListener(HINTS_EVENT, load);

    return () => {
      live = false;
      window.removeEventListener(HINTS_EVENT, load);
    };
  }, [key]);

  const set = (next: boolean | number | null) => {
    setValue(next === null ? undefined : next);
    void save({ [key]: next });
  };

  return [value, set];
}

/**
 * Write several hints as one request.
 *
 * Two `set` calls in a row are two reads and two writes of the same file, and the second read can
 * predate the first write: picking Off wrote the off flag over a snapshot that still held the on
 * flag, so both came back set and the control stayed On. Keys that answer one question travel
 * together.
 */
export function writeHints(next: Record<string, boolean | number | null>): void {
  void save(next);
}

/** One boolean flag from the hints store; `false` clears the key. */
export function useHintFlag(flag: string): [boolean, (on: boolean) => void] {
  const [value, set] = useHintValue(flag);

  return [value === true, (on) => set(on)];
}

/** Write the Claude look's switches to the page: the group tokens on `<body>` (absent means every
 *  group on, so the first paint before the hints load is today's paint) and the accent pair on the
 *  root. Read by the sheets through `[data-omc-theme~="…"]` and `var(--omc-accent)`. */
export function applyTheme(hints: Record<string, boolean | number>): void {
  const theme = themeOf(hints);
  const groups = theme.groups.join(" ");

  // Written only when it moves: every hints write anywhere re-runs this, and an attribute write
  // invalidates the style of everything the theme rules can match even when the value is the same.
  if (document.body.getAttribute("data-omc-theme") !== groups) {
    document.body.setAttribute("data-omc-theme", groups);
  }

  const root = document.documentElement.style;

  for (const [name, value] of [
    ["--omc-accent", theme.accent],
    ["--omc-shimmer", theme.shimmer],
    ["--omc-shimmer-dark", theme.shimmerDark],
  ] as const) {
    if (root.getPropertyValue(name) !== value) {
      root.setProperty(name, value);
    }
  }
}
