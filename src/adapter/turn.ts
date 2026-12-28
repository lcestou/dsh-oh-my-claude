// The turn record, the ultracode state, the result and login parses, the notice texts and the live-turn shape.
// Declarations here came out of src/adapter.ts unchanged, each with the comment above it.
import { gaveTask, promptArgument } from "./fork-source.js";
import type { ForkPoint } from "../transcript.js";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { boundContextSummary } from "@deepseek-ai/dsh-llm";
import type { ContentBlockType, FinishReason, StreamChunk } from "@deepseek-ai/dsh-llm";
import { degradedNote, peekStatus } from "../anthropic-status.js";
import { withAcceptProgram } from "./accept-program.js";
import type { ContextSource } from "../context-sources.js";
import type {
  Agent,
  ApprovalOutcome,
  JsonValue,
  PluginContext,
  ResolvedAgent,
  ToolSchema,
} from "../dsh.js";
import { asToolCallId } from "../dsh.js";
import { serverText } from "../locale.js";
import { errorText } from "../process.js";
import { isRec, stringOf, isImageRef } from "../decode.js";
import { pathLine } from "../git-path.js";
import type {
  ClaudeEvent,
  ClaudeProcessSpec,
  SettingsKey,
  RelayEvent,
  RelayResult,
  WorkspaceDiff,
} from "../process.js";
import type { FsBox } from "../remote-fs.js";
import type { LiveMode, Translator } from "../translator.js";
import {
  attachmentsOf,
  CLI_COPIES,
  contextSourceOf,
  endsHistory,
  isBlocks,
  promptTextOf,
  steerKey,
  textOf,
} from "./prompt.js";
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
export const isSpliceEvent = (v: unknown): v is SpliceEvent =>
  isRec(v) &&
  v.type === "agent/inbox/spliced" &&
  isRec(v.data) &&
  (v.data.inserted === undefined ||
    (Array.isArray(v.data.inserted) && v.data.inserted.every(isRec)));

/** `GET /turns` and the `turns` event. */
export interface TurnsReply {
  turns: Array<TurnRecord>;
  total: TurnTotals;
}

/** One session's ultracode: what `/ultracode` asked for, and the CLI's last read-back of it. */
export interface UltracodeState {
  wanted: boolean;
  confirmed?: { on: boolean; available: boolean };
}

/** What each session asked for, as stored. Off is kept as well as on: a session whose own Claude
 *  Code settings turn ultracode on has to be told off again by every process started for it. */
export const wantedUltracode = (
  states: ReadonlyMap<string, UltracodeState>,
): Record<string, boolean> => Object.fromEntries([...states].map(([id, s]) => [id, s.wanted]));

/** What `/ultracode status` answers for a session's state; undefined is a session never set. */
export const ultracodeStatus = (state: UltracodeState | undefined): string => {
  if (state === undefined) {
    return serverText("ultracodeStatusUnset");
  }

  const { wanted, confirmed } = state;

  if (confirmed === undefined) {
    return serverText("ultracodeStatusUnknown", {
      state: serverText(wanted ? "ultracodeStateOn" : "ultracodeStateOff"),
    });
  }

  if (wanted && !confirmed.available) {
    return serverText("ultracodeStatusUnavailable");
  }

  return serverText(confirmed.on ? "ultracodeStatusOn" : "ultracodeStatusOff");
};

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
export const TOOL_IDLE_FACTOR = 2;

/** Per-session ring buffer (last 50 turns) keyed by dsh sessionId, on the adapter instance. */
export const TURN_RING = 50;

/** `--resume` of a session Claude Code no longer has: a result whose errors name the missing conversation. */
export function isStaleResume(event: ClaudeEvent): boolean {
  if (event?.type !== "result" || !event.is_error) {
    return false;
  }

  return /No conversation found/i.test(JSON.stringify(event.errors ?? event.result ?? ""));
}

/** A logged-out CLI: the -p mode text, or the API's 401 once a stored token has expired. */
const NOT_LOGGED_IN_RE =
  /not logged in|authentication_error|failed to authenticate|oauth .*invalid/i;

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
export const resultMessage = (result: ResultFrame): string => {
  const errors = Array.isArray(result.errors) ? result.errors.join("; ") : "";
  const said = result.result || errors || result.subtype || serverText("noOutput");

  return stringOf(said) ?? JSON.stringify(said);
};

/** A turn that failed because the box's Claude has no usable login: the CLI's own wording, or the
 *  API's 401 once a stored token has been revoked. The one test both the error text and the login
 *  card key on, so they cannot disagree about what counts. */
export function isLoginFailure(result: ResultFrame): boolean {
  return (
    result.is_error === true &&
    (result.api_error_status === 401 || NOT_LOGGED_IN_RE.test(resultMessage(result)))
  );
}

/** A turn the API ended by throttling, once the CLI's own retries ran out: overloaded (529), or a 429
 *  in the CLI's words for one that is no usage limit. The words are asked for because an older CLI
 *  names no `api_error`, and a full plan window or missing credits are a 429 as well. */
export const isThrottled = (result: ResultFrame): boolean =>
  result.is_error === true &&
  result.api_error === undefined &&
  (result.api_error_status === 529 ||
    (result.api_error_status === 429 &&
      /temporarily limiting requests/i.test(resultMessage(result))));

