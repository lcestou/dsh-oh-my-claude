// When the context card asks its session's Claude process again because some process changed.
import { subscribe } from "./events.js";

/**
 * Calls `read` a beat after any session's Claude process changed, while the card is on screen
 * (`up`). The event names no session and comes with every turn of every one, and the read asks this
 * session's process: with no card to take down it asked for nothing, every other second beside a
 * busy session. Returns the stop.
 */
export function onProcessChange(up: () => boolean, read: () => void, ms = 1500): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const off = subscribe("processes", () => {
    clearTimeout(timer);

    if (up()) {
      timer = setTimeout(read, ms);
    }
  });

  return () => {
    clearTimeout(timer);
    off();
  };
}
