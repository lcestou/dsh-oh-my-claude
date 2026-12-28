import type { ForkPoint } from "../transcript.js";
import type { FinishReason, StreamChunk } from "@deepseek-ai/dsh-llm";
import type { ContextSource } from "../context-sources.js";
import type { Agent, JsonValue, PluginContext, ResolvedAgent, ToolSchema } from "../dsh.js";
import type { ClaudeEvent, ClaudeProcessSpec, SettingsKey, RelayEvent, RelayResult, WorkspaceDiff } from "../process.js";
import type { FsBox } from "../remote-fs.js";
import type { LiveMode, Translator } from "../translator.js";
import type { LooseMessage, NativeCopies } from "./prompt.js";
import type { TurnTotals } from "./types.js";
export interface TurnRecord {
    at: number;
    costUsd: number;
    durationMs: number;
    apiMs: number;
    turns: number;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    denials?: Array<string>;
    /** Wall-clock ms from the prompt write to the first stream chunk; absent when not measured. */
    ttftMs?: number;
    /** The CLI's running totals as this turn's result reported them, kept so a handle attached to
     *  the same process after a dsh restart knows where to count from. Absent on older records. */
    costTotal?: number;
    apiTotal?: number;
    /** The result frame carried no `total_cost_usd`, so `costUsd` and `apiMs` above are stand-in
     *  zeros and not totals. Set by the translator, read and removed before the record is kept. */
    noTotals?: true;
    /** The host this turn's requests went to when that was a router or gateway and not Anthropic.
     *  The CLI prices every turn at Claude's API rates whatever answered it, so `costUsd` on such
     *  a turn is a figure for a bill nobody gets (a local model's turn was recorded at $0.08,
     *  2026-11-10). Readers that add up money leave these turns out; time and tokens still count. */
    via?: string;
}
/** dsh splicing messages into a session's inbox mid-turn; the steers this adapter forwards live. */
export type SpliceEvent = {
    type?: string;
    seq?: number;
    data?: {
        target?: string;
        inserted?: Array<LooseMessage>;
        removedCount?: number;
        /** `canceled` when the rows were thrown away; absent when a turn took them. */
        outcome?: string;
    };
};
/**
 * True for dsh's `agent/inbox/spliced` session event with an object `data` whose `inserted`, when
 * present, is a list of objects. dsh builds it from its own message lists, so that is taken as the
 * shape; every message field is optional on `LooseMessage` and checked where it is read.
 */
export declare const isSpliceEvent: (v: unknown) => v is SpliceEvent;
/** `GET /turns` and the `turns` event. */
export interface TurnsReply {
    turns: Array<TurnRecord>;
    total: TurnTotals;
}
/** One session's ultracode: what `/ultracode` asked for, and the CLI's last read-back of it. */
export interface UltracodeState {
    wanted: boolean;
    confirmed?: {
        on: boolean;
        available: boolean;
    };
}
/** What each session asked for, as stored. Off is kept as well as on: a session whose own Claude
 *  Code settings turn ultracode on has to be told off again by every process started for it. */
export declare const wantedUltracode: (states: ReadonlyMap<string, UltracodeState>) => Record<string, boolean>;
/** What `/ultracode status` answers for a session's state; undefined is a session never set. */
export declare const ultracodeStatus: (state: UltracodeState | undefined) => string;
/** The slice of a Claude process the idle watchdog needs. */
export interface IdleTarget {
    idleKilled: boolean;
    /** How long the silence that killed it was allowed to run, so the error can name that number. */
    idleKilledAfterMs?: number;
    /** Stop the process. The idle watchdog calls this once a turn has been silent past its limit. */
    kill(): void;
    /** The idle watchdog feeds a stream event through here so it can measure how long the silence has run. */
    inject(event: ClaudeEvent): void;
}
/**
 * How much longer than the configured idle timeout a turn may be silent while a tool call is out.
 * A `Bash` step running a test suite is legitimately quiet for a long time; a call that never comes
 * back should still end rather than hold the session open until dsh restarts.
 */
