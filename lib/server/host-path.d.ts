import nodePath from "node:path";
/** The four path functions, under one computer's rules. */
export type HostPath = Pick<typeof nodePath.posix, "join" | "dirname" | "basename" | "resolve">;
/** Path functions for a PC whose own rules are `own`; a parameter so tests can pass `win32`. */
export declare function hostPath(own: HostPath): HostPath;
/** The four functions as this PC uses them: its own rules, or POSIX for a path on a box. */
export declare const join: typeof nodePath.join, dirname: typeof nodePath.dirname, basename: typeof nodePath.basename, resolve: typeof nodePath.resolve;
