/**
 * File reads and writes for a session's own box.
 *
 * Every file-backed panel route used to read this box's disk whatever box the session ran on, so a
 * session on an SSH mount was shown this PC's settings and wrote its edits here. A box that is this
 * PC still goes straight to `node:fs`; a box with `sshHost` runs one short shell script over the
 * same `ssh` the spawner and the status probe use. Key-based auth only, as everywhere else.
 *
 * The scripts are built by pure functions so they can be asserted without a host
 * (`src/remote-fs.test.ts`). Every path is single-quoted through `shq`, so a space or a quote in a
 * workspace path cannot break out of its argument.
 *
 * A write sends its content base64-encoded on ssh's stdin, not in the command line: Linux caps one
 * argument at 128 KiB, so a skill or memory file past about 96 KB failed with `spawn E2BIG`.
 */
import { execFile } from "node:child_process";
import { constants, createReadStream } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { serverText } from "./locale.js";
import { StringDecoder } from "node:string_decoder";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import nodePath from "node:path";
import { pipeline } from "node:stream/promises";
import { nodeSpawner, shq, sshArgs } from "./process.js";
import type { SubprocessHandle } from "./process.js";
import { CLAUDE_HOME } from "./state.js";

/** The part of a mount this module needs: an empty `sshHost` means this PC. */
export interface FsBox {
  sshHost?: string;
  /** This account's Claude config folder on this PC; absent, the default one. */
  configDir?: string;
}

/** A file as the panel reads it: its text, and when it last changed. */
export interface FileRead {
  text: string;
  mtimeMs: number;
}

/** Exit code the read script uses for "no such file", to tell an absent file from a dead connection. */
export const ABSENT = 44;

/** The local counterpart of `ABSENT`: the one `node:fs` failure that means the file is not there. */
export const isEnoent = (e: unknown): boolean =>
  typeof e === "object" && e !== null && "code" in e && e.code === "ENOENT";

/**
 * The modification time on its own first line, then the file verbatim. One round trip serves both
 * the editor's conflict check and its text; GNU `stat` and the BSD one disagree on the flag, so try
 * each and fall back to an unknown time rather than failing the read.
 */
export const readScript = (path: string): string =>
  `if [ -e ${shq(path)} ]; then { stat -c %Y -- ${shq(path)} 2>/dev/null || ` +
  `stat -f %m -- ${shq(path)} 2>/dev/null || echo 0; }; cat -- ${shq(path)}; else exit ${ABSENT}; fi`;

/** One name per line, or nothing when the directory is absent. A missing dir lists empty. */
export const listScript = (dir: string): string =>
  `if [ -d ${shq(dir)} ]; then ls -A -- ${shq(dir)}; fi`;

/**
 * One directory level for the workspace picker: the level it resolved to, then the box's `$HOME`,
 * then one child directory name per line. An empty `dir` means the box's home, which is where the
 * dialog opens; `cd` resolves `.`, `..` and a symlink for us, so the answer is the path the far box
 * would actually run in. An unreadable or absent level exits `ABSENT`, the way a file read does.
 * The children come from `ls -A` rather than a `* .*` glob: the script runs in the box's login
 * shell, and zsh (macOS's default) aborts on a glob that matches nothing, so a folder with no
 * subfolders or no hidden entries failed to list and the picker could not open it.
 */
export const dirsScript = (dir: string): string =>
  `cd -- ${dir === "" ? '"$HOME"' : shq(dir)} 2>/dev/null || exit ${ABSENT}; pwd; printf '%s\\n' "$HOME"; ` +
  `ls -A 2>/dev/null | while IFS= read -r f; do [ -d "$f" ] && printf '%s\\n' "$f"; done; exit 0`;

/** Make one directory, and fail when the name is taken: a picker's New folder, not `mkdir -p`. */
export const makeDirScript = (dir: string): string => `mkdir -- ${shq(dir)}`;

/** One directory level: where it resolved to, the box's home, and its child directory names. */
export interface DirLevel {
  path: string;
  home: string;
  names: Array<string>;
}

/** One breadcrumb in the Add workspace dialog, in the shape dsh's own directory listing uses. */
export interface DirCrumb {
  name: string;
  path: string;
  hidden: boolean;
}

