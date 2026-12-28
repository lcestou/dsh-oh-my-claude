import type { CronResult } from "./cron-time.js";
import type { FsBox } from "./remote-fs.js";
import type { JsonValue } from "./dsh.js";
/** A decoded transcript line: any JSON object. Fields are read with narrowing, never assumed. */
type Rec = Record<string, unknown>;
/** Every row of a transcript's text, in order; a line that is not one is left out. */
export declare const transcriptRows: (text: string) => Array<Rec>;
/**
 * What a person typed, out of a prompt as the CLI stored it. dsh sends its own text in the same
 * user message: an approval-policy notice ahead of the prompt when the access mode changed, and its
 * runtime-context block after it. A Rewind row labelled with the raw text led with the notice
 * ("The approval policy changed from "never" to "ask" …") instead of the question asked, and
 * prompt recall brought a session's first prompt back with the block attached.
 * A skill's text sent behind its `/name` line goes first, since it can hold any of the rest.
 * Text without these parts comes back trimmed and otherwise untouched, and so does text that
 * would be left empty.
 */
export declare const typedPrompt: (text: string) => string;
/** The CLI's own user rows that no person typed: the echo it writes when a turn is interrupted. */
export declare const CLI_ECHO: RegExp;
/**
 * Truncate to a byte budget without splitting a character. Encode once and cut at a UTF-8 boundary:
 * this used to append a character at a time and measure `out + ch` on each one, which is quadratic
 * in the budget and ran on every tool result in a transcript. Folding a 49 MB session spent 1.2 s
 * of its 1.35 s here.
 */
export declare function truncateBytes(text: string, max: number): string;
/**
 * A title for a session that opened on a slash command or a skill: the command and what was typed
 * after it, `/design-pass A Skills tab in the panel`. The CLI stores that opening prompt as
 * `<command-name>` markup, which `isNoise` rightly keeps out of the turns, so a session whose
 * only prompts in the head are commands had no title at all and listed as "Untitled" plus an id.
 * dsh's runtime-context block lands inside the args (it is the whole args when nothing was typed)
 * and is cut. Returns "" for text that carries no command name, a `<local-command-stdout>` echo
 * for one.
 */
export declare const commandTitle: (text: string) => string;
/** One transcript in a listing: what the session browser shows before opening it. */
export interface TranscriptListItem {
    id: string;
    title: string;
    createdAt: number;
    modifiedAt: number;
    bytes: number;
    turns: number;
    turnsPartial: boolean;
    cwd?: string;
    /** Brought in from a file rather than written by a CLI run on this box. */
    imported?: boolean;
}
/** How many files `listTranscripts` holds a row for; for tests. */
export declare const listedFileCount: () => number;
/**
 * Transcripts in one project dir, newest first. `exclude` holds Claude session ids that already
 * belong to dsh sessions the plugin started itself (their dsh side is the source of truth).
 */
export declare function listTranscripts(dir: string, exclude?: Set<string>): Promise<Array<TranscriptListItem>>;
/** The dsh content blocks a transcript turn becomes. */
export type SeedBlock = {
    type: "text";
    text: string;
} | {
    type: "reasoning";
    text: string;
} | {
    type: "tool-call";
    id: string;
    name: string;
    arguments: string;
};
/**
 * What a subagent said, from its own transcript: its assistant text, its tool calls left out.
 *
 * This is what the live view shows. The CLI forwards a subagent's messages as whole assistant
 * messages and the translator folds them into one reasoning row each (`↳ subagent`), so a resumed
 * Task reads the way the same run did while it was running instead of a call with nothing between
 * it and its result.
 */
export declare function subagentText(rows: ReadonlyArray<Rec>, limit?: number): string;
/**
 * Fold each subagent's own text into the step that called it, right behind the Task call, which is
 * where the live run put it. `texts` is what each said, by Task call id; a subagent whose file could not be
 * read is simply not there, and its call resumes the way it does today.
 */
