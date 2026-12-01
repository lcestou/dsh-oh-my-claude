/** How long a fresh spawn is assumed not to show in MemAvailable yet: a child takes several
 *  seconds to load its MCP servers, so a reading taken meanwhile still counts its memory as free. */
export declare const GROW_MS = 20000;
/** How often a waiting spawn reads memory again. */
export declare const POLL_MS = 2000;
/** What one admission is checked against; read from the plugin config per spawn, so a settings
 *  change applies to the next spawn. */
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
/** Reads MemAvailable from /proc/meminfo in MB, or undefined where there is no such file (macOS,
 *  Windows) or the line is missing: the gate then lets every spawn through. */
export declare function readMemAvailableMb(path?: string): Promise<number | undefined>;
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
    /** The defaults read this box's /proc/meminfo every POLL_MS on the real clock. */
    constructor(read?: () => Promise<number | undefined>, pollMs?: number, now?: () => number);
    /**
     * Waits until a local spawn fits, then records it. `onWait(true)` fires once if the first check
     * finds no room (not while only queued behind another admission), and `onWait(false)` once the
     * wait ends whichever way. Rejects with `signal.reason` when the turn is stopped, while queued or
     * while waiting. Resolves `timeout` after `maxWaitMs` without room; that spawn is not recorded.
     */
    admit(settings: MemoryGateSettings, signal?: AbortSignal, onWait?: (waiting: boolean) => void): Promise<Admission>;
    /** The check loop for the admission at the head of the queue. */
    private check;
}
/** The gate every adapter in this dsh shares: accounts are separate adapters spawning into one
 *  box's memory, so a gate each would let a burst across accounts pass on one reading. */
export declare const localSpawnGate: MemoryGate;
