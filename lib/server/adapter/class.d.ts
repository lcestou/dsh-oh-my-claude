import type { Spawner, SubprocessHandle, CliModel, KeeperSpec } from "../process.js";
import type { AcceptReply } from "./accept-program.js";
import type { CliProblem } from "../cli-problem.js";
import type { PluginLoadError } from "../plugins.js";
import { LlmAdapter } from "@deepseek-ai/dsh-llm";
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from "@deepseek-ai/dsh-llm";
import type { ContextSource } from "../context-sources.js";
import type { PickerRow } from "../sessions.js";
import type { OmcEvent } from "../events.js";
import type { UsageReply } from "../usage.js";
import { LimitWaits } from "./limit-waits.js";
import type { LimitOutcome } from "./limit-waits.js";
import type { McpBridge } from "../mcp.js";
import { ClaudeProcess } from "../process.js";
import type { ClaudeEvent } from "../process.js";
import type { Agent, ImageAttachmentRef, JsonValue, PluginContext, SessionController, SubprocessRuntime } from "../dsh.js";
import type { ToolMode, ToolModeInfo } from "../rows-probe.js";
import type { SpawnModeInfo, SpawnSetting } from "./spawn-mode.js";
import type { FsBox } from "../remote-fs.js";
import type { HoldRecord, RunOnBox } from "../hold.js";
import type { HealHost } from "../session-heal.js";
import { Translator } from "../translator.js";
import type { UntrustedFolder } from "./trust.js";
import type { StoppedTasks } from "./stopped-tasks.js";
import type { FallbackRecord, SuggestionRow, LiveTask, LiveTaskPatch, HookRun } from "../translator.js";
import type { FinishReason, LlmFailure } from "@deepseek-ai/dsh-llm";
import type { ClaudeProcessSpec, RelayResult, TurnPrep } from "../process.js";
import type { Config } from "./config.js";
import type { CustomModel } from "./config.js";
import type { Route } from "./routing.js";
import type { Acquired, Continuation, ControlledProcess, ControlRequestEvent } from "./types.js";
import type { AsideEntry, AsidesReply, AwaitingRow, ControlReply, ContextUsageReply, Decision, HeldSteer, HoldReply, IdleReply, AcceptNeed, LoginNeed, LiveTurnReply, McpAuthReply, McpStatusReply, PermissionModeInfo, PermissionModeReply, PermissionModeState, PermissionReadoutReply, RewindReply, PromptOptions, SessionOptions, SkillDoctorReply, SteerCardState, SteerEditReply, WorkspaceDiffReply } from "./types.js";
import type { MirrorQueue, StreamState, TranscriptWatch } from "./transcript-watch.js";
import type { LoadedImage, LooseMessage, NativeCopies } from "./prompt.js";
import { CommandRows } from "./lane.js";
import type { MemoryGate } from "./memory-gate.js";
import type { IdleTarget, LiveTurn, ResultFrame, TurnRecord, TurnsReply, UltracodeState } from "./turn.js";
import type { SubagentLink } from "./wake-subagent.js";
import type { LoadSource } from "./load.js";
/** A dialog that waits for a person. */
type OpenInput = {
    kind: "approval" | "question" | "plan";
    id: string;
    since: number;
};
/** The LlmAdapter that drives the logged-in Claude Code CLI: it owns the live `claude` processes, bridges dsh's commands and routes into them, and mirrors their transcript back into dsh. */
export declare class ClaudeCodeAdapter extends LlmAdapter {
    /** The context `apply` mounted this instance with. Read it through `ctx`. */
    mountedCtx: PluginContext;
    /** The context to reach dsh through: the mounted one while its scope is active. After a hot
     *  reload disposed it, the context of the instance now mounted for this provider, since a step
     *  that was streaming from this instance keeps running (see reload.ts) and its native rows,
     *  dialogs, exit callbacks and event builders all go through here. Until a successor is mounted
     *  it is the dead one, whose services throw. */
    get ctx(): PluginContext;
    config: Schemastery.TypeT<typeof Config>;
    subprocess?: Pick<SubprocessRuntime, "spawn">;
    /** The tag on the keepers and holds this dsh starts and adopts (spawn-mode.ts `ownsKeeper`), read
     *  from dsh's profile context at construction so SSH-box mounts carry it too; undefined in tests
     *  and on a dsh without a profile context. */
    keeperOwner?: string;
    /** The config's `spawn` before `localConfig`, which turns a Windows `keeper` into `node`: the
     *  switch has to tell the pasted default from a real choice. */
    spawnSetting?: SpawnSetting;
    /** Sessions whose live keeper or hold belongs to the other dsh on this box, found at adoption;
     *  the boot nudge leaves them to that dsh. */
    foreignSessions: Set<string>;
    /** Set while the boot pass is still picking up the Claudes that outlived dsh. A turn or a restart
     *  notice before its end would start a second Claude on a session whose first one still works. */
    pickingUp?: Promise<void>;
    /** The transcript reads of `seedSchedules`, one after the other. */
    private scheduleReads;
    /** dsh's permission preset service, when mounted: the shield's current preset per session. */
    permissionPresets?: PluginContext["permissionPresets"];
    /** dsh's sandbox policy service, when mounted: the file policy it enforces per session. */
    sandboxPolicy?: PluginContext["sandboxPolicy"];
    /** Settles once `sandboxPolicy` is set, on the instance dsh hands it to; undefined elsewhere. */
    shieldReady?: Promise<void>;
    /** The abort signal of each session's running dsh turn, also while it waits on a dsh tool and no
     *  step of it is streaming here: aborted before the turn has ended means it was stopped. */
    turnSignals: Map<string, AbortSignal>;
    /** Messages (`steerKey`) by session that a Stop took back before Claude began them. They go out
     *  with the next prompt, also through a new process: the person may write again an hour later. */
    takenBack: Map<string, ReadonlySet<string>>;
    /** By session, the calls whose results its Claude never read, as it died while dsh ran them, and
     *  how it ended. They go to the next Claude with the next prompt, or it would run those commands
     *  again. Kept until then: dsh has no way to delete a session, and an archived one can come back. */
    readonly unheard: Map<string, {
        calls: ReadonlySet<string>;
        failure: LlmFailure;
    }>;
    /** Per session cut by a restart, the wait for the notice that continues it. */
    reattaching: Map<string, Promise<boolean>>;
    processes: Map<string, ClaudeProcess>;
    /** Per session, the timer that continues the task once its usage limit resets. */
    /** Sessions a usage limit stopped, waiting for its reset. */
    readonly limitWaits: LimitWaits;
    /** The usage last read for those waits, by box: they all fall due together. */
    limitUsage: Map<string, {
        at: number;
        reply: Promise<UsageReply>;
    }>;
    mcp?: McpBridge;
    /** On the instance that mounts the bridge: settles once `mcp` is set or the mount failed. */
    mcpMounting?: Promise<unknown>;
    warnedNoSeam: boolean;
    /** Folders whose auto-memory index was already reported unreadable, so it logs once each. */
    memoryWarned: Set<string>;
    /** Set once a session read has thrown, so the line lands one time and not per routed message. */
    warnedNoSessionRead: boolean;
    loggedVersion: boolean;
    /** Probe targets already written to resume.log, so the line lands once per binary, not per turn. */
    probeTraced: Set<string>;
    sessionController?: SessionController;
    /** Ids of the drain notices (`WAKE_TEXT`, `RECONNECT_TEXT`) still waiting in a session's inbox. Ids
     *  only: the agent is looked up when they are taken back, so an entry never keeps a session's
     *  agent alive after dsh unloads it. dsh gives every followup a turn of its own, so a notice whose output another
     *  turn already drew would open an empty turn later; `withdrawDrainNotices` takes them back.
     *  Shared by every adapter instance, like `wokeThroughParent`: after a hot reload the new
     *  instance runs the turn that should take back what the old one queued. */
    static readonly drainNotices: Map<string, Set<string>>;
    /** Subagent sessions this process continued through their parent, by parent id, so the parent's
     *  own restart notice can name them and the parent does not hand them the work again. Shared by
     *  every adapter instance like `wokeThroughParent`: a child on a box's model wakes under that
     *  box's instance while its parent's notice goes out from another. */
    static readonly continuedChildren: Map<string, Set<string>>;
    /** What a heal needs from dsh, handed over by the session routes; undefined until they load. */
    heal?: HealHost;
    /** Masks secret env values in tool results; undefined when `redactSecrets` is off. */
    readonly redact?: (s: string) => string;
    /** dsh sessions marked temporary with /temporary; on globalThis so a reload keeps them. */
    readonly temporary: Set<string>;
    /** Per-session turn accounting buffer (last 50 turns); keyed by dsh sessionId. Lives on
     *  globalThis so the route registered at boot reads what a hot-reloaded adapter fills. */
    readonly turnBuffer: Map<string, Array<TurnRecord>>;
    /** Settles once the stored turn records are in `turnBuffer`, or could not be read. */
    readonly turnsLoaded: Promise<void>;
    /** Set for good by a notice a pre-step listener wrote about a message with no sender
     *  (`plainMessages`): a producer writes about every message (recall cues), and from then on
     *  every mid-step message waits for its notices (`waitsForNotices`). The words a turn opens with
     *  usually set it, since dsh logs their notices with the step, before any mid-step message comes.
     *  A sender-line plugin such as dsh-message-context never sets it, so the owner's own steers keep
     *  going at once. One flag for the whole box, not per session, since a plugin that writes notices
     *  is loaded for every session. In memory only: after a dsh restart the first such notice sets it
     *  again, so a producer removed since costs nothing. */
    private noticesSeen;
    /** Ids of recent messages with no sender: each mid-step one written to stdin without waiting,
     *  and each one dsh logs, a turn's opening words among them. What a notice must name to set
     *  `noticesSeen`. Emptied at 200, since a notice comes within a step of its message. */
    private readonly plainMessages;
    /** What the running turn has done so far, per session, for the status row: output tokens across
     *  the finished assistant messages, plus the thinking estimate for the block the model is in now.
     *  The estimate is cleared when the next usage frame lands, since that frame counts the same
     *  tokens for real. Set by the live translator, cleared when the turn ends; a session with no entry
     *  has no turn running. */
    readonly liveTurn: Map<string, LiveTurn>;
    /** Holds local spawns while the box is short of memory. Shared by every adapter in this dsh
     *  (each account is one), since they all spawn into the same memory. */
    memoryGate: MemoryGate;
    /** The OS dsh runs on; a test sets it. */
    platform: NodeJS.Platform;
    /** The model last written to workspace-models.json per cwd, so a turn on the same model writes
     *  nothing. Shared by every mount, as the file is: one that knew only its own writes took another
     *  mount's for its own. The same for the sizes below. */
    static readonly workspaceModelWritten: Map<string, string>;
    /** The sizes last written to context-sizes.json per cwd, as `key:value` pairs in a fixed order,
     *  so a workspace whose blocks did not change writes nothing. */
    static readonly contextSizesWritten: Map<string, string>;
    /** Per-session idle watchdog deadline in epoch ms; null once it ended the process, no entry when
     *  nothing is armed. */
    readonly idleDeadlineMap: Map<string, number | null>;
    /** Per-session kill and warning timers, keyed by session id. */
    readonly idleKillTimers: Map<string, NodeJS.Timeout>;
    readonly idleWarnTimers: Map<string, NodeJS.Timeout>;
    /** What each armed key watches, so a route can re-arm it. */
    readonly idleTargets: Map<string, {
        proc: IdleTarget;
        warn: boolean;
        timeoutMs: number;
    }>;
    /** Per-session permission mode overrides; loaded from disk at init, saved on change. */
    permissionModes: Map<string, string | null>;
    /** dsh access mode seen on each session's last turn, so the effective mode can be reported. */
    accessModes: Map<string, string | undefined>;
    /** Provider ids whose boot pass over the waiting messages has begun (`WAITING_SWEPT`). */
    waitingSwept: Set<string>;
    /** Sessions whose last runtime snapshot said dsh auto-denies every approval ask. */
    approvalsOff: Set<string>;
    /** Callers waiting for the CLI's `control_response` to a request this plugin sent, by request id. */
    controlWaiters: Map<string, (reply: ControlReply) => void>;
    /** The rules recent approval requests suggest, newest last, per session. */
    readonly permissionAsks: Map<string, string[]>;
    /** rpcIds of messages already routed to `askSideQuestion`, so a re-sent batch asks once. */
    readonly asked: Set<string>;
    /** `/btw` side questions and their answers, newest last, per session; kept in memory only. */
    readonly sideQuestions: Map<string, AsideEntry[]>;
    /** The options of each session's last turn, newest last, so `revive` can respawn a process the
     *  idle eviction killed with the spec the next turn would use. Survives eviction on purpose;
     *  lost on a dsh restart, where the keeper normally keeps the process alive anyway. */
    readonly lastTurnOptions: Map<string, SessionOptions>;
    /** Per registry key, the spawn `acquire` is making for it, settled once that process is
     *  registered and set up (or the spawn failed). A second caller for the session waits on it and
     *  then takes the registered process, instead of spawning another over it. */
    private readonly spawning;
    /** Steers taken back for an edit, per session, keyed by the hold's first message id. */
    readonly heldSteers: Map<string, Map<string, HeldSteer>>;
    /** Sessions whose last turn failed for want of a login, and the box that turn ran on. The composer
     *  card reads this beside the asides; a turn that succeeds, or a panel login on that box, clears it.
     *  Memory only: after a restart the next failed turn writes it again. */
    readonly loginNeeded: Map<string, LoginNeed>;
    /** Sessions whose last turn Claude Code refused over a moved or new program (`accept-program`):
     *  the card's button runs the command. A turn that succeeds clears it. Memory only. */
    readonly acceptNeeded: Map<string, AcceptNeed>;
    /** Saved opening prompts: one per session id, plus `default` for the one a session without its own
     *  is offered. Loaded from disk on construct and written through on every save. */
    readonly starters: Map<string, string>;
    /** The live thinking budget this plugin last set per session (null = session default, 0 = off);
     *  memory only, since a respawn resets it and the CLI has no flag to carry it. */
    readonly thinkingBudgets: Map<string, number | null>;
    /** Tool activity as the Settings switch set it; undefined = the config's `toolsInline`. Loaded from
     *  disk on construct, written through on every set, and read fresh at the start of each turn. */
    toolMode: ToolMode | undefined;
    cliModels: Array<CliModel>;
    claudeHome: string;
    /** `~/.claude` itself, which stays the box's login and settings even when transcripts move. */
    realClaudeHome: string;
    /** The `command` as configured, before this box's path resolution. */
    configuredCommand: string;
    providerId: string;
    displayName: string;
    settingsNs: string;
    stateDir: string;
    /** The box's hints as the last `prepare` read them: the keeper launch that follows a turn's
     *  prepare takes the subagent slice from here (`keeperSlice`). Empty, so no slice, before then. */
    boxHintsSeen: Record<string, boolean | number>;
    /** Attach the mounted context and config, then load every persisted store (permission modes, tool modes, terminal sync, turn records, asides, starters and limit waits) so a resumed adapter reads as it left off. */
    constructor(ctx: PluginContext, config: Schemastery.TypeT<typeof Config>);
    /** Put the stored turn records back, merged under any a live turn already wrote, then repair
     *  once per state directory the costs stored as a session's running total. Rejects when the
     *  records cannot be read; the constructor's catch keeps the empty buffer. */
    private restoreTurns;
    /** dsh's handle for this instance's route. `replace` re-reads `providerInfo`, which is how a
     *  name change reaches the picker without a restart. */
    registration?: {
        replace: (providers: Array<string>) => void;
    };
    private loggedOut;
    /** Logged out because the CLI itself is missing or cannot start: the picker and the model list
     *  then name that fix, where "log in" would send the person to a button that cannot work. */
    private cliProblem;
    /** "(not logged in)" after the provider name while the box's claude has no login: dsh copies the
     *  name at registration, so the route is registered again under the new one. Fed by the mount-time
     *  probe and by every login probe the panel runs, so the picker names a dead box at a glance. */
    /**
     * The binary to name for work on `host`: the command as configured when a turn runs on another
     * box, this box's resolved absolute path when it runs here.
     *
     * `localConfig` resolves a bare `claude` against this box's PATH so a dsh started with a short
     * one still finds it. That path means nothing on a far box, and sending it there failed the turn
     * outright: `claude exited 127: env: '/home/<you>/.local/bin/claude': No such file or
     * directory` on a remote workspace whose provider is the local mount (owner, 2026-09-22). An SSH
     * box mount was never affected, since `localConfig` leaves a box's command alone.
     */
    commandFor(host: string | undefined): string;
    /** "(not logged in)" after the provider name while the box's claude has no login: dsh copies the
     *  name at registration, so the route is registered again under the new one. Fed by the mount-time
     *  probe and by every login probe the panel runs, so the picker names a dead box at a glance.
     *  A `problem` (no `claude`, or one that cannot start) names that instead; it counts only while
     *  logged out, since a CLI that answered a login is there and runs. */
    setLoggedIn(loggedIn: boolean, problem?: CliProblem): void;
    /** The provider's display name, suffixed "(not logged in)" while the adapter is logged out, so a settings dropdown shows login state. */
    providerInfo(provider: string): {
        id: string;
        name: string;
    };
    /**
     * The environment the CLI of this mount runs with, as far as this process can know it: dsh's
     * own, then the `env` of the mount's settings.json, then the managed file's, each outranking
     * the one before as it does for the CLI (measured on 2.1.322: a base URL in settings.json wins
     * over an exported one). Empty for an ssh box, whose files and shell are not this one's: its
     * routing is asked on the box instead (`box-route.ts`).
     * Without `cwd` it is the mount's own answer, which is what the listing follows, since a
     * model menu is per mount. With `cwd` the workspace's project and local settings files are
     * merged in as well, which is what a turn there really runs with: a workspace file outranks
     * the user's, so a session can be pointed somewhere other than the box says (owner,
     * 2026-11-10: a proxy's address in the home folder's `settings.local.json` kept every
     * session opened there off the router that `settings.json` named).
     */
    private claudeEnv;
    /** The settings files' `env` for this mount, or for a session in `cwd`, with the scope that
     *  set each variable (`settingsEnvAt`). Nothing for an ssh box. */
    private settingsEnv;
    /**
     * Set when the key a turn sends comes from a settings file's `env`
     * (`ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY`) and not from the Claude login: what a
     * router writes beside its address. A 401 on such a turn says nothing about the login, so it
     * must not log the box out or tell anyone to log in. `host` is where the request goes;
     * `split` is a sentence for the case where the address and the key were set by two different
     * files, which is how a router's key ends up at somebody else's endpoint.
     */
    private settingsKey;
    /** The routing variables as the last listing or settings change saw them (`routeSignature`),
     *  so a write to settings.json that left them alone is not taken for a change. */
    private routeSeen;
    /** Where `routeSeen` is kept across restarts, beside the lineup it vouches for. */
    private routeSeenPath;
    /**
     * The first look at the routing variables this boot. The lineup on disk was answered under
     * whatever they were when it was written; a router switched while dsh was down leaves it
     * naming the wrong models until some session's process answers again, which without this is
     * the first turn. So the signature is kept on disk with the lineup, and a boot that finds
     * another one asks the CLI again before the picker is trusted. A box that has no kept
     * signature yet asks once, unless its lineup was answered this boot. Failures are swallowed:
     * the listing goes on with what it has.
     */
    private routeFirstSeen;
    /** Write the signature the lineup now on disk was answered under. */
    private keepRouteSeen;
    /**
     * Where this mount's traffic goes right now. Never waits on the endpoint: it answers from what
     * is kept and, when that is missing or old, asks behind the caller and lists again if the
     * answer moved (`routeChanged`). Also arms the watch on the settings files, here rather than
     * in the constructor because dsh builds adapters it never lists from.
     */
    route(): Promise<Route>;
    /**
     * The name of `model` when only a router can answer for it and this mount is talking to
     * Anthropic, else undefined. A session can sit on such a model after the router is switched
     * off (dsh refuses a new pick of an unlisted model, not a prompt on one already picked), and so
     * can a new session, which opens on the last model picked. Its turn fails with the API's
     * "issue with the selected model", and this is what lets the failure say why (`finishReason`).
     */
    private routerOnly;
    /**
     * The window a session on `model` under `settings` has to be started with, or undefined when the CLI's
     * own figure stands: every model of Claude's, and every row whose entry states no size. Set
     * for a router's alias (the size kept in Settings, or the default) and for an added model with
     * a stated size. A window someone chose themselves outranks it and leaves this undefined:
     * `autoCompactWindow` in a settings file, or either of the CLI's two variables already in the
     * environment or a settings `env`; the CLI lets the variable beat the settings key, so setting
     * it here would overrule that choice.
     */
    private sizedWindow;
    /** The window this mount's row for `model` states, when it is one the plugin sized (a
     *  router's alias, an added model with a size), else undefined. The allowlist and the "replace
     *  the built-in rows" switch are left out: a session on a model they hide still has its row. */
    private rowWindow;
    /** What a listing is filtered by: the state, and this mount's "also list Claude's own models"
     *  switch (`routedClaude:<provider>` in the hints store). */
    private routeFilter;
    /**
     * A settings file was written. When the routing variables really moved (a router switched on
     * or off, a provider changed), the CLI's lineup is asked for again before anything is told:
     * the rows it names are the router's only once the lineup says so, and the kept one is from
     * before the change. A write that left those variables alone ends here, which is most of them.
     */
    private settingsMoved;
    /** Tell dsh's pickers and the plugin's own views that this box's lists moved: the event dsh
     *  reloads `listModels` on, and the hints event the Settings rows built on these lists re-read
     *  on (the same one a saved custom model sends). */
    private routeChanged;
    /** settings.json's say over the picker, plus this mount's `customModels`. The file is read on
     *  every listing rather than cached: an edit to settings.json takes effect at once. */
    private pickerSettings;
    /** The models someone added for this mount in Settings; one small file read per listing, like
     *  the hide switches, so a row added in one browser is in every picker at its next listing. */
    savedCustomModels(): Promise<Array<CustomModel>>;
    /**
     * Replace the Settings list of added models for the mount `provider` names, then tell dsh the
     * picker changed. The answer is the list as stored, or `error` with the sentence to show (an id
     * the CLI could not take, a duplicate, no such mount), in which case nothing was written.
     */
    setCustomModels(provider: string, models: ReadonlyArray<CustomModel>): Promise<{
        models: Array<CustomModel>;
    } | {
        error: string;
    }>;
    /** A box without a login lists nothing: dsh's catalog drops a provider whose listing throws into
     *  its "could not load" row with a Retry, which is the honest picker for a box no turn can use.
     *  The row names the fix; Retry after the login brings the models back. */
    listModels(provider: string): Promise<import("@deepseek-ai/dsh-llm").LlmModelInfo[]>;
    /**
     * Every id this mount's picker leaves out: the plugin config's `hiddenModels`, then the Settings
     * switches for this mount, which live in the hints store (one file for every mount, keyed by
     * provider id, so each box has its own list and every browser sees the same one). One small
     * file read per listing.
     */
    hiddenModelIds(): Promise<Array<string>>;
    /**
     * The Settings card's Models block: one entry per mount, this box and every ssh box, each with
     * its provider id (the switches' key), its host (null for this box) and its `pickerModels`.
     * A mount whose catalog read fails is listed empty rather than failing the others.
     */
    pickerBoxes(): Promise<Array<{
        provider: string;
        host: string | null;
        name: string | null;
        models: Array<PickerRow>;
        custom: Array<CustomModel>;
        route: Route;
    }>>;
    /**
     * Tell dsh every mount's picker changed, the event dsh's own providers send when their lineup
     * moves (`llm/models-updated`): the composer's picker reloads `listModels` on it, so a model
     * switched off in Settings leaves the open menu at once instead of at the next tab reload. One
     * emit per mount, since each is its own provider route; a host without `emit` is left alone.
     */
    modelsUpdated(): void;
    /**
     * One mount's model list: every row the catalog and settings.json would offer, hidden or
     * not, so a hidden model can be switched back on. `locked` marks a row the plugin config hides,
     * which the switch cannot undo; `hidden` is that switch's answer either way. `off` marks a row
     * the picker leaves out because of where the box's traffic goes (`mergeCatalog`'s route
     * filter), whatever its switch says: a model only a router answers for while the box talks to
     * Anthropic, or one of Claude's own while a router has renamed the aliases. Default is left
     * out, since it is never hidden.
     */
    pickerModels(): Promise<Array<PickerRow>>;
    /** A turn that failed with `text`: when it is Claude Code's accept-program refusal, remember the
     *  program it named for the card. Anything else leaves the card as it is. */
    noteAcceptProgram(sessionId: string | undefined, text: string): void;
    /**
     * The card's button: run `claude accept-program` on the machine the session's turns run on, with
     * the path the CLI named (bare with `list`, or when it named none, to list what changed). A
     * program accepted clears the card and retires the session's process, so the next message starts
     * a fresh one, which is the restart the CLI asks for. Refused when no refusal is on record.
     */
    runAcceptProgram(sessionId: string, list: boolean): Promise<AcceptReply | undefined>;
    /** After a `result` frame: remember a login failure for the card, and name the box's providers
     *  logged out so the picker stops offering them; a turn that succeeded clears both. */
    noteTurnLogin(sessionId: string, result: ResultFrame): void;
    /** Which login this mount runs on, the key the login bookkeeping compares (logoutBox, liveCount,
     *  loginDone, the login card): an SSH box's host; "" for this box's default login, which a local
     *  mount on the default config dir shares; `dir:<config dir>` for a local mount with a dir of its
     *  own (an account), so logging This box out leaves that account running. No ssh host can start
     *  with `dir:`, since validateSshBoxes refuses a "/" in one. Gets wrong: a hand-written mount that
     *  spells the default dir differently (another CLAUDE_CONFIG_DIR) reads as a separate login. */
    get loginKey(): string;
    /** Log out on `host` (this box when empty) cuts the cord: every live Claude on that box is killed,
     *  so nothing keeps answering on a login that is gone. A process that loaded the login at start
     *  would otherwise carry it in memory until it exited. Each session resumes from its transcript on
     *  its next message, which then fails for want of a login and shows the card. */
    logoutBox(host: string): void;
    /** Live Claude processes on `host` (this box when empty), across every mount there. The row shows
     *  the count when the box reads logged out: those still answer on the login they loaded at start. */
    liveCount(host: string): number;
    /** Every live Claude process across every mount, as the load view's raw facts. The title is
     *  dsh's session title, else the name dsh shows for a child agent, else the CLI's own, else none. */
    loadSources(): Array<LoadSource>;
    /** Record that a session is a dsh child agent, and its name, while dsh still holds it; a top-level
     *  session records nothing. Called at spawn, before dsh can dispose the child. */
    rememberChild(sessionId: string): void;
    /** The name dsh gave a child agent (`ui-review` from a subagent call), the last part of its
     *  path in the tree; undefined for a root, an unnamed child (dsh answers its Session id), or a
     *  session with no live agent. dsh titles child sessions with neither the title service nor the
     *  CLI, so without this every subagent row read "Untitled session". */
    childAgentName(sessionId: string): string | undefined;
    /** Tell every open tab the process list changed: a spawn, an exit, a kill, a turn starting or
     *  ending. Box-wide (`session: null`) and empty: the Claude processes section re-reads the route,
     *  which also reads memory, so the event stays cheap. Coalesced to one per 300 ms, since a swarm
     *  starts many turns at once. */
    publishProcesses(): void;
    /** Tell the session's tabs its Claude context was just compacted, so the context nudge drops the
     *  figure it read before. dsh's own compaction runs inside a turn (its check before the step),
     *  when the card cannot read the CLI again, so without this the old figure stayed up until the
     *  turn ended. */
    publishCompacted(sessionId: string): void;
    /** End one session's process the way the reaper does (kill, drop, forget). Anything not idle is
     *  refused with "busy" unless `force`, which the panel sends only after a person confirmed. The
     *  session resumes from its transcript on its next message. */
    endProcess(sessionId: string, force: boolean): "ended" | "busy" | "missing";
    /**
     * End the session's processes on every other mount: its turn runs on this one now (the person
     * moved it to another account or box). The old process was left until its idle timeout, kept
     * the permission mode it was launched in, and answered the shield's route for the session, so a
     * Bypass pick reached neither dsh nor the process that ran the next turn (#409). One mid-turn,
     * claimed or parked is left alone: it has a turn or a relay to finish, and the reaper ends it
     * later. So is one still doing work no turn shows (`workingFor`: a running background task, a
     * session cron or a scheduled wake, which live only in that process, #404). That trades a short
     * overlap, two processes on one conversation, for not killing someone's job: the kept process
     * stays until its work ends, and then the idle reaper or the session's next move ends it. The
     * permission routes answer from this mount (`modeOwnerFor`) and the shield reads dsh's live
     * preset, so a kept process cannot take a Bypass pick away; the Tasks routes follow the kept
     * process through `ownerFor`.
     */
    private endOnOtherMounts;
    /** End every idle process across mounts, never one mid-turn, parked or running a task; returns
     *  how many went. */
    endIdleProcesses(): number;
    /** A panel login on `host` (this box when empty) succeeded: its providers list models again and
     *  the cards for sessions on that box read done. */
    loginDone(host: string): void;
    /** Every mounted instance, this one included: at boot or in a test it may not be in the shared
     *  registry yet. */
    private static mounts;
    /** No picker filter here: the allowlist curates what the picker offers, and the CLI keeps a
     *  session's own model when the allowlist excludes it rather than failing to resolve it.
     *
     *  The missing `context` is deliberate; see `prepareCall` below for why.
     */
    /**
     * Full metadata, capacity included, the same answer `prepareCall` gives. dsh reads a model's
     * window through both methods: `prepareCall` feeds the context ring, `resolveModel` feeds
     * `llm.resolveModelInfo()`, which `dsh-compaction-basic` multiplies by its threshold ratio.
     *
     * From 2026-09-14 to 2026-10-28 this method withheld the capacity on purpose, which switched
     * dsh's automatic compaction off for these routes: dsh measures its own session surface, which
     * keeps growing because `resume` sends the CLI only the tail, while Claude Code compacts its own
     * context out of dsh's sight, so dsh compacted on top of it off a number that did not describe
     * the CLI's context (22 times in one day, ~100 s of Opus each). dsh's pre-step hook tolerated the
     * silence: it warned once and carried on.
     *
     * dsh 0.2.2-alpha.2 added a second reader that does not: its `agent/request` hook prices a model
     * switch against the target's capacity and fails the whole request when there is none, so every
     * switch between two Claude models answered "Cannot switch to claude-code/…: no context capacity"
     * and the typed message was lost. Reporting the window is what dsh's contract asks for, so it is
     * reported. dsh's compaction then ran again on these routes: dsh prices the prompt the CLI last
     * reported, which compacting its own copy never lowers, so past 80% of a 1M window it ran before
     * every step (33 one-shot summaries in one teammate's turns, 2026-11-01). `cliCompaction` now
     * answers it with Claude Code's own `/compact` (`compactionFromCli`).
     */
    resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    /** The window for the context ring: `request/context` carries it to the token meter, and this
     *  plugin's own readouts are injected into that ring. */
    prepareCall(provider: string, model: string, _signal?: AbortSignal): Promise<{
        model: LlmResolvedModelInfo;
        stream: (options: GenerateOptions<string>) => AsyncGenerator<StreamChunk, any, any>;
    }>;
    /** Full metadata for one model, capacity included: the single source both methods above narrow. */
    private fullModelInfo;
    /**
     * Every model the mount `provider` names can still name, whatever its listing leaves out right
     * now: the lineup, settings.json's rows and the added models, with no allowlist, no route
     * filter and no hide switches. This is what a remembered model is judged against (a
     * workspace's last model, the new-session default): a model the picker is not showing at the
     * moment is not a retired one, and treating it as retired would move a workspace to another
     * model each time a router is switched. A provider no mount carries is judged against this
     * mount, which is what the callers did before they could name one.
     */
    offeredModels(provider?: string): Promise<Array<{
        id: string;
        name: string;
    }>>;
    /** Get the effective permission mode for a session, checking for an override first. */
    getPermissionMode(sessionId: string, accessMode: string | undefined): string;
    /** The working directory a session runs in, read from its header, or undefined when the session is unknown or its header throws (a detached session cannot be read). */
    sessionCwd(sessionId: string): string | undefined;
    /** Emit a names-prefixed log line at the given level, swallowing the error cordis throws when the
     * logger is reached from an inactive scope. A log line is not worth crashing on. */
    log(level: string, message: string): void;
    /** A copy of the image under the plugin's state dir, named by attachment id with the extension
     *  its media type calls for: dsh's own stored object has no extension, and Claude Code's Read
     *  decides image-or-text by the name. Written once per attachment; a failure just leaves the
     *  image inline-only, as before. */
    keepImageCopy(ref: ImageAttachmentRef, data: Uint8Array): Promise<string | undefined>;
    /** The copy itself, as a field so the offline suite can stand in for the ssh. */
    copyToBox: (host: string, localPath: string, farName: string, capMs: number) => Promise<string>;
    /** Far paths of what this process has already copied, by box and local path.
     *  ponytail: never forgotten, so a copy deleted on the box stays "there" until dsh restarts. */
    private onBoxAlready;
    /** One attachment's path on `host`, copied there the first time it is asked for. */
    onBox(host: string, localPath: string, farName: string, capMs: number): Promise<string>;
    /** `host` is the box the turn runs on, when it is not this PC: the saved copy the note names has
     *  to be on that box, so it is copied there, and an image that would not copy gets no note (it
     *  still rides inline) rather than one naming a path that box's claude cannot read. */
    loadImages(refs: Array<ImageAttachmentRef>, signal: AbortSignal | undefined, host?: string, capMs?: number): Promise<Array<LoadedImage>>;
    /** A dsh fork of a Claude session becomes a Claude fork: the parent's transcript is copied under
     *  the new id, cut at the forked turn. True when a copy was made. A fork subagent does the same,
     *  when the end of what it inherits is certain (`ForkPoint.midTurn`); without a copy it is seeded
     *  from dsh's log. A fresh subagent starts its own conversation. */
    forkTranscript(options: GenerateOptions<string>, cwd: string, id: string): Promise<boolean>;
    /**
     * Write dsh's log as the Claude transcript `id` resumes from (`seed.ts`), for a turn that would
     * otherwise send the whole history as one prompt. A transcript already there (a fresh start
     * forced over it) is moved aside first, never deleted. True when a seed was written; false when
     * the log has no reply yet or the write failed, and the turn then starts the old way.
     */
    seedTranscript(messages: Array<LooseMessage>, cwd: string, id: string, version: string | undefined, o: {
        drops?: ReadonlySet<ContextSource>;
        copies?: NativeCopies;
        developer?: boolean;
        cap?: number;
    }): Promise<boolean>;
    /** Sessions whose last turn ended on a refusal under `refusalAsFailure`, with the transcript
     *  cleanup still running; `prepare` waits for it before it looks for a session to resume. */
    readonly refused: Map<string, Promise<void>>;
    /**
     * Forget a refused Claude session: stop its process, wait (at most ten seconds) for it to exit so
     * nothing writes the transcript after it is gone, then move the transcript and its folder aside
     * (renamed with a `.refused-<time>` suffix) and forget the started mark. The next turn starts that session id afresh, from dsh's own log, in which the
     * refused reply is kept as a failed attempt and never shown to a model. Never throws.
     */
    dropRefused(proc: ClaudeProcess, cwd: string, id: string): Promise<void>;
    /** The workspace's auto-memory index as prompt text, which Claude Code stops loading together with
     *  its instruction files. Undefined when there is none or the person turned auto memory off. A
     *  read that fails is logged once per folder and the turn goes on without the index. */
    private memoryIndexFor;
    /** Everything one turn needs: spawn args + spec for the long-lived process, and the stdin line for this turn. */
    prepare(options: PromptOptions, { forceFresh }?: {
        forceFresh?: boolean;
    }): Promise<TurnPrep>;
    /** Claude slash commands already registered as dsh commands, name → disposer. */
    readonly bridged: Map<string, () => void>;
    /** Whether this box's Claude Code is proven to talk to a router right now, for a spawn that has
     *  no prepared turn to read it from (the lineup probe, the skill doctor, a one-shot). False when
     *  the route cannot be read, which is the same as before the panel login was ever withheld. */
    private boxRouted;
    /** Moves hides stored before the key named a box onto this mount's key, once: see
     *  `carriedHides`. Runs at start on the default mount; a store with none is left untouched,
     *  and a failed read or write leaves it for the next start. */
    carryHides(path?: string): Promise<void>;
    /** Pending rows the command bridge queued, so one edited into plain text can leave the queue. */
    readonly commandRows: CommandRows;
    /** Sessions already warned that `toolsInline: false` is ignored on a versioned session format. */
    readonly rowsRefused: Set<string>;
    /** Sessions already warned that dsh had no one to answer an approval. */
    readonly approvalsUnanswered: Set<string>;
    /** Terminal exchanges the watcher found, by dsh session, each shown as one turn of its own. */
    readonly mirrors: Map<string, MirrorQueue>;
    /** Terminal turns being streamed live into an open dsh turn, by dsh session. */
    readonly streaming: Map<string, StreamState>;
    /** Whether terminal exchanges are mirrored into dsh at all; the owner's switch, on by default. */
    terminalSync: boolean;
    /** One transcript watcher per dsh session that finished a turn on this box, by dsh session. */
    readonly watchers: Map<string, TranscriptWatch>;
    /**
     * This plugin's own commands, which share the `bridged` map so one disposer list covers all of
     * them. They are never Claude's, so the bridge must not register them as passthroughs and the
     * catalog file must not carry them: the catalog is the union of what it held and what was
     * bridged, so once they slipped in, every later boot bridged `/btw` to Claude first and the real
     * handler saw the name taken and stood down (2026-09-08: "/btw isn't available in this environment").
     */
    static readonly OWN_COMMANDS: Set<string>;
    /** dsh session id → what `/ultracode` last asked for, and what the CLI last said about it.
     *  `confirmed` is absent until a read-back lands. Written to `ultracode.json` on every change, so
     *  a session keeps its setting across a dsh restart and a relaunch of its process. */
    static readonly ultracodeStates: Map<string, UltracodeState>;
    /** One map for every mount: the default one registers the command, the session's own starts the
     *  process. */
    readonly ultracode: Map<string, UltracodeState>;
    /** The last write of `ultracode.json`; the next one waits for it. */
    private ultracodeSaved;
    /** dsh session id → the tool names its last init frame reported; absent until one arrives. */
    readonly sessionTools: Map<string, string[]>;
    /** dsh session id → it is a dsh child agent, with the name dsh gave it when it has one. Recorded
     *  at spawn (`rememberChild`) while dsh still holds the session: dsh disposes an idle child, and
     *  from then neither its session nor its agent answers, so the processes list would show a
     *  finished subagent as an untitled top-level session. Dropped with the process. */
    readonly childKinds: Map<string, {
        name?: string;
    }>;
    /** dsh session id → the command names the CLI last reported (init or commands_changed); absent
     *  until one arrives. Read by `composedFor`. */
    readonly sessionCommands: Map<string, string[]>;
    /** dsh session id → the config its last turn ran on, set by `prepare` when it is not the
     *  plugin's own (engine mode). The bridge's tool list and the steer writers read it through
     *  `configFor` between turns; absent means the plugin's own config. */
    readonly sessionConfigs: Map<string, Schemastery.ObjectT<NoInfer<{
        command: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        spawn: import("@deepseek-ai/schemastery").default<"dsh" | "keeper" | "node", "dsh" | "keeper" | "node", "plain">;
        sshHost: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        permissionMode: import("@deepseek-ai/schemastery").default<"acceptEdits" | "auto" | "bypassPermissions" | "dontAsk" | "dsh" | "manual" | "plan", "acceptEdits" | "auto" | "bypassPermissions" | "dontAsk" | "dsh" | "manual" | "plan", "defined">;
        hiddenModels: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        customModels: import("@deepseek-ai/schemastery").default<({
            model?: string | null | undefined;
            label?: string | null | undefined;
            contextWindow?: number | null | undefined;
            efforts?: string[] | null | undefined;
        } & import("@deepseek-ai/cosmokit").Dict)[], Schemastery.ObjectT<NoInfer<{
            model: import("@deepseek-ai/schemastery").default<string, string, "defined">;
            label: import("@deepseek-ai/schemastery").default<string, string, "plain">;
            contextWindow: import("@deepseek-ai/schemastery").default<number, number, "plain">;
            efforts: import("@deepseek-ai/schemastery").default<string[], string[], "plain">;
        }>>[], "defined">;
        allowedTools: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        disallowedTools: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        builtinTools: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        toolLoading: import("@deepseek-ai/schemastery").default<"claude" | "dsh", "claude" | "dsh", "defined">;
        followToolSet: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        addDirs: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        pluginDirs: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        pluginUrls: import("@deepseek-ai/schemastery").default<string[], string[], "defined">;
        maxTurns: import("@deepseek-ai/schemastery").default<number, number, "plain">;
        maxBudgetUsd: import("@deepseek-ai/schemastery").default<number, number, "plain">;
        titleModel: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        toolActivity: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        toolsInline: import("@deepseek-ai/schemastery").default<boolean, boolean, "plain">;
        hookRows: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        resume: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        idleTimeoutMs: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        toolTextLimit: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        thinkingDisplay: import("@deepseek-ai/schemastery").default<"" | "highlights" | "omitted" | "summarized", "" | "highlights" | "omitted" | "summarized", "defined">;
        replayToolTextLimit: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        dshTools: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        systemPrompt: import("@deepseek-ai/schemastery").default<"claude" | "dsh", "claude" | "dsh", "defined">;
        verbatimPrompts: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        isolate: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        fastMode: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        commandBridge: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        redactSecrets: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        persistTodos: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        cliCompaction: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        refusalAsFailure: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        continueAfterLimit: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        debug: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        approvals: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        resumeAfterRestart: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        processIdleMs: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        maxProcesses: import("@deepseek-ai/schemastery").default<number, number, "defined">;
        configDir: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        ownTranscripts: import("@deepseek-ai/schemastery").default<boolean, boolean, "defined">;
        providerId: import("@deepseek-ai/schemastery").default<string, string, "defined">;
        providerName: import("@deepseek-ai/schemastery").default<string, string, "defined">;
    }>>>;
    /** The config `sessionId`'s turns run on, as its last `prepare` worked it out; the plugin's own
     *  config before a session's first turn, for a side call, and for a session not in engine mode. */
    configFor(sessionId: string | undefined): ClaudeCodeAdapter["config"];
    /**
     * Reads the session's agent preset and the hints store, records the config its turns run on and
     * returns it (engine-mode.ts decides). A dsh without the preset service, a session it cannot
     * find, a scope already disposed, or an unreadable hints store all read as engine mode off.
     */
    sessionConfigOf(sessionId: string | undefined): Promise<ClaudeCodeAdapter["config"]>;
    /**
     * What Claude Code adds of its own in this session, so dsh's copy is left out. It loads no
     * CLAUDE.md under `isolate` and expands no `/skill` line under `verbatimPrompts`. Which skills it
     * has is asked of this session's own list: the box-wide one is whatever session started last, and
     * a skill that one had and this session's box or folder has not reached Claude as a bare `/name`.
     * Before this session's list has come, only a plain local session goes by the box-wide one.
     */
    copiesFor(sessionId: string | undefined, cfg: Pick<Config, "isolate" | "verbatimPrompts">, onBox: boolean, onDshFiles?: boolean): NativeCopies;
    /** Whether a stdin line for `sessionId` goes marked as written (`verbatimPrompts`): never for a
     *  slash line naming one of the CLI's commands, which the mark would stop it dispatching. */
    composedFor(sessionId: string | undefined, text: string): boolean;
    /** dsh session id → the plugins its last init frame said the CLI failed to load. Absent until an
     *  init frame arrives; a clean load clears it. A session adopted from the keeper after a dsh
     *  restart sees no new init frame, so it reads clean until its next fresh spawn.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    readonly sessionPluginErrors: Map<string, PluginLoadError[]>;
    /** dsh session id → the plugins its last init frame warned about (loaded, but with a complaint:
     *  a shadowed default folder, a suppressed server. Absent until an init frame arrives; a clean
     *  load clears it. reload_plugins carries no warning_count, so unlike errors these refresh only at
     *  the next spawn's init frame, never on a reload.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    readonly sessionPluginWarnings: Map<string, PluginLoadError[]>;
    /** Claude's own live tasks per dsh session (task id → row), from the translator's task frames;
     *  a terminal status removes the row, `forgetSession` and a process exit drop the map. A task
     *  that ends while no turn is reading stays until the next turn drains the queue; Stop on it
     *  then shows the CLI's error. */
    readonly sessionTasks: Map<string, Map<string, LiveTask>>;
    /** Per session, the running token total of its background work. Kept when the process goes
     *  (reap, eviction, exit) so the total spans the session, not one process: one number per
     *  session this dsh ran, and a dsh session id is never reused. */
    readonly taskTokens: Map<string, number>;
    /** Per session, the background tasks a process exit took with it, for the dock card. Kept past
     *  `forgetSession` (an eviction is one such exit); cleared when the next prompt goes out. */
    readonly exitStopped: Map<string, StoppedTasks>;
    /** Per session, the untrusted folder its last spawn ran in, for the dock card's Trust action.
     *  Set and cleared by each turn's trust check, and by the Trust click. */
    readonly untrustedFolders: Map<string, UntrustedFolder & {
        host?: string | undefined;
    }>;
    /** The last `HOOK_RUNS_KEPT` hook results per session, newest last, for the Diagnostics tab. */
    readonly hookRuns: Map<string, HookRun[]>;
    /** dsh session id → the model switch its last turn reported (a safety refusal, a primary-model
     *  fallback, or the usage-credit gate), surfaced through `/side-questions` like `loginNeeded`. One
     *  entry per live session, overwritten on each switch; the client reads it at the stop transition.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    readonly sessionFallbacks: Map<string, FallbackRecord>;
    /** dsh session id → the prompt this session is waiting on, so a background tab can be told. One
     *  entry per session, set when a prompt opens and cleared when the last one settles. In memory on purpose:
     *  a prompt is live state and a restart re-asks.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    readonly awaitingInput: Map<string, OpenInput>;
    /** Every dialog open per session, oldest first; `awaitingInput` names the newest. Two subagents, or
     *  two tools of one step, can each have one open. */
    private readonly openInputs;
    /** Note a dialog that opened, for the waiting mark and the idle watchdog. */
    private inputOpened;
    /** Note that dialog `id` is settled, or with no `id` that none of the session's is open. */
    private inputSettled;
    /** Whether dsh serves a user-invocable skill named `name` for this agent, user and project roots
     *  both. False when dsh has no skill service or the lookup fails, so the command refuses as before. */
    dshServesSkill(agent: Agent, name: string, signal?: AbortSignal): Promise<boolean>;
    /** The agents that already carry the plugin's agent-scoped `/compact`; a disposed agent drops
     *  out on its own, and a session dsh reloads gets a new agent and a new mount. On globalThis
     *  because the registration lives under the agent, not under this instance: after a hot reload
     *  the agent still carries the old one, and a second mount fails with "already registered". */
    readonly compactOwned: WeakSet<Agent>;
    /** Claude Code compaction summaries dsh has not taken yet, by dsh session id: written when the
     *  CLI compacts during a turn, taken by the next dsh compaction (`compactionFromCli`), dropped
     *  when the next Claude turn starts, since a summary covers nothing after its own turn. */
    readonly pendingCompactions: Map<string, string>;
    /** Sessions whose compaction was refused mid-turn, to compact once the agent is idle
     *  (`syncCompaction`); dropped like a pending summary when the next Claude turn starts. */
    readonly owedCompactions: Set<string>;
    /** Sessions whose CLI ran `/compact` since its last request; cleared when the next one starts. */
    readonly compactedSinceRequest: Set<string>;
    /** Sessions with a `syncCompaction` waiting or running, so one compaction syncs once. */
    readonly syncingCompactions: Set<string>;
    /** Sessions where a typed `/compact` is on its way to the CLI as the next turn. dsh's check before
     *  that turn's step is refused, or the CLI would compact twice, the second time a summary of its
     *  own summary; the turn's `compact_boundary` feeds `syncCompaction` instead. Not refused with a
     *  model switch pending: dsh gives up a switch whose compaction fails, so no turn would start and
     *  the mark would stay. Cleared when a new Claude turn starts with no `/compact` waiting behind it, not at a
     *  running turn's next step; one taken out of the queue is forgotten then too. */
    readonly compactQueued: Set<string>;
    /**
     * Shadow dsh's `/compact` for one Claude session with Claude Code's. dsh's global `/compact`
     * condenses dsh's own copy of the conversation, which Claude never reads, so typed in a Claude
     * session it did nothing for Claude's context (2026-10-29). dsh's command registry layers an
     * agent-scoped command over the global one for that agent only, so this mounts a child plugin
     * under the agent's context that registers `compact` there. On Claude the handler sends
     * `/compact` to the CLI, the way the context card's button does; on any other model, after a
     * switch, it runs dsh's own compaction, so the switch loses nothing. The registration unwinds
     * with the agent. Mounted as dsh creates the agent of a session on this provider
     * (`mountCompactEarly`), so one restored after a dsh restart has it before its first prompt, and
     * on each turn's start and init frame, for a session switched to Claude later.
     */
    mountCompactOverride(agent: Agent | undefined): void;
    /** Mount the override on those of `agents` whose session runs on this provider. Never throws: it
     *  runs while dsh creates an agent, which a throw would fail, and while this plugin loads. What
     *  is missed here is mounted on the session's first turn. With `resume: false` there is no such
     *  turn and no Claude session to compact, so dsh's own `/compact` stays. */
    private mountCompactEarly;
    /** Queue `/compact`, with any `instructions` for the summary, as the session's next prompt. The
     *  mark goes to the mount that turn runs on, where dsh's check before it asks, and is set first,
     *  since an idle session's turn starts inside `followup`. No mark with `resume: false`, whose
     *  one-shots would never clear it. Throws what `followup` throws, with the mark taken back. Not
     *  remembered in `commandRows`: `compactQueued` already expects this row to run as `/compact`, so
     *  an edit into plain text leaves it in the queue. */
    private queueCompact;
    /** Whether a `/compact` still waits behind the turn that starts now; its mark is then kept for its
     *  own turn. False when the agent cannot be read. */
    private compactWaits;
    /** dsh's compaction service for an agent. dsh's web and desktop profiles mount it inside each
     *  agent preset and disable the root one, so the agent's own preset is asked first, the way dsh's
     *  session controller reads a preset service; then `scope`, a context under the agent, and the
     *  root seam (the ACP profile keeps it). */
    private compactionService;
    /** The refusal a command this plugin owns answers with in a session on another provider. */
    notClaude(agent: Agent, command: string): {
        kind: "error";
        text: string;
    } | undefined;
    /**
     * Put the commands in dsh's menu at boot, where no init frame has come yet: the plugin's own
     * three, then the catalog saved on disk. A box where Claude never ran has no catalog and still
     * needs the three: `/temporary` typed before the first turn went to Claude as a message. The
     * load answers `[]` on any failure; a failed bridge rejects.
     *
     * The catalog goes in from dsh's boot signal, in one tick. dsh lets no page open its event stream
     * before that signal, so the hundreds of `commands/change` reach nobody, and a tab that was open
     * across the restart asks for each session's commands once, when it connects again. Not earlier:
     * every plugin has mounted by then, so a name one of them owns is still seen as taken. A signal
     * that has already fired (the plugin switched on in a running dsh) means a page may be connected,
     * and the names go in spaced.
     */
    restoreCommands(): Promise<void>;
    /** Register the plugin's own three commands, each once, and answer dsh's command service;
     *  undefined when the bridge is off, on a second mount, or before dsh mounts the service. */
    registerOwnCommands(): PluginContext["commands"];
    /**
     * Register Claude Code's slash commands (from the CLI's init frame) as dsh `/commands`. The
     * handler hands the line to Claude as the next prompt, where the CLI expands the skill or
     * custom command the way the terminal does; dsh keeps its own command of the same name.
     *
     * Registrations go 25 ms apart. Every `commands.register` makes dsh emit `commands/change`, and
     * each one has an open tab refetch every session's command list and write its store as each
     * fetch settles. Some 200 registrations in one tick made React refuse the nested updates
     * (error #185, every first Claude turn on a freshly booted dsh with a tab open, 2026-12-07);
     * one tick apart was not enough, since the refetches still settled together. 25 ms lets each
     * round settle first, so a full catalog takes about five seconds to reach the menu. The
     * `bridged` check runs after the wait, in the same slice as the register, so an init frame and
     * a `commands_changed` bridging at once cannot both claim a name.
     *
     * `fromFrame` is false for a restore (the saved file, or the catalog a hot reload carried): those
     * names are bridged but not stamped as seen in the saved catalog. `atOnce` drops the spacing, for
     * a caller that knows no page is connected.
     */
    bridgeCommands(names: Array<string>, agent: Agent | undefined, fromFrame?: boolean, atOnce?: boolean): Promise<void>;
    /** What dsh's own services say about a session's access at this moment. Empty when dsh does not
     *  hold the session or mounts none of them. */
    private shieldOf;
    /**
     * The access mode a turn runs under. dsh's services answer first: the same line in the messages
     * is a copy of theirs, and a turn after a restart may not carry it, since the context of the turn
     * that was cut is Claude's already and is left out. Before they are mounted a turn waits for
     * them, for at most `SHIELD_WAIT_MS`. A session nobody can answer for then runs read-only.
     */
    private turnAccess;
    /** `followShield` for every Claude of this mount: one that outlived a hot reload missed what
     *  moved while no instance was listening. */
    followShields(): void;
    /** What dsh's services say this session may do now, undefined while they cannot say: the session
     *  is not loaded, or the sandbox policy is not mounted yet. A running Claude is only ever moved
     *  on this answer, never on the access its last turn ran under. */
    private liveAccess;
    /** Whether dsh answers this session's approvals itself, with nobody asked. */
    private asksNobody;
    /**
     * The session's dsh access mode right now, from dsh's own services when they are mounted (a pick
     * there is live at once), else the one its last turn ran under.
     */
    currentAccessMode(sessionId: string): string | null;
    /** The permission mode a session may use now: its stored override on top of the shield's access mode, with the config default as the floor and every mode up to the ceiling allowed. */
    permissionModeInfo(sessionId: string): PermissionModeInfo;
    /**
     * Store a session's permission mode override (null clears it) and, when that session's Claude
     * process is alive, switch it live with a `set_permission_mode` control request. The CLI reads
     * stdin during a turn; between turns the line is queued and answered when the next turn opens.
     *
     * Bypass is the exception: the CLI answers `Cannot set permission mode to bypassPermissions
     * because the session was not launched with --dangerously-skip-permissions` on any process that
     * did not start in bypass (probed on 2.1.280: a `--permission-mode bypassPermissions` launch
     * counts as the flag). That request is not sent; the stored mode joins the spec key, so the
     * session's next turn respawns in bypass, and the reply says so with `live: false` and a
     * `liveMode` that still names the old mode. Wrong case: a process that was switched out of
     * bypass live would take bypass back live, but its `spec.mode` says bypass so it does; a process
     * launched below bypass can never be switched up live, whatever it was set to since.
     */
    setPermissionMode(sessionId: string, mode: string | null): Promise<PermissionModeReply>;
    /** The body of `setPermissionMode` without the publish: every return path, refused or applied,
     *  ends in the same event so the capsule reads the mode the process is really in. */
    private applyPermissionMode;
    /** How long until a permission mode the disk did not take is tried again. */
    modeRetryMs: number;
    /** A pick as `modeSaves` takes it. A full disk must not keep a person from holding Claude back, so
     *  one that is no wider than the mode in force counts without being saved. */
    private modePick;
    /** Ask a running Claude for a mode. Without its yes nobody knows where it is, since a late answer
     *  may still move it: `askedMode` is emptied then, so the next pick, report or turn asks again
     *  whatever it wants. One that asked meanwhile has the last word. */
    private askMode;
    /**
     * Move a running Claude to the mode the shield stands for now, for a pick made anywhere in dsh:
     * a turn in bypassPermissions asks for nothing, so `decide` never sees that the shield moved.
     * Sent only when the mode dsh wants differs from the one it last asked for, so an event that
     * changes nothing leaves Claude where it is. A plan mode Claude entered by itself is stricter
     * than any shield but read-only and is left alone; the CLI's report that it left (`onMode`) comes
     * back here. Bypass cannot be given to a process not launched in it: the next turn respawns.
     * Every way out tells the windows: what they show moves with the shield, also with no Claude to ask.
     */
    followShield(sessionId: string): Promise<void>;
    /**
     * Remember the mode a transcript ran under as the session's override, with no ceiling check and
     * no live switch: the caller is opening a past CLI session in dsh, and `getPermissionMode` clamps
     * the override to dsh's access mode at every spawn, so a bypass transcript opened under a
     * workspace-write shield runs as acceptEdits. An unknown mode is ignored.
     */
    restorePermissionMode(sessionId: string, mode: string): Promise<void>;
    /**
     * A spec that differs from the live process only by model, effort or mode is switched in place,
     * so the change keeps the process and its MCP bridge instead of a kill and `--resume`: the model
     * with `set_model`, the effort with `apply_flag_settings`, the mode with `set_permission_mode`
     * unless it is bypass, which only a launch gives. Anything else (cwd, session
     * flags) still respawns, and so does a switch the CLI did not make. On success the process
     * carries the new spec and key.
     *
     * The effort is read back with `get_settings` before it is believed: the CLI answers `success`
     * to a level it does not know and changes nothing (probed on 2.1.293 with `bogus`), and on a
     * model without effort levels the setting stays null. A change back to no effort at all
     * respawns: the CLI would take it, but the default it returns to cannot be checked.
     * A CLI older than the request answers with an error and is respawned, as before.
     * ponytail: the keeper's spec.json keeps the old spec; a reattach after a dsh restart sees a key
     * mismatch and respawns with the new flags, which is correct, only one spawn later than ideal.
     */
    retarget(proc: ControlledProcess, spec: ClaudeProcessSpec): Promise<boolean>;
    /** Hand a `control_response` to whoever sent the request; true when someone was waiting. */
    resolveControl(event: ClaudeEvent): boolean;
    /**
     * Send one control request and wait for its answer. The process hands `control_response` lines
     * to `resolveControl` as they arrive, so this works between turns as well as inside one.
     */
    control(proc: ControlledProcess, request: Record<string, JsonValue>, timeoutMs?: number): Promise<ControlReply>;
    /** What the steer card shows: typed steers still in the CLI's queue, oldest first, and the ones
     *  taken back for an edit. A call from the card's own read (`touch`, the default) re-arms every
     *  hold's timer, so a hold nobody reads (a closed tab) goes back to Claude unchanged after
     *  `HOLD_IDLE_MS`; a publish passes `touch: false`, since the turn loop publishes at every tool
     *  boundary and would otherwise keep a closed tab's hold alive for the whole turn. `inTool` says
     *  the CLI is inside a dsh tool, which blocks Send now for every row. */
    steersFor(sessionId: string, touch?: boolean): SteerCardState;
    /** The timer that restores a hold its card stopped polling for. */
    private holdTimer;
    /**
     * Take typed steers back from Claude so someone can edit them, several at once when asked (the
     * card's Edit all, the CLI's up-arrow). Each is cancelled in the CLI first; one the CLI never
     * saw (relayed, or held back for its file or image) skips the cancel and leaves the inbox
     * directly; one the CLI already took is skipped, and one dsh already drew as sent (the park won
     * the race) goes straight back to Claude. The rest leave dsh's inbox too, so nothing delivers
     * them while the edit is open, and wait in a hold until `releaseHold`. When nothing forwarded is
     * left in the CLI's queue the park flag drops, or the next tool result would end the step on an
     * empty inbox.
     */
    holdSteers(sessionId: string, ids: Array<string>): Promise<HoldReply>;
    /**
     * End a hold. `restore` puts every held message back as it was, `drop` discards them, and a text
     * sends one message in their place (the first one's identity, the new words, and every file and
     * image the held messages carried; blank words only while one is left). Going back is dsh's
     * own steer, so a turn still running forwards it to Claude like any steer and an idle session
     * starts a turn for it. When the session cannot be reached the hold stays, for a retry.
     */
    releaseHold(sessionId: string, holdId: string, how: "restore" | "drop" | {
        text: string;
    }): Promise<SteerEditReply>;
    /**
     * dsh wrote into a session's queue. When the message is a row the command bridge queued and an
     * edit in dsh's queue dock has turned it into plain text, it no longer has to wait for the turn
     * to end: with dsh's busy-Enter preference on steer, where plain text typed mid-turn steers, the
     * row is taken out of the queue and steered, which is what the dock's own Steer button does.
     * With the preference on queue, or unreadable, the row stays. Runs after dsh's own splice has
     * returned, since moving the row inside its event would re-enter the inbox. A failure while
     * moving it is logged and leaves the row queued, where it was.
     */
    private editedInQueue;
    /**
     * Send waiting steers now, the way Claude Code's own send-now key does: take them back from the
     * CLI, cut the running turn short, and put them to the idle agent, which starts a turn for them.
     *
     * The CLI's key (`chat:sendNow`, 2.1.275) interrupts the running turn and lets its queue drain
     * into the next one; nothing about the messages changes, they stop waiting. dsh's
     * `agent.cancel({ keepInbox: true })` is the same cut, and it is what makes the plugin send the
     * CLI its interrupt. The hold comes first so the messages are not in the CLI's own pending list
     * when the interrupt lands, and they go back through `agent.steer` once the agent is idle, which
     * the mirror documents as starting a turn. A dsh without `cancel` (0.1.6 and earlier) gets the
     * steers put back untouched and a refusal that says so. A relay pending refuses with `relayed`:
     * the tool cannot be cut short without killing the CLI.
     *
     * Claude Code's own send-now over stdin is not used, on purpose. `update_queued_message` with
     * `priority: "now"` (2.1.331) answers `unsupported_request` unless the server turns its flag on,
     * and it, the interrupt's `send_now`, and a plain interrupt all end the turn and answer the
     * waiting message in a turn the CLI starts itself (probed on 2.1.332, 2026-11-25). dsh never
     * opened that turn: its answer shows only after it ends, through `wake`, and a dsh tool called
     * inside it is declined. Switch only once such a turn can be adopted into a dsh turn as it
     * starts.
     */
    sendSteerNow(sessionId: string, ids: Array<string>): Promise<SteerEditReply>;
    /**
     * Rewind a session to one of its user prompts: `rewind_files` (dry run first, from the UI) puts
     * the working tree back, then `rewind_conversation` drops Claude's context after that prompt.
     * dsh's own transcript is not touched.
     */
    rewind(sessionId: string, uuid: string, dryRun: boolean): Promise<RewindReply>;
    /**
     * dsh's session-title request, served by the session's live Claude process through the
     * `generate_session_title` control request instead of a second one-shot spawn on `titleModel`.
     * `persist: true` also names Claude's own session, so `claude --resume` shows the same title.
     * Undefined when there is no live process or the CLI declines; the caller then falls back to
     * the one-shot path.
     */
    titleFromCli(sessionId: string, description: string): Promise<string | undefined>;
    /**
     * Ask a freshly spawned process for the CLI's model picker once per boot and hand it to the
     * catalog; the answer arrives before the first prompt is even read. A failure leaves the API
     * and known models in place.
     */
    cliModelsAt: number;
    /** The Settings control "Proxy reaches Anthropic" (the `proxyFirstParty` pair in the hints
     *  store) resolved against what the endpoint answered, read with the other hints before each
     *  spawn. On auto, which is the default, the endpoint decides; a chosen setting outranks it. */
    proxyFirstParty: boolean;
    /** The disk seed, awaited by the first listing so a boot never answers from the floor by a race. */
    private cliSeed;
    /** Ask a live CLI for its model lineup once per TTL window and cache it, so the listing has rows before the next list_models answers; false when throttled, declined, or empty. */
    refreshCliModels(proc: ClaudeProcess): Promise<boolean>;
    /**
     * The CLI's lineup is kept on disk, per box, so a fresh dsh-web lists the same rows before any
     * process has answered `list_models`. Without it the first listing lacks every `[1m]` alias, and
     * dsh loads one catalog per host generation: a session bound to `claude-fable-5-1[1m]` then shows
     * the raw id in the composer seat and stays that way until the page reloads.
     */
    private cliModelsPath;
    /** Persist the CLI's model list to disk under the state dir; a read-only state dir or full disk is swallowed, since the live answer still serves this boot. */
    private persistCliModels;
    /** Counts the routing changes seen this boot (`relistCliModels`). An answer to `list_models`
     *  that was asked for under an earlier count is dropped. */
    private lineupEpoch;
    /** This boot's one lineup probe, shared by every listing that waits on it. */
    private lineupProbe;
    /**
     * Ask the local CLI for its model picker before any session has spawned a process, so a box with
     * no `cli-models.json` yet does not list the built-in floor: without a seed the listing has only
     * that floor and the Models API, and the API read can find no live token (a config dir other than
     * the default `~/.claude` on macOS, whose Keychain login is not read, or a token the CLI has not
     * refreshed lately). One short-lived `claude -p` per boot is sent
     * `list_models` and nothing else, so no model is called and nothing is spent; its answer goes
     * through `refreshCliModels`, so it is decoded, cached and written to disk like a session's.
     * Never on an ssh box, whose first session process is asked as before. Waits at most
     * `LINEUP_PROBE_WAIT_MS`; a CLI that is missing, logged out or slow leaves the listing as it was.
     */
    probeCliModels(): Promise<void>;
    /** Run the probe's process to its answer and end it; resolves whatever happens and never throws,
     *  logging at info why no lineup came back (the CLI's stderr tail, when it wrote one). A probe
     *  that got no lineup leaves the TTL stamp clear, so the first session still asks. */
    private askLineup;
    /**
     * Ask the CLI for its lineup again now, past the once-per-TTL stamp and the "already have one"
     * exit: what settings.json tells the CLI about its aliases changed, and the kept lineup was
     * answered under the old file. The same short-lived process as the boot probe, so no model is
     * called. Not on an ssh box. An ask that brings nothing back keeps the old rows and clears the
     * stamp, so the next session's process is asked.
     */
    relistCliModels(): Promise<void>;
    /** Seed from the last answer, unless a process has already answered this boot. */
    seedCliModels(): Promise<void>;
    /** The models the advisor and fallback lists offer: Claude's own, without the rows someone added
     *  or the allowlist, but under the names a router gave the aliases, as the picker shows them. */
    getAdvisorModels(): Promise<Array<{
        id: string;
        name: string;
    }>>;
    /** The MCP servers of a session's live process (`mcp_status`). */
    mcpStatus(sessionId: string): Promise<McpStatusReply>;
    /** Ask a session's live process to reconnect one MCP server (`mcp_reconnect`). */
    mcpReconnect(sessionId: string, serverName: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    /** Start an OAuth login for one MCP server (`mcp_authenticate`). The reply carries the page the
     *  browser must open; the CLI's own loopback catches the redirect and stores the token, so the
     *  plugin keeps nothing. The case this gets wrong if written naively: a server whose token is
     *  still good answers success with no page, which is a login that needed nothing rather than a
     *  failure. */
    mcpAuthenticate(sessionId: string, serverName: string): Promise<McpAuthReply>;
    /** Pin one MCP server's tools back to asking, or clear the pin
     *  (`set_mcp_permission_mode_override`). Tighten-only over this channel: the CLI accepts
     *  `default`, `auto` and null and rejects the rest without changing state, so this offers the two
     *  ends. It lives in the process's own tool-permission context, so it dies with the process, and
     *  it is read only when the session's mode would otherwise auto-allow. */
    setMcpAsk(sessionId: string, serverName: string, ask: boolean): Promise<{
        ok: boolean;
        error?: string;
    }>;
    /** Ask a session's live process to re-read plugins, commands, agents and their MCP servers from
     *  disk (`reload_plugins`), so an enable, uninstall or marketplace change the CLI just wrote to
     *  settings takes effect now instead of at the next spawn. No live process is not a failure: the
     *  write landed and the next spawn will read it, so `live` is false and there is nothing to say. */
    reloadPlugins(sessionId: string): Promise<{
        ok: boolean;
        live: boolean;
        error?: string;
    }>;
    /** Ask a session's live process to re-read skills from disk (`reload_skills`), so a skill just
     *  created, edited or removed applies now. The reply lists the skills and the process emits a
     *  `commands_changed` frame, which the init handler bridges into dsh's slash menu, so a new
     *  skill's `/name` registers live. A dead process is not a failure: the next spawn reads the
     *  file, so `live` is false and there is nothing to say. */
    reloadSkills(sessionId: string): Promise<{
        ok: boolean;
        live: boolean;
        error?: string;
    }>;
    /** One task frame into the session's live list (`applyTaskPatch` holds the rules); the map is
     *  created on the first frame so a session with no tasks owns no entry. */
    noteTask(sessionId: string, taskId: string, patch: LiveTaskPatch): void;
    /** The session's task list to the pages that have it open, for dsh's Session panel. Read from the
     *  mount that owns the session, so an old account's process ending does not send its empty list
     *  over work the session runs on another one. */
    private publishTasks;
    /** Tokens the session's background tasks and subagents used while this dsh ran, ended rows the
     *  list already dropped included. 0 for a session whose tasks never reported a count. */
    taskTokensFor(sessionId: string): number;
    /** Where the CLI on `box` keeps `.claude.json`: inside this mount's config dir when one is
     *  exported (`cliEnvFor`'s rule), else in the home directory.
     *  shortcut: a far box's own CLAUDE_CONFIG_DIR is not asked for, so its file reads as absent and
     *  the folder as untrusted; ask the box (as `box-route.ts` does) if that turns up. */
    private claudeJsonFor;
    /**
     * Whether a turn in `cwd` runs untrusted (`folderTrust`), on the box the turn runs on. Keeps the
     * session's dock card in step: raised when the folder ships project settings the spawn leaves
     * out (`shippedConfig`), cleared once it is trusted. A check that fails (an ssh box gone)
     * counts as untrusted, the side that runs nothing from the folder.
     */
    private untrustedAt;
    /** An adopted process keeps the args it was started with, and the card lived in memory: the
     *  trust check runs now so the card is back at boot rather than after the next turn. That turn's
     *  spec carries `untrusted` as it is now, so a process started under the other answer is
     *  replaced then. Nothing to ask for a process under `isolate`. */
    private adoptedTrust;
    /** Takes a session's trust card down, without reading anything: the switch went off, or the
     *  session now runs where the check does not apply. */
    private dropTrustCard;
    /** Whether the session's Claude runs without the person's settings (`isolate`); false for a
     *  session whose folder is not known, which has no engine config to read. */
    isolatedSession(sessionId: string): Promise<boolean>;
    /** The session's trust state as the dock asks for it when the session opens, before any turn,
     *  so a Trust there lets the first turn load everything. Runs the same check a spawn would,
     *  from the session's cwd and engine config, without spawning; with the switch off, or under
     *  `isolate`, it only takes a card down. */
    checkTrust(sessionId: string): Promise<{
        ok: boolean;
    }>;
    /** The dock card's Trust action: adds the folder the session's card names to the plugin's
     *  trust list and clears the card. The folder comes from the card the server raised, never
     *  from the request. A running process keeps its spawn; the next turn starts one that loads
     *  the folder's settings. */
    trustFolder(sessionId: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    /** A process for `sessionId` ended, or is about to: every task on its list that had not ended
     *  is marked stopped and named on the session's card, since the CLI sends no frame for work its
     *  own exit ends. Idempotent: a second call for the same exit finds nothing live. Publishes only
     *  when something stopped. Never keeps a process alive; it runs after the decision to end it.
     *  `byPerson` (their Stop killed the process) still marks the rows but raises no card: the person
     *  asked for the stop and needs no notice of it (owner, 2026-12-02). Only rows started before
     *  `before` are this exit's: a respawn's replacement owns the newer ones. */
    noteExitStopped(sessionId: string, byPerson?: boolean, before?: number): void;
    /** Every process's exit callback. Names the background tasks the exit took (none when the
     *  person's own Stop killed it), and when the registry still holds this process, drops it and the
     *  session's task list. On a respawn the replacement is registered before the old process ends
     *  and may already have started tasks in the shared list, so only rows older than the
     *  replacement are the old process's to stop. */
    processExited(sessionId: string, key: string, p: ClaudeProcess): void;
    /** One finished hook into the session's log, dropping the oldest past `HOOK_RUNS_KEPT`. */
    noteHookRun(sessionId: string, run: HookRun): void;
    /** The session's kept hook runs, oldest first. Empty for a session this adapter never ran. */
    hookRunsFor(sessionId: string): Array<HookRun>;
    /** The session's live tasks, oldest first, for the Tasks tab. Empty without a process. */
    liveTasksFor(sessionId: string): Array<LiveTask>;
    /** Ask the CLI to stop one task. The reply is the CLI's: an error for a task it no longer has.
     *  On success the row goes at once: the `killed` and `stopped` frames that follow reach the
     *  translator only inside a turn, and a Stop clicked between turns would otherwise show a row
     *  the CLI has already ended until the next prompt. */
    stopTask(sessionId: string, taskId: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    /** The tail of one background shell or Monitor task's output (the CLI caps it at 8 KiB). On a
     *  subagent task the CLI answers an error, which is returned as the text. */
    taskOutput(sessionId: string, taskId: string): Promise<{
        ok: boolean;
        output?: string;
        error?: string;
    }>;
    /** The plugin load errors this session's last init frame reported, for the panel. */
    pluginErrorsFor(sessionId: string): Array<PluginLoadError>;
    /** The plugin warnings this session's last init frame reported, for the panel. */
    pluginWarningsFor(sessionId: string): Array<PluginLoadError>;
    /** The open prompts, keyed by dsh session id, for the browser's background notices. */
    awaitingSnapshot(): Record<string, AwaitingRow>;
    /** The open prompts across every mount, which is what `/awaiting` and the `awaiting` event
     *  serve: a box's session holds its prompt on the box's instance, so the root's own map alone
     *  would miss it. On a box with one mount this is `awaitingSnapshot()`. */
    awaitingAll(): Record<string, AwaitingRow>;
    /** The running turn's figures for the status row, read from the session's mount, or the empty
     *  object when no turn is running (the adapter drops the record the moment a turn ends). The
     *  ages are relative to now; the tab adds the time since it received the body. `thinkingMs` is
     *  how long the open thinking burst has run, absent when none is open; `idleMs` is the time
     *  since the last frame of model output; `tool` says a call is in flight; `relayName` and
     *  `relayMs` name the dsh tool a parked turn waits on and for how long. */
    liveTurnReply(sessionId: string): LiveTurnReply | Record<string, never>;
    /** A session's turn records from its mount, oldest first, with their sums. An empty list is
     *  "no records to hand out right now", which the tab treats as nothing to replace: the buffer
     *  is empty for a moment after a restart until the saved records load. */
    turnsReply(sessionId: string): TurnsReply;
    /** The aside ring, the login card, the fallback note and the steer card for one session, each
     *  read from the mount that holds it: the ring, the login need and the fallback live on the
     *  session's owner, the waiting steers on whichever mount has its live process (the root when
     *  none is live, since a held steer sits on the mount that took it). */
    asidesReply(sessionId: string, touch?: boolean): AsidesReply;
    /** The next prompt the CLI predicted after this session's last turn, from the mount that runs
     *  its process; null when there is none, the process is gone, or a prompt went out since. */
    suggestionFor(sessionId: string): SuggestionRow | null;
    /** When the idle watchdog would end the session's process (null: not armed), from the mount
     *  that runs it, with the configured timeout so the tab can draw the countdown. */
    idleReply(sessionId: string): IdleReply;
    /** The permission mode info the capsule draws, from the session's mount, with the pickable modes
     *  under the `modes` name the client reads. */
    permissionModeReply(sessionId: string): PermissionModeState;
    /** Everything a tab needs the moment its event stream opens: the tab-wide awaiting map always,
     *  and for the open session its live turn, asides, idle deadline, turn records and permission
     *  mode. Hints are not here: the tab reads them on mount already. A reconnect gets the same
     *  snapshot in place of a replay, since every kind is a current value. */
    snapshot(sessionId: string | null): Array<OmcEvent>;
    /** The tab-wide awaiting map to every stream, merged over every mount: a prompt opened or
     *  answered anywhere. A mount publishing only its own map would make a tab forget the root's
     *  prompts on the next box event. */
    private publishAwaiting;
    /** Hand a finished turn or an open prompt to the phone notifier, which sends it after the box's
     *  delay unless the prompt with `requestId` was answered, or a prompt or steer went to the session,
     *  by then. Does nothing while phone notices or this event are off; the notifier reads the
     *  switches itself. `detail` is read at send time and only when the person opted in to it. */
    private notifyLater;
    /** The asides body for one session to its streams, read from the session's mount. A publish
     *  does not re-arm hold timers (`touch: false`); only the card's own read does. */
    private publishAsides;
    /** A session's turn records to its streams. The page reads them only while its stream is down, so
     *  whatever changes them calls this. Nothing is built for a session nobody has open: a boot reads
     *  back every session at once. */
    private publishTurns;
    /** The idle deadline for one session, coalesced to once a second: the turn loop re-arms the
     *  watchdog on every frame. `key` is the session id, except the aux decide stream's `aux-`
     *  keys, which share the map and reach no tab. */
    private publishIdle;
    /** The permission mode state for one session to its streams: after a pick, a restore or a
     *  spawn, which is when `liveMode` changes. */
    private publishPermissionMode;
    /** What a second opinion reads for one session: the CLI's diff, a new file's text on the session's
     *  box under the checkout root (the diff names paths relative to it, not to the cwd; asked only
     *  when a new file is read), and dsh's model service. */
    private opinionDeps;
    /** The CLI's working-tree diff (`get_workspace_diff`) for a session with a live process. */
    workspaceDiff(sessionId: string, timeoutMs?: number): Promise<WorkspaceDiffReply>;
    /** The permission rules and hooks a session's live process actually loaded
     *  (`list_permission_rules`, `get_hooks_listing`), read-only. Both or neither: the readout is one
     *  section pair and a half-answer would read as an empty half. */
    permissionReadout(sessionId: string): Promise<PermissionReadoutReply>;
    /** The model the skill report's one-shot names: the live process's, else `titleModel`, else,
     *  with that left empty, the one the session's log says it runs on here. Undefined leaves the
     *  CLI's own default: a log that cannot be read, or that names no model of this provider. */
    skillReportModel(sessionId: string): string | undefined;
    /**
     * The CLI's own context breakdown (`/context` in the TUI) for a session with a live process;
     * answered between turns as well as inside one. 5 s: the CLI replies at once when it reads stdin.
     */
    /** The CLI's own skill report (`/skill-doctor`, the same code path as `/plugin stats`): what each
     *  skill costs in context and how often it has run. A throwaway one-shot in the session's
     *  workspace cwd so project skills show, reading the raw `result` frame; it spends no model tokens
     *  (the command is synthetic, measured 2026-09-19 returning at 2.3 s with no model turn). Not a
     *  control request, and not `prepare`'s purpose branch, which forces a scratch cwd. */
    skillDoctor(sessionId: string): Promise<SkillDoctorReply>;
    /** The SDK's `initialize` request, once per process this adapter starts or adopts: asks the CLI
     *  to write a one-line progress summary into each subagent's `task_progress`, and, unless the
     *  `promptSuggestionsOff` hint is set, to predict the next prompt after each turn
     *  (`prompt_suggestion` frames, one small cached model call per turn). The reply (the command
     *  catalog the init frame already carries) is not used; a failure is logged and the session
     *  runs as before. Sent after the hints read, so the first prompt may go out first; probed both
     *  orders on 2.1.304 (2026-10-20) and the CLI applies the preference either way, and again on a
     *  second request. A slow boot can outlast the reply timeout and log a warning for a request the
     *  CLI did apply; harmless. A suggestion still arrives only on the CLI's own terms (see
     *  `ClaudeProcess.suggestion`). */
    sendInitialize(proc: ClaudeProcess): Promise<void>;
    /**
     * Wire the per-process hooks that outlive any one turn: the suggestion traces and the CLI's
     * session name following into dsh. One place for the spawn, adopt and reattach sites, which
     * carried three copies of the suggestion pair before the title hook made it three triples.
     * Not every process is hooked again after a hot reload (an SSH hold, a child of dsh), so each
     * hook asks for the instance mounted at that moment: the one that set it may be gone, and what
     * it remembers of the session is old.
     */
    hookProcess(proc: ClaudeProcess, sessionId: string): void;
    /**
     * dsh's session takes the name the CLI reported, unless it already has it. Without a title
     * service (a dsh without the bundle) or a live session nothing happens; a rename the service
     * refuses (the session closing under it) is logged, not thrown, since this runs off a readline
     * hook with no caller to answer.
     */
    renameDshSession(sessionId: string, title: string): void;
    /**
     * The other direction, checked at each prompt: a name someone typed into dsh (source `user`,
     * never dsh's generated or fallback title, which would overwrite the CLI's own auto title with
     * the first prompt's words) goes to the CLI as `rename_session` when it differs from the last
     * name this process reported or was sent. `proc.title` is set once the CLI has answered,
     * accepted or refused (a refusal of this name is not worth repeating at every prompt); a
     * request that never gets an answer leaves it unset, so the next prompt tries again. The
     * `session_title_changed` echo that can land before the answer is harmless either way:
     * `renameDshSession` finds dsh already holding that name and changes nothing.
     */
    syncTitleToCli(proc: ClaudeProcess, sessionId: string): void;
    /**
     * Send Claude's own `/compact` as the session's next prompt, the way the agent-scoped
     * `/compact` from `mountCompactOverride` does: a user message through the agent, so dsh opens
     * a turn and the transcript shows `/compact` as the bubble you sent. The CLI expands it as the
     * terminal would.
     * Fails when the session cannot be reached (dsh unloaded it and refused the resume).
     */
    compactNow(sessionId: string): Promise<{
        ok: boolean;
        error?: string;
    }>;
    /** Ask the CLI how many tokens this session's context window holds, bank the figure for dsh's context ring under both the spec and CLI model names, and flag an assumed-behind window when this box runs behind a proxy. */
    contextUsage(sessionId: string): Promise<ContextUsageReply>;
    /**
     * `/temporary`: toggle "keep no Claude transcript" for the current dsh session. Registered here,
     * from the first init frame, because at apply() the commands service is not up yet and the
     * optional lookup returns nothing. The next process for the session starts with
     * --no-session-persistence; a live one is replaced by the spec change.
     */
    registerTemporaryCommand(commands: NonNullable<PluginContext["commands"]>): void;
    /**
     * `/ultracode [on|off|status]`: Claude Code's ultracode for this session, switched inside the
     * running process with `apply_flag_settings` and remembered for the next one. With no argument
     * it flips. dsh's command handler answers at once and cannot wait for the CLI, so the reply
     * says the request went out and `status` reports what the CLI read back: on, off, or that the
     * model does not offer it (the CLI answers `success` there too and changes nothing, probed on
     * 2.1.293 with haiku).
     */
    registerUltracodeCommand(commands: NonNullable<PluginContext["commands"]>): void;
    /**
     * Send a session's ultracode setting to its process and record what the CLI reads back. A
     * session nobody has set is left alone, so a process keeps whatever its own settings gave it.
     * Never throws: a refusal or a silent CLI leaves the setting unconfirmed, which `status` says.
     */
    applyUltracode(proc: ClaudeProcess, sessionId: string): Promise<void>;
    /**
     * `/btw <question>` asks Claude a side question over the `side_question` control request, which is
     * answered off the transcript. The pending entry lands in the ring at once so the client bubble
     * can show the question with a spinner; the answer or error fills in when the control response
     * arrives. Fire and forget: the command returns before Claude answers.
     */
    /**
     * The live process behind a dsh session, whichever mount spawned it. The registry is shared by
     * every instance and keyed by provider, and `/btw` is registered once, on the main mount: a
     * session on an SSH box lives under that box's provider id, so the main mount's own key misses it.
     */
    /** The instance whose aside ring the route and the bubble read: the main mount, else this one. */
    asideOwner(): ClaudeCodeAdapter;
    /**
     * The session's live process, spawned again with `--resume` from its last turn's options when
     * the idle eviction (or a crash) took it, so a side question does not need a turn first. No
     * prompt is written: the process waits on stdin like any settled one. Undefined when this
     * mount never ran a turn for the session since dsh started, when a turn is running (the live
     * process answers then), or when the spawn fails; the failure is logged. `signal` stops a wait
     * in the memory gate; without one the wait gives up after REVIVE_WAIT_MS.
     */
    revive(sessionId: string, signal?: AbortSignal): Promise<ClaudeProcess | undefined>;
    /** When the session's live Claude process started, in ms; undefined when none is alive. The
     *  Tasks tab lists only the session crons made since, as the earlier ones died with their process. */
    processStartedAt(sessionId: string): number | undefined;
    /** The live process for a session, by exact registry key, else by the `:sessionId` suffix so a session survives across mounts; undefined when none is alive. */
    processFor(sessionId: string): ClaudeProcess | undefined;
    /**
     * The mount holding a live process for this session, or undefined. With two, the one whose
     * process is mid-turn (busy, claimed, parked or relaying), so a steer, a relay and the live turn
     * reach the loop that runs the turn; else the one still doing work no turn shows (`workingFor`: a
     * background task or a schedule kept when the session moved accounts), so the Tasks tab, its Stop
     * and its output reach that task; else the one the session's selected model names; else the
     * first found. The cheap half of `ownerFor`: a map walk, no session read. For a poll that only
     * reports on a live process (the steer card, once a second per open session) it is the whole
     * answer, and it spares the event-log snapshot `ownerFor` falls back to for a session with
     * nothing running.
     */
    ownerIfLive(sessionId: string): ClaudeCodeAdapter | undefined;
    /** The live mount `ownerIfLive` picks, with the working-process preference only when `working`.
     *  Without it the answer is the mount whose loop runs the session's turns: the one mid-turn, else
     *  the selected model's. */
    private liveOwner;
    /**
     * The mount whose process the session's turns run on, for the permission mode: the one mid-turn,
     * else the selected model's, else what `ownerFor` answers. Unlike `ownerFor` it skips a process
     * kept on the old account for its background work, whose launch mode says nothing about the next
     * turn: answering from it showed its mode on the shield and sent a pick's live switch to it.
     */
    modeOwnerFor(sessionId: string): ClaudeCodeAdapter;
    /** Whether any mount still runs a live Claude process for the session. */
    hasLiveProcess(sessionId: string): boolean;
    /**
     * The mount a session belongs to: the one whose live process it is (the selected model's when
     * two mounts run it), else the one its selected model names, else this one.
     *
     * The panel's routes are registered once, by the default mount, but a session on an SSH box's
     * model runs under that box's instance. A control request written from the wrong instance is
     * never answered. `resolveControl` only knows the waiters of the adapter whose stream loop reads
     * that process, so every route that asks a session's process something has to be dispatched
     * here first, or the panel reports "no live Claude process" for a session that has one.
     */
    ownerFor(sessionId: string): ClaudeCodeAdapter;
    /** Record a side question in the session's aside ring (evicting the oldest session when the ring is full) and send it to the CLI through the mount that owns the process; the answer or error is written back onto the ring. A blank `question` with a `quote` asks Claude to explain the passage; the ring keeps the blank. */
    askSideQuestion(sessionId: string, question: string, context?: string, quote?: string): void;
    /** Save (or clear, when the text is blank) an opening prompt for a session or for `default`. */
    setStarter(key: string, text: string | undefined): void;
    /** An answer or a dismissal changed a session's aside ring: save it, so it survives a restart,
     *  eviction or hot reload, and tell the session's tabs, whose own read is 30 s apart. */
    persistAsides(sessionId: string): void;
    /** Inline tool text unless the Settings switch, or failing that the config, asks for rows. */
    toolsInline(): boolean;
    /**
     * Whether rows are the default on this dsh, when neither the Settings switch nor the config says.
     * True once the probe has passed: the text streams live between dsh's cards and the announced
     * rows survive a reload, so the plugin looks like every other provider in dsh. False until the
     * probe answers, so the first turns of a process never write rows a dsh cannot load. A
     * dsh that starts refusing the shape locks the probe and this falls back to inline on its own.
     */
    private rowsByDefault;
    /** What the Settings switch shows: the mode in force, and whether rows are open to it at all. */
    toolModeInfo(): Promise<ToolModeInfo>;
    /** Set the mode on every mount at once, so a session on a box's model follows the same switch. */
    setToolMode(mode: ToolMode): Promise<ToolModeInfo>;
    /** The terminal-sync flag for the info route, surfaced to the panel's status line. */
    terminalSyncInfo(): {
        enabled: boolean;
    };
    /** What the Settings switch shows beside its hint: the `spawn` key from the plugin config, which
     *  wins over the switch, and whether this platform runs a keeper. Fixed until dsh restarts. */
    spawnModeInfo(): SpawnModeInfo;
    /** Turn terminal sync on or off for every mount. Off stops each mount's watchers and drops any
     *  queued mirror; on lets the next sweep pick loaded sessions back up. */
    setTerminalSync(enabled: boolean): Promise<{
        enabled: boolean;
    }>;
    /** What the /tune thinking selector shows: the budget this plugin last set for the session, or
     *  `undefined` when it has set none and the session runs on its own default. */
    thinkingInfo(sessionId: string): {
        tokens: number | null | undefined;
    };
    /**
     * Set a session's live thinking budget with a `set_max_thinking_tokens` control request: null keeps
     * the session default, 0 turns extended thinking off, any positive integer caps it. The CLI reads
     * stdin during a turn; between turns the line is queued and answered when the next turn opens. The
     * value is stored only after the process accepts it, since a dead process cannot apply it.
     */
    setThinkingBudget(sessionId: string, tokens: number | null): Promise<{
        ok: boolean;
        tokens: number | null;
        live: boolean;
        error?: string;
    }>;
    /** Register the /btw command that asks Claude a quick side question without interrupting the turn; a no-op once that command is already bridged. */
    registerAsideCommand(commands: NonNullable<PluginContext["commands"]>): void;
    /** Subagent sessions a wake reached through their parent a moment ago, shared by every adapter
     *  instance in the process (dsh can mount the plugin twice at boot, and each instance adopts the
     *  same keeper). The direct wake is deduplicated by the turn it opens at once (`proc.busy`); this
     *  one resolves the parent and cold-resumes the child first, so two wakes in the same moment would
     *  both get through without it. */
    static readonly wokeThroughParent: Set<string>;
    /** Two boots closer than this are a crash loop, not a restart. */
    static readonly BOOT_BACKOFF_MS = 60000;
    /**
     * After a dsh restart, sessions that had a turn running get a prompt to continue, so the user
     * does not have to come back and poke each one. Sessions with a live (adopted) process are a
     * hot reload, not a restart, and are left alone.
     */
    resumeInterrupted(path?: string): Promise<string[]>;
    /** Node's spawn, or dsh's subprocess seam when configured and mounted. */
    /** Where a session's keeper lives: one directory per provider id and dsh session. */
    keeperDir(sessionId: string): string;
    /**
     * What this instance adds to a local Claude's environment: its config dir when it has one, this
     * box's panel login as CLAUDE_CODE_OAUTH_TOKEN for the default instance (a second instance keeps
     * its own login, which is what a second instance is for), isolate's set when the spec says so,
     * and the variable that turns its own instruction files off. `instructionEnv` comes off the spec like
     * `isolate`: the environment is fixed at spawn, so the caller reads the decision and the key off
     * one snapshot.
     */
    localEnvOverride(firstParty?: boolean, window?: number, routed?: boolean, isolate?: boolean, instructionEnv?: Readonly<Record<string, string>>): Record<string, string> | undefined;
    /** Masks the secrets this plugin itself puts in a Claude's environment, which dsh's own does not
     *  hold. Looked up on every use: the bridge starts after the constructor, and a login can change
     *  while a session runs. Every box's token counts, since a workspace on an SSH box runs under the
     *  default mount with that box's login. */
    private maskHanded;
    /** What a `claude` started on `host` is handed: the box's panel login, withheld from a turn
     *  proven to go to a router there (as `localEnvOverride` does here), and the spec's window. */
    private farEnv;
    /** The child env a keeper hands Claude: dsh's environment plus the plugin's additions. */
    keeperEnv(firstParty?: boolean, window?: number, routed?: boolean, isolate?: boolean, instructionEnv?: Readonly<Record<string, string>>): Record<string, string>;
    /** What a keeper on this machine is told to run. Writes the prompt file the arguments may name. */
    keeperStart(sessionId: string, spec: ClaudeProcessSpec, command: string, args: Array<string>, cwd: string): KeeperSpec;
    /** Spawner for one session: keeper mode needs the session to place and name the keeper. A spec
     *  with `child` set runs as dsh's child whatever the switch says now: the spec is the decision
     *  `prepare` made for this process. */
    spawnerFor(sessionId: string | undefined, spec: ClaudeProcessSpec): Spawner;
    /**
     * Start the far `claude` in a hold on `host` (see hold.ts) and attach to it. The record is what a
     * restart reattaches from, so it is written before the first byte is read; a failed start ends the
     * handle through its stderr and exit, as a local spawn error would.
     */
    holdOn(host: string, cwd: string, sessionId: string, spec: ClaudeProcessSpec, command: string, args: Array<string>): SubprocessHandle;
    /** What runs a hold's scripts on `host`: ssh. A field so a test can play the box. */
    runnerFor: (host: string) => RunOnBox;
    /** Write a hold's record under `key`. A failure (a full disk here) is logged: unhandled, it would
     *  end dsh, and all it costs is a line shown or sent again after a restart. */
    private keepHold;
    /** Attach to a hold and keep its record current: at once for a message to Claude, which a box out
     *  of reach leaves nowhere else, and at most once a second for the rest. */
    attachHold(run: RunOnBox, record: HoldRecord): SubprocessHandle;
    /**
     * At boot, reattach to the holds this instance left on SSH boxes. A hold whose cli has ended
     * delivers its exit line at once and drops itself; one still running is registered like an
     * adopted keeper, with the same wake and bridge reconnect.
     */
    adoptHolds(): Promise<void>;
    /** Whether a keeper directory with a spec and no record belongs to a keeper still coming up:
     *  another dsh's, or one a process of this dsh waits for (a hot reload during its start), or the
     *  server of this same profile (`keeperHolder`). One of a dsh that is gone is not: nobody would send its Claude the prompt. */
    private isStarting;
    /**
     * At boot, reattach to keepers whose Claude process is still alive (a dsh restart left them
     * running) and register them as this instance's processes. One with output waiting gets a
     * drain turn so what Claude did during the gap shows up without anyone typing. `only` limits the
     * pass to those keeper directories (a retry of ones left to another dsh). Returns the directories
     * left because another live dsh holds them, and on a full pass looks at those again for a minute,
     * in case the holder was a dsh still shutting down for a restart.
     */
    adoptKeepers(only?: Set<string>): Promise<Set<string>>;
    /** The pass itself. `picked` runs once only folders of ended Claudes are left: a busy day leaves
     *  hundreds, and clearing them can take a minute on a loaded computer. */
    private adoptPass;
    /** Every `everyMs` for `tries` looks, adopt the keepers a boot pass left to another live dsh once
     *  that dsh has exited: a restart whose old server was still shutting down when this one booted.
     *  Stops when this instance's scope is disposed, so a short-lived second dsh (`dsh web --help`)
     *  never comes back for them. Keepers whose holder outlives the minute stay theirs. */
    readoptLeft(left: Set<string>, everyMs?: number, tries?: number): Promise<void>;
    /** Claude outlived dsh and has written nothing since: what was cut may be a notice that dsh had
     *  queued and not started. Answers whether one was there and runs now. */
    private startWaiting;
    /** Mark a session whose notice was just sent, as its turn will: dsh can go down before that turn
     *  starts, and then only the mark makes the next dsh look at the session again. */
    private markWaiting;
    /** Take a session's mark out of the busy file: no turn of it is running. */
    private markIdle;
    /** The busy file as this instance's first adoption found it, read once and kept. The boot resume
     *  takes the file at 10 s, while `readoptLeft` keeps adopting for a minute; a fresh read on a
     *  later pass would find it empty and leave a turn that was running at shutdown un-woken. */
    busyAtBoot(): Promise<ReadonlySet<string>>;
    private bootBusy;
    /** After a boot reattach: a session whose turn was running when the last dsh went down (its busy
     *  mark is still set) is woken with the reconnect notice to show what it did meanwhile, or with
     *  the restart notice when its Claude never got the prompt. One whose
     *  turn had ended, by a Stop, an abort or on its own, gets no "continue": a wake here opened a
     *  turn nobody asked for (2026-11-16: a subagent its parent had interrupted resumed its cancelled
     *  task). A reply Claude finished on its own in the gap (a background task done, answered) is
     *  still shown, with the background-task notice the live `onIdleResult` wake sends: that wake
     *  also fires on the replay, but before dsh's agent is up, and does not retry. Anything else it
     *  queued is read by the next turn. `interrupted` is read before the boot resume clears the file. */
    reattachWake(proc: ClaudeProcess, sessionId: string, interrupted: ReadonlySet<string>): void;
    /**
     * dsh threw a session's waiting messages away. When it did so because it is closing the session's
     * agent, on its way down or to unload it, write down which, for the next load. A row a person
     * deleted, or a cancel that means the queue too, finds the agent open and stays thrown away. A
     * steer Claude was handed already is not waiting, and this plugin's own notices are said anew.
     *
     * Messages behind a running turn or a compaction would have run by themselves. Behind a Stop
     * they would not: those are `parked`, and go back without starting anything.
     */
    private keepWaiting;
    /** At boot: put back what waited in each session when dsh went down (`keepWaiting`). */
    restoreWaiting(everyMs?: number, tries?: number): Promise<void>;
    /** One session's share of `restoreWaiting`: behind the notice that continues its cut turn, once
     *  dsh has its agent. After `tries` looks the entry is left where it is: the session may belong
     *  to another dsh on this state folder, or be archived for now, and its age removes it. A
     *  subagent's agent comes back only through its parent. */
    private restoreWaitingIn;
    /** Keep the list of a session's running dsh jobs (`lost-jobs.ts`) in step with dsh's log. A job
     *  dsh ends because it closes the session stays on it: nobody is told of that one. */
    private followJob;
    /** How long dsh has to outlive a job a signal ended before that job counts as reported. */
    killedJobMs: number;
    /** Cross off a job a signal ended, unless its session is closing: then it stays to be told. */
    private forgetKilled;
    /** At boot: tell each session which of its dsh jobs went down with the last dsh. */
    tellLostJobs(everyMs?: number, tries?: number): Promise<void>;
    /** One session's share of `tellLostJobs`, behind the notice that continues its cut turn. One that
     *  was stopped gets the message in its queue, where it starts nothing; a stopped subagent dsh has
     *  not loaded gets it at its next load. Told or not, no job is started again. */
    private tellLostJobsIn;
    /** Every 2 s for a minute: a reply waiting in an adopted process's queue opens a dsh turn, and the
     *  answer says whether a turn took it (that wake, or a prompt that got there first). A
     *  `system` notice on its own is no reply and wakes nobody; the next turn reads it. The one
     *  notice that wakes is `task_notification`, a background task that finished while dsh was away.
     *  `ready` narrows what counts as worth a wake (default: any turn output). `turnsBefore` is the
     *  count of turns this dsh had read from the process: 0 right after a restart, where the idle wake
     *  can be done before the first look. */
    drainAdopted(proc: ClaudeProcess, sessionId: string, everyMs?: number, tries?: number, text?: string, ready?: () => boolean, turnsBefore?: number): Promise<boolean>;
    /** Whether the scope `apply` mounted this instance in is still live; false once a hot reload or
     *  a toggle disposed it, while a step it was streaming may still be running. */
    scopeActive(): boolean;
    /**
     * A step streaming from this instance died after a hot reload replaced it (see the end of
     * `turn`). Waits for an active instance to be mounted for this provider, a toggle can leave none
     * for a while, and hands the session to it. Past the wait the busy mark stays for the next boot's
     * nudge.
     */
    resumeAfterReload(sessionId: string, everyMs?: number, tries?: number): Promise<void>;
    /**
     * Resume a session whose step a hot reload cut short, on the instance that replaced the one it
     * ran on. A Claude process still alive kept working into its queue (the keeper survives a
     * reload), so it is drained the way an adopted keeper is; a dead one gets the reload notice, and
     * that turn resumes Claude's session from its transcript. A turn already running (someone
     * typed) needs nothing. The busy mark is left alone: the turn that follows sets and clears it.
     */
    takeOverReloadedTurn(sessionId: string): Promise<void>;
    /**
     * After a reattach, the surviving Claude still holds an MCP session against the previous dsh's
     * bridge. The bridge keeps no per-client state, so that session answers again as soon as dsh has
     * a live agent for the session; but a process that called a dsh tool while dsh was down has
     * dropped the server, and only `mcp_reconnect` brings it back. A mount with no bridge of its own
     * (non-default instance) has nothing to reconnect to; on the default one a bridge still mounting
     * is waited for. The reconnect is sent only while dsh has a live agent for the session: before
     * that the bridge answers 404, and a failed `mcp_reconnect` turns a server that was still
     * connected into a failed one that stays failed. While the bridge has a call of the session open
     * (it holds calls until the agent is back, so after a restart the cut turn's call often still
     * is), the reconnect waits: it would close the connection and fail that call. Looks every
     * retryMs for attempts tries, then leaves it owed (`bridgeStale`) to the next turn, which is
     * when an agent exists; a turn that starts while these retries still run reconnects before its
     * prompt. True once reconnected, or when a call left open shows the server is talking to us.
     */
    reconnectBridge(proc: ClaudeProcess, sessionId: string, retryMs?: number, attempts?: number): Promise<boolean>;
    /** An owed reconnect is made at a turn boundary, when dsh does have the agent. */
    reconnectIfStale(proc: ClaudeProcess, sessionId: string): Promise<void>;
    /** The box a session's turn runs on (an SSH box, or a remote workspace's host), or undefined for a
     * local turn. Mirrors prepare()'s targetHost so a logged-out error names the right machine: a
     * purpose one-shot (title/compaction) always runs on the local claude for the default provider. */
    hostLabelFor(sessionId: string | undefined, purpose?: string): string | undefined;
    /** The function that spawns a session's claude: over SSH for an ssh box, over SSH on the box for a remote-workspace cwd, else the local seam or node spawner with this box's login. `child` picks the seam or node; a one-shot with no session passes none and gets the seam only under `spawn: dsh` in the config, as before the switch existed. */
    spawner(firstParty?: boolean, child?: "node" | "dsh", window?: number, routed?: boolean, isolate?: boolean, instructionEnv?: Readonly<Record<string, string>>): Spawner;
    /** Let this instance's live processes keep dsh running, or not. */
    private holdProcesses;
    /** Whether this instance's scope is gone and no other one took its place, so nothing would let go
     *  of a process registered now. */
    private leftAlone;
    /** Kill this instance's live processes and drop them from the shared registry: called when an SSH
     * box is removed from the panel, so its remote `claude` sessions do not outlive the mount. */
    disposeProcesses(): void;
    /**
     * The one-shot title call, its answer passed through `cleanTitle` before dsh takes the first
     * line of it. The answer is held until the call finishes and goes out as one text block, so
     * every block chunk of the call itself (text and reasoning alike) is dropped, which keeps the
     * new block's index from colliding with one already sent. Other chunks (usage) and the finish
     * pass through; a call that fails sends its finish and no text.
     */
    titleOneShot(options: GenerateOptions<string>): AsyncGenerator<StreamChunk>;
    /** The stream entry point: answer a session-title request directly, run a one-shot when there is no resume path, otherwise delegate to the persistent turn loop. */
    stream(options: GenerateOptions<string>): AsyncGenerator<StreamChunk>;
    /**
     * Hold a local spawn until the memory gate finds room (only while Settings → Memory is switched
     * on; otherwise it returns at once without reading memory), naming the wait on the turn's status row
     * meanwhile. Throws an LlmError naming free memory and the reserve when the longest wait passes,
     * and an ABORTED one when the turn is stopped while held; either way a status row the wait made
     * is cleared, since no turn started to clear it.
     */
    admitSpawn(id: string, signal?: AbortSignal): Promise<void>;
    /** Wait until the boot pass has found the Claudes that outlived dsh. A Stop ends the wait and
     *  throws as an aborted turn does. Called only while a pass runs: an await with nothing to wait
     *  for would let a revive slip in between a turn's look at its process and its spawn. */
    pickedUp(pass: Promise<void>, signal?: AbortSignal): Promise<void>;
    /** Reuse the session's process when its spec still matches; otherwise replace it. */
    acquire(options: SessionOptions, forceFresh?: boolean): Promise<Acquired>;
    /**
     * Start a handle on a CLI process that is already running from the totals its last recorded turn
     * reported. The process kept counting while dsh restarted; a handle that starts from zero reads
     * its next result, the session so far, as one turn. A session with turns on record but none
     * carrying totals (written before they were kept) is marked unknown instead. Settles once the
     * stored records are loaded, not on return.
     */
    private carryTotals;
    /**
     * Give a process adopted after a dsh restart the session crons and `/loop` wakes its transcript
     * shows it made, so the idle reaper keeps sparing it: the lines it wrote before the restart are
     * not read again. Only records from `since` on count, the process's own start, since a job made by
     * an earlier process of the session died with it. `box` is where the CLI runs and `proc.cwd` its
     * cwd there. Never rejects; a transcript that cannot be read leaves the holds empty, as before.
     * The adoption paths do not wait on it.
     */
    seedSchedules(proc: ClaudeProcess, box: FsBox, since: number): Promise<void>;
    /**
     * Start a newly spawned, resumed process from the totals the CLI reads back: the transcript's
     * last `cost-state` row (see `costStateOf`). Until that is read, and on an SSH box always, the
     * last recorded turn's totals stand in, which is the same figure whenever the previous process
     * exited cleanly. Never throws. The caller awaits it before the process is handed a prompt.
     */
    private seedTotals;
    /** Where a session's Claude transcript is: on this box under `claudeHome`, or on the SSH box the
     *  turn runs on under that account's `~/.claude`, at the cwd the box really uses. Undefined
     *  without a Claude id or when the box's home cannot be read. */
    transcriptLocation(cwd: string, id: string | undefined): Promise<{
        box: FsBox;
        path: string;
    } | undefined>;
    /** Put every loaded session this instance has run under watch, and poll the ones already
     *  watched, so a session that sits in a tab is followed without having spoken in dsh since dsh
     *  started. The record a turn's end saved says which instance ran it: only that one watches, since
     *  the mirror turns it opens are recognised by that instance alone. A session with no record yet
     *  is watched from its first turn's end. The list is in memory; a watched session costs one
     *  `stat` per sweep, on an SSH box over the shared connection, which is how a box is followed at
     *  all, there being no inotify across ssh. */
    watchLoadedSessions(): Promise<void>;
    /** One sweep's look at a watched transcript: scan when it grew past the baseline. This is the
     *  only way a remote one is read, and for a local one it catches what inotify could not deliver
     *  (a scan that stood down because the session was archived). */
    pollTranscript(sessionId: string): Promise<void>;
    /**
     * Run `start` without the agent whose turn this is. Node hands a turn's async context to every
     * watch, process and timer made in it, and one that outlives the turn then keeps the agent, and
     * the session's whole log, in memory after dsh has closed the session. dsh refuses while its
     * agents service shuts down: `start` runs all the same, as it does with no such service.
     */
    private outsideTurn;
    /** Watch the session's transcript from the end of this turn on, so a terminal that picks the
     *  session up (`claude /resume`) is noticed while dsh sits idle. One watcher per session; the
     *  baseline moves only by scans. */
    watchTranscript(sessionId: string, cwd: string, claudeId: string | undefined): Promise<void>;
    /** Byte offset where the newest foreign exchange begins (its prompt), or the end of the file when
     *  the tail holds no foreign prompt. Reading from here re-scans the latest exchange, which is how
     *  opening a session catches its tab up to the latest. */
    latestExchangeStart(box: FsBox, path: string, size: number): Promise<number>;
    /** The text of the last few assistant messages the dsh log holds, joined, so a mirror candidate
     *  whose signature is already in it is not shown twice. Only the tail is read: a re-shown exchange
     *  is always among the most recent, and scanning the whole log on every scan would not scale. */
    dshRecentText(sessionId: string): string;
    /** The transcript settled after a write: read what landed past the baseline, and when a terminal
     *  finished a turn there, mark the live process stale and open a turn that shows the exchange.
     *  Measured 2026-09-10 on 2.1.268: `--resume` follows the chain the last row belongs to and drops
     *  the other, so once dsh respawns behind a terminal turn its own rows extend that chain; a
     *  terminal that keeps typing forks again, and the next dsh turn takes that fork as the truth. */
    scanTranscript(sessionId: string): Promise<void>;
    /** Scan a session's transcript once for new child turns and mirror them; while a turn streams, only wake the render until the exchange settles instead of re-posting what the render already showed. */
    scanOnce(sessionId: string, w: TranscriptWatch): Promise<void>;
    /** Open one dsh turn that streams a still-running terminal exchange live: the prompt goes out as a
     *  user message through the followup seam, and the turn loop's `streamMirror` fills its reply as
     *  the transcript grows. One stream per session; the running exchange begins at `w.seen`. */
    openStream(sessionId: string, w: TranscriptWatch): Promise<void>;
    /** The reply half of a streamed mirror turn: re-read the exchange, render its blocks, yield the
     *  ones past what has been shown, then wait for a scan to wake it. Ends when the exchange settles
     *  (`done`, set by `scanOnce`) or the hung-turn guard fires. */
    streamMirror(sessionId: string, stream: StreamState): AsyncGenerator<StreamChunk>;
    /** Whether dsh's workspace registry lists the session as archived; false when there is no such
     *  service, so a dsh without one behaves as before. Read through `ctx.get`: the service is not in
     *  `inject`, and a direct property read would throw. */
    isArchived(sessionId: string): boolean;
    /** Open the next mirror turn of a session: one terminal exchange, its prompt as a user message of
     *  its own through the followup seam the wake uses, answered by the turn loop with the reply the
     *  terminal got. One at a time, so each turn is one prompt and one reply; the loop's `finally`
     *  pumps the next. While a turn runs, the exchange waits for that `finally`. */
    pumpMirror(sessionId: string): Promise<void>;
    /** The session's Agent, live or resumed the way a typed prompt resumes it; undefined with a note
     *  in resume.log when neither is possible. */
    agentFor(sessionId: string): Promise<{
        agent: Agent;
        how: string;
    } | undefined>;
    /** Sessions whose wake has said that it waits for dsh's session controller. */
    private readonly controllerAwaited;
    /** Trace a wake that found no agent. Until dsh mounts its session controller (a minute into a busy
     *  boot) that is only a wait, tried again every two seconds: said once per session. */
    private noteNoAgent;
    /** Live processes belonging to this mount; the registry is shared across mounts. */
    ownProcessCount(): number;
    /**
     * Forget everything this adapter remembers about one session, called wherever its process is
     * dropped. Each of these maps used to grow for the life of the process: a session id was added
     * and never removed, so a box that opens a few hundred sessions a week carried every one of them
     * until dsh restarted. Nothing was ever read wrongly, because a dsh session id is not reused, so
     * the cost was memory alone; it is still a leak, and a one-line forget is cheaper than a comment
     * admitting it. `liveTurn` and the idle watchdog are deliberately absent: both are cleared by
     * the turn that owns them, and clearing them from here could drop a turn that is still running.
     */
    forgetSession(sessionId: string): void;
    /** What a session's Claude told this adapter: `forgetSession` without the config, which a
     *  `prepare` still running may have recorded for the process it is about to start. */
    private forgetReports;
    /** Forget what is left of sessions whose Claude ended by itself (a crash, a kill, out of memory)
     *  or was ended by a turn that failed: no reaper sees those. Not at the exit itself, as the turn
     *  that lost its Claude still reads some of it, and the page reads the rest when it stops. */
    private forgetEnded;
    /** The session id inside a registry key this adapter owns. */
    private ownSessionId;
    /** Whether Claude is in the middle of a turn that dsh has none open for, as after a restart until
     *  the session is continued: its command may print nothing for minutes. Believed for as long as an
     *  idle process is kept, so an end nobody saw does not keep it for good. */
    private inOwnTurn;
    /**
     * Whether a settled process still does work no turn shows: a background task (a
     * `run_in_background` Bash, a background subagent) runs while the CLI writes nothing, and a
     * pending session cron or `/loop` wake lives only in this process. Ending it ends or loses that
     * work. Wrong for a task whose end frame never reached a turn: it reads as running until a turn
     * clears it.
     */
    workingFor(sessionId: string, p: ClaudeProcess): boolean;
    /** Kill this adapter's own processes that are dead, or settled and idle past processIdleMs, and
     *  forget their sessions. Runs before each spawn and on every WATCH_SWEEP_MS tick of `apply`'s
     *  sweep; before #241 it ran only before a spawn, so an idle process lived until another session
     *  started one. A process mid-turn, claimed by a turn still preparing it, waiting on a relayed
     *  tool, parked for a steer, running a background task, holding a session cron or `/loop` wake,
     *  or whose CLI wrote turn output within its idle time is never idle. A dsh
     *  child agent (subagent or team member) gets the minutes set under Settings → Finished
     *  subagents instead (1 by default, read from `boxHintsSeen`): it is done once idle, and a swarm
     *  of 20 finished workers held about 6 GB for the full 30 minutes (2026-12-04). */
    reapIdle(): void;
    /** The `refreshBoxHints` read in flight, so a sweep that comes while a slow read is still out
     *  waits on that one instead of starting another. */
    private hintsRead;
    /** Read the box's hints again into `boxHintsSeen`, so the sweep's reap follows a Settings change
     *  within one tick rather than at the next turn's `prepare`. One read at a time; rejects when
     *  the read does. */
    refreshBoxHints(): Promise<void>;
    /** Reap the idle, then kill the longest-idle settled processes until a spawn fits under
     *  maxProcesses. Before each spawn only: the cap is room for the next process, not a target. */
    evict(): void;
    /** `messages` without a prompt that was stopped before it drew a reply. dsh lists it again beside
     *  whatever comes next, and an aside or a terminal's turn must not start that work again. */
    private withoutStopped;
    /** `messages` with what a Stop took back placed after the last reply, where the next prompt is
     *  read from: Claude's own turn may have spoken before the Stop, and dsh logs that as a reply to
     *  them. A turn dsh opened only to show Claude's output leaves them out, so it does not start the
     *  stopped work. A message no longer in the session (rewound) stays gone. */
    private withTakenBack;
    /**
     * How this dsh request continues the session's Claude process, if at all:
     * - `relay`: parked on relayed tool call(s) and dsh brought every result: answer them, keep going.
     * - `steer`: parked after a live steer reached Claude mid-turn, or everything dsh delivers now was
     *   already forwarded and the CLI answered it as a turn of its own: keep translating, write nothing
     *   new (or only the messages Claude has not seen).
     * - `abandon`: parked on relays but dsh moved on without their results: reject them, start over.
     * - `prompt`: a normal turn; steers Claude already got live are dropped from the prompt.
     */
    continuationFor(options: SessionOptions, forceFresh?: boolean): Continuation;
    /** Remember the id of a message with no sender, so a notice that names it sets `noticesSeen`.
     *  Starts the set over at 200 ids, and ignores an empty id. */
    private notePlain;
    /** Leave a mid-step message in dsh's inbox for the park at the CLI's next tool result, where dsh
     *  draws it with what its pre-step adds and openTurn writes it (`steerLines`): the park flag goes
     *  up, it counts in `forwarded`, and a typed one is listed on the steer card as `boundary`, with
     *  its chips. Skips what Claude already has and a message with neither text nor an attachment. */
    private parkOnBoundary;
    /** The messages waiting in a session's next-step inbox; none when the agent cannot be read (a
     *  scope reloading). */
    private nextStepInbox;
    /** Write one mid-turn line to the CLI's stdin whole, marking each of `keys` sent on a good write
     *  so no later delivery repeats them (a line `steerLines` folded delivers its notices' keys too);
     *  `uuid` names the line for `cancel_async_message`. Answers whether it was written: false for a
     *  message with neither text nor image, and for a dead process. Text the person did not type goes
     *  out `isSynthetic` (`relayedNotTyped`). */
    private writeSteerMessage;
    /** Write one line `steerLines` built: the message with the notices folded into it, under the
     *  uuid its own sender gets (a person's carries the typed mark), every key it delivers marked
     *  sent. Answers what `writeSteerMessage` answers. */
    private writeLine;
    /** A copy of a mid-turn message with each file block replaced by the `[File …]` text dsh would
     *  send for it, so the message can go over stdin before dsh assembles a request. Undefined when
     *  it cannot: a file on a dsh without `fileRequestText`, or an image with no attachment store to
     *  load it from; that message waits for the boundary instead. */
    private withFileHandles;
    /** First write of a turn: relay results, unsent steers, or the prompt itself. */
    openTurn(cont: Continuation, proc: ClaudeProcess, prep: TurnPrep): Promise<void>;
    /**
     * Arm the idle watchdog for a stream: `proc` is killed after `timeoutMs` of silence, which
     * defaults to the configured one. Every event re-arms. Not while an approval, a question or a
     * plan review is open for the session (`awaitingInput`, keyed like the main stream): that
     * silence is the person's, and stepping away for an hour killed Claude along with the dialog. Shortly before the kill (60 s, or half the
     * timeout when it is under 120 s) a warning event is queued on the process so the turn loop draws
     * a countdown row; `warn: false` skips that for the aux stream, whose loop has no reasoning lane.
     * A wait longer than a timer holds is cut to the longest one that fits.
     */
    armIdle(key: string, proc: IdleTarget, warn?: boolean, waitMs?: number): void;
    /** Stop the watchdog for a stream: the turn ended, or a tool is running and silence is expected. */
    clearIdle(key: string): void;
    /** Push a stream's deadline out by one full timeout; false when nothing is armed under `key`. */
    extendIdle(key: string): boolean;
    /** Take a flag the target's CLI rejected out of every later spawn for that binary. True when this
     * is the first refusal of that flag, which is the only time a retry can help: the box the turn
     * ran on is the one whose probe was wrong, so the denial is recorded against that box. */
    dropRejectedFlag(proc: ClaudeProcess, options: SessionOptions): boolean;
    /** Ask the CLI to stop what it is running; it answers with a result and stays alive. False when
     *  the request could not be written. With `over`, the CLI has already sent its turn's result: an
     *  idle CLI answers an interrupt with no result at all (probed on 2.1.355), so none is owed, and
     *  waiting for one swallowed the next background reply's wake. */
    private interruptCli;
    /** On a Stop: ask the CLI for this turn's prompt back when Claude has not begun it. An interrupt
     *  stops only what runs, so a prompt just written, or behind a turn of Claude's own, outlived it
     *  and was answered after the Stop (probed on 2.1.250 and 2.1.357). Given up by the CLI, its
     *  messages go out with the next prompt. Nothing happens on a CLI that keeps the prompt: the
     *  interrupt then ends it like any other. */
    private takeBackPrompt;
    /** The finish a step sends: a failure after text is held for the turn's end (`failed-step.ts`). A
     *  refusal reported as a failure is not: that text is never to be shown to a model. */
    private finishOf;
    /** Pass a Stop on to Claude while dsh runs a tool for a turn Claude began on its own: no step reads
     *  then, so `onAbort` is not there to hear it. In a prompt's own turn nothing is sent: Claude waits
     *  for the tool's answer, and the next message brings it. A CLI that does not report where the
     *  prompt stands counts as in the prompt's turn. */
    private stopDuringTool;
    /** What a person reads when Claude exited: how to get it back when it is not installed (any more),
     *  with the raw exit in brackets, else the exit alone. */
    private exitText;
    /** Why a turn that neither finished nor parked ended. */
    endReason(proc: ClaudeProcess, options: SessionOptions, idle: boolean): FinishReason;
    /** The persistent turn loop: drive one session's turn end to end. Stream the chunks, relay
     * tool calls, honor interrupts and usage limits, and yield the finish. */
    turn(options: SessionOptions, forceFresh?: boolean): AsyncGenerator<StreamChunk>;
    /** dsh's todo projection resets to null on every `turn/start`, so the panel empties each message.
     *  Called at the top of an open turn (dsh's invariant rejects a `todo/write` outside one), this
     *  re-appends the last todo list so it persists across messages and, because it reads persisted
     *  session events, across a restart too. Source-agnostic: works for dsh's own todo tool.
     *  Scans from the tail and stops at the newest list, so a long session pays a few events, not all. */
    restoreTodos(sessionId: string): void;
    /** The subagents that go on by themselves, when a prompt came before this lead's own notice after a
     *  usage limit, or after the API throttled them and not their lead. The first thing a lead hears
     *  then is that they failed, and it would hand out their work again. */
    private childrenGoingOn;
    /** The lead's prompt is on its way with `childIds` named, so no later notice names them again. Not
     *  sooner: a prompt that found no Claude goes out a second time and has to name them too. */
    private childrenNamed;
    /** The waits of the instance mounted now. A step can outlive a reload, and a wait armed on the
     *  replaced instance would never end. */
    private currentLimitWaits;
    /** What the waits for a usage reset ask of this adapter (`LimitWaits`). */
    private limitHost;
    /** The plan usage of the box a session runs on, read at most once a minute for all of them. */
    usageForLimit(sessionId: string): Promise<UsageReply>;
    /** Have Claude renew the login of the box this session runs on. */
    private renewLogin;
    /** The model the session's next request runs on; undefined when dsh has not loaded it. */
    private limitModel;
    /** The wait fired. Two things may have changed meanwhile: the session may have been rerouted
     *  to another provider (then the notice would reach a model the limit never touched), and the
     *  account may still be capped (another window, another login, a moved reset). Check both
     *  before the notice goes out; a probe that cannot answer lets the wake try. Extra usage turned
     *  on meanwhile needs no detection: a prompt cancels the wait, and once Claude runs, its own
     *  rate_limit_event says whether credits cover the overflow. */
    continueAfterLimit(sessionId: string, probe?: () => Promise<UsageReply>, holds?: () => boolean): Promise<LimitOutcome>;
    /** The provider a session runs on, resolved the way dsh's session controller does: the newest
     *  pick in its log, else the provider its last request ran on, else the box's default model.
     *  Undefined when the session cannot be read; the default is not guessed then, because
     *  `continueAfterLimit` would drop every limit notice on a dsh without the read. The log read is
     *  deprecated in dsh 0.1.6, and a dsh that drops it would answer undefined for every session,
     *  which routes remote workspaces to the local mount instead of failing. Too quiet to debug from
     *  the symptom, so it says so once. */
    sessionProvider(sessionId: string): string | undefined;
    /** A session's pick no request has run on yet, and the route its last request ran on: the one
     *  read of its log both `sessionProvider` and `modelSwitchPending` make. Undefined without the
     *  session; throws when it cannot be read. */
    private sessionRoutes;
    /** Claude Code's summary for the compaction whose boundary reported `preTokens`, read from the
     *  transcript the CLI writes it into (`src/compact-summary.ts`). Read twice, 700 ms apart: the
     *  boundary frame can reach stdout before the row is flushed. Undefined with no transcript, no
     *  matching row after both reads, or a box that cannot be read, which is logged. */
    compactSummary(cwd: string, claudeId: string | undefined, preTokens: number | undefined): Promise<string | undefined>;
    /** The systemd slice a new keeper for `sessionId` starts in: the Settings → Lighter subagents slice for a
     *  dsh subagent's session, read from the hints the last `prepare` saw (the turn that spawns the
     *  keeper), undefined for a top-level one or when no slice is set. Left out of
     *  the process spec on purpose: a slice only places a keeper as it starts, and moving a running
     *  Claude would mean killing its turn, so a changed slice applies from the next spawn. */
    keeperSlice(sessionId: string): string | undefined;
    /** A dsh child agent's session: a subagent or a team member. dsh settles and disposes it as soon
     *  as it is idle, so nothing is scheduled on it then (`syncCompaction`). */
    isSubagentSession(sessionId: string): boolean;
    /** A model picked since the session's last request that is not the one it ran on. */
    modelSwitchPending(sessionId: string): boolean;
    /** dsh's compaction summary for a Claude session, from Claude Code's own compaction: the one it
     *  made since dsh last compacted, or a `/compact` run now. Undefined hands the request to the
     *  one-shot summarizer; a refusal throws, which dsh logs before it carries on with the step. */
    compactionFromCli(sessionId: string, signal?: AbortSignal): Promise<string | undefined>;
    /** Compact dsh's copy once the agent is idle, after a compaction Claude Code made during a turn
     *  (answered from the pending summary, so no model runs) or one refused mid-turn (answered with
     *  `/compact` on the CLI). Never on a child agent: dsh settles it when it is idle and the parent
     *  waits on that; the child's next turn compacts at its start instead. */
    syncCompaction(sessionId: string, retries?: number): Promise<void>;
    /** Run `/compact` on the session's idle Claude Code, started on the last turn's spec when it is
     *  not running, and read back its summary. Undefined when the CLI could not or did not compact. */
    compactOnCli(sessionId: string, signal?: AbortSignal): Promise<string | undefined>;
    /** The line naming the background tasks an idle reply answers, from the notifications still
     *  queued on `proc`, each by the description the session's task list kept for it. Undefined
     *  when none waits there: Claude replied for another reason, or there is no process. */
    finishedTasksLine(sessionId: string, proc: ClaudeProcess | undefined): string | undefined;
    /** Claude finished a turn of its own (a background task it launched completed) while dsh was
     *  idle. Drop a notice into the session's inbox so dsh opens a turn now and the reply shows,
     *  instead of riding on top of the user's next prompt. */
    wake(sessionId: string, proc: ClaudeProcess | undefined, text?: string): Promise<boolean>;
    /**
     * A prompt turn is starting on `sessionId`: it reads everything the process queued, so drain
     * notices still pending for that output have nothing left to show. Taken out of dsh's inbox they
     * open no turn; left there, each became an empty turn of its own after the one that drew the
     * output (2026-11-15: a restart's background-task wake and reconnect notice landed while the turn
     * for a waiting subagent message was starting, and showed as two blank turns after it). The
     * notice that opened this turn is no longer pending, so `remove` passes over it.
     */
    withdrawDrainNotices(sessionId: string): Promise<void>;
    /** The parent of a subagent's session, and whether a restart notice already waits in its inbox;
     *  undefined for any other session (a fork carries a parent too, but dsh resumes it like any
     *  root). Read from the live session when dsh holds it, else from the log without loading it. */
    subagentLink(sessionId: string): Promise<SubagentLink | undefined>;
    /** Wake a subagent's session through its parent. dsh resumes a subagent only through subagent
     *  routing (`resolveAgent` refuses one: "owned by subagent routing"), so the notice goes as a
     *  message from the exact live parent, which cold-resumes the child from its log on the child's
     *  own model and preset. The child reports back to that parent when it finishes, as it would
     *  have without the restart. `extra`, when given, rides as a second text block in the same
     *  message (the finished-task line beside a wake notice). */
    wakeThroughParent(sessionId: string, child: SubagentLink, text: string, extra?: string): Promise<boolean>;
    /** Send `texts` to a subagent's session as a message from its parent, one text block each,
     *  loading the parent first when dsh had dropped it. False, with the reason noted, when it could
     *  not be sent. */
    sendThroughParent(sessionId: string, parentId: string, texts: ReadonlyArray<string>, note: (line: string) => Promise<void>): Promise<boolean>;
    /** Offer a dsh tool call from the MCP bridge to the session's live turn. Undefined when no turn
     *  can take it (idle process, a relay already pending); the bridge then executes it directly. */
    relay(sessionId: string, toolName: string, args: Record<string, JsonValue>, signal: AbortSignal, toolUseId?: string): Promise<RelayResult> | undefined;
    /** Answer a CLI control request. Permission prompts and questions become dsh dialogs; the answer is written back on stdin. */
    handleControl(event: ControlRequestEvent, options: SessionOptions, prep: TurnPrep, proc: ClaudeProcess, pending: Map<string, AbortController>, tr: Translator): AsyncGenerator<StreamChunk, void, unknown>;
    /**
     * An MCP server's elicitation, shown through dsh's question UI: one question per top-level
     * schema property, the answers sent back as the accept content. A `url` mode (the server wants
     * a browser) and a schema dsh cannot present are declined with a reasoning line saying so.
     */
    elicit(request: NonNullable<ControlRequestEvent["request"]>, requestId: string, options: SessionOptions, proc: ClaudeProcess, pending: Map<string, AbortController>, tr: Translator): AsyncGenerator<StreamChunk, void, unknown>;
    /** Answer one of Claude's tool permission requests. AskUserQuestion and ExitPlanMode go to dsh's
     *  question dialog, full access allows everything else (but refuses what auto mode could not
     *  check), and the rest go to dsh's approval prompt. A dialog that cannot be shown, or is cancelled, answers deny with the reason. */
    decide({ toolName, input, request, toolUseId, agent, signal, accessMode, liveMode, }: Decision): Promise<{
        behavior: "allow";
        updatedInput: unknown;
        toolUseID: string;
        decisionClassification: "user_temporary";
    } | {
        behavior: "deny";
        message: string;
        toolUseID: string;
        decisionClassification: "user_reject";
    }>;
    /** Run one request on a fresh CLI process that exits after its answer, for side calls such as a
     *  session title. No tool activity is shown, and a permission or control request is refused
     *  rather than asked, since nobody is watching a side call. */
    oneShot(options: GenerateOptions<string>): AsyncGenerator<StreamChunk>;
}
export {};
