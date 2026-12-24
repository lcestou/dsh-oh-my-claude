// Folder rules of an SSH box: "this folder here is that folder there", for a share both machines
// mount under different paths. Pure functions; the rules are saved with the box (sessions.ts) and
// applied through `remoteCwdFor` (adapter/config.ts).
import { isRec, stringOf } from "./decode.js";
import type { JsonValue } from "./dsh.js";
import { serverText } from "./locale.js";

/** One rule: `here` is an absolute path on this PC, `there` the same folder's path on the box. */
export interface FolderRule {
  here: string;
  there: string;
}

/** What one box may hold; a list past this is a mistake, not a setup. */
const MAX_RULES = 20;

/** Whether `path` is written the Windows way: a drive letter or a network share. */
const isWindows = (path: string): boolean => /^(?:[A-Za-z]:|\\\\)/.test(path);

/** `path` with no slash at the end, and with forward slashes when it is a Windows one. */
const tidy = (path: string): string =>
  (isWindows(path) ? path.replaceAll("\\", "/") : path).replace(/\/+$/, "");

/** `path` as two are compared: Windows ignores letter case, so `z:/Code` is `Z:\code`. */
const comparable = (path: string): string =>
  isWindows(path) ? tidy(path).toLowerCase() : tidy(path);

/** The part of `path` under `dir`, with forward slashes and a leading one and its letter case kept;
 *  "" for `dir` itself, undefined when `path` is not in it. `anyCase` is for a share's own path. */
function under(dir: string, path: string, anyCase = isWindows(path)): string | undefined {
  // Cut before the case is folded: folding can change how long a name is.
  const own = tidy(path);
  const length = tidy(dir).length;
  const rest = own.slice(length);
  const [head, base] = [own.slice(0, length), tidy(dir)];
  const same = anyCase ? head.toLowerCase() === base.toLowerCase() : head === base;

  return same && (rest === "" || rest.startsWith("/")) ? rest : undefined;
}

/** `rest`, as `under` gives it, below the folder `dir`; the root stays `/`. */
const below = (dir: string, rest: string): string => dir.replace(/\/+$/, "") + rest || "/";

/** Where `cwd` is on the box by its rules; undefined when none covers it. The deepest rule wins,
 *  so a folder inside a shared one can point somewhere else. */
export function folderOn(rules: ReadonlyArray<FolderRule>, cwd: string): string | undefined {
  let best: { depth: number; at: string } | undefined;

  for (const { here, there } of rules) {
    const rest = under(here, cwd);
    const depth = comparable(here).length;

    if (rest !== undefined && (best === undefined || depth > best.depth)) {
      best = { depth, at: below(there, rest) };
    }
  }

  return best?.at;
}

/** The saved or sent rules of one box, cleaned, or why they are refused. `there` ends up quoted in
 *  a remote `cd`, so a line break or a NUL is refused; `~` is not expanded inside quotes. */
export function validateFolderRules(
  input: JsonValue,
): { rules: Array<FolderRule>; error?: undefined } | { error: string; rules?: undefined } {
  if (!Array.isArray(input)) {
    return { error: serverText("boxFoldersList") };
  }

  if (input.length > MAX_RULES) {
    return { error: serverText("boxFoldersMax", { n: String(MAX_RULES) }) };
  }

  const rules: Array<FolderRule> = [];

  for (const raw of input) {
    const r = isRec(raw) ? raw : {};
    const here = (stringOf(r.here) ?? "").trim();
    const there = (stringOf(r.there) ?? "").trim();

    if (!/^(?:\/|[A-Za-z]:(?:[\\/]|$)|\\\\[^\\])/.test(here)) {
      return { error: serverText("boxFolderHere") };
    }

    if (!there.startsWith("/")) {
      return { error: serverText("boxFolderThere") };
    }

    if (here.length > 4096 || there.length > 4096 || /[\n\r\0]/.test(here + there)) {
      return { error: serverText("boxFolderChars") };
    }

    if (rules.some((x) => comparable(x.here) === comparable(here))) {
      return { error: serverText("boxFolderTwice", { folder: here }) };
    }

    rules.push({ here, there });
  }

  return { rules };
}

/** A network folder one machine has mounted: which server, which folder on it, and where it sits. */
export interface NetMount {
  server: string;
  path: string;
  at: string;
  /** The path is the server's own (NFS, sshfs), not the name of a share (SMB). */
  real: boolean;
}

/** The network mounts in the output of `mount`, on Linux or macOS. Local disks are left out, and so
 *  is an sshfs mount of a home folder, whose path on the server is not written there. */
export function netMounts(text: string): Array<NetMount> {
  const out: Array<NetMount> = [];

  for (const line of text.split("\n")) {
    const m = /^(.+?) on (\/.*?)(?: type (\S+))? \(([^,)]*)/.exec(line);
    const kind = m?.[3] ?? m?.[4] ?? "";
    const [, source = "", at = ""] = m ?? [];
    const smb = /^\/\/(?:[^/@]*@)?([^/]+)(\/.+)$/.exec(source);
    const remote = /^(?:[^/@:]*@)?(\[[^\]]+\]|[^/:]+):(\/.*)$/.exec(source);
    const hit = smb ?? remote;

    if (!hit || !/nfs|cifs|smb|sshfs|fuse/.test(kind)) {
      continue;
    }

    const [, server = "", path = ""] = hit;
    out.push({
      server: server.replaceAll(/^\[|\]$/g, "").toLowerCase(),
      path,
      at,
      real: !smb,
    });
  }

  return out;
}

/** One machine as the suggestions see it: its network mounts and the names it answers to. */
export interface MountedBox {
  mounts: Array<NetMount>;
  names: ReadonlySet<string>;
}

/**
 * Rules worth offering for a box: a share both machines mount, or one of the two serves to the
 * other. A folder with the same path on both sides needs no rule and is left out. Servers are
 * matched by the name each machine mounted them under, so one that says `nas` while the other says
 * its address is not found.
 */
export function suggestRules(pc: MountedBox, box: MountedBox): Array<FolderRule> {
  const found: Array<FolderRule> = [];

  for (const mine of pc.mounts) {
    if (mine.real && box.names.has(mine.server)) {
      found.push({ here: mine.at, there: mine.path });
    }

    for (const theirs of box.mounts) {
      if (theirs.server !== mine.server || theirs.real !== mine.real) {
        continue;
      }

      // One side may have mounted a folder inside the share the other mounted whole.
      const deeperHere = under(theirs.path, mine.path, !mine.real);
      const deeperThere = under(mine.path, theirs.path, !mine.real);

      if (deeperHere !== undefined) {
        found.push({ here: mine.at, there: below(theirs.at, deeperHere) });
      } else if (deeperThere !== undefined) {
        found.push({ here: below(mine.at, deeperThere), there: theirs.at });
      }
    }
  }

  for (const theirs of box.mounts) {
    if (theirs.real && pc.names.has(theirs.server)) {
      found.push({ here: theirs.path, there: theirs.at });
    }
  }

  return found.filter(
    (r, i) => r.here !== r.there && found.findIndex((x) => x.here === r.here) === i,
  );
}
