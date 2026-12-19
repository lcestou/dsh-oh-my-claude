// `join`, `dirname`, `basename` and `resolve` for a path that may be on another computer. Node's own
// follow the PC dsh runs on, so on Windows a box's `/home/x/.claude` came out as `\home\x\.claude`
// and nothing on the box was found (seen in DSH Desktop on Windows, 2026-12-19). A box is always
// reached over a POSIX shell, so its paths start with `/`; an absolute path on a Windows PC never
// does. The first argument therefore says whose rules to use. On Linux and macOS both are the same.
import nodePath from "node:path";

/** The four path functions, under one computer's rules. */
export type HostPath = Pick<typeof nodePath.posix, "join" | "dirname" | "basename" | "resolve">;

/** Path functions for a PC whose own rules are `own`; a parameter so tests can pass `win32`. */
export function hostPath(own: HostPath): HostPath {
  /** The rules of the computer `first` is on. */
  const rules = (first: string | undefined): HostPath =>
    first?.startsWith("/") ? nodePath.posix : own;

  return {
    join: (...parts) => rules(parts[0]).join(...parts),
    dirname: (path) => rules(path).dirname(path),
    basename: (path, suffix) => rules(path).basename(path, suffix),
    resolve: (...parts) => rules(parts[0]).resolve(...parts),
  };
}

/** The four functions as this PC uses them: its own rules, or POSIX for a path on a box. */
export const { join, dirname, basename, resolve } = hostPath(nodePath);