export declare const TOOL_IDLE_FACTOR = 2;
/** Per-session ring buffer (last 50 turns) keyed by dsh sessionId, on the adapter instance. */
export declare const TURN_RING = 50;
/** `--resume` of a session Claude Code no longer has: a result whose errors name the missing conversation. */
export declare function isStaleResume(event: ClaudeEvent): boolean;
/** The shape of a CLI `result` frame the login checks read. */
export interface ResultFrame {
    is_error?: boolean;
    stop_reason?: string;
    result?: unknown;
    errors?: Array<unknown>;
    api_error_status?: number;
    api_error?: string;
    subtype?: string;
}
/** The result's own words, for the error text and the login match: its text, else its errors, else
 *  its subtype. Never empty: dsh refuses a failure without a message and shows that refusal. */
export declare const resultMessage: (result: ResultFrame) => string;
/** A turn that failed because the box's Claude has no usable login: the CLI's own wording, or the
 *  API's 401 once a stored token has been revoked. The one test both the error text and the login
 *  card key on, so they cannot disagree about what counts. */
export declare function isLoginFailure(result: ResultFrame): boolean;
/** A turn the API ended by throttling, once the CLI's own retries ran out: overloaded (529), or a 429
 *  in the CLI's words for one that is no usage limit. The words are asked for because an older CLI
 *  names no `api_error`, and a full plan window or missing credits are a 429 as well. */
export declare const isThrottled: (result: ResultFrame) => boolean;
/**
 * On an error result it builds the message a person sees: it names the box the turn ran on and,
 * for a 5xx, appends the incident the status page reports so the failure reads as the provider's.
 * `routerOnly` is the turn's model by name when only a router answers for it and the box is not
 * behind one: Anthropic refuses the id, and the CLI's "it may not exist or you may not have
 * access" sends the reader looking for a typo or a plan limit, so the refusal says what is
 * missing. Any other failure on that model keeps the CLI's own words. `settingsKey` is set when
 * the key the turn sent came from a settings file and not from the Claude login: a 401 then
 * names the endpoint that refused it and says logging in will not help, where the login text
 * would send the reader to do exactly that. `via` is the router or gateway the turn went to
 * (`TurnRecord.via`): an error status it answers with is its own, often in its own words and
 * language, and reads as Claude failing unless the failure says who is speaking.
 */
export declare function finishReason(result: ResultFrame, hostLabel?: string, routerOnly?: string, settingsKey?: SettingsKey, via?: string): FinishReason;
/**
 * Incremental translator from Claude Code stream-json lines to dsh StreamChunks.
 * Prefers partial `stream_event`s; falls back to whole `assistant` messages when no partials arrived.
 * Tool calls and results are shown as reasoning blocks: the CLI runs its own tools, dsh only watches.
 */
/** The `kind` dsh's loop puts on an abort reason ("disposed" on shutdown), else undefined. */
/** The producer-owned source kind dsh's session format v4 gives this plugin's own messages. v4
 *  (`dsh-session-format-v3-to-v4`, `source()`) refuses any appended message whose `kind` is the
 *  retired `"plugin"` wrapper with "format v4 message requires a producer-owned source kind"; its
 *  migrator lifts `{ kind: "plugin", plugin: X }` to `{ kind: "plugin:X" }`, and a native v4 append
 *  must already carry that shape. */
export declare const OWN_SOURCE_KIND = "plugin:dsh-oh-my-claude";
/** Whether a logged source is one of this plugin's own, in either the v3 wrapper or the v4 kind. */
export declare const isOwnSource: (source: {
    kind?: string;
    plugin?: string;
} | undefined) => boolean;
/** The source a wake notice carries: user only when a restart notice must rearm an active goal,
 *  otherwise the producer-owned kind. Never the v3 `{ kind: "plugin", plugin }` wrapper: dsh 0.2.3
 *  migrates every log to format v4 or later on open, and v4 refuses that wrapper
 *  (dsh-session-format-v3-to-v4), failing the turn the notice is appended to. */