/**
 * The breadcrumb for a directory on this PC, root first, every crumb a jump target, the root named
 * by its own path (`/`, `C:\`). Built with the host's own path rules (`flavour`, for tests), so a
 * Windows path splits on its drive and backslashes; the client's own split knows only `/`.
 */
export function localCrumbs(
  dir: string,
  flavour: typeof nodePath.posix = nodePath,
): Array<DirCrumb> {
  const chain: Array<string> = [];

  for (let at = flavour.normalize(dir); ;) {
    chain.unshift(at);
    const up = flavour.dirname(at);

    if (up === at) {
      break;
    }

    at = up;
  }

  return chain.map((path, i) => ({
    name: i === 0 ? path : flavour.basename(path),
    path,
    hidden: false,
  }));
}

/**
 * Split `dirsScript`'s answer: the level, then `$HOME`, then the names. The names are sorted here
 * rather than by the box, whose glob lists the dotted ones after the rest.
 */
export function splitDirs(out: string): DirLevel {
  const [path = "", home = "", ...names] = out.split("\n");

  return { path, home, names: names.filter((n) => n !== "").toSorted() };
}

/** Join a child onto a POSIX level without doubling the root's slash. */
export const childPath = (dir: string, name: string): string =>
  dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;

/** `linkTarget` for a box: sets `$r` to the file a save replaces. A box whose `readlink` has no `-f`
 *  replaces the link. */
const linkTargetScript = (path: string): string => {
  const [p, dir] = [shq(path), shq(dirname(path))];

  return (
    `r=${p}; if [ -L ${p} ]; then q=$(readlink -f -- ${p} 2>/dev/null); d=$(cd -- ${dir} && pwd -P); ` +
    `if [ -f "$q" ] && [ -w "$(dirname -- "$q")" ]; then case ${p} in ` +
    `"$HOME"/.claude/skills/*|"$HOME"/.claude/plugins/*) ;; "$HOME"/.claude/*) r=$q;; esac; ` +
    `case "$q" in "$d"/*) r=$q;; esac; if [ ${dir} = "$HOME" ]; then r=$q; fi; fi; fi;`
  );
};

/** Whether `path` is somewhere below `dir`, both absolute. */
const isUnder = (dir: string, path: string): boolean => {
  const rest = relative(dir, path);

  return rest !== "" && rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
};

/**
 * The file a save of `path` replaces: `path` itself, or what it links to, so that a `CLAUDE.md` kept
 * in a dotfiles folder stays a link. Followed only where the link is the person's own (directly in the
 * home folder, or in their Claude config folder) or stays below its own folder (`CLAUDE.md` beside
 * `AGENTS.md`). A link a downloaded project or skill brought along could point a save at the
 * person's own settings; such a link is replaced. So is one into a folder nobody can write in, such
 * as a Nix store.
 */
export async function linkTarget(
  path: string,
  home = homedir(),
  claudeHome = CLAUDE_HOME,
): Promise<string> {
  try {
    if (!(await lstat(path)).isSymbolicLink()) {
      return path;
    }

    const dir = dirname(path);
    const [target, realDir] = await Promise.all([realpath(path), realpath(dir)]);

    await access(dirname(target), constants.W_OK);

    const downloaded = ["skills", "plugins"].some((d) => isUnder(join(claudeHome, d), path));
    const own = dir === home || (isUnder(claudeHome, path) && !downloaded);

    return own || isUnder(realDir, target) ? target : path;
  } catch {
    // no file yet, a link to nothing, or a target that cannot be replaced: written in its place
    return path;
  }
}

/**
 * Back the file up the way a local write does, then replace it through a temp file so a dropped
 * connection cannot leave a half-written settings file the CLI would refuse to start on.
 * `base64 -d` is in coreutils and busybox alike. It answers the mtime it left behind, which the
 * editor checks its next write against: reading it back in a second round trip would both cost a
 * connection and report on a file that may have moved on since.
 *
 * `cp -p` gives the backup and the temp file the mode of the file they stand in for: settings can
 * hold API keys, and a new file would be open to whoever the box's umask lets in.
 * The two copies are separate steps, so a backup that cannot be written does not cost the file its
 * mode, and when the second copy fails the new file is made for its owner only.
 */