export declare function attachSubagents(folded: FoldedTranscript, texts: Map<string, string>): void;
/** One tool call's outcome inside a folded step. */
export interface FoldedResult {
    content: Array<{
        type: "text";
        text: string;
    }>;
    isError: boolean;
    time: number;
    /** The record's structured `toolUseResult` fields a CronCreate carries (job id, `maxAgeMs`,
     *  `durable`), when the record holds this one result only. */
    cron?: CronResult;
}
/** One assistant message of a turn: its blocks, its tool calls, and their results by call id. */
export interface FoldedStep {
    msgId: string | undefined;
    id: string;
    model: string | undefined;
    time: number;
    content: Array<SeedBlock>;
    calls: Array<{
        id: string;
        name: string;
        arguments: Record<string, JsonValue>;
    }>;
    results: Map<string, FoldedResult>;
}
/** One user prompt and the assistant steps that answered it. */
export interface FoldedTurn {
    id: string;
    time: number;
    content: Array<{
        type: "text";
        text: string;
    }>;
    steps: Array<FoldedStep>;
    /** The prompt was a slash command, rebuilt from the CLI's markup by `commandPrompt`. */
    command?: true;
    /** Opened by a message a person sent while Claude was working (`typed-steers.ts`). The CLI holds
     *  no user message for it, so it is not a point the Rewind tab can rewind to. */
    steer?: true;
}
export interface FoldedTranscript {
    turns: Array<FoldedTurn>;
    title: string | undefined;
    createdAt: number;
    /** Task call id to the subagent that answered it, for the records kept in a file of their own. */
    agents: Map<string, string>;
    /** `permissionMode` of the last prompt row, the mode the CLI ran that session in; undefined on
     *  a transcript older than the field. */
    permissionMode: string | undefined;
}
/** The person's mid-turn messages a transcript row carries a mark for (`typed-steers.ts`): the text of a marked
 *  `queued_command` attachment's prompt, or the texts a tool result row's `mcpMeta` lists. Empty
 *  for every other row. */
export declare function typedMessagesOf(rec: Rec): Array<string>;
/** Folds raw transcript lines into turns, dropping injected noise (hook output, reminders, the
 *  stdout of a command the CLI ran itself) and turning a slash command into the prompt a person
 *  sent, but never dropping a message the CLI removed: it keeps such a line and folds it at its own prompt
 *  arrival rather than showing a retraction. */
export declare function foldTranscript(text: string): FoldedTranscript;
/** `foldTranscript` for a file, or undefined when there is none. The file is read a piece at a time
 *  and each row parsed as it arrives, so other sessions keep streaming meanwhile: read and folded
 *  whole, a 308 MB transcript held the event loop for 2.6 s (2026-12-22). One on an SSH box waits
 *  for no other: it is small, and a box that does not answer would hold up the ones here. Throws
 *  what `readAt` throws. */
export declare function foldTranscriptAt(box: FsBox, path: string): Promise<FoldedTranscript | undefined>;
/** Only the calls that make or cancel a schedule and their results, folded as one turn. Every other
 *  line is passed over unparsed: a dsh start reads this for each session whose Claude is still
 *  running, and whole transcripts of a busy day are gigabytes. */
export declare function foldScheduleCalls(box: FsBox, path: string): Promise<FoldedTranscript | undefined>;
/** One dsh session event as the seed writes it: the shapes dsh persists itself. */
export interface SeedEvent {
    type: string;
    seq: number;
    time: number;
    data: Record<string, JsonValue>;
    surfaceOp?: "append";
    sourceEventSeqs?: Array<number>;
}
/** Where an appended fold continues from: the write handle's cursor and the log's last turn
 *  number. Zero for a fresh seed. With a nonzero turn the system head and the title row are
 *  not written, since the log has both. */
export interface SeedBase {
    seq: number;
    turn: number;
}
/** dsh session events for folded turns. Shapes follow what dsh writes itself; seqs are contiguous
 *  from `base.seq` and turns count on from `base.turn`, so a delta appends onto a stored log. */
