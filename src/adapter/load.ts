// The load view's server half: what each live Claude process costs, and the box's free memory.
// The adapter hands in its process facts (`LoadSource`); this module classifies them, matches each
// to its OS process for memory, and builds the reply the Diagnostics tab draws.
import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { freemem, platform, totalmem } from "node:os";
import { readAvailableMb } from "./memory-gate.js";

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
  memory: { free: number; total: number };
}

/** The state a process is in; mid-turn wins over everything, then a park, then a background task. */
export function loadState(
  s: Pick<LoadSource, "busy" | "claimed" | "parked" | "relays" | "working">,
): LoadState {
  if (s.busy || s.claimed) {
    return "busy";
  }

  if (s.parked || s.relays > 0) {
    return "parked";
  }

  return s.working ? "background" : "idle";
}

/** One OS process: its parent, its argv, a key that changes if its pid is reused, and (macOS,
 *  from `ps`) its resident bytes. */
interface OsProc {
  ppid: number;
  args: Array<string>;
  key?: string;
  rss?: number;
}

/** How long a pid's Pss stays good. smaps_rollup walks the page tables, about 5 ms of kernel time
 *  per Claude-sized process, against well under 1 ms for status: measured on a loaded 16-core box,
 *  210 pids cost 1.2 s of CPU per read with Pss against 0.25 s with VmRSS. A process's memory moves
 *  slowly next to a 5 s poll, so each pid is re-read at most this often. */
const MEM_TTL_MS = 30_000;

/** Pss or VmRSS per process, keyed by pid and start time so a reused pid misses. */
const memCache = new Map<string, { bytes: number; measure: MemMeasure; at: number }>();

/** argv per process, same key: a command line does not change once the process has exec'd, so a
 *  known pid costs one read of stat per poll instead of two. */
const argvCache = new Map<string, Array<string>>();

/** A process younger than this may not have exec'd yet: its cmdline can still be its parent's
 *  (a keeper's or dsh's), so it is read again on each poll until it is this old. */
const ARGV_SETTLE_S = 5;

/** Linux's USER_HZ, the unit of a stat starttime. Fixed at 100 by the kernel's user ABI on every
 *  architecture Node runs on; `getconf CLK_TCK` would cost a spawn per poll to say the same. */
const CLK_TCK = 100;

/** True when a command line read now can be kept for the life of the process: the process is
 *  old enough to have exec'd. `uptimeS` is the box's uptime and `startTicks` the process's stat
 *  starttime; an unreadable uptime (NaN) never caches, which costs reads, not correctness. */