export const writeScript = (path: string): string =>
  // `$$` is the remote shell's pid: two writes to one path at once would otherwise share a temp
  // name, and the second `mv` would find the file the first one already moved.
  `mkdir -p ${shq(dirname(path))} && { ${linkTargetScript(path)} t="$r.tmp.$$"; } && ` +
  `{ [ ! -e ${shq(path)} ] || { cp -pf -- ${shq(path)} ${shq(`${path}.bak`)} || true; ` +
  `cp -p -- ${shq(path)} "$t" && chmod u+w "$t" || { rm -f -- "$t"; umask 077; }; }; } && ` +
  `base64 -d > "$t" && mv -- "$t" "$r" && ` +
  `{ stat -c %Y -- ${shq(path)} 2>/dev/null || stat -f %m -- ${shq(path)} 2>/dev/null || echo 0; }`;

/** Delete, and stay silent about a file that was already gone. */
export const removeScript = (path: string): string => `rm -f -- ${shq(path)}`;

/** The file's size in bytes, GNU or BSD stat; a missing file exits with the absent code. */
export const sizeScript = (path: string): string =>
  `if [ -e ${shq(path)} ]; then stat -c %s -- ${shq(path)} 2>/dev/null || ` +
  `stat -f %z -- ${shq(path)}; else exit ${ABSENT}; fi`;

/** Like `sizeScript`, but prints `symlink` for a symbolic link and `outside` for a file whose real
 *  directory is not under `root`'s, instead of a size. `pwd -P` is POSIX, so this runs on any box
 *  with a Bourne shell, where `realpath` and `readlink -f` are not everywhere. */
export const plainSizeScript = (root: string, path: string): string =>
  `p=${shq(path)}; if [ -L "$p" ]; then echo symlink; exit 0; fi; ` +
  `[ -e "$p" ] || exit ${ABSENT}; ` +
  `d=$(cd -- "$(dirname -- "$p")" 2>/dev/null && pwd -P) || exit ${ABSENT}; ` +
  `t=$(cd -- ${shq(root)} 2>/dev/null && pwd -P) || exit ${ABSENT}; ` +
  `case "$d/" in "\${t%/}"/*) ;; *) echo outside; exit 0;; esac; ` +
  `stat -c %s -- "$p" 2>/dev/null || stat -f %z -- "$p"`;

/** The bytes past `offset` (tail counts from 1); nothing when the file is shorter or missing. */
export const tailScript = (path: string, offset: number): string =>
  `tail -c +${Math.max(0, Math.floor(offset)) + 1} -- ${shq(path)} 2>/dev/null || true`;

/** What a remote command returned: `code` is the remote exit status when ssh itself connected. */
interface Ran {
  code: number;
  out: string;
  err: string;
}

/** ssh could not run the script at all (bad key, unknown host, timeout) rather than the file missing. */
const transportError = (host: string, r: Ran): Error =>
  new Error(
    `${host}: ${r.err || (r.code === 0 ? serverText("boxNoScriptAnswer") : serverText("boxSshExited", { code: String(r.code) }))}`,
  );

/**
 * The marker every script prints before its own output.
 *
 * A login shell on the far end runs its rc files before our script, and whatever they print lands
 * on stdout ahead of the answer: an `echo` in someone's `.bashrc` used to be read as the first line
 * of a file read, which is the mtime, and its banner as the start of `$HOME` or of a file name. The
 * script says where its output begins rather than the reader trusting position, in a control byte
 * no banner emits.
 */
const MARK = "\u0001omc\u0001";

/** The script's own output, or null when the marker never arrived and there is no answer to read. */
export const afterMark = (out: string): string | null => {
  const at = out.indexOf(MARK);

  return at === -1 ? null : out.slice(at + MARK.length);
};

/**
 * Run `script` on `host` and answer what it printed, with the box's own chatter cut away. Rejects
 * when the marker never arrived: the script did not get as far as its first statement, so `out` is
 * the box talking to itself rather than an answer, and reading that as one is how an unreachable
 * box shows up as an empty file that the next save then overwrites. `input`, when given, is written
 * to the remote shell's stdin and closed; without it stdin is closed at once.
 */
