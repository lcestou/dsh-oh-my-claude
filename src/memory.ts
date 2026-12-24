// Claude Code's auto-memory for a workspace: `<project dir>/memory/*.md`, one fact per file,
// with `MEMORY.md` as the one-line index Claude loads each session.
//
// Every read and write goes through `remote-fs`, so a session running on an SSH box lists and edits
// that box's memories rather than this PC's. A box that is this PC still lands on `node:fs`.
import { join } from "./host-path.js";
import { listNamesAt, readAt, readTextAt, removeAt, writeAt } from "./remote-fs.js";
import type { FsBox } from "./remote-fs.js";

export interface MemoryFile {
  name: string;
  size: number;
  mtime: number;
  /** `description:` from the frontmatter, or the first non-empty body line for MEMORY.md. */
  summary: string;
}

/** A bare `*.md` file name inside the memory dir, never a path or a hidden file. Any language and
 *  spaces inside are fine: Claude names some files itself, a person the others. */
export const isMemoryName = (name: string): boolean =>
  /^[^\s./\\\p{Cc}][^/\\\p{Cc}]{0,127}\.md$/u.test(name);

/** The `description:` line of the frontmatter, else "". */
export function memorySummary(text: string): string {
  const m = /^description:\s*(.+)$/m.exec(text.split(/^---\s*$/m)[1] ?? "");

  return m?.[1]?.trim() ?? "";
}

/**
 * The memory files with their size, age and summary.
 *
 * ponytail: one read per file, which on a box is one ssh round trip each. They share a control
 * socket and run at once, and a memory dir holds tens of files, not thousands. Fold them into a
 * single remote script the day a directory is big enough to feel it.
 */
export async function listMemory(box: FsBox, dir: string): Promise<Array<MemoryFile>> {
  const names = (await listNamesAt(box, dir).catch((): Array<string> => [])).filter(isMemoryName);

  const files = await Promise.all(
    names.map(async (name) => {
      // A file listed a moment ago can be gone by the time it is read; it drops out of the list
      // rather than failing the whole tab.
      const read = await readAt(box, join(dir, name));

      return read === null
        ? null
        : {
            name,
            size: Buffer.byteLength(read.text, "utf8"),
            mtime: read.mtimeMs,
            summary: memorySummary(read.text),
          };
    }),
  );

  // Index first, then newest first.
  return files
    .filter((f): f is MemoryFile => f !== null)
    .toSorted((a, b) =>
      a.name === "MEMORY.md" ? -1 : b.name === "MEMORY.md" ? 1 : b.mtime - a.mtime,
    );
}

/** Drops every index line that links `name`, so the index stays in step after a delete. A name with
 *  spaces or accents can stand there encoded or in angle brackets. */
export function dropIndexLine(index: string, name: string): string {
  const links = [name, encodeURI(name), `<${name}>`].map((at) => `](${at})`);

  return index
    .split("\n")
    .filter((line) => !links.some((link) => line.includes(link)))
    .join("\n");
}

/** Remove one memory file and drop its line from the MEMORY.md index. Deleting MEMORY.md itself
 *  leaves no index to update. */
export async function deleteMemory(box: FsBox, dir: string, name: string): Promise<void> {
  await removeAt(box, join(dir, name));
  // The copy a save from the panel left.
  await removeAt(box, join(dir, `${name}.bak`));

  if (name === "MEMORY.md") {
    return;
  }

  const indexPath = join(dir, "MEMORY.md");
  const index = await readTextAt(box, indexPath);

  if (index === null) {
    return;
  }

  const next = dropIndexLine(index, name);

  if (next !== index) {
    await writeAt(box, indexPath, next);
  }
}