/** The API's refusal of a model id, as the CLI words it, or its 404 when the wording moves. */
const isModelRefusal = (result: ResultFrame): boolean =>
  result.api_error_status === 404 || /issue with the selected model/i.test(resultMessage(result));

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
export function finishReason(
  result: ResultFrame,
  hostLabel?: string,
  routerOnly?: string,
  settingsKey?: SettingsKey,
  via?: string,
): FinishReason {
  if (result.is_error) {
    let message = resultMessage(result);

    if (routerOnly !== undefined && isModelRefusal(result)) {
      message = serverText("modelNeedsRouter", { model: routerOnly });
    }

    if (settingsKey !== undefined && isLoginFailure(result)) {
      const refused = serverText("keyRefused", { host: settingsKey.host, detail: message });
      message = settingsKey.split === undefined ? refused : `${refused} ${settingsKey.split}`;

      return { kind: "error", failure: { message, code: "PROVIDER_ERROR" } };
    }

    // Any other refusal with a status, on a turn a router answered. The model refusal above
    // already has its own sentence; a failure with no status (a tool error, an abort) is not
    // the router's to own.
    // That includes a 401: the router answered it, whatever key the turn sent, and "log in
    // again" is not what fixes a router's refusal. Nor is Anthropic's status page what a
    // router's 5xx is about.
    if (via !== undefined) {
      if (routerOnly === undefined && (result.api_error_status ?? 0) >= 400) {
        message = serverText("routerRefused", { host: via, detail: message });
      }

      return { kind: "error", failure: { message, code: "PROVIDER_ERROR" } };
    }

    // Name the box the turn actually ran on: an SSH box or a remote workspace runs the far claude, so
    // the local hostname would point the user at the wrong machine to run `claude auth login` on.
    if (isLoginFailure(result)) {
      message = serverText("loginFailure", { host: hostLabel ?? hostname(), detail: message });
    }

    message = withAcceptProgram(message, hostLabel ?? hostname());

    // The retries before this result already asked the status page; a 5xx that gave up names
    // the incident the page reports, if any, so the failure reads as theirs rather than ours.
    if ((result.api_error_status ?? 0) >= 500) {
      message += degradedNote(peekStatus());
    }

    return { kind: "error", failure: { message, code: "PROVIDER_ERROR" } };
  }

  if (result.stop_reason === "max_tokens") {
    return { kind: "max-tokens" };
  }

  return { kind: "stop" };
}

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
export const OWN_SOURCE_KIND = "plugin:dsh-oh-my-claude";

/** Whether a logged source is one of this plugin's own, in either the v3 wrapper or the v4 kind. */
export const isOwnSource = (source: { kind?: string; plugin?: string } | undefined): boolean =>
  source?.kind === OWN_SOURCE_KIND ||
  (source?.kind === "plugin" && source.plugin === "dsh-oh-my-claude");

/** The source a wake notice carries: user only when a restart notice must rearm an active goal,
 *  otherwise the producer-owned kind. Never the v3 `{ kind: "plugin", plugin }` wrapper: dsh 0.2.3
 *  migrates every log to format v4 or later on open, and v4 refuses that wrapper
 *  (dsh-session-format-v3-to-v4), failing the turn the notice is appended to. */
export function noticeSource(
  text: string,
  goalActive: boolean,
):
  | { readonly kind: "user" }
  | { readonly kind: typeof OWN_SOURCE_KIND; readonly form: "notice"; readonly summary: string } {
  const restart = text === RESTART_TEXT || text === RECONNECT_TEXT || isLimitNotice(text);

  if (restart && goalActive) {
    return { kind: "user" } as const;
  }

  return { kind: OWN_SOURCE_KIND, form: "notice", summary: boundContextSummary(text) } as const;
}

/** After an interrupt, kill a process that did not finish in time: only when no keeper owns it. */
export const killAfterGrace = (spawn: string): boolean => spawn !== "keeper";

/** What an interrupt does to the process's steer state: a steer forwarded before the Stop was
 *  already handed to the CLI, which runs it as a turn of its own once the interrupt lands (seen
 *  2026-09-18: `queue-operation dequeue` 7 ms after `[Request interrupted by user]`). Nothing is
 *  left to park on, and a park flag left set would read the CLI's interrupt echo (a `user` frame)
 *  as the tool-result boundary, exit the step as parked, and leave the interrupted turn's error
 *  `result` in the queue for the next prompt to die on. The waiting steers go too: the CLI dequeues them the moment the interrupt lands. */
export function noteInterrupt(proc: {
  steerPending: boolean;
  steers?: Map<string, unknown>;
  forwarded?: number;
}): void {
  proc.steerPending = false;
  forgetSteers(proc);
}

/** Forget the steers a process had waiting: the CLI has taken them or they went with the turn. Tolerates
 *  a process object without the map (the test fakes, a process from before this field existed). */
export function forgetSteers(proc: { steers?: Map<string, unknown>; forwarded?: number }): void {
  proc.steers?.clear();

  if (proc.forwarded !== undefined) {
    proc.forwarded = 0;
  }
}

/** Whether an aborted stream should interrupt Claude: always, except a dsh shutdown under a keeper. */
export function interruptOnAbort(kind: string | undefined, spawn: string): boolean {
  return !(kind === "disposed" && spawn === "keeper");
}

/** Whether a request Claude waits on is left open because dsh is going down: its keeper hands the
 *  request to the next dsh, which asks again. Only a process that keeps unanswered lines can do
 *  that; on any other the closing dialog still answers, or Claude would wait for good. */
export const leftForNextBoot = (
  signal: AbortSignal | undefined,
  proc: { child?: { ack?: unknown } },
): boolean => abortKind(signal) === "disposed" && proc.child?.ack !== undefined;

