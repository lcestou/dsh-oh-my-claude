import type { ClaudeProcessSpec, FarEnv, SubprocessHandle } from "./process.js";
/** First line of an attach: everything before it is a login shell's banner, not the CLI. */
export declare const READY = "OMC-HOLD-READY";
/** Last line of an attach that saw the CLI end; the rest of the line is its exit code. */
export declare const EXIT = "OMC-HOLD-EXIT ";
/** A line of the CLI's stderr, replayed after the exit so the failure row has something to say. */
export declare const ERR = "OMC-HOLD-ERR ";
/** On an attach's stderr, where it cannot land inside a line of the CLI's: the number after it, and
 *  every message before that one, is in the CLI's stdin. */
export declare const GOT = "OMC-HOLD-GOT ";
/** The attach script's exit status when the far dir is not there (a `rm` on the box, or never made). */
export declare const GONE = 44;
/** How far a hold's `out.log` has been used by turns here, in bytes. A line read but not used is
 *  still the next dsh's to read: this one may be closing, or gone before anybody answered it. */
export interface HoldPosition {
    /** Everything before this was used: the attach after a restart tails from here. */
    offset: number;
    /** Used stretches after `offset`, `[from, to)`, in order: what follows an open approval. The next
     *  dsh reads past them. */
    ahead: Array<[number, number]>;
}
/** `position` with the line at `[from, to)` used as well; stretches that touch become one. */
export declare function markUsed(position: HoldPosition, from: number, to: number): HoldPosition;
/** What this box remembers about a hold, enough to reattach after a restart. */
export interface HoldRecord extends HoldPosition {
    sessionId: string;
    host: string;
    /** The far dir's basename under HOLD_ROOT. */
    name: string;
    command: string;
    args: Array<string>;
    /** The far cwd the CLI was started in. */
    cwd: string;
    procSpec: ClaudeProcessSpec;
    startedAt: number;
    /** The dsh that started it (spawn-mode.ts `keeperOwner`); another dsh on the box leaves it alone. */
    owner?: string;
    /** Asked to end and not known to be gone yet: kept under its own name in holds.json, apart from
     *  the session's next Claude, so the dsh after a restart goes on ending it. */
    ending?: true;
}
/** One far dir per spawn, never reused: a respawn must not tail the log of the CLI it replaced. */
export declare function holdName(providerId: string, sessionId: string, stamp?: number): string;
/**
 * Start the CLI on the box and answer its pid. `setsid` puts it in a session of its own, so the
 * ssh's hangup never reaches it; backgrounded from a non-interactive shell it is not a group leader,
 * so `setsid` execs rather than forks and `$!` is the leader itself. The inner `sh` holds the FIFO
 * open read-write for the CLI and records the exit code after it. A pid that cannot be written (a
 * full disk) refuses the start: the CLI would run on with nothing able to find it.
 */
export declare function holdStartScript(name: string, cwd: string, command: string, args: Array<string>, far?: FarEnv, base?: NodeJS.ProcessEnv): string;
/**
 * Attach: stdin into the FIFO, the log out from `offset`. `tail --pid` ends when the leader does,
 * after one last read, so the final `result` frame is never left in the file. The reader is killed
 * after, since a FIFO nobody reads would hold it on open forever. The exit line carries the code
 * the inner `sh` wrote, or 255 when the leader died without writing one (a `kill -9`).
 */
export declare function holdAttachScript(name: string, offset: number, client: string): string;
/** SIGTERM the whole session (the pgid is the leader's pid), SIGKILL what is left five seconds on.
 *  `-s`, since dash as the login shell refuses `kill -TERM -- -5` and Claude ran on. */
export declare const holdKillScript: (name: string) => string;
/** Remove the far dir: only after the exit line, so the log of a live CLI is never taken away. */
export declare const holdCleanScript: (name: string) => string;
/** One line of an attach, sorted: the banner before READY, the CLI's output, stderr, the exit. */
export type HoldLine = {
    kind: "ready";
} | {
    kind: "out";
    line: string;
} | {
    kind: "err";
    line: string;
} | {
    kind: "exit";
    code: number;
};
/** Classifies one line from an attach stream: before the session is ready it recognizes only the
 *  READY banner and drops everything else, and once ready it reads exit, stderr and output lines,
 *  defaulting an unreadable exit code to 255. */
export declare function parseHoldLine(line: string, ready: boolean): HoldLine | undefined;
/** How long to wait before reattaching after the ssh dropped without an exit line, by try. */
export declare const reattachDelay: (attempt: number) => number;
/** Runs one script on the box; the default is this plugin's `ssh`. A seam for the test. */
export type RunOnBox = (script: string) => SubprocessHandle;
/** The real `RunOnBox`: the script runs on `host` over this plugin's ssh options. */
export declare const sshRunner: (host: string) => RunOnBox;
/**
 * The handle `ClaudeProcess` talks to. Attaches now, reattaches after the last line it read whenever
 * the ssh ends without an exit line, and reports the CLI's exit only from that line or from a far
 * dir that is gone. `onUsed` gets the position each time a line is acknowledged as used, which is
 * where a restart resumes; lines `from` already names as used are not handed over again.
 */
export declare function holdHandle(run: RunOnBox, name: string, from: HoldPosition, onUsed: (position: HoldPosition) => void, onExit?: () => void): SubprocessHandle;
/** A holds.json value with every field a reattach needs, or nothing. */
export declare function asHoldRecord(raw: unknown): HoldRecord | undefined;