const ssh = (host: string, script: string, timeout = 15_000, input?: string): Promise<Ran> =>
  new Promise((resolve, reject) => {
    const child = execFile(
      "ssh",
      sshArgs(host, `printf ${shq(MARK)}; ${script}`),
      { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (e, out, err) => {
        const said = afterMark(out);

        const r: Ran = {
          // execFile's error carries the remote exit status as a number; anything else (a spawn
          // failure's errno name, a timeout) reads as 255, the status ssh itself uses for a failed
          // connection.
          code: e === null ? 0 : typeof e.code === "number" ? e.code : 255,
          out: said ?? out,
          err: err.trim().slice(0, 300),
        };

        if (said === null) {
          reject(transportError(host, r));
        } else {
          resolve(r);
        }
      },
    );

    // ssh can exit before it reads the content (refused login, unreachable box). The write then
    // hits a closed pipe, and an EPIPE with no listener throws in the dsh-web process instead of
    // reaching the callback above, which already reports the failed run.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });

/** Split the read script's answer: the first line is the mtime in seconds, the rest is the file. */
export function splitRead(out: string): FileRead {
  const cut = out.indexOf("\n");
  const head = cut === -1 ? out : out.slice(0, cut);
  const seconds = Number(head.trim());

  return {
    text: cut === -1 ? "" : out.slice(cut + 1),
    mtimeMs: Number.isFinite(seconds) ? seconds * 1000 : 0,
  };
}

/** The file with its mtime, or null when it does not exist. Throws when the box cannot be reached. */
export async function readAt(box: FsBox, path: string): Promise<FileRead | null> {
  if (!box.sshHost) {
    const read = await Promise.all([readFile(path, "utf8"), stat(path)]).catch((error: unknown) => {
      // Only an absent file reads as null. A permission error or a broken mount is a fault worth
      // surfacing, and answering null for it would show an unreadable file as one that is not there.
      if (!isEnoent(error)) {
        throw error;
      }

      return null;
    });

    return read === null ? null : { text: read[0], mtimeMs: read[1].mtimeMs };
  }

  const r = await ssh(box.sshHost, readScript(path));

  if (r.code === ABSENT) {
    return null;
  }

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  return splitRead(r.out);
}

/** How much of a local file `eachLineAt` takes at a time: a few milliseconds of parsing. */
const LINES_CHUNK_BYTES = 256 * 1024;

/**
 * Hands `onLine` every line of the file in order, a last one without a newline included, and
 * answers false when there is no file. A local file is never held whole, and the event loop runs
 * between its pieces, so the size of the file is not the length of a freeze. One on a box arrives
 * whole over ssh and is small (`ssh`'s buffer cap). Throws when the box cannot be reached.
 * `afterPiece` is awaited once the lines of a piece were handed over, so a caller that writes them
 * elsewhere holds one piece at a time; answering false ends the read there.
 */
export async function eachLineAt(
  box: FsBox,
  path: string,
  onLine: (line: string) => void,
  afterPiece?: () => Promise<boolean>,
): Promise<boolean> {
  if (box.sshHost) {
    const file = await readAt(box, path);
    file?.text.split("\n").forEach((line) => onLine(line));
    await afterPiece?.();

    return file !== null;
  }

  const file = await open(path).catch((error: unknown) => {
    if (!isEnoent(error)) {
      throw error;
    }

    return null;
  });

  if (file === null) {
    return false;
  }

  try {
    const chunk = Buffer.allocUnsafe(LINES_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8"); // a character can be cut in two by a piece's end
    let rest = "";

    for (;;) {
      const { bytesRead } = await file.read(chunk, 0, chunk.length, null);

      if (bytesRead === 0) {
        break;
      }

      const piece = decoder.write(chunk.subarray(0, bytesRead));
      const cut = piece.lastIndexOf("\n");

      // Only appended while a line runs on: splitting it again per piece would copy it each time.
      if (cut === -1) {
        rest += piece;
        continue;
      }

      (rest + piece.slice(0, cut)).split("\n").forEach((line) => onLine(line));
      rest = piece.slice(cut + 1);

      if ((await afterPiece?.()) === false) {
        return true;
      }
    }

    onLine(rest + decoder.end());
    await afterPiece?.();
  } finally {
    await file.close();
  }

  return true;
}

/** The file's size, or null when it does not exist. Throws when the box cannot be reached. */
export async function sizeAt(box: FsBox, path: string): Promise<number | null> {
  if (!box.sshHost) {
    try {
      return (await stat(path)).size;
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }

      return null;
    }
  }

  const r = await ssh(box.sshHost, sizeScript(path));

  if (r.code === ABSENT) {
    return null;
  }

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  const n = Number(r.out.trim());

  return Number.isFinite(n) ? n : null;
}

/** A file's size when it is a plain file whose real location is under `root`; `"symlink"` for a
 *  symbolic link (a Windows junction counts as one), `"outside"` when a linked parent directory
 *  takes it out of `root`, null when it does not exist. Throws when the box cannot be reached.
 *  shortcut: the check and a later read are two steps, so a file swapped for a link between them is
 *  read; closing that needs an O_NOFOLLOW read, which Windows and the ssh path do not offer. */
export async function plainSizeAt(
  box: FsBox,
  root: string,
  path: string,
): Promise<number | "symlink" | "outside" | null> {
  if (box.sshHost) {
    const r = await ssh(box.sshHost, plainSizeScript(root, path));

    if (r.code === ABSENT) {
      return null;
    }

    if (r.code !== 0) {
      throw transportError(box.sshHost, r);
    }

    const out = r.out.trim();

    if (out === "symlink" || out === "outside") {
      return out;
    }

    const n = Number(out);

    return Number.isFinite(n) ? n : null;
  }

  try {
    const st = await lstat(path);

    if (st.isSymbolicLink()) {
      return "symlink";
    }

    const [dir, top] = await Promise.all([realpath(dirname(path)), realpath(root)]);
    // `relative` compares drive letters and, on Windows, case the way the filesystem does.
    const rel = relative(top, dir);

    return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? "outside" : st.size;
  } catch (error) {
    if (!isEnoent(error)) {
      throw error;
    }

    return null;
  }
}

/** The bytes a file gained past `offset`, or "" when it has not grown or is not there. Locally one
 *  positioned read; on a box one `tail`, over the shared connection. A file shorter than the offset
 *  was replaced under us and reads as nothing new. */
export async function readFromAt(box: FsBox, path: string, offset: number): Promise<string> {
  if (!box.sshHost) {
    let fh;

    try {
      fh = await open(path, "r");
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }

      return "";
    }

    try {
      const { size } = await fh.stat();

      if (size <= offset) {
        return "";
      }

      const buf = Buffer.alloc(size - offset);
      // `bytesRead`, not `buf.length`: a file truncated between the stat and the read returns fewer
      // bytes, and decoding the untouched zero tail would append junk that fails to parse as a row.
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset);

      return buf.toString("utf8", 0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  const r = await ssh(box.sshHost, tailScript(path, offset), 60_000);

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  return r.out;
}

/** The file's text, or null when it does not exist. */
export async function readTextAt(box: FsBox, path: string): Promise<string | null> {
  return (await readAt(box, path))?.text ?? null;
}

/** The names in a directory; an absent directory lists empty, the way a local read does. */
export async function listNamesAt(box: FsBox, dir: string): Promise<Array<string>> {
  if (!box.sshHost) {
    return await readdir(dir).catch(() => []);
  }

  const r = await ssh(box.sshHost, listScript(dir));

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  return r.out.split("\n").filter((n) => n !== "");
}

/** Every `.md` file under a directory, at any depth, one path per line; nothing when it is absent.
 *  `-L` follows a linked file or folder and ends at a link that leads back into itself. */
export const markdownScript = (dir: string): string =>
  `if [ -d ${shq(dir)} ]; then find -L ${shq(dir)} -name '*.md' ! -type d 2>/dev/null; fi; exit 0`;

/** The paths of every `.md` file under a directory, at any depth, linked folders included. An absent
 *  directory lists empty. */
export async function listMarkdownAt(
  box: FsBox,
  dir: string,
  /** The real folders above this one. */
  above: ReadonlyArray<string> = [],
): Promise<Array<string>> {
  if (box.sshHost) {
    const r = await ssh(box.sshHost, markdownScript(dir));

    if (r.code !== 0) {
      throw transportError(box.sshHost, r);
    }

    return r.out.split("\n").filter((n) => n !== "");
  }

  const real = await realpath(dir).catch(() => null);

  // A link that leads back to a folder above it would be walked forever.
  if (real === null || above.includes(real)) {
    return [];
  }

  const found: Array<string> = [];

  for (const kid of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const at = join(dir, kid.name);

    const isDir =
      kid.isDirectory() ||
      (kid.isSymbolicLink() && (await stat(at).catch(() => null))?.isDirectory() === true);

    if (isDir) {
      found.push(...(await listMarkdownAt(box, at, [...above, real])));
    } else if (kid.name.endsWith(".md")) {
      found.push(at);
    }
  }

  return found;
}

/**
 * One directory level on the box, or null when the level is gone or unreadable. The picker opens on
 * the box's home, so an empty `dir` asks for that rather than this PC's.
 */
export async function listDirsAt(box: FsBox, dir: string): Promise<DirLevel | null> {
  if (!box.sshHost) {
    const home = homedir();
    const at = dir === "" ? home : dir;
    const kids = await readdir(at, { withFileTypes: true }).catch(() => null);

    if (kids === null) {
      return null;
    }

    return {
      path: at,
      home,
      names: kids
        .filter((k) => k.isDirectory())
        .map((k) => k.name)
        .toSorted(),
    };
  }

  const r = await ssh(box.sshHost, dirsScript(dir));

  if (r.code === ABSENT) {
    return null;
  }

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  return splitDirs(r.out);
}

/** Create one directory on the box. A name already in use is a fault the picker shows. */
export async function makeDirAt(box: FsBox, dir: string): Promise<void> {
  if (!box.sshHost) {
    await mkdir(dir);

    return;
  }

  const r = await ssh(box.sshHost, makeDirScript(dir));

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }
}

/**
 * Write the file, creating its parent and keeping a `.bak` of what was there. Answers the mtime the
 * file ended up with, which is what the editor checks its next write against.
 */
export async function writeAt(box: FsBox, path: string, text: string): Promise<number> {
  const body = text.endsWith("\n") ? text : `${text}\n`;

  if (!box.sshHost) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body, "utf8");

    return (await stat(path)).mtimeMs;
  }

  const r = await ssh(
    box.sshHost,
    writeScript(path),
    15_000,
    Buffer.from(body, "utf8").toString("base64"),
  );

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  const seconds = Number(r.out.trim());

  return Number.isFinite(seconds) ? seconds * 1000 : 0;
}

/** Remote home directories, keyed by host: a box's `$HOME` does not change while dsh runs. */
const homes = new Map<string, string>();

/**
 * The box's home directory, which is where its `~/.claude` lives. A mount's `configDir` is resolved
 * against *this* PC's home, so a remote box's user-scope settings path has to be asked for over ssh
 * rather than assumed: the account there is often not the account here.
 */
export async function homeAt(box: FsBox): Promise<string> {
  if (!box.sshHost) {
    return homedir();
  }

  const cached = homes.get(box.sshHost);

  if (cached !== undefined) {
    return cached;
  }

  const r = await ssh(box.sshHost, 'printf %s "$HOME"');

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }

  const home = r.out.trim();

  // An empty `$HOME` would build `/.claude/settings.json` and edit the wrong file, so it is a fault
  // rather than a value to cache: the caller hears about the box instead of writing to the root.
  if (home === "") {
    throw new Error(`${box.sshHost}: no $HOME on the remote account`);
  }

  homes.set(box.sshHost, home);

  return home;
}