/** The `kind` in an abort signal's `{ kind }` reason, which is disposed, aborted or cancelled, or
 * undefined for a plain abort, so a caller can tell a dispose from a user cancel. */
export function abortKind(signal: AbortSignal | undefined): string | undefined {
  if (!signal?.aborted) {
    return undefined;
  }

  const reason: unknown = signal.reason;

  if (isRec(reason)) {
    const kind = reason.kind;

    return kind === "disposed" || kind === "aborted" || kind === "cancelled" ? kind : undefined;
  }

  return undefined;
}

/** dsh's tool-result for a relayed call, searched from the newest message back; its image blocks
 *  come back as `refs` for the caller to load into `images`, absent when there are none. */
export function toolResultFor(
  messages: Array<LooseMessage> | undefined,
  id: string,
): RelayResult | undefined {
  const list = messages ?? [];

  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];

    if (!m) {
      continue;
    }

    // The result is a message of its own, `role: "tool"`, with the call id on it and the text in
    // its blocks. Its images are named here and loaded by the caller, which holds the store.
    if (m.role === "tool" && m.toolCallId === id) {
      const result: RelayResult = { text: textOf(m.content), isError: m.isError === true };

      const refs = isBlocks(m.content)
        ? m.content.flatMap((b) =>
            b.type === "image" && isImageRef(b.attachment) ? [b.attachment] : [],
          )
        : [];

      if (refs.length > 0) {
        result.refs = refs;
      }

      return result;
    }
  }

  return undefined;
}

/**
 * Loads each relayed result's image `refs` into `images` as base64 and drops `refs`. It reads
 * straight from dsh's store, without the 2000 px rule a stdin image gets: that rule exists because
 * a stdin image is not scaled, while the CLI scales and re-encodes an MCP image itself (2.1.325
 * showed a 2560x1440 PNG at 2000x1125, and sent a 4 MB PNG as a 0.5 MB JPEG). An image the store
 * cannot read is skipped and reported through `warn`, so the text still goes back, with a line that
 * says how many are missing; without a store that is every one.
 */
export async function loadRelayImages(
  results: Array<RelayResult>,
  store: PluginContext["attachments"] | undefined,
  signal: AbortSignal | undefined,
  warn: (msg: string) => void,
): Promise<void> {
  for (const result of results) {
    if (!result.refs) {
      continue;
    }

    const images: Array<{ mediaType: string; data: string }> = [];

    for (const ref of result.refs) {
      try {
        const stored = await store?.readImage(ref, signal);

        if (stored) {
          images.push({
            mediaType: ref.mediaType,
            data: Buffer.from(stored.data).toString("base64"),
          });
        }
      } catch (error: unknown) {
        warn(`relayed image ${ref.attachmentId} not loaded: ${errorText(error)}`);
      }
    }

    const lost = result.refs.length - images.length;

    if (lost > 0) {
      result.text += `\n[${lost} image${lost === 1 ? "" : "s"} of this result could not be loaded and ${lost === 1 ? "is" : "are"} not shown.]`;
    }

    result.images = images;
    delete result.refs;
  }
}

/** Messages dsh delivered after the last assistant step, or after the checkpoint of a compaction
 *  that left no reply behind it. */
export function afterLastAssistant(messages: Array<LooseMessage> | undefined): Array<LooseMessage> {
  const list = messages ?? [];
  let last = -1;

  for (let i = 0; i < list.length; i++) {
    if (endsHistory(list[i])) {
      last = i;
    }
  }

  return list.slice(last + 1);
}

/** The Agent inside what dsh's session controller answered for a cold resume: `{ agent }`, or
 *  `{ error }` when the session cannot be resumed. Read as the Agent, the wrapper has no
 *  `followup`, and every wake of an unloaded session fails on it. The controller's error is thrown
 *  so the caller reports it like any other failed resume. */
export function resolvedAgent(found: ResolvedAgent): Agent {
  if ("error" in found) {
    throw found.error instanceof Error ? found.error : new Error(String(found.error));
  }

  return found.agent;
}

/** Notice this plugin drops into a session's inbox to open a turn after Claude replied on its own.
 *  It is read later by models going through the session's history, so it says who wrote it, that
 *  nobody sent a message, and where the reply is; with the old bare line ("Claude Code finished a
 *  background task and replied.") they took it for an empty message from another session. */
export const WAKE_TEXT =
  "[Oh My Claude] Claude Code replied on its own while this session was idle. Nobody sent a message: this notice only opens the turn, and Claude's reply follows it.";

/** The longest task name `finishedTasksText` writes; a summary can run to a paragraph. */
const TASK_NAME_LIMIT = 120;

/** The block beside `WAKE_TEXT` that names the background tasks Claude was answering, each by the
 *  description it started with (else the CLI's summary, else its id) and its status word. */
export function finishedTasksText(tasks: ReadonlyArray<{ name: string; status: string }>): string {
  const named = tasks
    .map(({ name, status }) => {
      const short = name.length > TASK_NAME_LIMIT ? `${name.slice(0, TASK_NAME_LIMIT)}…` : name;

      return `"${short.replaceAll(/\s+/g, " ")}" (${status})`;
    })
    .join(", ");

  return tasks.length === 1
    ? `[Oh My Claude] The background task that finished: ${named}.`
    : `[Oh My Claude] The background tasks that finished: ${named}.`;
}

/** A mirror turn whose followup never opened a turn (the agent went away) is put back after this. */
export const MIRROR_TURN_TIMEOUT_MS = 120_000;

