// The plan-window history on disk: the usage route's one store, read once and written back in the
// background. Server only; the pure fold and view it calls are usage-history.ts's.
import { isRec } from "./decode.js";
import { fits, parsedWith } from "./schema-fits.js";
import z from "@deepseek-ai/schemastery";
import { historyView, pruneLogins, recordWindows } from "./usage-history.js";
/** One row as written. Every field is required, so a row missing one is refused rather than filled
 *  in, which is what the validator does with a field that is merely absent from a schema. */
const Row = z.object({
    series: z.string().required(),
    resetsAt: z.number().required(),
    peak: z.number().required(),
    firstAt: z.number().required(),
    lastAt: z.number().required(),
});
/** The file around the rows: logins checked as a map only, so one login whose value is not a list,
 *  or one bad row, costs that login or that row and not the whole file. */
const File = z.object({ logins: z.dict(z.any()) });
/** The history file, or an empty one when the text is not JSON or not this shape (a torn write, an
 *  older build's, a hand edit). A malformed row is dropped alone; the rest of its login survives. */
export function parseUsageHistory(text) {
    const out = { version: 1, logins: {} };
    const file = parsedWith(File, text);
    if (file === undefined) {
        return out;
    }
    for (const [key, list] of Object.entries(file.logins)) {
        if (!Array.isArray(list)) {
            continue;
        }
        const rows = [];
        const listed = list;
        for (const raw of listed) {
            // A row that is not a row: dropped alone.
            if (fits(Row, raw)) {
                rows.push(Row(raw));
            }
        }
        out.logins[key] = rows;
    }
    return out;
}
/**
 * The store behind the usage route: loads the file once, folds each fresh reply in, and writes the
 * whole file in the background one write at a time, each snapshotting the map as it starts, so a
 * slow write never lands over a later one. A failed write is dropped, not retried: memory keeps the
 * rows and the next change writes them again. `read` and `write` are the caller's (`readFile`,
 * `writeJson`), so tests can hand in their own.
 */
export function createUsageHistory(read, write) {
    const logins = new Map();
    let loaded;
    /** Reads the file until one read succeeds; a missing or damaged file leaves the map empty, and a
     *  login already in memory wins over the one on disk. False when the read failed for another
     *  reason (EMFILE, EACCES, EIO): nothing may be recorded or written then, or the next write would
     *  replace the history on disk with only the new rows. */
    const load = () => (loaded ??= fill());
    /** The read behind `load`: a missing file reads as an empty one; any other failure clears `loaded`
     *  so the next call reads again, and resolves false. */
    async function fill() {
        let file;
        try {
            file = parseUsageHistory(await read());
        }
        catch (error) {
            if (!isRec(error) || error.code !== "ENOENT") {
                loaded = undefined;
                return false;
            }
            file = parseUsageHistory("");
        }
        for (const [key, rows] of Object.entries(file.logins)) {
            if (!logins.has(key)) {
                logins.set(key, rows);
            }
        }
        return true;
    }
    let saving = Promise.resolve();
    /** Queues a write of the whole map behind the one before it; a failure is swallowed. */
    const save = () => {
        saving = saving
            .then(() => write({ version: 1, logins: Object.fromEntries(logins) }))
            .catch(() => undefined);
    };
    return {
        /** Folds one fresh reply into `login`'s rows; writes only when a row changed. */
        record: async (login, windows, fetchedAt) => {
            // shortcut: this reply's rows are dropped while the file cannot be read; the next reply
            // after a good read records the same windows again.
            if (!(await load())) {
                return;
            }
            const rows = logins.get(login) ?? [];
            const next = recordWindows(rows, windows, fetchedAt);
            if (next === rows) {
                return;
            }
            logins.set(login, next);
            // Every login, not only this one: a login nobody reads any more would otherwise keep its
            // rows for ever.
            const pruned = pruneLogins(logins, fetchedAt);
            logins.clear();
            for (const [key, value] of pruned) {
                logins.set(key, value);
            }
            save();
        },
        /** `login`'s ended windows as of `now`; `{}` for a login never recorded, and while the file
         *  cannot be read. */
        view: async (login, now) => {
            await load();
            return historyView(logins.get(login) ?? [], now);
        },
    };
}
//# sourceMappingURL=usage-history-store.js.map