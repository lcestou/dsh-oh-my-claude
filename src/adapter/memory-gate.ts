import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { freemem, platform } from "node:os";
import { MEMORY_DEFAULTS, MEMORY_HINTS } from "../memory-hints.js";

// Admission control for local Claude Code spawns. Each local child is a full `claude` plus its own
// copy of every MCP server and a keeper, about 750 MB on 2026-12-01; a burst of subagent fan-outs
// started 47 of them at once and the kernel's OOM killer took the box's local model with them.
// `maxProcesses` cannot stop that: it only evicts settled processes, and busy ones pass the cap.
// So before a local spawn this waits until the box has room, and fails the turn rather than
// spawning into OOM when room never comes. SSH boxes are not gated: their memory is not ours.

/** How long a fresh spawn is assumed not to show in MemAvailable yet: a child takes several
 *  seconds to load its MCP servers, so a reading taken meanwhile still counts its memory as free. */
export const GROW_MS = 20_000;

/** How often a waiting spawn reads memory again. */
export const POLL_MS = 2000;

/** What one admission is checked against; read from the hints store per spawn (gateSettingsOf),
 *  so a Settings change applies to the next spawn. */
export interface MemoryGateSettings {
  /** Free memory, in MB, below which a spawn waits, after taking off what recent spawns have not
   *  yet shown; 0 turns the gate off. */
  reserveMb: number;
  /** What one child is assumed to take, in MB, until it has had GROW_MS to show in the reading. */
  perChildMb: number;
  /** The longest a spawn waits for room before the turn fails. */
  maxWaitMs: number;
}

/** How an admission ended: `ok` spawns, `timeout` carries the last reading for the error. */
export type Admission = { kind: "ok" } | { kind: "timeout"; availableMb: number };

/** Reads MemAvailable from /proc/meminfo in MB (Linux), or undefined when the file or the line is
 *  missing. */
export async function readMemAvailableMb(path = "/proc/meminfo"): Promise<number | undefined> {
  let text: string;

  try {
    text = await readFile(path, "utf8");
  } catch {
    return undefined;
  }

  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(text);

  return m ? Math.floor(Number(m[1]) / 1024) : undefined;
}

/** Bytes in a megabyte, for the readers that report bytes. */
const MB = 1024 * 1024;

/** Free memory in MB from macOS `vm_stat`: free, inactive, speculative and purgeable pages, which
 *  the kernel hands out before it swaps. `os.freemem()` counts free pages only there, a fraction of
 *  what is usable, and would hold every spawn on a Mac. Undefined when the output has no page
 *  size; zero usable pages reads as 0 MB, a box under pressure, not as no reading. */
export function parseVmStat(text: string): number | undefined {
  const size = /page size of (\d+) bytes/.exec(text);

  const pages = (name: string) =>
    Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);

  const usable =
    pages("Pages free") +
    pages("Pages inactive") +
    pages("Pages speculative") +
    pages("Pages purgeable");

  // Zero usable pages is a reading (a box under pressure), not a parse failure.
  return size ? Math.floor((usable * Number(size[1])) / MB) : undefined;
}

/** Runs `vm_stat` (2 s limit) and parses it; undefined on any failure, which turns the gate off. */
function readVmStatMb(): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile("vm_stat", { timeout: 2000 }, (err, out) =>
      resolve(err ? undefined : parseVmStat(out)),
    );
  });
}

/** Memory a new process can get without swapping, in MB, on this platform: Linux MemAvailable,
 *  macOS `vm_stat`, Windows `os.freemem()` (the available physical memory, standby list included).
 *  Undefined elsewhere, which lets every spawn through. */
export function readAvailableMb(): Promise<number | undefined> {
  switch (platform()) {
    case "linux":
      return readMemAvailableMb();
    case "darwin":
      return readVmStatMb();
    case "win32":
      return Promise.resolve(Math.floor(freemem() / MB));
    default:
      return Promise.resolve(undefined);
  }
}

/** The share of a box's memory the reserve never exceeds: the default reserve suits a large box, and
 *  on an 8 GB laptop 3 GB kept free would hold spawns that would run fine. */
export const RESERVE_SHARE = 0.08;

/** The reserve a spawn is checked against: the configured one, capped at RESERVE_SHARE of the
 *  box's total memory. 0 (off) stays 0. */
export function effectiveReserveMb(configuredMb: number, totalBytes: number): number {
  if (configuredMb <= 0) {
    return 0;
  }

  return Math.max(1, Math.min(configuredMb, Math.floor((totalBytes / MB) * RESERVE_SHARE)));
}

/**
 * The settings one spawn is checked against, from the hints store and the box's total memory.
 * Off (the default, the switch never flipped) reads as reserve 0, which admits without reading
 * memory. A field left unset falls back to MEMORY_DEFAULTS; a reserve set to 0 is off too.
 */