/** How long the transcript must stay still before the watcher reads it: the CLI writes a reply as
 *  several rows, and a turn mirrored between two of them would show half of it. */
export const TRANSCRIPT_SETTLE_MS = 250;

/** How often loaded sessions are checked for a transcript not yet under watch. */
export const WATCH_SWEEP_MS = 30_000;

/** How far back a first watch looks for a terminal prompt still being answered. */
export const WATCH_LOOKBACK_BYTES = 4 * 1024 * 1024;

/** How far back a watch starts when no baseline was ever saved for this transcript. Starting at the
 *  end of the file instead, which is what it did, meant every exchange already in it was skipped for
 *  good: turning the mirror on, or a transcript whose path changed under a new Claude id, left the
 *  tab holding only whatever landed next. Bounded rather than the whole file so enabling it on a long
 *  session does not replay a day of terminal work into the tab. */
export const FIRST_WATCH_BYTES = 256 * 1024;

/** How long a terminal turn must run before it streams live rather than landing whole at its end:
 *  below this, the turn completes fast enough that one push reads cleaner than a live fill. */
export const STREAM_THRESHOLD_MS = 1000;

/** The render loop re-reads the exchange at least this often even without a scan waking it, so a
 *  write the watcher's debounce has not delivered yet still reaches the open turn promptly. This is
 *  the interval for a transcript on this PC, where a read is a file handle and a parse of a few
 *  milliseconds: measured 2026-09-11, folding a 1 MB tail costs 5.4ms, and 64 KB costs 0.7ms, so
 *  reading often is far cheaper than the delay it saves. */
const STREAM_IDLE_MS = 500;

/** The same interval for a box reached over ssh, which pays a process per read and has no inotify to
 *  wake the render in between, so it trades a slower fill for a fraction of the round trips. */
const STREAM_IDLE_REMOTE_MS = 1500;

/** How long the stream waits idle before settling: longer for a remote box, where a blank costs a round trip, than for a local one. */
export const idleFor = (box: FsBox): number =>
  box.sshHost ? STREAM_IDLE_REMOTE_MS : STREAM_IDLE_MS;

/** A terminal turn that never ends (an abandoned or crashed `claude`) would hold its dsh turn open
 *  forever; after this the render settles what it has and closes. */
export const STREAM_MAX_MS = 10 * 60_000;

/** Sent as a real prompt after dsh restarts mid-turn: the process is gone, Claude must carry on. */
/** Sent when a restarted dsh reattaches to a Claude process that kept running meanwhile. */
export const RECONNECT_TEXT =
  "[Oh My Claude] dsh restarted and reattached to your still-running Claude Code process; what you did meanwhile is shown above. Continue where you are.";

/** Sent when a usage limit that ended a turn has reset, so Claude picks the task back up. */
export const LIMIT_TEXT =
  "[Oh My Claude] your usage limit has reset. Continue the task where the limit stopped you.";

/** Sent some minutes after a throttled or overloaded API ended a turn. */
export const THROTTLE_TEXT =
  "[Oh My Claude] the API was limiting requests for a while, not your usage limit, and that ended your last turn. Continue the task where it stopped.";

/** Whether a notice lets a session go on that the API had refused. */
export const isLimitNotice = (text: string): boolean =>
  text === LIMIT_TEXT || text === THROTTLE_TEXT;

/** Sent after a hot reload of this plugin cut short the step that was streaming: Claude's process may
 *  have kept going (its output is drained into the same turn) or may be gone. */
export const RELOAD_TEXT =
  "[Oh My Claude] the plugin reloaded while this turn was in progress and the step that was streaming ended early. If your Claude Code process kept running, what it did meanwhile is shown above. Pick up where the transcript stops and finish the task.";

export const RESTART_TEXT =
  "[Oh My Claude] dsh restarted while this turn was in progress and the Claude Code process was replaced. Pick up where the transcript stops and finish the task. If this session has an active goal, dsh disarmed it on resume: call get_goal, then update_goal with action resume, so the goal rounds keep driving the work without anyone typing.";

/** Added to a parent's restart notice when some of its subagents were continued through it, so the
 *  parent waits for their reports instead of sending them the work a second time. */
export function childrenContinuedText(childIds: ReadonlyArray<string>): string {
  return `[Oh My Claude] dsh also continued ${childIds.length === 1 ? "this subagent" : "these subagents"} of yours where ${childIds.length === 1 ? "it" : "they"} stopped: ${childIds.join(", ")}. Their results come back to you as messages when they finish; do not send them the task again.`;
}

/** Whether a notice asks a session to go on with work something cut: its lead is told, so that it does
 *  not start the same work again. */
export const isContinuation = (text: string): boolean =>
  text === RESTART_TEXT || text === RECONNECT_TEXT || text === RELOAD_TEXT || isLimitNotice(text);

/** How long a subagent woken through its parent ignores further wakes: long enough for the turn
 *  the message opened to start and mark the process busy. */
export const WAKE_THROUGH_PARENT_HOLD_MS = 10_000;

/** How long after boot to nudge interrupted sessions; dsh needs its sessions and agents loaded. */
export const RESUME_DELAY_MS = 10_000;

/** Slack after a usage limit's reset instant before the continue notice goes out. */
export const LIMIT_GRACE_MS = 5000;

/** The source kind dsh gives a message one agent sent another (`subagents.sendMessage`); its content
 *  is a `Agent <id> sent a message: ` block followed by the sender's own blocks. */
const AGENT_MESSAGE_KIND = "agent-message";