export declare function noticeSource(text: string, goalActive: boolean): {
    readonly kind: "user";
} | {
    readonly kind: typeof OWN_SOURCE_KIND;
    readonly form: "notice";
    readonly summary: string;
};
/** After an interrupt, kill a process that did not finish in time: only when no keeper owns it. */
export declare const killAfterGrace: (spawn: string) => boolean;
/** What an interrupt does to the process's steer state: a steer forwarded before the Stop was
 *  already handed to the CLI, which runs it as a turn of its own once the interrupt lands (seen
 *  2026-09-18: `queue-operation dequeue` 7 ms after `[Request interrupted by user]`). Nothing is
 *  left to park on, and a park flag left set would read the CLI's interrupt echo (a `user` frame)
 *  as the tool-result boundary, exit the step as parked, and leave the interrupted turn's error
 *  `result` in the queue for the next prompt to die on. The waiting steers go too: the CLI dequeues them the moment the interrupt lands. */
export declare function noteInterrupt(proc: {
    steerPending: boolean;
    steers?: Map<string, unknown>;
    forwarded?: number;
}): void;
/** Forget the steers a process had waiting: the CLI has taken them or they went with the turn. Tolerates
 *  a process object without the map (the test fakes, a process from before this field existed). */
export declare function forgetSteers(proc: {
    steers?: Map<string, unknown>;
    forwarded?: number;
}): void;
/** Whether an aborted stream should interrupt Claude: always, except a dsh shutdown under a keeper. */
export declare function interruptOnAbort(kind: string | undefined, spawn: string): boolean;
/** Whether a request Claude waits on is left open because dsh is going down: its keeper hands the
 *  request to the next dsh, which asks again. Only a process that keeps unanswered lines can do
 *  that; on any other the closing dialog still answers, or Claude would wait for good. */
export declare const leftForNextBoot: (signal: AbortSignal | undefined, proc: {
    child?: {
        ack?: unknown;
    };
}) => boolean;
/** The `kind` in an abort signal's `{ kind }` reason, which is disposed, aborted or cancelled, or
 * undefined for a plain abort, so a caller can tell a dispose from a user cancel. */
export declare function abortKind(signal: AbortSignal | undefined): string | undefined;
/** dsh's tool-result for a relayed call, searched from the newest message back; its image blocks
 *  come back as `refs` for the caller to load into `images`, absent when there are none. */
export declare function toolResultFor(messages: Array<LooseMessage> | undefined, id: string): RelayResult | undefined;
/**
 * Loads each relayed result's image `refs` into `images` as base64 and drops `refs`. It reads
 * straight from dsh's store, without the 2000 px rule a stdin image gets: that rule exists because
 * a stdin image is not scaled, while the CLI scales and re-encodes an MCP image itself (2.1.325
 * showed a 2560x1440 PNG at 2000x1125, and sent a 4 MB PNG as a 0.5 MB JPEG). An image the store
 * cannot read is skipped and reported through `warn`, so the text still goes back, with a line that
 * says how many are missing; without a store that is every one.
 */
export declare function loadRelayImages(results: Array<RelayResult>, store: PluginContext["attachments"] | undefined, signal: AbortSignal | undefined, warn: (msg: string) => void): Promise<void>;
/** Messages dsh delivered after the last assistant step, or after the checkpoint of a compaction
 *  that left no reply behind it. */
export declare function afterLastAssistant(messages: Array<LooseMessage> | undefined): Array<LooseMessage>;
/** The Agent inside what dsh's session controller answered for a cold resume: `{ agent }`, or
 *  `{ error }` when the session cannot be resumed. Read as the Agent, the wrapper has no
 *  `followup`, and every wake of an unloaded session fails on it. The controller's error is thrown
 *  so the caller reports it like any other failed resume. */
export declare function resolvedAgent(found: ResolvedAgent): Agent;
/** Notice this plugin drops into a session's inbox to open a turn after Claude replied on its own.
 *  It is read later by models going through the session's history, so it says who wrote it, that
 *  nobody sent a message, and where the reply is; with the old bare line ("Claude Code finished a
 *  background task and replied.") they took it for an empty message from another session. */
