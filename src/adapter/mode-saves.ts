// The permission modes a full disk did not take yet. A pick that holds Claude back counts at once and
// is written down later; what reaches the file is always the last pick that counted.
import { errorText } from "../process.js";
import { serialQueue } from "../state.js";

/** What a pick needs from the adapter that takes it. */
export interface ModePick {
  sessionId: string;
  /** null: no mode of its own, the session follows the shield. */
  mode: string | null;
  save: (sessionId: string, mode: string | null) => Promise<void>;
  /** Whether the pick counts though the disk refused it. Asked after the failure, so it sees every
   *  earlier pick. */
  counts: () => boolean;
  /** The pick counts: it is the mode from here on. */
  apply: () => void;
  /** A later try wrote it down. */
  saved: () => void;
  retryMs: number;
}

/** A pick in force and not on file, and why the disk refused it last. */
interface Unsaved {
  why: string;
  timer: NodeJS.Timeout;
}

/** Picks and retries run one at a time: a retry finds either its own pick still the last one, or
 *  nothing to do, and never writes after a later pick. */
class ModeSaves {
  private readonly queue = serialQueue();
  private readonly unsaved = new Map<string, Unsaved>();

  /** Why the session's mode is not on file, or undefined when it is. */
  why(sessionId: string): string | undefined {
    return this.unsaved.get(sessionId)?.why;
  }

  /** Save a pick. Rejects when the disk refused it and it does not count either: everything is then
   *  as before, an earlier pick that waits for the disk too. */
  pick(pick: ModePick): Promise<void> {
    return this.queue(async () => {
      let refused: string | undefined;

      try {
        await pick.save(pick.sessionId, pick.mode);
      } catch (error) {
        if (!pick.counts()) {
          throw error;
        }

        refused = errorText(error);
      }

      clearTimeout(this.unsaved.get(pick.sessionId)?.timer);
      this.unsaved.delete(pick.sessionId);

      if (refused !== undefined) {
        this.keep(pick, refused);
      }

      pick.apply();
    });
  }

  /** Remember a pick the disk refused and try it again later. */
  private keep(pick: ModePick, why: string): void {
    const row: Unsaved = {
      why,
      timer: setTimeout(() => void this.queue(() => this.again(pick, row)), pick.retryMs),
    };

    row.timer.unref();
    this.unsaved.set(pick.sessionId, row);
  }

  /** One more try, unless another pick has the word by now. */
  private async again(pick: ModePick, row: Unsaved): Promise<void> {
    if (this.unsaved.get(pick.sessionId) !== row) {
      return;
    }

    try {
      await pick.save(pick.sessionId, pick.mode);
    } catch (error) {
      this.keep(pick, errorText(error));

      return;
    }

    this.unsaved.delete(pick.sessionId);
    pick.saved();
  }
}

const SHARED = Symbol.for("dsh-oh-my-claude.mode-saves");

/** The one instance of this dsh: any mount can take a session's next pick, and one that waits for the
 *  disk outlives a hot reload, as the modes themselves do. */
export const modeSaves = (): ModeSaves => {
  const shared: typeof globalThis & { [SHARED]?: ModeSaves } = globalThis;

  return (shared[SHARED] ??= new ModeSaves());
};