/** A message that is our own wake notice, so wakeOnlyTurn can treat it apart from a real user
 * prompt: a plugin user message with a block that is exactly WAKE_TEXT, or, in a subagent's
 * session, the same notice relayed through its parent (`wakeThroughParent`). The block beside it
 * that names the finished tasks leaves it a wake. */
const isWake = (m: LooseMessage) => {
  if (m.role !== "user" || !isBlocks(m.content)) {
    return false;
  }

  if (!isOwnSource(m.source) && m.source?.kind !== AGENT_MESSAGE_KIND) {
    return false;
  }

  return m.content.some((block) => block.type === "text" && block.text === WAKE_TEXT);
};

/** What a turn knows about the messages it would send: the ones already written to Claude's stdin
 *  live (by `steerKey`), and the context blocks and native copies that are withheld. */
export interface PendingFilter {
  sent?: ReadonlySet<string>;
  drops?: ReadonlySet<ContextSource>;
  copies?: NativeCopies;
}

/** A message this turn would still have to hand Claude, from any producer: a person's prompt, an
 *  Agent Team notice, a job or subagent notice, one of our own notices other than the wake (a
 *  reconnect notice is a prompt). Not our wake itself, a tool result, context (the blocks the
 *  Settings switches withhold, and any `form: "snapshot"` dsh injects before a step, such as the
 *  time line `dsh-time-context` adds after ten idle minutes: those ride along with the next real
 *  prompt), a message already written to stdin live, or one left with neither text nor an image
 *  once withheld parts are cut. */
const pendingInput = (m: LooseMessage, f: PendingFilter): boolean =>
  m.role === "user" &&
  !isWake(m) &&
  m.source?.kind !== "tool" &&
  m.source?.form !== "snapshot" &&
  contextSourceOf(m) === undefined &&
  !f.sent?.has(steerKey(m) ?? "") &&
  (promptTextOf(m, f.drops, f.copies) !== "" || attachmentsOf(m.content).length > 0);

/** Whether anything dsh delivered after the last assistant step still has to reach Claude. The
 *  turns that answer on their own (a wake's drain, an aside) go on to a normal turn when it does.
 *  A terminal mirror does not use this: only a person's prompt may start a turn there. Counting only `user`-kind messages dropped an Agent Team notice (#311). */
export function hasPendingInput(
  messages: Array<LooseMessage> | undefined,
  filter: PendingFilter = {},
): boolean {
  return afterLastAssistant(messages).some((m) => pendingInput(m, filter));
}

/** Whether a person typed something beside a terminal mirror turn, which then goes on to a real
 *  Claude turn. Only a `user`-kind message counts, never an automated notice (a job line, a
 *  subagent report, a Team notice): the session belongs to a terminal, and a real turn there runs
 *  the model against someone else's conversation, which is why `wake()` leaves such sessions alone
 *  (the 2026-09-11 incident it records). The wake and the aside count every producer instead. */
export const typedAfterMirror = (messages: Array<LooseMessage> | undefined): boolean =>
  afterLastAssistant(messages).some((m) => m.source?.kind === "user");

/** A turn opened by our own wake notice with nothing else to send: only drain what Claude already
 *  wrote. Anything else waiting in the same batch, whoever produced it, makes it a normal turn. */
export function wakeOnlyTurn(
  messages: Array<LooseMessage> | undefined,
  filter: PendingFilter = {},
): boolean {
  return afterLastAssistant(messages).some(isWake) && !hasPendingInput(messages, filter);
}

/** Drop messages Claude already received live on stdin (matched by `steerKey`). */
export function dropSent<T extends LooseMessage>(
  messages: Array<T> | undefined,
  sent: ReadonlySet<string> | undefined,
): Array<T> {
  if (!sent || sent.size === 0) {
    return messages ?? [];
  }

  return (messages ?? []).filter((m) => {
    const key = steerKey(m);

    return !(key && sent.has(key));
  });
}

/** The messages dsh delivered at this step boundary besides the tool result, in order, each with
 *  whether a person typed it (`source.kind` "user") rather than dsh producing it. A message already
 *  written live to stdin is skipped, so Claude reads it once. */
function stepContextParts(
  messages: Array<LooseMessage> | undefined,
  drops: ReadonlySet<ContextSource>,
  sent: ReadonlySet<string>,
  copies: NativeCopies,
): Array<{ text: string; typed: boolean }> {
  const parts: Array<{ text: string; typed: boolean }> = [];

  for (const m of afterLastAssistant(messages)) {
    if (m.role !== "user") {
      continue;
    }

    if (m.source?.kind === "tool") {
      continue;
    }

    if (sent.has(steerKey(m) ?? "")) {
      continue;
    }

    const text = promptTextOf(m, drops, copies);

    if (text) {
      parts.push({ text, typed: m.source?.kind === "user" });
    }
  }

  return parts;
}

/** What dsh delivered at this step boundary besides the tool result: steers the user sent while
 *  the tool ran, subagent notices, other injections. Claude only sees the tool result, so they
 *  ride along with it. Empty when there is nothing. A message already written live to stdin is
 *  skipped, so Claude reads it once. */
export function stepContextFor(
  messages: Array<LooseMessage> | undefined,
  drops: ReadonlySet<ContextSource> = new Set(),
  sent: ReadonlySet<string> = new Set(),
  copies: NativeCopies = CLI_COPIES,
): string {
  const parts = stepContextParts(messages, drops, sent, copies).map((p) => p.text);

  return parts.length === 0
    ? ""
    : `\n\n<user_messages_during_tool_call>\n${parts.join("\n\n")}\n</user_messages_during_tool_call>`;
}

