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

/**
 * `value` as one line of JSON, newline included, that `readLines` hands over whole. `readline` also
 * ends a line at U+2028 and U+2029, which JSON leaves as they are: a prompt with one in it, pasted
 * from a web page, reached the keeper as two halves that did not parse and was dropped. Escaped by
 * the sender, so a keeper started before this fix takes it too.
 */
export const jsonLine = (value: Record<string, string>): string =>
  `${JSON.stringify(value)
    .replaceAll("\u2028", String.raw`\u2028`)
    .replaceAll("\u2029", String.raw`\u2029`)}\n`;