export declare const WAKE_TEXT = "[Oh My Claude] Claude Code replied on its own while this session was idle. Nobody sent a message: this notice only opens the turn, and Claude's reply follows it.";
/** The block beside `WAKE_TEXT` that names the background tasks Claude was answering, each by the
 *  description it started with (else the CLI's summary, else its id) and its status word. */
export declare function finishedTasksText(tasks: ReadonlyArray<{
    name: string;
    status: string;
}>): string;
/** A mirror turn whose followup never opened a turn (the agent went away) is put back after this. */
export declare const MIRROR_TURN_TIMEOUT_MS = 120000;
/** How long the transcript must stay still before the watcher reads it: the CLI writes a reply as
 *  several rows, and a turn mirrored between two of them would show half of it. */
export declare const TRANSCRIPT_SETTLE_MS = 250;
/** How often loaded sessions are checked for a transcript not yet under watch. */
export declare const WATCH_SWEEP_MS = 30000;
/** How far back a first watch looks for a terminal prompt still being answered. */
export declare const WATCH_LOOKBACK_BYTES: number;
/** How far back a watch starts when no baseline was ever saved for this transcript. Starting at the
 *  end of the file instead, which is what it did, meant every exchange already in it was skipped for
 *  good: turning the mirror on, or a transcript whose path changed under a new Claude id, left the
 *  tab holding only whatever landed next. Bounded rather than the whole file so enabling it on a long
 *  session does not replay a day of terminal work into the tab. */
export declare const FIRST_WATCH_BYTES: number;
/** How long a terminal turn must run before it streams live rather than landing whole at its end:
 *  below this, the turn completes fast enough that one push reads cleaner than a live fill. */
export declare const STREAM_THRESHOLD_MS = 1000;
/** How long the stream waits idle before settling: longer for a remote box, where a blank costs a round trip, than for a local one. */
export declare const idleFor: (box: FsBox) => number;
/** A terminal turn that never ends (an abandoned or crashed `claude`) would hold its dsh turn open
 *  forever; after this the render settles what it has and closes. */
export declare const STREAM_MAX_MS: number;
/** Sent as a real prompt after dsh restarts mid-turn: the process is gone, Claude must carry on. */
/** Sent when a restarted dsh reattaches to a Claude process that kept running meanwhile. */
export declare const RECONNECT_TEXT = "[Oh My Claude] dsh restarted and reattached to your still-running Claude Code process; what you did meanwhile is shown above. Continue where you are.";
/** Sent when a usage limit that ended a turn has reset, so Claude picks the task back up. */
export declare const LIMIT_TEXT = "[Oh My Claude] your usage limit has reset. Continue the task where the limit stopped you.";
/** Sent some minutes after a throttled or overloaded API ended a turn. */
export declare const THROTTLE_TEXT = "[Oh My Claude] the API was limiting requests for a while, not your usage limit, and that ended your last turn. Continue the task where it stopped.";
/** Whether a notice lets a session go on that the API had refused. */
export declare const isLimitNotice: (text: string) => boolean;
/** Sent after a hot reload of this plugin cut short the step that was streaming: Claude's process may
 *  have kept going (its output is drained into the same turn) or may be gone. */
export declare const RELOAD_TEXT = "[Oh My Claude] the plugin reloaded while this turn was in progress and the step that was streaming ended early. If your Claude Code process kept running, what it did meanwhile is shown above. Pick up where the transcript stops and finish the task.";
export declare const RESTART_TEXT = "[Oh My Claude] dsh restarted while this turn was in progress and the Claude Code process was replaced. Pick up where the transcript stops and finish the task. If this session has an active goal, dsh disarmed it on resume: call get_goal, then update_goal with action resume, so the goal rounds keep driving the work without anyone typing.";
/** Added to a parent's restart notice when some of its subagents were continued through it, so the
 *  parent waits for their reports instead of sending them the work a second time. */
export declare function childrenContinuedText(childIds: ReadonlyArray<string>): string;
/** Whether a notice asks a session to go on with work something cut: its lead is told, so that it does
 *  not start the same work again. */