/** The person's own messages among what `stepContextFor` appends, for the result's `_meta`
 *  (`typed-steers.ts`): the transcript keeps them there, and a rebuilt session shows them. */
export function typedStepContext(
  messages: Array<LooseMessage> | undefined,
  drops: ReadonlySet<ContextSource> = new Set(),
  sent: ReadonlySet<string> = new Set(),
  copies: NativeCopies = CLI_COPIES,
): Array<string> {
  return stepContextParts(messages, drops, sent, copies).flatMap((p) => (p.typed ? [p.text] : []));
}

/** One stdin line for messages dsh delivered at a step boundary: `message` is what goes out, and
 *  `keys` the steerKeys it delivers, its own first. */
export interface SteerLine {
  message: LooseMessage;
  keys: Array<string>;
}

/** Whether `m` is a notice a pre-step listener wrote about one message (dsh-message-context's
 *  sender line, a recall plugin's cues): such a notice names that message in `source.messageId`.
 *  Takes any value, since a logged session event's message arrives unchecked. */
export const isMessageNotice = (m: unknown): m is LooseMessage =>
  isRec(m) &&
  isRec(m.source) &&
  m.source.form === "notice" &&
  stringOf(m.source.messageId) !== undefined;

/** Whether `m` is a notice a pre-step listener wrote about the message `id`. */
const noticeAbout = (m: LooseMessage, id: string): boolean =>
  m.source?.form === "notice" && m.source.messageId === id && m.id !== id;

/** Whether `m` carries what a sender-line plugin such as dsh-message-context describes:
 *  `principal`, set only when the caller is not the box's owner, or `envelope`, a channel's
 *  stamp. dsh itself sets neither on what the owner types. */
export const hasSender = (m: LooseMessage): boolean =>
  m.source?.principal !== undefined || m.source?.envelope !== undefined;

/** Whether `m` is what the box's owner typed: a `user` message with an id and no sender
 *  (`hasSender`). A recall plugin writes about these, a sender-line plugin does not, so a notice
 *  that names one shows every message will get notices. Takes any value, since a logged session
 *  event's message arrives unchecked. */
export const isPlainTyped = (m: unknown): m is LooseMessage =>
  isRec(m) &&
  isRec(m.source) &&
  m.source.kind === "user" &&
  stringOf(m.id) !== undefined &&
  m.source.principal === undefined &&
  m.source.envelope === undefined;

/**
 * Whether a message dsh splices mid-step waits in dsh's inbox for the park at the next tool result
 * instead of going to Claude's stdin at once, so the notices dsh's pre-step listeners write about it
 * go out on its line (`steerLines`) and not a model call later as a message of their own. A message
 * with a sender always waits: a sender line that comes late reads as the header of whatever message
 * comes next (2026-12-02, scratch dsh: Claude took a late Telegram sender line for the owner's next
 * steer and would not act on it). Every message waits once `noticesSeen`. Waiting costs that model
 * call, so the owner's own steers keep the immediate write until a plugin is seen writing about them.
 */
export const waitsForNotices = (m: LooseMessage, noticesSeen: boolean): boolean =>
  noticesSeen || hasSender(m);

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
export function steerLines(
  messages: Array<LooseMessage> | undefined,
  sent: ReadonlySet<string>,
  drops: ReadonlySet<ContextSource> = new Set(),
  copies: NativeCopies = CLI_COPIES,
): Array<SteerLine> {
  const fresh = afterLastAssistant(messages).flatMap((m) => {
    const key = steerKey(m);

    return key !== undefined && !sent.has(key) ? [{ m, key }] : [];
  });

  // Only a message that gets a line of its own takes notices in. A notice joins another line and
  // has none, so a notice about a notice keeps its own line instead of being skipped and lost.
  const ids = fresh.flatMap(({ m }) =>
    m.id && !(m.source?.form === "notice" && m.source.messageId !== undefined) ? [m.id] : [],
  );

  return fresh.flatMap(({ m, key }, at): Array<SteerLine> => {
    if (ids.some((id) => noticeAbout(m, id))) {
      return []; // goes in the line of the message it is about
    }

    const id = m.id;

    const about =
      id === undefined
        ? []
        : fresh.flatMap((n, i) => (noticeAbout(n.m, id) ? [{ ...n, before: i < at }] : []));

    if (about.length === 0) {
      return [{ message: m, keys: [key] }];
    }

    /** The text of the notices on one side of the message (`before` it or after it), in log
     *  order; a notice cut by `drops` adds no block. */
    const notes = (before: boolean) =>
      about.flatMap((n) => {
        const text = n.before === before ? promptTextOf(n.m, drops, copies) : "";

        return text ? [{ type: "text" as const, text }] : [];
      });

    const own = isBlocks(m.content)
      ? m.content
      : [{ type: "text" as const, text: m.content ?? "" }];

    return [
      {
        message: { ...m, content: [...notes(true), ...own, ...notes(false)] },
        keys: [key, ...about.map((n) => n.key)],
      },
    ];
  });
}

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
export function sideQuestionsIn(messages: Array<LooseMessage> | undefined): Array<SideQuestion> {
  const found: Array<SideQuestion> = [];

  for (const m of afterLastAssistant(messages)) {
    if (m.role !== "user" || m.source?.kind !== "user") {
      continue;
    }

    const question = /^\/btw[ \t]+([\s\S]+)$/.exec(textOf(m.content).trim())?.[1]?.trim();

    if (question) {
      found.push({ message: m, question });
    }
  }

  return found;
}

