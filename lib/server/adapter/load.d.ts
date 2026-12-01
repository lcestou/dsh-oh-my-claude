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
    idleMs: number;
    subagent: boolean;
    keeper: boolean;
    /** Resident memory of the Claude process itself, bytes. */
    rss?: number;
    /** Resident memory of everything it started (MCP servers, shell tools), bytes. */
    childRss?: number;
}
/** The whole `GET /claude-processes` reply. */
export interface LoadReply {
    ok: true;
    rows: Array<LoadRow>;
    /** False where per-process memory is not read (Windows, or the read failed). */
    rssAvailable: boolean;
    memory: {
        free: number;
        total: number;
    };
}
/** The state a process is in; mid-turn wins over everything, then a park, then a background task. */
export declare function loadState(s: Pick<LoadSource, "busy" | "claimed" | "parked" | "relays" | "working">): LoadState;
/** One OS process: its parent, its argv, and (once read) its resident bytes. */
interface OsProc {
    ppid: number;
    args: Array<string>;
    rss?: number;
}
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
 * cache as free; `os.freemem` there is MemFree and reads near zero on any busy box. Elsewhere it is
 * `os.freemem`, which on macOS also leaves out inactive pages and so reads low.
 */
export declare function boxMemory(): Promise<{
    free: number;
    total: number;
}>;
/**
 * The reply for the rows the adapter gave. Memory is read for this box's rows only: an SSH row's
 * local match is the ssh client, not the Claude on the far box. RSS sums are an upper bound, since
 * pages shared between processes count once per process.
 */
export declare function buildLoadReply(sources: Array<LoadSource>, now?: number): Promise<LoadReply>;
export {};
