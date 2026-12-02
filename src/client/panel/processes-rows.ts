// Pure row helpers for the Claude processes section, kept out of the component so a test can run
// them without a DOM.
import type { LoadRow } from "../../adapter/load.js";

/** The short id an untitled row shows: the first 8 characters after any leading "session-", which
 *  would otherwise fill all 8 with the same word on every dsh session id. */
export const shortId = (sessionId: string): string =>
  sessionId.replace(/^session-/, "").slice(0, 8);

/** The confirm a row's End is armed with: its session and its process's start, so a process that
 *  replaced the one asked about (same session, new start) never opens already in Confirm. */
export const confirmKey = (row: LoadRow): string => `${row.sessionId}:${row.startedAt}`;

/** Whether a row shows Confirm: armed for this very process, and the process still not idle. A
 *  row that went idle since the first click goes back to a plain End, which ends it at once. */
export const confirmShown = (armed: string | null, row: LoadRow): boolean =>
  armed === confirmKey(row) && row.state !== "idle";

/** Own plus children's memory, 0 where the platform gave no figure. */
export const rowMem = (row: LoadRow): number => (row.mem ?? 0) + (row.childMem ?? 0);

/** Rows doing something (working, waiting, background task) first, then by total memory, largest
 *  first, so what needs a look and what holds the most sit on top. Returns a new array. */
export const sortRows = (rows: Array<LoadRow>): Array<LoadRow> =>
  rows.toSorted(
    (a, b) => Number(a.state === "idle") - Number(b.state === "idle") || rowMem(b) - rowMem(a),
  );