/** The real path of a folder on `box`, links resolved; undefined when it cannot be entered. Rejects
 *  when the box does not answer. */
export async function realDirAt(box: FsBox, dir: string): Promise<string | undefined> {
  const r = await ssh(box.sshHost ?? "", `cd ${shq(dir)} 2>/dev/null && pwd -P`);

  return r.code === 0 ? r.out.trim() || undefined : undefined;
}

/** The transcripts found in the directory their folder names, by host, directory and id. Those stay
 *  put, so they are looked for once. One found elsewhere, or not at all, is asked for again: the
 *  next turn may write the chat's file where it belongs. */
const settledTranscripts = new Set<string>();

/** Prints the project directory name that holds one of `ids`: `name` when it does, else whichever
 *  has one. Under `sh`, because zsh stops on a pattern that matches nothing. */
export const transcriptDirScript = (
  projects: string,
  name: string,
  ids: ReadonlyArray<string>,
): string => {
  const paths = [
    ...ids.map((id) => shq(`${name}/${id}.jsonl`)),
    ...ids.map((id) => `*/${shq(`${id}.jsonl`)}`),
  ].join(" ");

  return `sh -c ${shq(
    `cd ${shq(projects)} 2>/dev/null || exit 0; for f in ${paths}; do if [ -f "$f" ]; then printf %s "\${f%/*}"; exit 0; fi; done`,
  )}`;
};

