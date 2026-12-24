// A clock for work only a person looking at the page can notice. A phone keeps a tab it is not
// showing alive for minutes, and every beat of an ordinary interval there wakes it for nothing.

/**
 * Calls `fn` every `ms` while the tab is in view, and not at all while it is hidden. Coming back
 * runs it at once when a beat was missed, so what it draws is current. The first call is one `ms`
 * away, as with `setInterval`. Returns the stop.
 */
export function visibleInterval(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();

  /** One beat. */
  const run = () => {
    last = Date.now();
    fn();
  };

  /** Start or stop the clock to match the tab. */
  const follow = () => {
    clearInterval(timer);

    if (document.hidden) {
      return;
    }

    if (Date.now() - last >= ms) {
      run();
    }

    timer = setInterval(run, ms);
  };

  follow();
  document.addEventListener("visibilitychange", follow);

  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", follow);
  };
}
