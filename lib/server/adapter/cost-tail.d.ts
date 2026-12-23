import { costStateOf } from "../process.js";
/** `costStateOf` for a file on this computer. The prompt waits for this read, so the file is walked
 *  back from its end a piece at a time, up to the last row that parses. Claude writes the row as it
 *  exits, but one that was killed left none: in the five largest transcripts in use on 2026-12-23
 *  (155 to 463 MB) the last row was 3 to 92 MB from the end, and one read whole took 1.5 GB of
 *  memory for a moment. Rejects when the file cannot be read. */
export declare function costStateAt(path: string, pieceBytes?: number): Promise<ReturnType<typeof costStateOf>>;
