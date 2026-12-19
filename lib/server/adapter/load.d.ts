/** What a process is doing right now, as the load view names it. Only `idle` ends without a confirm. */
export type LoadState = "busy" | "parked" | "background" | "idle";
/** One live process as the adapter sees it, before any OS lookup. */
export interface LoadSource {
    sessionId: string;
    /** The Claude Code session id in the process's argv, or null for a temporary session. */
    claudeId: string | null;
    title?: string;
    /** The SSH box's name, "" for this box. */
    box: string;
    busy: boolean;
    claimed: boolean;
    parked: boolean;
    relays: number;
    /** A background shell task or subagent still running inside the CLI. */
    working: boolean;
    startedAt: number;
    lastUsed: number;
    subagent: boolean;
    keeper: boolean;
}
/** One row of the load view's reply. Memory fields are absent where the platform cannot say. */
export interface LoadRow {
    sessionId: string;
    title?: string;
    box: string;
    state: LoadState;
    ageMs: number;
    /** When the process started, ms since epoch: with the session id, names this one process, so a
     *  new process for the same session is a different row to the client. */
    startedAt: number;
    idleMs: number;
    subagent: boolean;
    keeper: boolean;
    /** Memory of the Claude process itself, bytes, in the row's `measure`. */
    mem?: number;
    /** Memory of everything it started (MCP servers, shell tools), bytes, in the row's `measure`. */
    childMem?: number;
    /** `pss` (Linux): shared pages split between the processes sharing them, so rows add up.
     *  `rss` (macOS, or a Linux pid whose smaps_rollup was unreadable): shared pages count in every
     *  process, so a sum reads high. Present whenever `mem` is. */
    measure?: MemMeasure;
}
/** Which memory figure a row carries; see `LoadRow.measure`. */
export type MemMeasure = "pss" | "rss";
/** The whole `GET /claude-processes` reply. */
export interface LoadReply {
    ok: true;
    rows: Array<LoadRow>;
    /** False where per-process memory is not read (Windows, or the read failed). */
    memAvailable: boolean;
    memory: {
        free: number;
        total: number;
    };
}
/** The state a process is in; mid-turn wins over everything, then a park, then a background task. */
export declare function loadState(s: Pick<LoadSource, "busy" | "claimed" | "parked" | "relays" | "working">): LoadState;
/** One OS process: its parent, its argv, a key that changes if its pid is reused, and (macOS,
 *  from `ps`) its resident bytes. */
interface OsProc {
    ppid: number;
    args: Array<string>;
    key?: string;
    rss?: number;
}
/** True when a command line read now can be kept for the life of the process: the process is
 *  old enough to have exec'd. `uptimeS` is the box's uptime and `startTicks` the process's stat
 *  starttime; an unreadable uptime (NaN) never caches, which costs reads, not correctness. */
export declare const argvSettled: (startTicks: number, uptimeS: number) => boolean;
/** The session id an argv carries after `--session-id` or `--resume`, or undefined. */
export declare function sessionArg(args: Array<string>): string | undefined;
/**
 * The Claude pid for each session id in `ids`: the topmost process whose argv names it, so a
 * wrapper's child carrying the same flags is counted once, under its parent.
 */
export declare function matchPids(table: Map<number, OsProc>, ids: Set<string>): Map<string, number>;
/** Every pid below `root`, walked breadth first over a parent-to-children index. */
export declare function descendants(table: Map<number, OsProc>, root: number): Array<number>;
/**
 * Free and total memory. Linux reads MemAvailable from /proc/meminfo, which counts reclaimable
 * cache as free; `os.freemem` there is MemFree and reads near zero on any busy box. macOS has the
 * same trap (146 MiB shown on a Mac with 1.5 GiB available, 2026-12-19), so the free figure elsewhere
 * is the memory gate's, with `os.freemem` when that has no reading.
 */
export declare function boxMemory(): Promise<{
    free: number;
    total: number;
}>;
/**
 * The reply for the rows the adapter gave. Memory is read for this box's rows only: an SSH row's
 * local match is the ssh client, not the Claude on the far box. A row is `pss` only when every
 * process in its tree was; one RSS figure makes the row's sum an upper bound, and says so.
 * `procRoot` is where Linux's /proc is read from; tests point it at a fake tree.
 */
export declare function buildLoadReply(sources: Array<LoadSource>, now?: number, procRoot?: string): Promise<LoadReply>;
export {};