export declare const isContinuation: (text: string) => boolean;
/** How long a subagent woken through its parent ignores further wakes: long enough for the turn
 *  the message opened to start and mark the process busy. */
export declare const WAKE_THROUGH_PARENT_HOLD_MS = 10000;
/** How long after boot to nudge interrupted sessions; dsh needs its sessions and agents loaded. */
export declare const RESUME_DELAY_MS = 10000;
/** Slack after a usage limit's reset instant before the continue notice goes out. */
export declare const LIMIT_GRACE_MS = 5000;
/** What a turn knows about the messages it would send: the ones already written to Claude's stdin
 *  live (by `steerKey`), and the context blocks and native copies that are withheld. */
export interface PendingFilter {
    sent?: ReadonlySet<string>;
    drops?: ReadonlySet<ContextSource>;
    copies?: NativeCopies;
}
/** Whether anything dsh delivered after the last assistant step still has to reach Claude. The
 *  turns that answer on their own (a wake's drain, an aside) go on to a normal turn when it does.
 *  A terminal mirror does not use this: only a person's prompt may start a turn there. Counting only `user`-kind messages dropped an Agent Team notice (#311). */
export declare function hasPendingInput(messages: Array<LooseMessage> | undefined, filter?: PendingFilter): boolean;
/** Whether a person typed something beside a terminal mirror turn, which then goes on to a real
 *  Claude turn. Only a `user`-kind message counts, never an automated notice (a job line, a
 *  subagent report, a Team notice): the session belongs to a terminal, and a real turn there runs
 *  the model against someone else's conversation, which is why `wake()` leaves such sessions alone
 *  (the 2026-09-11 incident it records). The wake and the aside count every producer instead. */
export declare const typedAfterMirror: (messages: Array<LooseMessage> | undefined) => boolean;
/** A turn opened by our own wake notice with nothing else to send: only drain what Claude already
 *  wrote. Anything else waiting in the same batch, whoever produced it, makes it a normal turn. */
export declare function wakeOnlyTurn(messages: Array<LooseMessage> | undefined, filter?: PendingFilter): boolean;
/** Drop messages Claude already received live on stdin (matched by `steerKey`). */
export declare function dropSent<T extends LooseMessage>(messages: Array<T> | undefined, sent: ReadonlySet<string> | undefined): Array<T>;
/** What dsh delivered at this step boundary besides the tool result: steers the user sent while
 *  the tool ran, subagent notices, other injections. Claude only sees the tool result, so they
 *  ride along with it. Empty when there is nothing. A message already written live to stdin is
 *  skipped, so Claude reads it once. */
export declare function stepContextFor(messages: Array<LooseMessage> | undefined, drops?: ReadonlySet<ContextSource>, sent?: ReadonlySet<string>, copies?: NativeCopies): string;
/** The person's own messages among what `stepContextFor` appends, for the result's `_meta`
 *  (`typed-steers.ts`): the transcript keeps them there, and a rebuilt session shows them. */
export declare function typedStepContext(messages: Array<LooseMessage> | undefined, drops?: ReadonlySet<ContextSource>, sent?: ReadonlySet<string>, copies?: NativeCopies): Array<string>;
/** One stdin line for messages dsh delivered at a step boundary: `message` is what goes out, and
 *  `keys` the steerKeys it delivers, its own first. */
export interface SteerLine {
    message: LooseMessage;
    keys: Array<string>;
}
/** Whether `m` is a notice a pre-step listener wrote about one message (dsh-message-context's
 *  sender line, a recall plugin's cues): such a notice names that message in `source.messageId`.
 *  Takes any value, since a logged session event's message arrives unchecked. */
export declare const isMessageNotice: (m: unknown) => m is LooseMessage;
/** Whether `m` carries what a sender-line plugin such as dsh-message-context describes:
 *  `principal`, set only when the caller is not the box's owner, or `envelope`, a channel's
 *  stamp. dsh itself sets neither on what the owner types. */