/**
 * The project directory name on `box` that holds the transcript of one of `ids`, `name` when none
 * is found. The CLI resumes a chat from any folder and goes on writing the file it began, so a chat
 * that ran in the box's home before a folder rule covered it is still filed under the home. This PC
 * answers `name` without looking, and so does a box that cannot be asked.
 */
export async function transcriptDirName(
  box: FsBox,
  projects: string,
  name: string,
  ids: ReadonlyArray<string>,
  run: typeof ssh = ssh,
): Promise<string> {
  const host = box.sshHost;

  if (!host || ids.length === 0) {
    return name;
  }

  const key = `${host}\0${projects}\0${name}\0${ids.join("\0")}`;

  if (settledTranscripts.has(key)) {
    return name;
  }

  const found = await run(host, transcriptDirScript(projects, name, ids)).then(
    (r) => (r.code === 0 ? r.out.trim() : ""),
    () => "",
  );

  if (found === name) {
    settledTranscripts.add(key);
  }

  return found || name;
}

/** What a box answers when it can enter the folder; anything else it prints is its `$HOME`. */
const ENTERED = "entered";

/** Enters `cwd` the way `sshInvocation` does before it starts Claude, and says whether it could. */
export const farCwdScript = (cwd: string): string =>
  `if cd ${shq(cwd)} 2>/dev/null; then printf ${ENTERED}; else printf %s "$HOME"; fi`;

