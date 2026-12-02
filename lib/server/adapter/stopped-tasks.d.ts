import type { LiveTask } from "../translator.js";
/** The dock card's record: which tasks the last exit took, and when. */
export interface StoppedTasks {
    at: number;
    /** Task descriptions, oldest first, at most `STOPPED_TASKS_NAMED`. */
    tasks: Array<string>;
    /** Every task the exits stopped, named or not: `tasks` is capped, this is not. */
    count: number;
}
/** How many names one card keeps; a swarm of hundreds would otherwise fill the composer. */
export declare const STOPPED_TASKS_NAMED = 20;
/** Marks every row of `tasks` that has not ended and started before `before` as `stopped` at
 *  `now`, and returns their descriptions, oldest first. A row already ended is left alone, so a
 *  second call for the same exit returns nothing. Undefined (a session with no task frames)
 *  returns nothing. */
export declare function stopLiveTasks(tasks: Map<string, LiveTask> | undefined, now: number, before?: number): Array<string>;
/** The card after one more exit: names from an earlier exit the person has not cleared stay
 *  ahead of the new ones, the newest `STOPPED_TASKS_NAMED` kept. Undefined when nothing stopped. */
export declare function mergeStopped(before: StoppedTasks | undefined, names: Array<string>, now: number): StoppedTasks | undefined;