/** How long to wait for the rest of a parallel dsh tool-call batch after the first one arrives. */
export const RELAY_BATCH_MS = 1500;

/** How long a step handing dsh a relay waits for Claude's own tool results still in flight.
 *  Its Read, Grep and short Bash land in milliseconds; a longer Bash gets a placeholder row. */
export const NATIVE_RESULT_WAIT_MS = 10_000;

/** How often a step holding a relay for an open dialog looks whether the dialog was answered. */
export const DIALOG_POLL_MS = 250;

/** After asking the CLI to interrupt, how long before falling back to killing the process. */
export const INTERRUPT_GRACE_MS = 5000;

/** How long after a stopped prompt was given up a `result` may still come, when Claude had printed
 *  nothing. An idle CLI sends none; a turn of its own ended within 100 ms in every probe. */
export const NO_RESULT_MS = 500;

/**
 * Whether Claude's own tool calls may be appended as raw `tool/call`/`tool/result` rows. Only a
 * format-0 session (dsh before 0.1.5) takes them: from 0.1.5 the session format is versioned and
 * its migration refuses any `tool/call` no `assistant/message` advertised, so such rows would make
 * the whole log unloadable on the next upgrade. Inline rendering has no such row.
 */
export function nativeToolRows(
  config: { toolActivity: boolean; toolsInline: boolean },
  formatVersion: number,
  rawRowsLoad = false,
) {
  const wanted = config.toolActivity && !config.toolsInline;
  // A format-0 log predates the rule; a later one takes rows only when the probe says its dsh does.
  const fits = formatVersion === 0 || rawRowsLoad;

  return { rows: wanted && fits, refused: wanted && !fits };
}

/** How many of the kept history's newest Claude Code tool calls a fork offers as cut anchors. */
const FORK_ANCHORS = 20;

/** The text of each user message, from every source: what a fork matches the transcript's prompt
 *  rows against (a dsh notice the CLI took as a prompt has a row too). */
const userTexts = (messages: Array<LooseMessage>): Array<string> =>
  messages.flatMap((m) => (m.role === "user" ? [textOf(m.content)] : []));

/** Whether a message went to Claude as input and not as a tool's answer. */
const isPrompt = (m: LooseMessage): boolean => m.role === "user" && m.source?.kind !== "tool";

/** A message's words alone, so the same text compares equal however it is spaced. */
const words = (m: LooseMessage): string => textOf(m.content).split(/\s+/).filter(Boolean).join(" ");

/** The text of the last prompt in `messages`, when it can be told that its transcript row is the
 *  one with that text. Undefined for one that may have no row of its own (sent mid-turn, right after
 *  a tool's answer) while another row says the same, for a text said more than once (`since`
 *  is what came after them), and for dsh's
 *  context sent alone. Context sent with a prompt goes at the end of its row and is passed over. */
function newestPrompt(
  messages: Array<LooseMessage>,
  since: Array<LooseMessage>,
): string | undefined {
  const end = messages.findLastIndex(isPrompt);
  const before = messages.slice(0, end + 1).findLastIndex((m) => !isPrompt(m));

  const prompt = messages
    .slice(before + 1, end + 1)
    .findLast((m) => m.source?.form !== "snapshot" && contextSourceOf(m) === undefined);

  if (!prompt || messages[before]?.source?.kind === "tool" || messages[before]?.role === "tool") {
    return undefined;
  }

  const said = [...messages, ...since].filter((m) => isPrompt(m) && words(m) === words(prompt));

  return said.length === 1 ? textOf(prompt.content) : undefined;
}

/** Where a fork's Claude copy is cut, from the fork's history (`forkTranscriptTo`): the kept
 *  part is everything up to the last assistant message. `anchors` are its newest Claude Code tool
 *  calls (`toolu_` ids; dsh's own tools are logged under dsh's ids, which the transcript never
 *  holds), each with the texts of the user messages that follow it there; `newest`, its
 *  last prompt, places the cut for a history with none, and `keep`, every prompt kept, is the last
 *  resort. `task` is what the fork is asked now, which finds the call that made a subagent. */
export function forkPoint(messages: Array<LooseMessage> | undefined, midTurn = false): ForkPoint {
  const list = messages ?? [];
  const kept = list.slice(0, list.length - afterLastAssistant(list).length);
  const anchors: Array<{ toolUseId: string; after: Array<string> }> = [];

  for (let i = kept.length - 1; i >= 0 && anchors.length < FORK_ANCHORS; i--) {
    const m = kept[i];
    const content = m?.role === "assistant" && isBlocks(m.content) ? m.content : [];

    for (const b of content.toReversed()) {
      const id = b.type === "tool-call" ? stringOf(b.id) : undefined;

      if (id?.startsWith("toolu_") && anchors.length < FORK_ANCHORS) {
        anchors.push({ toolUseId: id, after: userTexts(kept.slice(i + 1)) });
      }
    }
  }

  const task = userTexts(list.slice(kept.length)).join("\n");

  // Claude Code's own calls have a `toolu_` id here, dsh's have dsh's.
  const gave = (m: LooseMessage) =>
    (m.role === "assistant" && isBlocks(m.content) ? m.content : []).filter(
      (b) =>
        b.type === "tool-call" &&
        !b.id.startsWith("toolu_") &&
        gaveTask(b.name, promptArgument(b.arguments), task),
    );

  return {
    keep: userPromptCount(kept),
    anchors,
    newest: newestPrompt(kept, midTurn ? list.slice(kept.length) : []),
    midTurn,
    task: { text: task, inherited: kept.slice(kept.findLastIndex(isPrompt)).flatMap(gave).length },
  };
}