export declare function toSessionEvents(folded: FoldedTranscript, logVersion?: number, base?: SeedBase): Array<SeedEvent>;
/** The model the transcript's last answer ran on, undefined when no step names one. */
export declare const lastModelOf: (folded: FoldedTranscript) => string | undefined;
/**
 * The model and access a restored transcript ran under, as the events dsh writes when someone
 * picks them. Without them dsh fills a restored session with its fallbacks: the configured default
 * model and, because the log is seeded, the shell's sandbox with "ask" instead of the default
 * preset, which clamped a bypass transcript to acceptEdits. Appended after the turns; seqs run on
 * from `seq`. An unknown mode or an absent model writes nothing for that half.
 */
export declare function settingsEvents(pick: {
    provider: string | undefined;
    model: string | undefined;
    permissionMode?: string;
}, time: number, seq: number): Array<SeedEvent>;
/** What another entrypoint wrote into a stretch of transcript: its completed turns, and how many
 *  bytes of the stretch are settled. A prompt still being answered is not settled: `consumed` stops
 *  at its row, so the next read starts there and reports the whole turn once. */
export interface ForeignTurns {
    turns: Array<FoldedTurn>;
    consumed: number;
    /** Bytes through the end of the first completed turn, or `consumed` when there is none. A live
     *  stream owns one exchange: settling it moves the baseline by this much rather than by
     *  `consumed`, so an exchange that landed behind it is still ahead of the baseline for the next
     *  read to mirror instead of being jumped over and lost. */
    firstEnd: number;
    /** The entrypoint stamps seen on those rows: `cli` for a terminal, `sdk-cli` for a print run. */
    stamps: Set<string>;
    /** Byte offset of the newest foreign prompt in the read, open or answered; where the latest
     *  exchange begins. `consumed` when there is no foreign prompt. Used to re-read the latest
     *  exchange when a session is opened, so the tab always catches up to it. */
    lastPromptAt: number;
    /** The turn still being answered at the end of the read, folded up to its completed steps, or
     *  undefined when the read ends on a settled turn. Live streaming renders this as it grows. */
    running?: FoldedTurn;
}
/**
 * The turns some other entrypoint wrote into a stretch of a session's transcript: a terminal that
 * picked the session up with `claude /resume` stamps every row `entrypoint: cli`, while this
 * plugin's child stamps `own`. Rows without the stamp (queue bookkeeping, summaries) never count,
 * and neither do SDK stamps: another program driving the CLI is not a person to echo, and a CLI
 * too old to keep the stamp it was given (a remote box's 2.1.123 writes sdk-cli for this plugin's own
 * child) would otherwise see its own dsh turns come back as terminal ones.
 * A prompt is running until an assistant row with a terminal `stop_reason` lands, or the row the CLI
 * writes when the person interrupts it; it and what
 * follows wait for the next read, so a reply that writes a sentence, calls a tool, then writes the
 * rest is mirrored whole, not cut at the sentence.
 */
export declare function foreignTurns(text: string, own: string): ForeignTurns;
/** A short, stable fingerprint of a turn for dedup: its prompt and the start of its final answer,
 *  both of which the mirrored dsh message also carries, so "has the dsh log already shown this
 *  exchange?" is a substring test against the log's recent messages. Empty only for an empty turn. */
/** The text blocks of a dsh assistant/message's content, joined; other block kinds are skipped.
 *  A boundary decode so callers outside this file need no `typeof` on event data. */
export declare function assistantMessageText(content: unknown): string;
/** Whether the dsh log already shows this exchange, so re-reading the latest one when a session opens
 *  does not mirror it twice. The prompt and the reply land in dsh as two separate messages, so one
 *  string spanning both can never be found in either: the fingerprint that did exactly that matched
 *  nothing at all, and every re-read mirrored the exchange again. Both halves are checked, and both
 *  must be present, because dropping an exchange that was not really shown is the worse mistake. A
 *  tool-heavy reply can open with the same rendered line as another, so the reply alone is not enough
 *  to tell two exchanges apart. `shown` must carry the text of recent user *and* assistant messages. */
export declare function alreadyShown(turn: FoldedTurn, shown: string, limit: number): boolean;
/** The reply a terminal got, as the markdown of one dsh assistant message: each step's blocks in
 *  order, tool calls and their results drawn the way the inline translator draws them in a live
 *  turn, text as it is. Thinking stays out, as it does live. Results are cut at `limit` bytes. */