/** How long an answer from a box stands. A panel opens with several reads of one folder at once. */
const FAR_CWD_MS = 30_000;

/** The last answers, by host and folder. Holds promises, so reads that start together ask once. */
const farCwds = new Map<string, { at: number; cwd: Promise<string> }>();

/**
 * The folder Claude really runs in on this box. A plain local workspace's path usually does not
 * exist on an SSH box, and the spawn falls back to the box's `$HOME`, so its transcripts, memory
 * and project files are filed under the home folder. A reader that used the local path found
 * nothing (Rewind said "No completed prompts yet" after a completed one, seen 2026-12-19). This PC
 * keeps `cwd`, and so does a box that cannot be asked: the caller's own read reports that fault.
 */
export function farCwd(box: FsBox, cwd: string, run: typeof ssh = ssh): Promise<string> {
  const host = box.sshHost;

  if (!host) {
    return Promise.resolve(cwd);
  }

  const key = `${host}\0${cwd}`;

  for (const [old, { at }] of farCwds) {
    if (Date.now() - at >= FAR_CWD_MS) {
      farCwds.delete(old);
    }
  }

  const known = farCwds.get(key);

  if (known !== undefined) {
    return known.cwd;
  }

  const asked = run(host, farCwdScript(cwd)).then(
    (r) => {
      const home = r.out.trim();

      if (r.code === 0 && home !== "") {
        return home === ENTERED ? cwd : home;
      }

      farCwds.delete(key);

      return cwd;
    },
    () => {
      farCwds.delete(key);

      return cwd;
    },
  );

  farCwds.set(key, { at: Date.now(), cwd: asked });

  return asked;
}

/** Delete the file; a file that was already gone is not an error. */
export async function removeAt(box: FsBox, path: string): Promise<void> {
  if (!box.sshHost) {
    await rm(path, { force: true });

    return;
  }

  const r = await ssh(box.sshHost, removeScript(path));

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }
}

/** Delete a directory and everything under it; a directory already gone is not an error. The caller
 *  passes a path it resolved from a trusted listing, never a raw client value, so the `rm -rf` target
 *  is always a skills directory this plugin computed. */
