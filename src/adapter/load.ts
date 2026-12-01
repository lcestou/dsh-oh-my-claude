// The load view's server half: what each live Claude process costs, and the box's free memory.
// The adapter hands in its process facts (`LoadSource`); this module classifies them, matches each
// to its OS process for memory, and builds the reply the Diagnostics tab draws.
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { freemem, platform, totalmem } from "node:os";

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
  memory: { free: number; total: number };
}

/** The state a process is in; mid-turn wins over everything, then a park, then a background task. */
export function loadState(s: Pick<LoadSource, "busy" | "claimed" | "parked" | "relays" | "working">): LoadState {
  if (s.busy || s.claimed) {
    return "busy";
  }

  if (s.parked || s.relays > 0) {
    return "parked";
  }

  return s.working ? "background" : "idle";
}

/** One OS process: its parent, its argv, and (once read) its resident bytes. */
interface OsProc {
  ppid: number;
  args: Array<string>;
  rss?: number;
}

/** The session id an argv carries after `--session-id` or `--resume`, or undefined. */
export function sessionArg(args: Array<string>): string | undefined {
  const i = args.findIndex((a) => a === "--session-id" || a === "--resume");

  return i !== -1 ? args[i + 1] : undefined;
}

/**
 * Every OS process with its parent and argv, or undefined where the platform gives no cheap read.
 * Linux reads /proc (no spawn); macOS runs one `ps`, whose `args` column is split on spaces, which
 * is enough to find a session id flag; Windows returns undefined, since neither exists there and
 * a WMI query per poll costs more than the view is worth. A process that exits mid-walk is skipped.
 */
async function osProcesses(): Promise<Map<number, OsProc> | undefined> {
  const table = new Map<number, OsProc>();

  if (platform() === "linux") {
    const names = await readdir("/proc").catch(() => []);

    await Promise.all(
      names
        .filter((n) => /^\d+$/.test(n))
        .map(async (n) => {
          try {
            const [stat, cmdline] = await Promise.all([
              readFile(`/proc/${n}/stat`, "utf8"),
              readFile(`/proc/${n}/cmdline`, "utf8"),
            ]);

            // The command name in stat may hold spaces and parens; the fields after its last ")"
            // are fixed: state, then ppid.
            const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
            table.set(Number(n), { ppid, args: cmdline.split("\0").filter(Boolean) });
          } catch {
            // Gone between readdir and read.
          }
        }),
    );

    return table;
  }

  if (platform() === "darwin") {
    const out = await new Promise<string>((resolve) => {
      execFile("ps", ["-axo", "pid=,ppid=,rss=,args="], { maxBuffer: 16 << 20 }, (err, stdout) => {
        resolve(err ? "" : stdout);
      });
    });

    for (const line of out.split("\n")) {
      const [pid, ppid, rss, ...args] = line.trim().split(/\s+/);

      if (pid && ppid && rss) {
        table.set(Number(pid), { ppid: Number(ppid), args, rss: Number(rss) * 1024 });
      }
    }

    return table.size > 0 ? table : undefined;
  }

  return undefined;
}

/** Resident bytes of one pid: macOS already has it from `ps`; Linux reads VmRSS (kB) from status. */
async function rssOf(pid: number, table: Map<number, OsProc>): Promise<number> {
  const known = table.get(pid)?.rss;

  if (known !== undefined) {
    return known;
  }

  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    const kb = /^VmRSS:\s+(\d+)/m.exec(status)?.[1];

    return kb ? Number(kb) * 1024 : 0;
  } catch {
    return 0;
  }
}

/**
 * The Claude pid for each session id in `ids`: the topmost process whose argv names it, so a
 * wrapper's child carrying the same flags is counted once, under its parent.
 */
export function matchPids(table: Map<number, OsProc>, ids: Set<string>): Map<string, number> {
  const found = new Map<string, number>();

  for (const [pid, p] of table) {
    const id = sessionArg(p.args);

    if (id === undefined || !ids.has(id)) {
      continue;
    }

    if (sessionArg(table.get(p.ppid)?.args ?? []) === id) {
      continue;
    }

    found.set(id, pid);
  }

  return found;
}

/** Every pid below `root`, walked breadth first over a parent-to-children index. */
export function descendants(table: Map<number, OsProc>, root: number): Array<number> {
  const kids = new Map<number, Array<number>>();

  for (const [pid, p] of table) {
    kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), pid]);
  }

  const out: Array<number> = [];
  const queue = [...(kids.get(root) ?? [])];

  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    out.push(pid);
    queue.push(...(kids.get(pid) ?? []));
  }

  return out;
}

/**
 * Free and total memory. Linux reads MemAvailable from /proc/meminfo, which counts reclaimable
 * cache as free; `os.freemem` there is MemFree and reads near zero on any busy box. Elsewhere it is
 * `os.freemem`, which on macOS also leaves out inactive pages and so reads low.
 */
export async function boxMemory(): Promise<{ free: number; total: number }> {
  try {
    const info = await readFile("/proc/meminfo", "utf8");
    const avail = /^MemAvailable:\s+(\d+)/m.exec(info)?.[1];
    const total = /^MemTotal:\s+(\d+)/m.exec(info)?.[1];

    if (avail && total) {
      return { free: Number(avail) * 1024, total: Number(total) * 1024 };
    }
  } catch {
    // Not Linux.
  }

  return { free: freemem(), total: totalmem() };
}

/**
 * The reply for the rows the adapter gave. Memory is read for this box's rows only: an SSH row's
 * local match is the ssh client, not the Claude on the far box. RSS sums are an upper bound, since
 * pages shared between processes count once per process.
 */
export async function buildLoadReply(sources: Array<LoadSource>, now = Date.now()): Promise<LoadReply> {
  const local = new Set<string>();

  for (const s of sources) {
    if (s.box === "" && s.claudeId !== null) {
      local.add(s.claudeId);
    }
  }

  const table = local.size > 0 ? await osProcesses().catch(() => undefined) : undefined;
  const pids = table ? matchPids(table, local) : new Map<string, number>();

  const rows = await Promise.all(
    sources.map(async (s): Promise<LoadRow> => {
      const row: LoadRow = {
        sessionId: s.sessionId,
        box: s.box,
        state: loadState(s),
        ageMs: Math.max(0, now - s.startedAt),
        idleMs: Math.max(0, now - s.lastUsed),
        subagent: s.subagent,
        keeper: s.keeper,
      };

      if (s.title) {
        row.title = s.title;
      }

      const pid = s.box === "" && s.claudeId !== null ? pids.get(s.claudeId) : undefined;

      if (table && pid !== undefined) {
        row.rss = await rssOf(pid, table);
        const sizes = await Promise.all(descendants(table, pid).map((d) => rssOf(d, table)));
        row.childRss = sizes.reduce((a, b) => a + b, 0);
      }

      return row;
    }),
  );

  return { ok: true, rows, rssAvailable: table !== undefined, memory: await boxMemory() };
}
