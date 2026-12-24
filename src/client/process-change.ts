// When the context card asks its session's Claude process again because some process changed.
import { subscribe } from "./events.js";

/**
 * Calls `read` a beat after any session's Claude process changed, while the answer could change
 * something (`wanted`): no figure is known yet, or a card is on screen. The event names no session and
 * comes with every turn of every one, and the read asks this session's process: with a figure under
 * the threshold it asked for nothing, every other second beside a busy session. Returns the stop.
 */
export function onProcessChange(wanted: () => boolean, read: () => void, ms = 1500): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const off = subscribe("processes", () => {
    clearTimeout(timer);

    if (wanted()) {
      timer = setTimeout(read, ms);
    }
  });

  return () => {
    clearTimeout(timer);
    off();
  };
}