export async function removeDirAt(box: FsBox, dir: string): Promise<void> {
  if (!box.sshHost) {
    await rm(dir, { recursive: true, force: true });

    return;
  }

  const r = await ssh(box.sshHost, `rm -rf -- ${shq(dir)}`);

  if (r.code !== 0) {
    throw transportError(box.sshHost, r);
  }
}

/** Shell: closes the plugin's folder in the far `$HOME` to other accounts. What Claude printed and the
 *  files a person attached are in there, and `mkdir` follows a umask that often lets everyone read.
 *  Never fails: a box that refuses it still works as before. */
export const CLOSE_FAR_STATE =
  'chmod 700 "$HOME"/.local/state/dsh-oh-my-claude 2>/dev/null || true';

/** Where an attachment lands on a box: under the far `$HOME`, beside the hold dir this plugin
 *  already keeps there. Unquoted in the script so the far shell expands it. */
const FAR_ATTACHMENTS = '"$HOME"/.local/state/dsh-oh-my-claude/attachments';

/** One path segment: what a far file name has to be, so it cannot leave the attachments dir. */
const isSegment = (name: string): boolean =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !name.split("").some((ch) => ch === "/" || ch < " ");

/**
 * Write stdin to `<attachments>/<name>` on the box and print the absolute path it has there. The
 * bytes go through a temp file that takes the real name only once it holds `bytes` bytes: a read
 * that failed on this side ends the stream early and cleanly, which the far `cat` cannot tell from
 * a whole file, and a short copy under the real name would be kept as "already there" for good. A
 * short temp file is removed and the script fails. A file already there is kept and stdin is
 * drained, so ssh still exits 0.
 *
 * ponytail: a file that is already there is still streamed and thrown away; asking first would
 * cost a second connection per new file, and the caller remembers what it has copied.
 */
export const copyScript = (name: string, bytes: number): string =>
  `d=${FAR_ATTACHMENTS} && mkdir -p "$d" && { ${CLOSE_FAR_STATE}; } && p="$d"/${shq(name)} && ` +
  `if [ -e "$p" ]; then cat >/dev/null; else t="$p.tmp.$$"; cat > "$t" && ` +
  `[ "$(($(wc -c < "$t")))" -eq ${Math.trunc(bytes)} ] && mv -- "$t" "$p" || ` +
  `{ rm -f -- "$t"; echo "short copy of ${Math.trunc(bytes)} bytes" >&2; exit 1; }; fi && ` +
  `printf %s "$p"`;

/** Runs one script on a box with its stdin open; the default is this plugin's `ssh`. A seam for the test. */
type RunWithStdin = (host: string, script: string) => SubprocessHandle;

/**
 * Stream one local file to the box and answer the absolute path it has there. The bytes ride
 * stdin, not the command line the way `writeAt`'s do, so a 34 MB zip costs one connection and
 * meets no argument-length limit. The answer is read after the marker, as every script's is: a
 * login shell that prints a banner would otherwise end up in front of the path.
 */
export async function copyToAt(
  box: FsBox,
  localPath: string,
  name: string,
  timeoutMs = 300_000,
  run: RunWithStdin = (host, script) => nodeSpawner("ssh", sshArgs(host, script), "."),
): Promise<string> {
  if (!box.sshHost) {
    throw new Error("copyToAt: no box to copy to");
  }

  if (!isSegment(name)) {
    throw new Error(`copyToAt: "${name}" is not a file name`);
  }

  // A missing local file fails here, before any connection is opened.
  const { size } = await stat(localPath);
  const host = box.sshHost;
  const child = run(host, `printf ${shq(MARK)}; ${copyScript(name, size)}`);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer | string) => {
    out += String(chunk);
  });
  child.stderr.on("data", (chunk: Buffer | string) => {
    err += String(chunk);
  });
  const timer = setTimeout(() => child.terminate(), timeoutMs);

  try {
    // A broken pipe here is the far side's failure, which the exit status and stderr below say
    // better than EPIPE does.
    await pipeline(createReadStream(localPath), child.stdin).catch(() => {});
    const { exitCode } = await child.done;
    const far = (afterMark(out) ?? "").trim();

    if (exitCode !== 0 || far === "") {
      throw transportError(host, { code: exitCode ?? 255, out, err: err.trim().slice(0, 300) });
    }

    return far;
  } finally {
    clearTimeout(timer);
  }
}