export declare const hasSender: (m: LooseMessage) => boolean;
/** Whether `m` is what the box's owner typed: a `user` message with an id and no sender
 *  (`hasSender`). A recall plugin writes about these, a sender-line plugin does not, so a notice
 *  that names one shows every message will get notices. Takes any value, since a logged session
 *  event's message arrives unchecked. */
export declare const isPlainTyped: (m: unknown) => m is LooseMessage;
/**
 * Whether a message dsh splices mid-step waits in dsh's inbox for the park at the next tool result
 * instead of going to Claude's stdin at once, so the notices dsh's pre-step listeners write about it
 * go out on its line (`steerLines`) and not a model call later as a message of their own. A message
 * with a sender always waits: a sender line that comes late reads as the header of whatever message
 * comes next (2026-12-02, scratch dsh: Claude took a late Telegram sender line for the owner's next
 * steer and would not act on it). Every message waits once `noticesSeen`. Waiting costs that model
 * call, so the owner's own steers keep the immediate write until a plugin is seen writing about them.
 */
export declare const waitsForNotices: (m: LooseMessage, noticesSeen: boolean) => boolean;
/**
 * The messages dsh delivered after the last assistant message that Claude has not been sent yet,
 * as stdin lines. A notice about another message of the batch is folded into that message's line
 * where it stands, before or after it, so Claude reads who sent the message and what it recalls
 * together with the words, in one line that keeps the message's own source (a person's line stays
 * theirs, not `isSynthetic`). Written apart, the sender line arrived as a notice of its own after
 * the message, and Claude took it for a second, empty message. A notice about a message Claude
 * already has (written at once, before any notice was seen) stays its own line, and so does a
 * notice about another notice, which has no line of its own to join. Any other message is its own
 * line. A notice cut by `drops` adds no text, but its key is still delivered.
 */
export declare function steerLines(messages: Array<LooseMessage> | undefined, sent: ReadonlySet<string>, drops?: ReadonlySet<ContextSource>, copies?: NativeCopies): Array<SteerLine>;
/** A fresh user message that is nothing but `/btw <question>`, and the question it carries. */
export interface SideQuestion {
    message: LooseMessage;
    question: string;
}
/**
 * The `/btw` messages in a batch dsh is about to send as prose. The command works when it is typed
 * between turns: dsh dispatches it to the handler. Typed while a turn runs, dsh's composer queues
 * the raw text and delivers it as an ordinary message, the handler never runs, and the CLI answers
 * "/btw isn't available in this environment". Catching them here routes both paths to the same
 * place. Only a message that is the command and nothing else counts, so prose quoting `/btw` is
 * still prose.
 */
export declare function sideQuestionsIn(messages: Array<LooseMessage> | undefined): Array<SideQuestion>;
/** How long to wait for the rest of a parallel dsh tool-call batch after the first one arrives. */
export declare const RELAY_BATCH_MS = 1500;
/** How long a step handing dsh a relay waits for Claude's own tool results still in flight.
 *  Its Read, Grep and short Bash land in milliseconds; a longer Bash gets a placeholder row. */
export declare const NATIVE_RESULT_WAIT_MS = 10000;
/** How often a step holding a relay for an open dialog looks whether the dialog was answered. */
export declare const DIALOG_POLL_MS = 250;
/** After asking the CLI to interrupt, how long before falling back to killing the process. */
export declare const INTERRUPT_GRACE_MS = 5000;
/** How long after a stopped prompt was given up a `result` may still come, when Claude had printed
 *  nothing. An idle CLI sends none; a turn of its own ended within 100 ms in every probe. */
export declare const NO_RESULT_MS = 500;
/**
 * Whether Claude's own tool calls may be appended as raw `tool/call`/`tool/result` rows. Only a
 * format-0 session (dsh before 0.1.5) takes them: from 0.1.5 the session format is versioned and
 * its migration refuses any `tool/call` no `assistant/message` advertised, so such rows would make
 * the whole log unloadable on the next upgrade. Inline rendering has no such row.
 */
