import type { SessionId } from "./dsh.js";
import type { PromptTurn } from "./prompt-fold-cache.js";
/** The part of dsh's `SessionPersistence` a read-only look at one log needs; the real service fits
 *  it, and a test fakes it without a cast. */
export interface LogReader {
    open(id: SessionId, access: "read"): Promise<{
        read(offset: number): Promise<{
            events: ReadonlyArray<unknown>;
        }>;
        close(): Promise<void>;
    }>;
    /** dsh's `SessionPersistence.stat`: its `revision` is equal only while the log is unchanged. A
     *  reader without it (a test fake) has every log read again. */
    stat?(id: SessionId): Promise<{
        revision: string;
    } | undefined>;
}
/** One prompt as typed, with the time dsh logged it. */
export interface TypedPrompt {
    text: string;
    time: number;
}
/**
 * The text a person typed in each of their prompts, newest first: the text blocks of every
 * `user/message` from the `user` source, joined as dsh joins them. Attachments, notices, skill
 * bodies and the other sources dsh logs as user messages are not prompts and are left out. A
 * prompt with no text (an image sent alone) gives no entry. `time` is the event's own, or 0 when
 * the event has none.
 * @param events the log's events, oldest first, as `SessionHandle.read` returns them.
 */
export declare function promptsOfEvents(events: ReadonlyArray<unknown>): Array<TypedPrompt>;
/**
 * The ids of every tool call a log's assistant messages hold. dsh stores each Claude Code call as
 * a `tool-call` block under the CLI's own `toolu_` id, and the plugin writes a folded turn the
 * same way, so a transcript turn with one of these ids is a turn the log already has. dsh's own
 * tools (`mcp__dsh__*`) are stored under dsh's ids instead and never match; every other call of a
 * turn does.
 * @param events the log's events, in any order.
 */
export declare function storedCallIds(events: ReadonlyArray<unknown>): Set<string>;
/** Whether any tool call of a folded transcript turn is one `storedCallIds` found in the log. */
export declare const holdsAnyCall: (calls: ReadonlySet<string>, turn: Pick<PromptTurn, "steps">) => boolean;
/** A folded transcript turn as a prompt: its text as typed (dsh's runtime block and the plugin's
 *  echoes cut by `typedPrompt`, the image notes and `[image]` lines by `withoutImageNotes`). */
export declare const turnPrompt: (t: Pick<PromptTurn, "time" | "content">) => TypedPrompt;
/** Drops every cached log read; for tests. */
export declare const clearLogCache: () => void;
/**
 * The prompts of one dsh session, newest first: its log's (see `promptsOfEvents`), plus each of
 * `turns` (its transcript's) the log does not hold under any source. Those are turns typed in a
 * terminal on the session, which `foldTranscriptDelta` copies into the log only when the session is
 * reopened from Restore; a dsh notice the CLI took as a prompt of its own is in the log under its
 * own source, so it stays out. Opens the log for `read`, which never takes ownership, so it works
 * while the session is running. A log that cannot be read, or holds no prompt, answers an empty
 * list, never throws, and the caller folds the transcript instead.
 */
export declare function sessionPrompts(store: LogReader, sessionId: string, turns?: ReadonlyArray<PromptTurn>): Promise<Array<TypedPrompt>>;
/** A transcript prompt with the plugin's image notes taken out, the fold's `[image]` placeholder
 *  lines kept: the Rewind tab's rows, where an image-only prompt still needs a label. */
export declare const withoutImageNote: (text: string) => string;
/** A transcript prompt as the person typed it: the plugin's image notes and the fold's `[image]`
 *  placeholder lines taken out. Gets wrong: a person who typed `[image]` on a line by itself. */
export declare const withoutImageNotes: (text: string) => string;