export declare function mirrorReply(turn: FoldedTurn, limit: number): string;
/** The reply as one markdown chunk per rendered block, a text block or a tool call with its
 *  result, in order. Live streaming yields the chunks a running turn has gained since the last
 *  render, so a long turn fills into one dsh turn step by step instead of landing all at once. */
export declare function mirrorReplyBlocks(turn: FoldedTurn, limit: number): Array<string>;
/**
 * A transcript as one Markdown document: title, date, then `## You` and `## Claude` per turn, the
 * reply rendered by the same blocks the terminal mirror draws (text, tool calls, results).
 */
export declare function toMarkdown(folded: FoldedTranscript, limit?: number): string;
/** Where 2.1 keeps a session's subagent transcripts: a directory beside the session's own file. */
export declare const subagentsDir: (path: string) => string;
/**
 * Reads and parses a Claude Code transcript into folded turns, subagents included, from the box the
 * session runs on. Answers undefined when there is no such file; a box that cannot be reached
 * throws, rather than reading as a session with no history.
 */
export declare function readTranscript(box: FsBox, path: string): Promise<FoldedTranscript | undefined>;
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
/** Where a dsh fork cuts its Claude copy (`forkPoint` in `adapter/turn.ts`): after the transcript
 *  row that made the first of `anchors` the transcript has (the kept history's Claude Code tool
 *  calls, newest first), and after each prompt row past it whose text matches the next unused one of
 *  that anchor's `after` (the kept history's user messages past the call, in order, from every
 *  source; each matches one row at most). When the transcript has none of the calls, the cut is after
 *  the turn of `newest`, the kept history's last prompt, if exactly one row has its text; `keep`,
 *  the kept history's prompt count, is the last resort. */
export interface ForkPoint {
    keep: number;
    anchors?: Array<{
        toolUseId: string;
        after: Array<string>;
    }>;
    newest?: string | undefined;
    /** The parent is in the middle of a turn, so the transcript has rows the fork must not get. Its
     *  copy is made only when the cut is certain: one row has `newest`, and what ends it is the next
     *  prompt or, for a fork that inherits part of the turn, the call that made it (`task`). */
    midTurn?: boolean;
    /** What the fork was asked to do, which holds the `prompt` of the call that made it, and how many
     *  calls with such a prompt it inherits after `newest`: the one after those made it. */
    task?: {
        text: string;
        inherited: number;
    };
}
/**
 * A Claude Code transcript copied under a new id and cut where a dsh fork's kept history ends, so a
 * fork at an earlier turn rewinds Claude too. The cut is anchored on the kept history's last Claude
 * Code tool call the transcript has, which dsh and the transcript both name by the CLI's `toolu_`
 * id: counting prompts from the
 * start drifted, since the transcript holds prompt rows dsh does not count (plugin notices sent as
 * prompts, command echoes) and dsh holds prompts the transcript has no row for (messages sent
 * mid-turn). On this box's 40 newest sessions 21 of 23 forks were cut in the wrong place that way,
 * by up to 1,119 rows (2026-12-01). Past the anchor the prompt rows are matched by text (see
 * `ForkPoint`). With no such call in the transcript, the cut is before the prompt row that follows
 * the newest kept prompt, when one row alone has its text; else before the (keep+1)-th prompt row;
 * keep <= 0 keeps everything.
 *
 * Read twice, a piece at a time: once to find the cut, once to copy the lines before it. Held whole,
 * a 442 MB transcript took 3.7 GB and stopped every session for 8 s (2026-12-23), and one past 512 MB
 * could not be read at all. `dest` appears whole or not at all, readable by this user only. Answers
 * false when there is no `src`, or no certain cut for a `midTurn` fork; throws when it cannot be read or `dest` cannot be written.
 */
export declare function forkTranscriptTo(src: string, dest: string, fromId: string, toId: string, at: number | ForkPoint): Promise<boolean>;
export {};