export declare function nativeToolRows(config: {
    toolActivity: boolean;
    toolsInline: boolean;
}, formatVersion: number, rawRowsLoad?: boolean): {
    rows: boolean;
    refused: boolean;
};
/** Where a fork's Claude copy is cut, from the fork's history (`forkTranscriptTo`): the kept
 *  part is everything up to the last assistant message. `anchors` are its newest Claude Code tool
 *  calls (`toolu_` ids; dsh's own tools are logged under dsh's ids, which the transcript never
 *  holds), each with the texts of the user messages that follow it there; `newest`, its
 *  last prompt, places the cut for a history with none, and `keep`, every prompt kept, is the last
 *  resort. `task` is what the fork is asked now, which finds the call that made a subagent. */
export declare function forkPoint(messages: Array<LooseMessage> | undefined, midTurn?: boolean): ForkPoint;
/** Count the human prompts dsh has in a transcript (context injections and tool results excluded). */
export declare function userPromptCount(messages: Array<LooseMessage> | undefined): number;
/** The stream chunks that make one relayed dsh tool call a native tool-call block. */
export declare function relayBlocks(tr: Translator, call: RelayEvent): IterableIterator<StreamChunk>;
/** A process spec as a string, so two specs compare by content when deciding to reuse a process. */
export declare const specKey: (spec: ClaudeProcessSpec) => string;
/**
 * A short digest of the tools the bridge lists: each name with its parameter schema and whether
 * dsh defers it, in name order. Descriptions are left out on purpose: a tool may word its
 * description from live state, and a description that changed every turn would restart Claude
 * every turn, while a name or a schema changes only when the tool itself does.
 */
export declare function toolSetDigest(tools: ReadonlyArray<ToolSchema>): string;
/** Whether a todo list still has work on it. A list of nothing but completed items is finished,
 *  and a finished list is not worth painting over a fresh message. */
export declare function hasPendingTodo(todos: Array<JsonValue>): boolean;
/**
 * The provider dsh talks to. It owns one Claude Code process per session, converts a dsh turn
 * into stdin lines and the CLI's stream-json back into dsh events, and keeps the state that has to
 * survive a restart, the turn records, permission modes and keepers.
 */
/** The running turn's figures for the status row; see `TurnProgress` in translator.ts. */
export interface LiveTurn {
    thinking?: number;
    thinkingOpen?: boolean;
    thinkingAt?: number;
    output?: number;
    tool?: boolean;
    /** When the last frame of model output arrived; the stall clock. */
    frameAt?: number;
    /** How long the last thinking burst ran and when it closed, for the CLI's "thought for Ns". */
    thoughtMs?: number;
    thoughtAt?: number;
    /** The effort dsh asked for this turn, when it asked for one: the CLI's line names it. */
    effort?: string;
    /** The dsh tool dsh is running for this parked turn, and when the relay went out. */
    relay?: {
        name: string;
        at: number;
    };
    /** When the CLI's compaction started; unset once the boundary or a failure lands. */
    compactingAt?: number;
    /** When the spawn began waiting for free memory (memory-gate.ts); unset once it is admitted. */
    memoryWaitAt?: number;
    /** The CLI's spinner mode for this turn; absent until the first frame names one, which the reply
     *  reads as `requesting` (the CLI's own state between the request and the first block). */
    mode?: LiveMode;
    at: number;
}
/** A `get_workspace_diff` answer as the text a side question carries. Hunk headers and raw lines,
 *  nothing invented; a file with no hunks is named with why, so the reply does not guess. Whole files
 *  only, in the CLI's own order, up to the cap; the first file always goes even if it alone is over,
 *  because a context with no diff in it is worse than a long one. */
export declare const diffContext: (diff: WorkspaceDiff, path: string) => string;
/**
 * What Claude reads when dsh answers an approval without allowing it. "unavailable" and
 * "cancelled" used to reach it as the bare words `approval unavailable`, which say nothing: in one
 * reported session Claude retried seven times over half an hour, then told the user to reopen the
 * session elsewhere (#170). dsh answers "unavailable" when no approver is reachable or the one it
 * has failed, so nobody was asked; a retry loop cannot fix that, and the person can.
 */
export declare const OUTCOME_MESSAGE: {
    rejected: string;
    unavailable: string;
    cancelled: string;
};
