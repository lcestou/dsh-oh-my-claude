// Which of the answers about a session's permission mode a widget shows. Pushed events and answers
// to its own requests come over different connections, in any order; tested in mode-follow.test.ts.
import { newestWins } from "../events.js";
import type { PermissionModeState } from "../events.js";

/**
 * Keeps `show` on the server's last word. `heard` takes a pushed state. `look` asks again and shows
 * the answer unless an event came meanwhile, which is newer or has a newer one behind it: every
 * change is pushed. Call `look` when a pick is over, refused or taken. The answer to the pick itself
 * is not shown, since another window's pick can already have replaced it. An unanswered `look` goes
 * back to the last state known.
 */
export function followMode(
  read: () => Promise<PermissionModeState | null>,
  show: (state: PermissionModeState) => void,
) {
  const order = newestWins();
  let last: PermissionModeState | undefined;

  /** Show a state and keep it for a read that fails. */
  const take = (state: PermissionModeState) => {
    last = state;
    show(state);
  };

  return {
    heard: (state: PermissionModeState) => {
      order.pushed();
      take(state);
    },
    look: async () => {
      // A look sent earlier must not answer over this one.
      order.pushed();
      const fresh = order.ask();
      const state = (await read()) ?? last;

      if (state && fresh()) {
        take(state);
      }
    },
  };
}
