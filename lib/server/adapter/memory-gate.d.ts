/** How long a fresh spawn is assumed not to show in MemAvailable yet: a child takes several
 *  seconds to load its MCP servers, so a reading taken meanwhile still counts its memory as free. */
export declare const GROW_MS = 20000;
/** How often a waiting spawn reads memory again. */
export declare const POLL_MS = 2000;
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
export type Admission = {
    kind: "ok";
} | {
    kind: "timeout";
    availableMb: number;
};
/** Reads MemAvailable from /proc/meminfo in MB (Linux), or undefined when the file or the line is
 *  missing. */
export declare function readMemAvailableMb(path?: string): Promise<number | undefined>;
/** Free memory in MB from macOS `vm_stat`: free, inactive, speculative and purgeable pages, which
 *  the kernel hands out before it swaps. `os.freemem()` counts free pages only there, a fraction of
 *  what is usable, and would hold every spawn on a Mac. Undefined when the output has no page
 *  size; zero usable pages reads as 0 MB, a box under pressure, not as no reading. */
export declare function parseVmStat(text: string): number | undefined;
/** Memory a new process can get without swapping, in MB, on this platform: Linux MemAvailable,
 *  macOS `vm_stat`, Windows `os.freemem()` (the available physical memory, standby list included).
 *  Undefined elsewhere, which lets every spawn through. */
export declare function readAvailableMb(): Promise<number | undefined>;
/** The share of a box's memory the reserve never exceeds: the default reserve suits a large box, and
 *  on an 8 GB laptop 3 GB kept free would hold spawns that would run fine. */
export declare const RESERVE_SHARE = 0.08;
/** The reserve a spawn is checked against: the configured one, capped at RESERVE_SHARE of the
 *  box's total memory. 0 (off) stays 0. */
export declare function effectiveReserveMb(configuredMb: number, totalBytes: number): number;
/**
 * The settings one spawn is checked against, from the hints store and the box's total memory.
 * Off (the default, the switch never flipped) reads as reserve 0, which admits without reading
 * memory. A field left unset falls back to MEMORY_DEFAULTS; a reserve set to 0 is off too.
 */
export declare function gateSettingsOf(hints: Record<string, boolean | number>, totalBytes: number): MemoryGateSettings;
/** Waits for `p`, or rejects with the abort reason when `signal` fires first. `p` itself never
 *  rejects here (it is the queue's tail), so only the abort can reject. */
export declare function untilAbort(p: Promise<void>, signal?: AbortSignal): Promise<void>;
/**
 * One gate per adapter. Admissions run one at a time, so a burst of spawns cannot all pass on the
 * same reading: each one admitted counts against the next for GROW_MS. The memory reader, clock
 * and poll interval are injectable for the tests.
 */
export declare class MemoryGate {
    private readonly read;
    private readonly pollMs;
    private readonly now;
    /** Resolves when every admission queued so far has finished; the next one waits on it. */
    private tail;
    /** When recent spawns were admitted; entries older than GROW_MS are dropped on each check. */
    private admitted;
    /** The defaults read this platform's free memory every POLL_MS on the real clock. */
    constructor(read?: () => Promise<number | undefined>, pollMs?: number, now?: () => number);
    /**
     * Waits until a local spawn fits, then records it. `onWait(true)` fires once if the first check
     * finds no room (not while only queued behind another admission), and `onWait(false)` once the
     * wait ends whichever way. Rejects with `signal.reason` when the turn is stopped, while queued or
     * while waiting. Resolves `timeout` after `maxWaitMs` without room, the time
     * in the queue included; that spawn is not recorded.
     */
    admit(settings: MemoryGateSettings, signal?: AbortSignal, onWait?: (waiting: boolean) => void): Promise<Admission>;
    /** The check loop for the admission at the head of the queue, asked for at `start`. */
    private check;
}
/** The gate every adapter in this dsh shares: accounts are separate adapters spawning into one
 *  box's memory, so a gate each would let a burst across accounts pass on one reading. */
export declare const localSpawnGate: MemoryGate;