/** Count the human prompts dsh has in a transcript (context injections and tool results excluded). */
export function userPromptCount(messages: Array<LooseMessage> | undefined): number {
  return (messages ?? []).filter((m) => m.role === "user" && m.source?.kind === "user").length;
}

/** The stream chunks that make one relayed dsh tool call a native tool-call block. */
export function* relayBlocks(tr: Translator, call: RelayEvent): IterableIterator<StreamChunk> {
  const index = tr.index++;
  const args = JSON.stringify(call.args ?? {});
  // SAFETY: ToolCallId is a branded string, cast from plain string
  yield { type: "block-start", index, blockType: "tool-call" as ContentBlockType };
  yield {
    type: "tool-call-delta",
    index,
    // Relay ids are minted by this plugin (randomUUID).
    id: asToolCallId(call.id),
    name: call.name,
    argumentsDelta: args,
  };
  yield {
    type: "block-end",
    index,
    block: {
      type: "tool-call",
      // Same minted id as the delta above.
      id: asToolCallId(call.id),
      name: call.name,
      arguments: args,
    },
  };
}

// ---------------------------------------------------------------------------
// Adapter

/** A process spec as a string, so two specs compare by content when deciding to reuse a process. */
export const specKey = (spec: ClaudeProcessSpec) => JSON.stringify(spec);

/**
 * A short digest of the tools the bridge lists: each name with its parameter schema and whether
 * dsh defers it, in name order. Descriptions are left out on purpose: a tool may word its
 * description from live state, and a description that changed every turn would restart Claude
 * every turn, while a name or a schema changes only when the tool itself does.
 */
export function toolSetDigest(tools: ReadonlyArray<ToolSchema>): string {
  const rows = tools
    .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((t) => [t.name, t.deferLoading === true, t.parameters]);

  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
}

/** Whether a todo list still has work on it. A list of nothing but completed items is finished,
 *  and a finished list is not worth painting over a fresh message. */
export function hasPendingTodo(todos: Array<JsonValue>): boolean {
  return todos.some((todo) => {
    // The list is off dsh's event log, so an item of another shape counts as unfinished rather
    // than being read as done and dropped.
    if (!isRec(todo)) {
      return true;
    }

    return todo.status !== "completed";
  });
}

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
  relay?: { name: string; at: number };
  /** When the CLI's compaction started; unset once the boundary or a failure lands. */
  compactingAt?: number;
  /** When the spawn began waiting for free memory (memory-gate.ts); unset once it is admitted. */
  memoryWaitAt?: number;
  /** The CLI's spinner mode for this turn; absent until the first frame names one, which the reply
   *  reads as `requesting` (the CLI's own state between the request and the first block). */
  mode?: LiveMode;
  at: number;
}

/** Past this the model reads the tree faster than it reads a paste, and the whole context goes out as
 *  one stdin write with no backpressure guard: `write` (`src/process.ts:1312`) returns true either
 *  way, so a 200-file tree would ship megabytes on one line and bill a call that overruns the window. */
const DIFF_CONTEXT_CAP = 32_000;

/** A `get_workspace_diff` answer as the text a side question carries. Hunk headers and raw lines,
 *  nothing invented; a file with no hunks is named with why, so the reply does not guess. Whole files
 *  only, in the CLI's own order, up to the cap; the first file always goes even if it alone is over,
 *  because a context with no diff in it is worse than a long one. */
export const diffContext = (diff: WorkspaceDiff, path: string): string => {
  const files = path === "" ? diff.files : diff.files.filter((f) => f.path === path);
  const parts: Array<string> = [];
  let size = 0;

  for (const f of files) {
    const body =
      f.hunks.length === 0
        ? f.binary
          ? "binary file"
          : f.untracked
            ? "untracked file"
            : "no hunks"
        : f.hunks
            .map((h) => `@@ -${h.oldStart} +${h.newStart} @@\n${h.lines.join("\n")}`)
            .join("\n");

    const part = `--- ${pathLine(f.path)}\n${body}`;

    if (parts.length > 0 && size + part.length > DIFF_CONTEXT_CAP) {
      break;
    }

    parts.push(part);
    size += part.length + 2;
  }

  if (parts.length < files.length) {
    parts.push(`… diff truncated (${parts.length} of ${files.length} files)`);
  }

  return parts.join("\n\n");
};

/**
 * What Claude reads when dsh answers an approval without allowing it. "unavailable" and
 * "cancelled" used to reach it as the bare words `approval unavailable`, which say nothing: in one
 * reported session Claude retried seven times over half an hour, then told the user to reopen the
 * session elsewhere (#170). dsh answers "unavailable" when no approver is reachable or the one it
 * has failed, so nobody was asked; a retry loop cannot fix that, and the person can.
 */
export const OUTCOME_MESSAGE = {
  rejected: "The user denied this action in dsh.",
  unavailable:
    "dsh could not ask anyone to approve this action: no approver is reachable for this session, so nobody was asked and this is not a refusal. Do not retry it in a loop. Tell the user approvals are not reaching anyone; they can answer from the dsh web UI, fix the approver, or pick a permission mode that does not ask.",
  cancelled:
    "The approval request was cancelled before anyone answered (the turn was stopped or the request withdrawn). Nobody refused it.",
} satisfies Record<Exclude<ApprovalOutcome, "allowed-once">, string>;