export function gateSettingsOf(
  hints: Record<string, boolean | number>,
  totalBytes: number,
): MemoryGateSettings {
  const num = (key: string, fallback: number) => {
    const v = hints[key];

    // readHints keeps only `true` and non-negative numbers, so anything else is a number.
    return v === undefined || v === true || v === false ? fallback : v;
  };

  const on = hints[MEMORY_HINTS.on] === true;

  return {
    reserveMb: on
      ? effectiveReserveMb(num(MEMORY_HINTS.reserveMb, MEMORY_DEFAULTS.reserveMb), totalBytes)
      : 0,
    perChildMb: num(MEMORY_HINTS.childMb, MEMORY_DEFAULTS.childMb),
    maxWaitMs: num(MEMORY_HINTS.waitMin, MEMORY_DEFAULTS.waitMin) * 60_000,
  };
}

/** Stands in for a callback until its promise executor sets the real one. */
const noop = () => {};

/** Resolves after `ms`, or rejects with the abort reason as soon as `signal` fires. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);

      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Waits for `p`, or rejects with the abort reason when `signal` fires first. `p` itself never
 *  rejects here (it is the queue's tail), so only the abort can reject. */
export async function untilAbort(p: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    await p;

    return;
  }

  signal.throwIfAborted();
  let onAbort = noop;

  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
  });

  signal.addEventListener("abort", onAbort, { once: true });

  try {
    await Promise.race([p, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** Settles once both `a` and `b` have; neither rejects, they are queue slots. */
async function both(a: Promise<void>, b: Promise<void>): Promise<void> {
  await a;
  await b;
}

/**
 * One gate per adapter. Admissions run one at a time, so a burst of spawns cannot all pass on the
 * same reading: each one admitted counts against the next for GROW_MS. The memory reader, clock
 * and poll interval are injectable for the tests.
 */
export class MemoryGate {
  /** Resolves when every admission queued so far has finished; the next one waits on it. */
  private tail: Promise<void> = Promise.resolve();
  /** When recent spawns were admitted; entries older than GROW_MS are dropped on each check. */
  private admitted: Array<number> = [];

  /** The defaults read this platform's free memory every POLL_MS on the real clock. */
  constructor(
    private readonly read: () => Promise<number | undefined> = readAvailableMb,
    private readonly pollMs = POLL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Waits until a local spawn fits, then records it. `onWait(true)` fires once if the first check
   * finds no room (not while only queued behind another admission), and `onWait(false)` once the
   * wait ends whichever way. Rejects with `signal.reason` when the turn is stopped, while queued or
   * while waiting. Resolves `timeout` after `maxWaitMs` without room, the time
   * in the queue included; that spawn is not recorded.
   */
  async admit(
    settings: MemoryGateSettings,
    signal?: AbortSignal,
    onWait?: (waiting: boolean) => void,
  ): Promise<Admission> {
    if (settings.reserveMb <= 0) {
      return { kind: "ok" };
    }

    const start = this.now();
    let release = noop;

    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });

    const prev = this.tail;
    // The tail settles only when the previous admission and this one have both finished, so an
    // admission aborted while queued does not let the next one past a check still running.
    this.tail = both(prev, mine);

    try {
      await untilAbort(prev, signal);

      return await this.check(settings, start, signal, onWait);
    } finally {
      release();
    }
  }

  /** The check loop for the admission at the head of the queue, asked for at `start`. */
  private async check(
    settings: MemoryGateSettings,
    start: number,
    signal: AbortSignal | undefined,
    onWait: ((waiting: boolean) => void) | undefined,
  ): Promise<Admission> {
    let waiting = false;

    try {
      for (;;) {
        const free = await this.read();

        // A Stop during the read (vm_stat can take seconds) still ends the admission.
        if (signal?.aborted) {
          throw signal.reason;
        }

        // No reading on this platform: no gate.
        if (free === undefined) {
          return { kind: "ok" };
        }

        const t = this.now();
        this.admitted = this.admitted.filter((at) => t - at < GROW_MS);
        // The spawn asking now counts too: the reserve is what is left once it has grown.
        const left = free - (this.admitted.length + 1) * settings.perChildMb;

        if (left >= settings.reserveMb) {
          this.admitted.push(t);

          return { kind: "ok" };
        }

        if (t - start >= settings.maxWaitMs) {
          return { kind: "timeout", availableMb: free };
        }

        if (!waiting) {
          waiting = true;
          onWait?.(true);
        }

        await sleep(this.pollMs, signal);
      }
    } finally {
      if (waiting) {
        onWait?.(false);
      }
    }
  }
}

/** The gate every adapter in this dsh shares: accounts are separate adapters spawning into one
 *  box's memory, so a gate each would let a burst across accounts pass on one reading. */
export const localSpawnGate = new MemoryGate();
