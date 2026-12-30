// The CLAUDE.md files a session loads, in the order Claude Code loads them, plus the files those
// pull in with `@`. Read-only: the routes in sessions.ts use this list as their allowlist. The
// walk and the import rules were read off the 2.1.263 binary; tested in instructions.test.ts.
import { inWindowsHome } from "./box-platform.js";
import { dirname, join, resolve } from "./host-path.js";
import { homeAt, listMarkdownAt, readAt } from "./remote-fs.js";
import type { FileRead, FsBox } from "./remote-fs.js";

/** Where a file sits in the hierarchy, named as the CLI names its own layers. */
export type InstructionKind = "Managed" | "User" | "Project" | "Local";

/** One loaded file. `importedBy` is set when a `@` line in another file pulled it in. */
export interface InstructionFile {
  path: string;
  kind: InstructionKind;
  size: number;
  mtime: number;
  importedBy?: string;
}

/**
 * The CLI's managed directory on the box the files are read from, which is also where the managed
 * settings file sits. This PC's depends on its OS (the three paths are the CLI's own, read off the
 * 2.1.287 binary). An SSH box is Windows when `farPath`, a path in its home, says so, and is taken
 * to be Linux otherwise.
 */
export const managedDir = (
  box: FsBox = {},
  platform: string = process.platform,
  farPath = "",
): string => {
  if (box.sshHost && inWindowsHome(farPath)) {
    return "/c/Program Files/ClaudeCode";
  }

  if (!box.sshHost && platform === "win32") {
    return String.raw`C:\Program Files\ClaudeCode`;
  }

  if (!box.sshHost && platform === "darwin") {
    return "/Library/Application Support/ClaudeCode";
  }

  return "/etc/claude-code";
};

/** The CLI's own limit on how deep `@` imports nest before it stops following them. */
const MAX_IMPORT_DEPTH = 5;

/**
 * The `@` lines the CLI reads as imports. Its own regex, with its own acceptance rules: the `@`
 * has to open the line or follow whitespace (so `you@example.com` is an address, not an import),
 * a `#` ends the path, `\ ` is an escaped space, and the path is a relative, home or absolute one.
 *
 * The CLI walks a markdown token tree and skips code and codespan tokens. Rather than pull a
 * markdown parser in for it, fenced blocks and inline spans are cut out of the text first, which
 * agrees with the CLI on everything but a fence opened and never closed.
 */
