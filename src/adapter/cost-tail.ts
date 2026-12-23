// The totals a resumed Claude counts on from, read from the end of its transcript.
import { open } from "node:fs/promises";
import { costStateOf } from "../process.js";

/** Claude writes the row as it exits, so it is close to the end. */
const TAIL_BYTES = 1024 * 1024;

/** `costStateOf` for a file on this computer. The prompt waits for this read, so a transcript of
 *  hundreds of megabytes is read whole only when its last part has no such row. Rejects when the
 *  file cannot be read. */
export async function costStateAt(
  path: string,
  tailBytes = TAIL_BYTES,
): Promise<ReturnType<typeof costStateOf>> {
  const file = await open(path);

  try {
    const { size } = await file.stat();

    if (size > tailBytes) {
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(tailBytes),
        0,
        tailBytes,
        size - tailBytes,
      );

      const state = costStateOf(buffer.toString("utf8", 0, bytesRead));

      if (state) {
        return state;
      }
    }

    return costStateOf(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}
