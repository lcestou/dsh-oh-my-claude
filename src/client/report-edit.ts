// The hostname switch of the problem report, over a report the person has already edited.

/** The report's line that names the computer. */
const HOST = /^Host: (.+)$/m;

/**
 * The text to show once the server answers `next`. While nobody touched `shown`, that is `next`. An
 * edited `text` keeps the person's lines, and what they took out stays out: only the hostname goes in
 * or comes off.
 */
export function reportAfter(text: string, shown: string, next: string): string {
  if (text === shown) {
    return next;
  }

  const was = HOST.exec(shown)?.[1];
  const line = HOST.exec(next)?.[0];

  if (was !== undefined && line === undefined) {
    return text
      .split("\n")
      .filter((l) => l !== `Host: ${was}`)
      .join("\n")
      .replaceAll(
        new RegExp(`\\b${was.replaceAll(/[^\w\s]/g, String.raw`\$&`)}\\b`, "g"),
        "<host>",
      );
  }

  if (was === undefined && line !== undefined) {
    const lines = next.split("\n");
    const before = lines[lines.indexOf(line) - 1];
    const own = text.split("\n");
    const at = before === undefined ? -1 : own.indexOf(before);

    return own.toSpliced(at === -1 ? own.length : at + 1, 0, line).join("\n");
  }

  return text;
}
