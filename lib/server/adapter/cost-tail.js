// The totals a resumed Claude counts on from, read from the end of its transcript.
import { open } from "node:fs/promises";
import { costStateOf } from "../process.js";
/** One piece of the file, and so about what the read holds in memory. */
const PIECE_BYTES = 4 * 1024 * 1024;
const ROW = '"type":"cost-state"';
const NEWLINE = 10;
/** `costStateOf` for a file on this computer. The prompt waits for this read, so the file is walked
 *  back from its end a piece at a time, up to the last row that parses. Claude writes the row as it
 *  exits, but one that was killed left none: in the five largest transcripts in use on 2026-12-23
 *  (155 to 463 MB) the last row was 3 to 92 MB from the end, and one read whole took 1.5 GB of
 *  memory for a moment. Rejects when the file cannot be read. */
export async function costStateAt(path, pieceBytes = PIECE_BYTES) {
    const file = await open(path);
    try {
        let end = (await file.stat()).size;
        // The start of the line that the piece after this one began in.
        let rest = Buffer.alloc(0);
        while (end > 0) {
            const start = Math.max(0, end - pieceBytes);
            const { buffer, bytesRead } = await file.read(Buffer.alloc(end - start), 0, end - start, start);
            const piece = Buffer.concat([buffer.subarray(0, bytesRead), rest]);
            const cut = start === 0 ? 0 : piece.indexOf(NEWLINE) + 1;
            end = start;
            if (start > 0 && cut === 0) {
                rest = piece;
                continue;
            }
            const lines = piece.subarray(cut);
            rest = piece.subarray(0, cut);
            // Looked for in the bytes first: text of the whole piece is made only where a row is.
            const state = lines.includes(ROW) ? costStateOf(lines.toString("utf8")) : undefined;
            if (state) {
                return state;
            }
        }
        return undefined;
    }
    finally {
        await file.close();
    }
}
//# sourceMappingURL=cost-tail.js.map