export const argvSettled = (startTicks: number, uptimeS: number): boolean =>
  uptimeS - startTicks / CLK_TCK >= ARGV_SETTLE_S;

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
async function osProcesses(procRoot: string): Promise<Map<number, OsProc> | undefined> {
  const table = new Map<number, OsProc>();

  if (platform() === "linux") {
    const names = await readdir(procRoot).catch(() => []);

    const uptimeS = Number(
      (await readFile(`${procRoot}/uptime`, "utf8").catch(() => "")).split(" ")[0] || Number.NaN,
    );

    await Promise.all(
      names
        .filter((n) => /^\d+$/.test(n))
        .map(async (n) => {
          try {
            const stat = await readFile(`${procRoot}/${n}/stat`, "utf8");
            // The command name in stat may hold spaces and parens; the fields after its last ")"
            // are fixed: state (field 3), ppid (4), ... starttime (22).
            const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
            const key = `${n}:${fields[19]}`;
            let args = argvCache.get(key);

            if (!args) {
              args = (await readFile(`${procRoot}/${n}/cmdline`, "utf8"))
                .split("\0")
                .filter(Boolean);

              // A process that has not exec'd yet shows its parent's argv or none: cache only once
              // it is old enough to have exec'd, so every settled pid costs one stat read a poll.
              if (args.length > 0 && argvSettled(Number(fields[19]), uptimeS)) {
                argvCache.set(key, args);
              }
            }

            table.set(Number(n), { ppid: Number(fields[1]), args, key });
          } catch {
            // Gone between readdir and read.
          }
        }),
    );

    const live = new Set([...table.values()].map((p) => p.key));

    for (const cache of [argvCache, memCache]) {
      for (const key of cache.keys()) {
        if (!live.has(key)) {
          cache.delete(key);
        }
      }
    }

    // Nothing read (no /proc, or every pid refused): say so rather than report zero memory.
    return table.size > 0 ? table : undefined;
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

/** One /proc file's `<field>: N kB` line in bytes, or undefined when unreadable or absent. */
async function procKb(path: string, field: string): Promise<number | undefined> {
  try {
    const kb = new RegExp(`^${field}:\\s+(\\d+)`, "m").exec(await readFile(path, "utf8"))?.[1];

    return kb === undefined ? undefined : Number(kb) * 1024;
  } catch {
    return undefined;
  }
}

/**
 * One pid's memory. macOS already has RSS from `ps`. Linux reads Pss from smaps_rollup (kernel
 * 4.14+), falling back to VmRSS from status where that is unreadable (an older kernel, or another
 * user's process under hidepid), cached per MEM_TTL_MS. A pid gone before either read is 0 bytes
 * with no say in the row's measure.
 */
async function memOf(
  pid: number,
  table: Map<number, OsProc>,
  now: number,
  procRoot: string,
): Promise<{ bytes: number; measure?: MemMeasure }> {
  const p = table.get(pid);

  if (p?.rss !== undefined) {
    return { bytes: p.rss, measure: "rss" };
  }

  const hit = p?.key === undefined ? undefined : memCache.get(p.key);

  if (hit && now - hit.at < MEM_TTL_MS) {
    return hit;
  }

  const pss = await procKb(`${procRoot}/${pid}/smaps_rollup`, "Pss");
  const rss = pss === undefined ? await procKb(`${procRoot}/${pid}/status`, "VmRSS") : undefined;

  if (pss === undefined && rss === undefined) {
    return { bytes: 0 };
  }

  // Backdated by up to a third of the TTL so pids first read together expire on different polls
  // and the full smaps_rollup pass spreads out instead of landing on every sixth poll.
  const got = {
    bytes: pss ?? rss ?? 0,
    measure: pss === undefined ? ("rss" as const) : ("pss" as const),
    at: now - Math.random() * (MEM_TTL_MS / 3),
  };

  if (p?.key !== undefined) {
    memCache.set(p.key, got);
  }

  return got;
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
 * cache as free; `os.freemem` there is MemFree and reads near zero on any busy box. macOS has the
 * same trap (146 MiB shown on a Mac with 1.5 GiB available, 2026-12-19), so the free figure elsewhere
 * is the memory gate's, with `os.freemem` when that has no reading.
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

  const mb = await readAvailableMb();

  return { free: mb === undefined ? freemem() : mb * 1024 * 1024, total: totalmem() };
}

/**
 * The reply for the rows the adapter gave. Memory is read for this box's rows only: an SSH row's
 * local match is the ssh client, not the Claude on the far box. A row is `pss` only when every
 * process in its tree was; one RSS figure makes the row's sum an upper bound, and says so.
 * `procRoot` is where Linux's /proc is read from; tests point it at a fake tree.
 */
export async function buildLoadReply(
  sources: Array<LoadSource>,
  now = Date.now(),
  procRoot = "/proc",
): Promise<LoadReply> {
  const local = new Set<string>();

  for (const s of sources) {
    if (s.box === "" && s.claudeId !== null) {
      local.add(s.claudeId);
    }
  }

  const table = local.size > 0 ? await osProcesses(procRoot).catch(() => undefined) : undefined;
  const pids = table ? matchPids(table, local) : new Map<string, number>();

  const rows = await Promise.all(
    sources.map(async (s): Promise<LoadRow> => {
      const row: LoadRow = {
        sessionId: s.sessionId,
        box: s.box,
        state: loadState(s),
        ageMs: Math.max(0, now - s.startedAt),
        startedAt: s.startedAt,
        idleMs: Math.max(0, now - s.lastUsed),
        subagent: s.subagent,
        keeper: s.keeper,
      };

      if (s.title) {
        row.title = s.title;
      }

      const pid = s.box === "" && s.claudeId !== null ? pids.get(s.claudeId) : undefined;

      if (table && pid !== undefined) {
        const [own, ...kids] = await Promise.all(
          [pid, ...descendants(table, pid)].map((d) => memOf(d, table, now, procRoot)),
        );

        row.mem = own?.bytes ?? 0;
        row.childMem = kids.reduce((a, b) => a + b.bytes, 0);
        row.measure = [own, ...kids].some((m) => m?.measure === "rss") ? "rss" : "pss";
      }

      return row;
    }),
  );

  // Whether this poll read per-process memory. A list with nothing local to read (SSH rows, rows
  // with no session id) gets the platform's answer; one whose read failed says "not available"
  // rather than show 0.
  const memAvailable =
    local.size > 0 ? table !== undefined : platform() === "linux" || platform() === "darwin";

  return { ok: true, rows, memAvailable, memory: await boxMemory() };
}
