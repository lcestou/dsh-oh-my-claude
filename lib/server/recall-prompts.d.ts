import type { SessionId } from "./dsh.js";
import type { FoldedTurn } from "./transcript.js";
/** The part of dsh's `SessionPersistence` a read-only look at one log needs; the real service fits
 *  it, and a test fakes it without a cast. */
export interface LogReader {
    open(id: SessionId, access: "read"): Promise<{
        read(offset: number): Promise<{
            events: ReadonlyArray<unknown>;
        }>;
        close(): Promise<void>;
    }>;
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
export declare const holdsAnyCall: (calls: ReadonlySet<string>, turn: Pick<FoldedTurn, "steps">) => boolean;
/** A folded transcript turn as a prompt: its text as typed (dsh's runtime block and the plugin's
 *  echoes cut by `typedPrompt`, the image notes and `[image]` lines by `withoutImageNotes`). */
export declare const turnPrompt: (t: Pick<FoldedTurn, "time" | "content">) => TypedPrompt;
/**
 * The prompts of one dsh session, newest first: its log's (see `promptsOfEvents`), plus each of
 * `turns` (its transcript's) the log does not hold under any source. Those are turns typed in a
 * terminal on the session, which `foldTranscriptDelta` copies into the log only when the session is
 * reopened from Restore; a dsh notice the CLI took as a prompt of its own is in the log under its
 * own source, so it stays out. Opens the log for `read`, which never takes ownership, so it works
 * while the session is running. A log that cannot be read, or holds no prompt, answers an empty
 * list, never throws, and the caller folds the transcript instead.
 */
export declare function sessionPrompts(store: LogReader, sessionId: string, turns?: ReadonlyArray<FoldedTurn>): Promise<Array<TypedPrompt>>;
/** A transcript prompt with the plugin's image notes taken out, the fold's `[image]` placeholder
 *  lines kept: the Rewind tab's rows, where an image-only prompt still needs a label. */
export declare const withoutImageNote: (text: string) => string;
/** A transcript prompt as the person typed it: the plugin's image notes and the fold's `[image]`
 *  placeholder lines taken out. Gets wrong: a person who typed `[image]` on a line by itself. */
export declare const withoutImageNotes: (text: string) => string;
/** A prompt's text with each run of spaces and tabs as one space and no space at either end of a
 *  line, so the same words compare equal however the CLI and dsh each spaced them. */
export declare const spaced: (text: string) => string;
/** Whether a transcript prompt is one the stored log already holds: the stored text, alone or
 *  followed by a line break. The adapter sends a typed prompt to the CLI with more after it that
 *  dsh does not store: its context blocks after a blank line (the runtime snapshot, instructions,
 *  the skill catalog; measured 2026-09-23: 542 characters against 150 for the same prompt), and an
 *  attached file's handle on the very next line. Spacing is not compared: dsh stores what was typed,
 *  trailing space and all, and the CLI trims a slash command's args. Measured 2026-10-07 over 551
 *  stored logs with the exact comparison this replaces: 84 of 139 slash-command prompts and every
 *  prompt with an attachment read as missing, and would have been appended a second time. A short
 *  stored text can shadow a later prompt that begins with it and a line break; that reads as stored,
 *  the safe side. Narrowing it to a blank line or a file handle was tried and put back the same day:
 *  an attached image (`[image]`) and a subagent's finish notice also follow on the next line, and
 *  twelve stored prompts in those 551 logs read as missing again.
 *  @param texts stored user texts, each already through `spaced` */
export declare const storedHolds: (texts: ReadonlySet<string>, prompt: string) => boolean;
