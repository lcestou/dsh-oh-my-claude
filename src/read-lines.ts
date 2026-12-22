import { createInterface } from "node:readline";

/**
 * Call `onLine` for each line of `input`, for as long as it is open. When `input` fails, `readline`
 * throws that error again from its own interface, where an `error` listener on `input` does not
 * catch it: a connection reset between dsh and a keeper went up as an uncaught exception. It is
 * ignored here, as every caller learns of the end from `input` itself.
 */
export function readLines(input: NodeJS.ReadableStream, onLine: (line: string) => void): void {
  createInterface({ input, crlfDelay: Infinity })
    .on("line", onLine)
    .on("error", () => {});
}
