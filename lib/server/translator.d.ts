import type { StreamChunk, ContentBlockType, LlmFailure } from "@deepseek-ai/dsh-llm";
import type { ClaudeEvent, ClaudeStreamPartial, ClaudeContentBlock, DshCall, SettingsKey } from "./process.js";
import type { TurnRecord } from "./adapter/turn.js";
import type { PluginLoadError } from "./plugins.js";
/** Clamp a fenced body to its first `max` lines, with a count of what was elided. A tool-heavy turn
 *  floods the transcript with full read/bash/diff dumps; the head plus a tail count keeps each row
 *  scannable without hiding that more exists. */
export declare function capLines(body: string, max?: number): string;
/**
 * The word joiner that follows the glyph on every tool header we write.
 *
 * The glyph alone is not proof of a header: a person who pastes a line starting with `◆` or `❯`,
 * or asks about one of these characters, used to have it eaten by the icon swap and any code block
 * under it folded away. This character is invisible, survives the markdown round trip, and is not
 * something prose carries, so the client can require it before claiming a paragraph. Kept in sync
 * with `FOLD_MARK` in the client.
 */
export declare const HEADER_MARK = "\u2060";
/** A native tool call as markdown: an icon-led plain header, arguments in the fence that suits the tool. */
export declare function formatToolCall(name: string, inputJson: string): string;
/** A native tool result as markdown: icon-led header + status, body fenced with a language when we can guess one. */
export declare function formatToolResult(name: string, filePath: string, body: string, isError: boolean): string;
/** One open lane of a turn: which kind it is, what has been written into it, and when it started. */
export interface TranslatorBlock {
    index: number;
    /** A dsh block kind, or `hidden` for a native tool's raw block, which never reaches `delta`. */
    blockType: ContentBlockType | "hidden";
    text: string;
    started: boolean;
    tool?: boolean;
}
/** Statuses after which a task is over: `task_updated` ends in `completed`, `failed` or `killed`,
 *  `task_notification` in `completed`, `failed` or `stopped` (a Stop sends `killed` on the update
 *  and `stopped` on the notification, probed 2026-10-20 on 2.1.304). Exported for the live list. */
export declare const TASK_TERMINAL: Set<string>;
/** `45s`, `4m30s`, `1h2m`: how long a call has been running, in the shortest form that stays exact. */
export declare function elapsedText(seconds: number): string;
/** `1k`, `4.6k`, `23k`: an estimate, so one decimal below 10k and none above it. */
export declare function tokensText(tokens: number): string;
/** A reset instant as the CLI's error reference prints it: `3:45pm` later today, `Mon 12am`
 *  within the week, `Sep 8, 1pm` beyond it, then the zone. Minutes only when they are not zero.
 *  No year: a plan window reopens within a week, so the nearest future date is the only reading. */
export declare function resetClock(ms: number, zone?: string): string;
/** How a turn ended, read off its result frame: whether the CLI flagged it an error, and the
 *  final reply text (masked when secret masking is on), undefined when the frame carried none. */
export interface TurnEnd {
    failed: boolean;
    reply: string | undefined;
}
/** The CLI's own spinner modes, from its stream reducer (2.1.280): what the working line's shimmer
 *  does depends on which one is current. The CLI's fifth, `tool-input` (a tool_use block streaming
 *  its input), is reported as `responding` here because the CLI draws both the same way. */
export type LiveMode = "requesting" | "responding" | "thinking" | "tool-use";
/** What the live translator tells the adapter about the running turn, for the status row. */
export interface TurnProgress {
    /** The estimate for the thinking block in progress, cumulative for that block. */
    thinking?: number;
    /** A thinking block opened (true) or closed (false). */
    thinkingOpen?: boolean;
    /** Output tokens summed across the turn so far. */
    output?: number;
    /** A tool call is in flight (true) or its result landed (false). */
    tool?: boolean;
    /** A frame of model output arrived; moves the stall clock. */
    frame?: boolean;
    /** A dsh tool call went out to dsh, by name. */
    relay?: {
        name: string;
    };
    /** The CLI started compacting its context (true) or finished, either way (false). The status
     *  row names it while it runs: the chat line sits inside a folded Think row, which hides what
     *  the long silence is (owner, 2026-10-29). */
    compacting?: boolean;
    /** The line's mode changed; see LiveMode. Reported on the frame that changes it: the CLI's own
     *  `status:"requesting"` system frame, a block start, a tool block's stop and message_stop. Never
     *  for a nested agent's frames: the CLI's main line holds `tool-use` through a Task. */
    mode?: LiveMode;
}
/** One of Claude's own background tasks or subagents, as the task frames describe it, for the
 *  Tasks tab's Stop and Output buttons. `status` is the CLI's word (`running`, `paused`); a
 *  terminal status removes the row. */