export function importsIn(text: string): Array<string> {
  const prose = text
    .replaceAll(/^```[\S\s]*?^```/gm, "")
    .replaceAll(/`[^`\n]*`/g, "")
    .replaceAll(/<!--[\S\s]*?-->/g, "");

  const out: Array<string> = [];

  for (const match of prose.matchAll(/(?:^|\s)@((?:[^\s\\]|\\ )+)/g)) {
    const raw = match[1] ?? "";
    const path = raw.split("#")[0]?.replaceAll(String.raw`\ `, " ") ?? "";

    if (!path) {
      continue;
    }

    const absolute = path.startsWith("/") && path !== "/";
    const relative = path.startsWith("./") || path.startsWith("~/");
    const bare = !path.startsWith("@") && !/^[#%&*()^]/.test(path) && /^[\w.-]/.test(path);

    if (absolute || relative || bare) {
      out.push(path);
    }
  }

  return out;
}

/** A `@` path as the importing file sees it: `~` is home, anything relative hangs off its dir. */
const resolveImport = (path: string, from: string, home: string): string =>
  path.startsWith("~/") ? join(home, path.slice(2)) : resolve(dirname(from), path);

/** The `.md` files in a rules directory and its subfolders, sorted, as the CLI loads them; a
 *  directory that is not there reads empty. */
const rulesIn = async (box: FsBox, dir: string): Promise<Array<string>> =>
  (await listMarkdownAt(box, dir).catch((): Array<string> => [])).toSorted();

/** The ancestors of `cwd`, root first: the order the CLI loads them in, nearest file last. */
const ancestors = (cwd: string): Array<string> => {
  const chain: Array<string> = [];

  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    chain.unshift(dir);

    if (dir === dirname(dir)) {
      break;
    }
  }

  return chain;
};

/**
 * Every file the walk below asks for by name, in walk order. Only the fixed ones: a rules file is
 * named by a directory listing that has not happened yet, and an `@` import by a file that has not
 * been read yet, so both are found on the way through.
 */
export const instructionCandidates = (
  cwd: string,
  claudeHome: string,
  managed: string = managedDir(),
): Array<string> => [
  join(managed, "CLAUDE.md"),
  join(claudeHome, "CLAUDE.md"),
  ...ancestors(cwd).flatMap((dir) => [
    join(dir, "CLAUDE.md"),
    join(dir, ".claude", "CLAUDE.md"),
    join(dir, "CLAUDE.local.md"),
  ]),
];

/** The rules directories the walk lists, in walk order. */
const ruleDirs = (cwd: string, claudeHome: string, managed: string): Array<string> => [
  join(managed, ".claude", "rules"),
  join(claudeHome, "rules"),
  ...ancestors(cwd).map((dir) => join(dir, ".claude", "rules")),
];

/**
 * How many reads may be in flight at once.
 *
 * On an ssh box every read is a channel on the shared connection, and sshd's default MaxSessions is
 * 10. Open more and the extras are refused, which would read as a missing file. Six leaves room for
 * the session pipe and the status probe to keep working while a panel loads.
 * ponytail: a fixed cap, not a pool shared with the rest of the plugin's ssh; raise it only
 * alongside the box's MaxSessions.
 */
const READ_FANOUT = 6;

/** Run `job` over `items`, `limit` at a time. Results are discarded: each job caches its own. */
const inFlight = async <T>(
  items: Array<string>,
  limit: number,
  job: (item: string) => Promise<T>,
) => {
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];

      if (item !== undefined) {
        await job(item);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
};

/**
 * Whether a listed file may be written back. The list doubles as the write allowlist, and a `@`
 * line puts any absolute path a repo names on it. A cloned `CLAUDE.md` holding
 * `@~/.ssh/authorized_keys` would otherwise offer that file as an editable row. The CLI loads
 * instructions as markdown, so a path that is not a `.md` file is never one this panel should be
 * rewriting.
 */
export const isWritableInstructions = (path: string): boolean => path.endsWith(".md");

/**
 * Every CLAUDE.md the CLI would load for this directory, in load order: the managed files, the
 * user's, then each ancestor of the workspace from the root down, ending at the workspace itself.
 * A file pulled in by `@` follows the file that imported it and keeps its scope. Files that are
 * not there are skipped, and each path appears once however many times it is reached.
 */
export async function listInstructions(
  cwd: string,
  claudeHome: string,
  box: FsBox = {},
): Promise<Array<InstructionFile>> {
  const files: Array<InstructionFile> = [];
  const seen = new Set<string>();

  // One read serves both the listing and the imports it pulls in, which is a round trip rather
  // than two for a box across ssh. Anything that will not read as a file is skipped. A file that
  // is absent, a directory or unreadable does not count. This walk is discovery, and the status
  // panel is where a box that cannot be reached is reported.
  const reads = new Map<string, Promise<FileRead | null>>();

  const readOnce = (at: string): Promise<FileRead | null> => {
    let job = reads.get(at);

    if (job === undefined) {
      job = readAt(box, at).catch(() => null);
      reads.set(at, job);
    }

    return job;
  };

  const lists = new Map<string, Promise<Array<string>>>();

  const listOnce = (dir: string): Promise<Array<string>> => {
    let job = lists.get(dir);

    if (job === undefined) {
      job = rulesIn(box, dir);
      lists.set(dir, job);
    }

    return job;
  };

  // The walk below is a chain of awaits, so on an ssh box it used to spend one full round trip per
  // ancestor file with the connection idle in between, about 25 of them in a row, 0.09s each on a
  // LAN even with the shared connection. The paths it will ask for are known before it starts, so
  // they go out together first and the walk reads their answers; it still visits them in load
  // order, and a path the prefetch did not know (a rules file, an `@` import) is fetched when it
  // is reached.
  // `~/` in an import is the home of the box the files live on, not this PC's. It is asked for
  // alongside the prefetch rather than after it: it is one more round trip on an ssh box, and
  // nothing before the first `@` line needs the answer.
  const homeJob = homeAt(box);
  // A box that cannot be reached rejects this, and the prefetch below is several awaits long: with
  // no handler attached yet that reaches the host as an unhandled rejection. The await further down
  // is what reports it, as before; this only says someone is coming for it.
  void homeJob.catch(() => {});
  const managed = managedDir(box, process.platform, claudeHome);
  const warm = inFlight(instructionCandidates(cwd, claudeHome, managed), READ_FANOUT, readOnce);
  await inFlight(ruleDirs(cwd, claudeHome, managed), READ_FANOUT, listOnce);
  await warm;
  const home = await homeJob;

  const add = async (path: string, kind: InstructionKind, depth = 0, importedBy?: string) => {
    const at = resolve(path);

    if (seen.has(at)) {
      return;
    }

    seen.add(at);
    const found = await readOnce(at);

    if (found === null) {
      return;
    }

    const file: InstructionFile = {
      path: at,
      kind,
      size: Buffer.byteLength(found.text, "utf8"),
      mtime: found.mtimeMs,
    };

    if (importedBy !== undefined) {
      file.importedBy = importedBy;
    }

    files.push(file);

    if (depth >= MAX_IMPORT_DEPTH || !found.text.includes("@")) {
      return;
    }

    for (const imported of importsIn(found.text)) {
      await add(resolveImport(imported, at, home), kind, depth + 1, at);
    }
  };

  await add(join(managed, "CLAUDE.md"), "Managed");

  for (const rule of await listOnce(join(managed, ".claude", "rules"))) {
    await add(rule, "Managed");
  }

  await add(join(claudeHome, "CLAUDE.md"), "User");

  for (const rule of await listOnce(join(claudeHome, "rules"))) {
    await add(rule, "User");
  }

  // Root first, workspace last: the nearer file is loaded later and so has the last word.
  for (const dir of ancestors(cwd)) {
    await add(join(dir, "CLAUDE.md"), "Project");
    await add(join(dir, ".claude", "CLAUDE.md"), "Project");

    for (const rule of await listOnce(join(dir, ".claude", "rules"))) {
      await add(rule, "Project");
    }

    await add(join(dir, "CLAUDE.local.md"), "Local");
  }

  return files;
}
