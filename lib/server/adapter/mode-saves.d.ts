/** What a pick needs from the adapter that takes it. */
export interface ModePick {
    sessionId: string;
    /** null: no mode of its own, the session follows the shield. */
    mode: string | null;
    save: (sessionId: string, mode: string | null) => Promise<void>;
    /** Whether the pick counts though the disk refused it. Asked after the failure, so it sees every
     *  earlier pick. */
    counts: () => boolean;
    /** The pick counts: it is the mode from here on. */
    apply: () => void;
    /** A later try wrote it down. */
    saved: () => void;
    retryMs: number;
}
/** Picks and retries run one at a time: a retry finds either its own pick still the last one, or
 *  nothing to do, and never writes after a later pick. */
declare class ModeSaves {
    private readonly queue;
    private readonly unsaved;
    /** Why the session's mode is not on file, or undefined when it is. */
    why(sessionId: string): string | undefined;
    /** Save a pick. Rejects when the disk refused it and it does not count either: everything is then
     *  as before, an earlier pick that waits for the disk too. */
    pick(pick: ModePick): Promise<void>;
    /** Remember a pick the disk refused and try it again later. */
    private keep;
    /** One more try, unless another pick has the word by now. */
    private again;
}
/** The one instance of this dsh: any mount can take a session's next pick, and one that waits for the
 *  disk outlives a hot reload, as the modes themselves do. */
export declare const modeSaves: () => ModeSaves;
export {};