export interface LiveTask {
    id: string;
    description: string;
    backgrounded: boolean;
    subagentType?: string;
    status: string;
    at: number;
    /** When a terminal status landed; unset while the task runs. */
    endedAt?: number;
    /** Tokens the task has used so far, from the CLI's `usage.total_tokens`; unset until a frame
     *  carries one (a shell task never does). */
    tokens?: number;
    /** The subagent finished a turn and waits on agents of its own: still live, not done. */
    waiting?: boolean;
}
/** How many ended tasks a session keeps on its list; the oldest ended one goes when a new one ends. */
export declare const ENDED_TASKS_KEPT = 10;
/** One hook the CLI ran, as its `hook_response` frame reported it. The terminal shows a hook's
 *  result once and drops it; the Diagnostics tab keeps the last `HOOK_RUNS_KEPT` per session. */
export interface HookRun {
    name: string;
    event: string;
    /** The CLI's outcome literal: `success`, `error` or `cancelled`; `failed` when it sent none. */
    outcome: string;
    exitCode?: number;
    /** stdout, else stderr, cut to a few KiB; empty for a silent hook. */
    output: string;
    at: number;
}
/** How many hook runs a session keeps; this box runs dozens per tool call, so a turn can fill it. */
export declare const HOOK_RUNS_KEPT = 100;
/** The longest hook output a kept run carries. */
export declare const HOOK_OUTPUT_LIMIT = 4000;
/** What one task frame changes on a `LiveTask`; `task_started` sets everything, the rest a status.
 *  A `task_progress` frame sends no status, only its token count. */
export interface LiveTaskPatch {
    description?: string;
    backgrounded?: boolean;
    subagentType?: string;
    status?: string;
    /** The CLI's `usage.total_tokens` for the task so far: a running count, not a delta. */
    tokens?: number;
    /** True on a `task_notification` with `waiting_on_agents`: the subagent ended a turn and waits
     *  for agents it started, so the task is not over. Any later status clears it. */
    waiting?: boolean;
}
/** Apply one task frame to a session's live list: a start inserts, a status updates, a terminal
 *  status keeps the row with `endedAt` set so its output can still be read, and the oldest ended
 *  rows go past `ENDED_TASKS_KEPT`. A status for a task the map never saw is dropped (its start was
 *  read by a process this adapter no longer has), and a start for a known id only moves its status.
 *  A terminal status on an already ended row changes nothing: the CLI sends `killed` then `stopped`
 *  for one Stop, and the first is the one that ended it. A `waiting` patch marks the row and any
 *  later status clears the mark. Returns how many tokens the row gained, so the caller can keep a
 *  session total that outlives rows `ENDED_TASKS_KEPT` drops; 0 for a row the map does not hold. */
export declare function applyTaskPatch(tasks: Map<string, LiveTask>, taskId: string, patch: LiveTaskPatch, now: number): number;
/** The CLI's guess at the next prompt after a turn, as the composer card offers it. */
export interface SuggestionRow {
    text: string;
    at: number;
}
/** A model switch the CLI reported mid-turn, surfaced to the notice and the picker. `direction` and
 *  `scope` come from `model_refusal_fallback`; `model_fallback` and `model_consent_fallback` leave
 *  them undefined. The client moves the picker only for a `model_refusal_fallback` that is `sticky`
 *  and session-scoped. `sessionId` and `at` are filled by the adapter, not the translator. */
