// The permission modes a full disk did not take yet. A pick that holds Claude back counts at once and
// is written down later; what reaches the file is always the last pick that counted.
import { errorText } from "../process.js";
import { serialQueue } from "../state.js";
/** Picks and retries run one at a time: a retry finds either its own pick still the last one, or
 *  nothing to do, and never writes after a later pick. */
class ModeSaves {
    queue = serialQueue();
    unsaved = new Map();
    /** Why the session's mode is not on file, or undefined when it is. */
    why(sessionId) {
        return this.unsaved.get(sessionId)?.why;
    }
    /** Save a pick. Rejects when the disk refused it and it does not count either: everything is then
     *  as before, an earlier pick that waits for the disk too. */
    pick(pick) {
        return this.queue(async () => {
            let refused;
            try {
                await pick.save(pick.sessionId, pick.mode);
            }
            catch (error) {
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
    keep(pick, why) {
        const row = {
            why,
            timer: setTimeout(() => void this.queue(() => this.again(pick, row)), pick.retryMs),
        };
        row.timer.unref();
        this.unsaved.set(pick.sessionId, row);
    }
    /** One more try, unless another pick has the word by now. */
    async again(pick, row) {
        if (this.unsaved.get(pick.sessionId) !== row) {
            return;
        }
        try {
            await pick.save(pick.sessionId, pick.mode);
        }
        catch (error) {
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
export const modeSaves = () => {
    const shared = globalThis;
    return (shared[SHARED] ??= new ModeSaves());
};
//# sourceMappingURL=mode-saves.js.map