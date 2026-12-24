// A read of box-wide state for a row whose value nothing pushes: read on mount, and again each time
// the tab comes back into view, so a change made in another tab or on another device shows without
// reopening Settings. Rows whose state is pushed (hints, the event hub) do not need this; a row
// whose value is pushed but whose stream can be down passes the stream kind (`streamed`).
import { useEffect, useRef, useState } from "react";

import { newestWins, seed, seedOnReturn } from "./events.js";
import type { EventData } from "./events.js";

/**
 * Runs `read` on mount, when `key` changes, and whenever the tab becomes visible again. `read` is
 * handed `fresh`, which it must check before applying its answer: false once the row unmounted, and
 * false once the row wrote the value itself after that read was sent, since the answer then holds
 * the value from before the write; and the key it reads for. Returns `wrote`, which the row calls
 * as it applies its own write. `read` is taken from the latest committed render, so it may close
 * over props without being listed. With `streamed`, `key` is a session id and the stream's snapshot
 * carries that kind for it: the mount read goes through `seed`, waiting while the stream opens, and
 * coming back reads only what the stream could not have brought.
 */
export function useViewRead(
  key: string,
  read: (fresh: () => boolean, key: string) => void,
  streamed?: keyof EventData,
): () => void {
  const [order] = useState(newestWins);
  const latest = useRef(read);

  useEffect(() => {
    latest.current = read;
  }, [read]);

  useEffect(() => {
    let live = true;

    /** One read, handed a check that goes false on unmount, once the row wrote after it, or once
     *  `pushed` says a frame of the streamed kind landed after it went out. */
    const run = (pushed: () => boolean = () => true) => {
      const asked = order.ask();
      latest.current(() => live && asked() && pushed(), key);
    };

    /** Reads again when the tab is shown, not when it is hidden. */
    const onVisible = () => {
      if (document.visibilityState !== "visible") {
        return;
      }

      if (streamed) {
        cancelSeed?.();
        cancelSeed = seedOnReturn(streamed, key, run);
      } else {
        run();
      }
    };

    let cancelSeed = streamed ? seed(streamed, key, run) : undefined;

    if (!streamed) {
      run();
    }

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      live = false;
      cancelSeed?.();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, order, streamed]);

  return order.pushed;
}