export interface FallbackRecord {
    sessionId: string;
    kind: "model_refusal_fallback" | "model_refusal_no_fallback" | "model_fallback" | "model_consent_fallback";
    from: string;
    to: string;
    direction?: "retry" | "revert" | "sticky";
    scope?: "session" | "local";
    category?: string;
    at: number;
    content?: string;
}
/** The failure code a refused reply ends the turn with under `refusalAsFailure`. */
export declare const REFUSAL_CODE = "REFUSAL";
/** What a native tool result carries beside its text: an Edit's diff, for dsh's diff view. */
export type ToolResultMeta = {
    diffs: Array<{
        path: string;
        oldText: string;
        newText: string;
    }>;
};
/** Turns one CLI process's stream-json events into dsh stream chunks, and keeps the per-turn state
 *  that needs: open blocks, streamed ids, tool rows, usage and the result summary. */
export declare class Translator {
    log: (level: string, msg: string) => void;
    unknownSeen: Set<string>;
    toolActivity: boolean;
    /** Word the limit failure as "continuing automatically at …": the adapter arms the wait. */
    continueAfterLimit: boolean;
    /** Set when a usage limit ended the turn with a reset time in the future (ms since epoch). */
    limitResetAt: number | undefined;
    /** The result said a usage limit refused the turn. The CLI names the reset only when it changes, so
     *  a second refusal in the same process leaves `limitResetAt` empty. */
    limitRefused: boolean;
    /** Text Claude wrote went out in this step, so a failure has something to keep. The CLI's own
     *  sentence about the failure does not count. */
    saidText: boolean;
    /** That sentence, when it came after text: the failure says it again, so it is drawn only if the
     *  turn does not fail after all. */
    private failureText;
    /** The result said the API throttled the turn (`isThrottled`). False behind a router: its refusals
     *  are its own, and a session on one is not continued. */
    throttled: boolean;
    /** How long the session waits before it goes on after such a turn; undefined when it does not. */
    throttleDelay: () => number | undefined;
    /** A limit's failure, held back until the CLI's own message and result frame have gone by. */
    limitFailure: (LlmFailure & {
        providerRetryAfterMs?: number;
    }) | undefined;
    /** Report a refused reply as a failure (`refusalAsFailure`), not as the turn's normal end. */
    refusalAsFailure: boolean;
    /** The turn's refusal, once the CLI reported one with no fallback: a `model_refusal_no_fallback`
     *  frame, or a top-level reply or result that stopped with `refusal`. */
    refusal: LlmFailure | undefined;
    /** Whether the CLI itself said no fallback runs (`model_refusal_no_fallback`). A reply that
     *  stopped with `refusal` alone does not end the turn as one: the CLI can still rewrite the
     *  result's stop reason past it, so the result frame decides. */
    refusalFinal: boolean;
    /** Whether the result frame ended this turn as the REFUSAL failure. Only then is the Claude
     *  transcript dropped: a refusal the result overruled (it ended as a normal stop), or one an
     *  abort or a usage limit outranked, leaves the session as it is. */
    refusalEnded: boolean;
    /** IANA zone for reset clocks: the browser's when dsh stamped one, else the box's. */
    timeZone: string | undefined;
    hostLabel: string | undefined;
    /** Set when this turn's model needs a router the box is not behind: see `finishReason`. */
    routerOnly: string | undefined;
    /** Set when this turn's key came from a settings file: see `finishReason`. */
    settingsKey: SettingsKey | undefined;
    /** The router this turn goes to, so its refusals are named as the router's: see `finishReason`. */
    via: string | undefined;
    /** The suffix for a 5xx retry line, from the adapter's cache of Anthropic's status page. */
    statusNote: ((httpStatus: number) => string) | undefined;
    relay: boolean;
    dshIds: Set<string>;
    dshCalls: Map<string, DshCall>;
    relayed: Set<string>;
    limit: number;
    index: number;
    open: Map<number, TranslatorBlock>;
    sawPartial: boolean;
    /** `message.id` of the message currently streaming, so only its own echo is dropped. */
    streamedId: string | undefined;
    finished: boolean;
    denied: number;
    autoDenied: Array<string>;
    toolPending: boolean;
    private calls;
    private streaming;
    /** api block index → tool_use id of the dsh call streaming there, whose arguments are collected. */
    private readonly dshBlocks;
    private wholeId;
    private tokened;
    private nested;
    /** A compaction announced and not yet closed, so its 30-second heartbeat prints one line, not six.
     *  A Translator lives for one stream() call; a compaction killed mid-flight leaves this set for the
     *  rest of that turn, which costs at most one missing announcement. */
    compacting: boolean;
    aborting: boolean;
    /** task_id → { block, lastSummary, lastToolName } tracks open task blocks across progress frames. */
    readonly taskBlocks: Map<string, {
        block: TranslatorBlock;
        lastSummary?: string;
        lastToolName?: string;
        lastDescription?: string;
        lastStatus?: string;
    }>;
    /** tool_use_id → { block, nextAt } tracks the block a long-running call reports its elapsed
     *  time into, and the next elapsed mark worth a line. */
    readonly heartbeatBlocks: Map<string, {
        block: TranslatorBlock;
        nextAt: number;
    }>;
    /** The counter a silent thinking stretch draws into, and the thinking block it stands in for. */
    thinking?: {
        block: TranslatorBlock;
        nextAt: number;
    };
    thinkingBlock?: TranslatorBlock;
    /** Injected: append tool/call to the dsh session for a native Claude Code tool. */
    onToolCall?: (callId: string, name: string, args: string) => number | undefined;
    /** Injected: append tool/result to the dsh session for a native Claude Code tool. */
    onToolResult?: (callId: string, text: string, isError: boolean, meta?: ToolResultMeta) => void;
    /** Injected: fire per-turn accounting summary from the result frame, with how the turn ended. */
    onResult?: (summary: TurnRecord, end: TurnEnd) => void;
    /** Injected: mask secret values in tool results before they are shown or appended. */
    redact?: (s: string) => string;
    /** Injected: the CLI's slash-command catalog and tool names from its init frame. */
    onInit?: (commands: Array<string>, tools: Array<string>, pluginErrors?: Array<PluginLoadError>, pluginWarnings?: Array<PluginLoadError>) => void;
    /** Running figures for the turn's status row: the thinking estimate as it climbs, and output tokens
     *  once a usage frame names them. Fired on the frames that carry them, nothing is polled. */
    onProgress?: (progress: TurnProgress) => void;
    /** Injected: fired when the CLI switched or refused the turn's model, from any fallback frame. The
     *  adapter banks it; the client fires a notice and moves the picker (only a sticky, session-scoped
     *  model_refusal_fallback). `sessionId` and `at` are added by the adapter. */
    onModel?: (rec: Omit<FallbackRecord, "sessionId" | "at">) => void;
    /** Injected: asked once per init frame that names an environment API key; true draws the
     *  billing line. The adapter answers true once per process. */
    noteApiKey?: () => boolean;
    /** Injected: every task frame with a task id, so the adapter can keep the live list the Tasks
     *  tab reads. The reasoning rows above are drawn regardless; this is the second reader. */
    onTask?: (taskId: string, patch: LiveTaskPatch) => void;
    onHookRun?: (run: HookRun) => void;
    /** Output tokens across every assistant message of this turn so far. A `message_delta` reports
     *  the message it closes, not the turn, so the figure summed here is what the status row shows;
     *  reporting each message's own count made the row drop back to a few hundred at every tool step. */
    private turnOutput;
    /** This step's token usage: the prompt of its last API call, and the output of all of them.
     *
     *  A step is one `stream()` call, and it ends when tool calls are relayed to dsh, so a step runs
     *  one API call per assistant message and several when the CLI works through its own Read, Bash
     *  and Edit without ever handing dsh a call. `message_delta` reports each of those messages
     *  exactly once and carries all four counters settled. dsh reads a step's prompt counters as how
     *  full the context is (its token meter), and every call resends the whole context, so the three
     *  prompt counters are the latest call's, not a sum: summed, five calls at 740k read as 3.7M on a
     *  1M window and the meter sat pinned at 100% (2026-09-29). Output is summed, since each call's
     *  output is new. The price is dsh's session token pill, which now counts each step's context once
     *  rather than once per call; the cost dialog's rows come from the result frame and still carry
     *  every call. Emitted by `takeStepUsage` at the step's end, because dsh fails a stream that
     *  reports usage more than once ("LLM stream emitted usage more than once"). */
    private stepUsage;
    /** Whether any `message_delta` was counted, which is what makes `stepUsage` the better source. */
    private sawUsageDelta;
    /** The result frame's `usage`: the whole turn's, kept only for a CLI too old to stream partials. */
    private resultUsage;
    /** callId → original input JSON string, kept so Edit can build meta.diffs from it. */
    readonly callInputs: Map<string, string>;
    /** callId → the seq onToolCall returned, so a re-fired block never appends `tool/call` twice. */
    readonly firedCalls: Map<string, number>;
    /** callId → mapped tool name, so an inline result row knows which tool (and file) it belongs to. */
    readonly callNames: Map<string, string>;
    /**
     * Fires onToolCall at most once per callId. The streaming and whole-message paths can both
     * reach the same tool_use block; a second append gives the client two `tool/call` starts for
     * one callId, which throws in ConversationNodeAssembler and stalls the whole event feed.
     */
    private fireToolCall;
    /** Every option is optional: a bare Translator shows tool activity, relays nothing and reports
     *  to no callbacks, which is what a one-shot call wants. */
    constructor({ toolActivity, continueAfterLimit, throttleDelay, refusalAsFailure, timeZone, toolTextLimit, relay, dshIds, dshCalls, relayed, log, onToolCall, onToolResult, onResult, redact, onInit, onProgress, onModel, noteApiKey, onTask, onHookRun, hostLabel, routerOnly, settingsKey, via, statusNote, }?: {
        toolActivity?: boolean;
        continueAfterLimit?: boolean;
        throttleDelay?: () => number | undefined;
        refusalAsFailure?: boolean;
        timeZone?: string;
        toolTextLimit?: number;
        relay?: boolean;
        dshIds?: Set<string>;
        dshCalls?: Map<string, DshCall>;
        relayed?: Set<string>;
        log?: (level: string, msg: string) => void;
        onToolCall?: (callId: string, name: string, args: string) => number | undefined;
        onToolResult?: (callId: string, text: string, isError: boolean, meta?: ToolResultMeta) => void;
        onResult?: (summary: TurnRecord, end: TurnEnd) => void;
        redact?: (s: string) => string;
        onInit?: (commands: Array<string>, tools: Array<string>, pluginErrors?: Array<PluginLoadError>, pluginWarnings?: Array<PluginLoadError>) => void;
        onProgress?: (progress: TurnProgress) => void;
        onModel?: (rec: Omit<FallbackRecord, "sessionId" | "at">) => void;
        noteApiKey?: () => boolean;
        onTask?: (taskId: string, patch: LiveTaskPatch) => void;
        /** Every hook the CLI reports finished, clean ones included, for the Diagnostics tab's log. */
        onHookRun?: (run: HookRun) => void;
        /** The box a remote turn runs on, so a logged-out error names it, not this local host. */
        hostLabel?: string;
        /** This turn's model by name, when only a router answers for it and the box is not routed. */
        routerOnly?: string;
        /** Set when this turn's key came from a settings file, so a 401 is not about the login. */
        settingsKey?: SettingsKey;
        /** The router or gateway this turn goes to, when it is not Anthropic. */
        via?: string;
        /** What to append to a 5xx retry line from the Anthropic status page cache. */
        statusNote?: (httpStatus: number) => string;
    });
    /** The delta chunk kind a block emits. Only a "text" block produces text-delta; any other block
     *  type produces reasoning-delta, so a block is text-delta only when its type is exactly text. */
    deltaType(block: TranslatorBlock): "text-delta" | "reasoning-delta";
    /** Warn once when a CLI event/block type is neither handled nor knowingly ignored, so a Claude
     *  Code stream-json schema change shows up loud in the log instead of as silently dropped output. */
    noteUnknown(where: string, type: string | null | undefined): void;
    /** A block is announced on its first text. Claude emits thinking blocks that carry only a
     *  signature and never any text; announcing those eagerly draws an empty bubble. */
    startBlock(blockType: ContentBlockType, prefix?: string): {
        block: TranslatorBlock;
        events: StreamChunk[];
    };
    /** Text for a block, with its block-start ahead of the first non-empty piece. Empty in, empty out. */
    delta(block: TranslatorBlock, text: string): Array<StreamChunk>;
    /** Close a block; one that never got text was never announced and closes silently. */
    endBlock(block: TranslatorBlock): Array<StreamChunk>;
    /**
     * Record the turn's refusal, the first one that arrives: the system frame carries the category and
     * the CLI's sentence, and the error frame and the result that follow say only `refusal`. The code
     * is the one dsh-fallback-models switches models on, so a fallback chain can answer instead.
     */
    noteRefusal(category: string, said: string): void;
    /** Emit a whole block at once, block-start then delta then block-end, for text that arrives in one
     *  piece rather than streamed in fragments. */
    wholeBlock(blockType: ContentBlockType, text: string): Array<StreamChunk>;
    /** `read`, for a frame whose fields may not be what this version knows: a Claude Code update that
     *  gives a field another type costs that frame and one log line, not the turn and the answer
     *  behind it. A `result` still throws, since a turn that skipped its end would wait for it. */
    translate(event: ClaudeEvent): Array<StreamChunk>;
    /** Map one Claude Code stream-json event into the StreamChunks the client renders, or [] when the
     *  event carries nothing to show. Handshake and benign events return [], and the many system
     *  subtypes ride the reasoning lane so they read as model activity rather than as chat text. */
    private read;
    /** A throttled turn's failure with the wait that follows it, so the chat does not look given up. */
    private withThrottleWait;
    /** One summed usage chunk for the step that is ending, or nothing when none can be proven.
     *
     *  Called once per `stream()` call, right before its `finish`. The result frame is only a
     *  fallback: it carries the whole turn's usage, so on a turn of several steps charging it to
     *  whichever step happened to see it is what left every other step with no sample at all, and
     *  `deriveTurnTokenUsage` drops the turn's pill unless every step has one. */
    takeStepUsage(): Array<StreamChunk>;
    /** Fold one streaming partial frame into translator state and return the chunks it renders, or [].
     *  Only content_block frames open or append a block; message_delta feeds the running usage count
     *  the status row reads rather than drawing, and skips a nested agent so its tokens are not added. */
    partial(ev: ClaudeStreamPartial, subagent?: boolean): StreamChunk[];
    /** Forget the calls whose blocks never closed although their message has: the connection was lost
     *  while one was being written, and the CLI asks again in a new message instead of running it.
     *  That message counts its blocks from 0, so the one closing at a kept index drew the cut call
     *  with half its arguments, and a dsh call kept as outstanding held up every later relay batch. */
    private dropCutCalls;
    /** Tracks content_block metadata for native-tool blocks whose input we collect via deltas. */
    readonly cbMeta: Map<number, {
        id?: string;
        name?: string;
    }>;
    /** Open the per-index block for a content_block_start frame and return its start events, or [] when
     *  the block is hidden. Native-tool input is accumulated until its stop frame, and a dsh tool under
     *  relay stays hidden, so only visible text, thinking and tool rows get a block-start. */
    openBlock(apiIndex: number, cb: {
        type?: string;
        id?: string;
        name?: string;
    }): StreamChunk[];
    /** The CLI's sentence about a failed request: kept back after text (`failureText`), drawn at once
     *  when it is all the step has, without making it Claude's text. Under a usage limit with a
     *  reset it is always drawn: the failure is then the plugin's own line, and only the CLI names a
     *  spend cap or a link. */
    private failureSentence;
    /** Draw the sentence kept back, if any: the failure that would have said it is not this step's. */
    drawFailureText(): Array<StreamChunk>;
    /** A whole assistant message as chunks. A subagent's message folds into one reasoning row, and
     *  the echo of a message that already streamed as deltas is dropped. */
    assistant(content: Array<ClaudeContentBlock>, parentToolUseId: string | null | undefined, id?: string): StreamChunk[];
    /** Outstanding dsh tool_use ids a relay can still come from, oldest first. The bridge's own tools
     *  (open_session, wait_session…) are answered inside the bridge and never relay: counted here, a
     *  wait_session held open for minutes made the batch wait for a relay that never came and then
     *  took the mark meant for the call beside it. A call already relayed and waiting for its echo
     *  is not a candidate either. An id whose name was never seen counts as relayable, the safe
     *  side: at worst the batch waits out its window. */
    relayableIds(): Array<string>;
    /** Mark the tool_use blocks a batch of relayed calls answers, so their results are left to dsh.
     *  A call carrying its tool_use id marks exactly that block; one without (a CLI that does not
     *  stamp the id) takes the oldest candidate left, which is wrong when an older call of the same
     *  message is still on its way. */
    claimRelayed(toolUseIds: ReadonlyArray<string | undefined>): void;
    /** Whether a top-level assistant message is still streaming, so more tool_use blocks may come. */
    get messageOpen(): boolean;
    /** The kind and lead text of a non-dsh tool block drawn while it streams: collapsed reasoning
     *  headed by the tool's name. */
    toolLead(cb: {
        name?: string;
    }): [ContentBlockType, string];
    /** The CLI's per-call progress frame. Two variants reach a headless run: a 30-second heartbeat
     *  carrying the live elapsed time, and a subagent retrying an API failure. A call that finishes
     *  inside 30 seconds never sends one, so a block here means "this one is genuinely slow".
     *  Without it a ten-minute Bash call is indistinguishable from a hung process. */
    toolProgress(event: Extract<ClaudeEvent, {
        type: "tool_progress";
    }>): Array<StreamChunk>;
    /** A running estimate for the thinking block the model is in the middle of. Only the silent kind
     *  draws: when the thinking text streams, the reasoning block itself is the progress, and a
     *  counter beside it would say the same thing twice. Fable-class models return thinking blocks
     *  that carry a signature and no text, and this is the only sign they are working. */
    thinkingTokens(total: number): Array<StreamChunk>;
    /** A tool call in flight, or not: the status row reads it to hold its thinking and stall ramps
     *  the way the CLI's line does while a tool runs. Reported only on change. A flip to true is the
     *  line's `tool-use` (the CLI sets it at message_stop; the plugin's nearest frame is the tool
     *  block's stop, one block early when a message carries two calls). The flip back is not a mode:
     *  `requesting` is reported by the frames that mean it, since a fresh step's translator starts at
     *  false and would never flip. */
    private setToolPending;
    /** The thinking block is over, or the turn is: tell the status row, once per open block. */
    private closeThinking;
    /** Close the counter: the thinking block it stood in for is over, or the turn is. */
    endThinking(): Array<StreamChunk>;
    /** Whether a top-level call of the current message has not echoed its result yet, or the
     *  message is still streaming and may open another call. Unlike `toolPending`, which follows
     *  the last block that closed, this holds from the message's start to its last call's result:
     *  the CLI runs a call as soon as its block closes, so a quick one can answer before the next
     *  block has even begun. A fresh step's translator knows only what it saw itself: a call issued
     *  in an earlier step of the same message is not counted. */
    callsOutstanding(): boolean;
    /** Close the elapsed-time block a slow call opened, whichever way its result is drawn. */
    endHeartbeat(toolUseId: string): Array<StreamChunk>;
    /** Render the tool_result blocks of a user event into StreamChunks, or [] when tool activity is
     *  off. Each result routes to a dsh session row, an inline markdown block, or a compact reasoning
     *  row, and auto-denied and denied counts are tallied for the result-frame summary. `handback` is
     *  a subagent's report from the frame's `tool_use_result`, drawn in place of the result text,
     *  which then only says the report was delivered as a message. */
    toolResults(content: Array<ClaudeContentBlock>, parentToolUseId: string | null | undefined, handback?: string): StreamChunk[];
}
