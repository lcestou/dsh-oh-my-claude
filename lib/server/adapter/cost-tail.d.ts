import { costStateOf } from "../process.js";
/** `costStateOf` for a file on this computer. The prompt waits for this read, so a transcript of
 *  hundreds of megabytes is read whole only when its last part has no such row. Rejects when the
 *  file cannot be read. */
export declare function costStateAt(path: string, tailBytes?: number): Promise<ReturnType<typeof costStateOf>>;
