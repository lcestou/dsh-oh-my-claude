import type { IncomingMessage, ServerResponse } from "node:http";
import type { Branded } from "@deepseek-ai/dsh-brand";
import type { Readable, Writable } from "node:stream";
import type { AdapterRegistrationHandle, ContentBlock, DirectoryRegistrationHandle, GenerateOptions, LlmAdapter, ToolCallId, ToolResultMessage, Message, StreamChunk } from "@deepseek-ai/dsh-llm";
import type { LocaleSettingsReader } from "./locale.js";
/** Mirrors: @deepseek-ai/dsh-skill `SkillInvocationSource` and its `MessageSourceMap` entry: the
 *  source dsh's own skill injection writes, which the chat draws folded. */
declare module "@deepseek-ai/dsh-llm" {
    interface MessageSourceMap {
        "skill-invocation": {
            readonly kind: "skill-invocation";
            readonly name: string;
            readonly form: "instructions";
        };
        /** This plugin's own notice source in a v4 log (dsh 0.1.7 on), where each producer declares
         *  its own kind and the v3 `{ kind: "plugin", plugin }` wrapper is refused. */
        "dsh-oh-my-claude": {
            readonly kind: "plugin:dsh-oh-my-claude";
            readonly form: "notice";
            readonly summary: string;
        };
    }
}
/** Map of providerId → adapter on globalThis (hot-reload cross-plugin process adoption; per-instance). */
export declare const ADAPTER_CURRENT: unique symbol;
/** Map of providerId → timer on globalThis (scoped outside cordis to survive plugin re-instantiation). */
export declare const RESUME_TIMER: unique symbol;
/** One interval per dsh process that puts loaded sessions' transcripts under watch. */
export declare const WATCH_SWEEP: unique symbol;
/** One map per dsh process of Claude Code updaters by box host, and the timer that ticks them. */
export declare const CLAUDE_UPDATERS: unique symbol;
export declare const CLAUDE_UPDATE_TICK: unique symbol;
/** Symbol for the Claude process registry on globalThis (adopted processes across hot reloads). */
export declare const PROCESS_REGISTRY: unique symbol;
/** Per-session turn accounting on globalThis: the route registered at boot must read the buffer a hot-reloaded adapter fills. */
export declare const TURN_RECORDS: unique symbol;
/** The CLI's last slash-command catalog, so a hot-reloaded adapter re-registers the bridge without a new init frame. */
export declare const COMMAND_CATALOG: unique symbol;
/** dsh session ids marked temporary (/temporary): their Claude processes keep no transcript. */
export declare const TEMPORARY_SESSIONS: unique symbol;
/** Per-session permission-mode overrides on globalThis: the panel writes them through the default
 * mount while the mount that spawns the session reads them, so the map cannot be per-instance. */
export declare const PERMISSION_MODE_OVERRIDES: unique symbol;
/** Each session's dsh access mode from its last turn, on globalThis for the same reason: the mount a
 * session's turn ran on records it, and whichever mount answers the shield's route reads it. */
export declare const ACCESS_MODES: unique symbol;
/** The mounts whose boot pass over the waiting messages has begun, kept across hot reloads: from then
 *  on a session's messages go back as soon as dsh loads it. */
export declare const WAITING_SWEPT: unique symbol;
/** Sessions being told about their lost jobs right now, shared by both copies across a hot reload. */
export declare const TELLING_JOBS: unique symbol;
/** Messages by session that a Stop took back before Claude began them, on globalThis: they wait for
 *  the person's next message, and the plugin can be reloaded before that comes. */
export declare const TAKEN_BACK: unique symbol;
/** The agents whose agent-scoped `/compact` is mounted, on globalThis: the registration lives under the agent, so it outlasts the adapter instance that made it and a reloaded instance must find it there instead of mounting a second. */
export declare const COMPACT_OWNED: unique symbol;
/** The same brand dsh-llm puts on GenerateOptions.sessionId, so ids flow through without casts. */
export type SessionId = NonNullable<GenerateOptions["sessionId"]>;
/** Any JSON document; what MCP tool arguments and relay payloads are made of. */
export type JsonValue = string | number | boolean | null | Array<JsonValue> | {
    [key: string]: JsonValue;
};
/** dsh session ids are plain strings on the wire; this is the one place they get their brand. The
 *  brand only marks provenance: every id reaching the adapter came from dsh itself. */
export declare const asSessionId: (id: string) => SessionId;
/** A tool call id for a block this plugin streams (Claude's own ids, or ones this plugin mints). */
export declare const asToolCallId: (id: string) => ToolCallId;
/** A workspace id read back from the plugin's own files, where every one came from dsh's registry. */
export declare const asWorkspaceId: (id: string) => WorkspaceId;
/** Mirrors: @deepseek-ai/dsh-session/lib/types/types.d.ts */
export interface SessionHeader {
    readonly version: number;
    readonly id: SessionId;
    readonly createdAt: number;
    readonly cwd?: string;
    readonly parentSession?: SessionId;
    readonly isSeeded: boolean;
    readonly origin?: "subagent" | "side" | "rewind";
    readonly delegationDepth?: number;
    readonly agentPreset?: string;
}
/** Mirrors: @deepseek-ai/dsh-session/lib/types/index.d.ts */
export interface SessionEvent {
    type: string;
    seq: number;
    time: number;
    data: Record<string, JsonValue>;
    /** `"append"`, or a span of earlier events this one replaces. */
    surfaceOp?: "append" | {
        readonly op: "replace";
        readonly startSeq: number;
        readonly endSeq: number;
    };
    sourceEventSeqs?: Array<number>;
}
export interface Session {
    readonly header: SessionHeader;
    readonly id: SessionId;
    readonly firstLiveSeq: number;
    /** Deprecated in dsh 0.1.6, which permits existing calls and prohibits new ones. The five reads
     * left in the adapter are tracked in notes; `eventAt` and `ownEvents` are gone from this mirror
     * because nothing here ever called them. */
    snapshotEvents(fromSeq?: number, toSeqExclusive?: number): ReadonlyArray<SessionEvent>;
    isOwnSeq(seq: number): boolean;
    get seq(): number;
    /** Mirrors dsh-session `SessionEventMap["tool/result"]`: a tool's result message in its step. */
    append(type: "tool/result", data: {
        turn: number;
        step: number;
        message: ToolResultMessage;
        meta?: JsonValue;
    }, ...opts: Array<unknown>): SessionEvent;
    append(type: string, data: Record<string, JsonValue>, ...opts: Array<unknown>): SessionEvent;
    deriveMessages(): Array<Message>;
    /** The folded `request/header`; `config` is the route the last request ran on, and `tools` is
     *  exactly what dsh offers the model next, so code mode shows only `run_code` there. */
    requestHeader(): {
        config?: {
            provider?: string;
            model?: string;
        };
        readonly tools?: ReadonlyArray<ToolSchema>;
    } | undefined;
    requestContext(): {
        provider?: string;
        model?: string;
    } | undefined;
}
export interface SessionStore {
    enter(session: Session): () => void;
    announce(session: Session): void;
    flush(session: Session): Promise<boolean>;
    get(id: SessionId): Session | undefined;
    list(): Array<Session>;
    on?(event: string, cb: (...args: Array<unknown>) => void): void;
}
/** Mirrors: @deepseek-ai/dsh-session-query `SessionObservation`, the fields a wake reads. A lease:
 *  dispose it when done. */
export interface SessionObservationLease extends Disposable {
    readonly header: {
        parentSession?: string;
        origin?: string;
    };
    readonly events: ReadonlyArray<SessionEvent>;
}
/** Mirrors: @deepseek-ai/dsh-session-query `SessionQueryEngine`, narrowed. */
export interface SessionQueryReader {
    observeSession(sessionId: SessionId, options?: {
        signal?: AbortSignal;
        projectionMode?: "all" | "none";
    }): Promise<SessionObservationLease>;
}
/** Mirrors: @deepseek-ai/dsh-subagent `SubagentRuntime.sendMessage`: steers a message from an exact
 *  live parent Agent to its direct child, cold-resuming a child that is not loaded. */
export interface SubagentMessenger {
    sendMessage(sender: Agent, targetId: SessionId, content: Array<ContentBlock>, options: {
        signal: AbortSignal;
    }): Promise<string>;
    /** Mirrors: @deepseek-ai/dsh-subagent `SubagentRuntime.namesOf`. `self` is `lead` for a root, the
     *  slash-separated path of names for a named child, otherwise the child's Session id; throws
     *  when the agent is not a live tree member. Optional: older mirrors lack it. */
    namesOf?(agent: Agent): {
        self: string;
        parent?: string;
    };
}
/** A model route as dsh-agent's `AgentModel` records it and dsh-llm's call config carries it. */
export interface ModelRoute {
    provider: string;
    model: string;
    reasoningEffort?: string;
}
/** Mirrors: @deepseek-ai/dsh-agent/lib/types/types.d.ts */
export interface Agent {
    readonly id: SessionId;
    readonly session?: Session;
    /** dsh-agent's `AgentModel`: `select` replaces the next step's route for this agent alone and
     *  validates nothing. A selection without an effort drops the effort, so the model's default
     *  applies, and one equal to the recorded route appends nothing. `current` is the route the next
     *  step takes: the newest selection, else the last request's, else the agent's options, and
     *  undefined when none names a model. Optional because the mirror also types agents built some
     *  other way. */
    readonly model?: {
        select(selection: ModelRoute): void;
        current(): ModelRoute | undefined;
    };
    ctx?: PluginContext;
    followup(message: Message): void;
    /** dsh-agent-loop's phase: `running` while a turn is open. Optional because the mirror also
     *  types agents built some other way. */
    readonly status?: string;
    /** Put a message on dsh's steer list: a running turn takes it at its next step, an idle session
     *  starts a turn for it. Optional because the mirror also types agents built some other way. */
    steer?(message: Message): void;
    /** Abort the running turn (dsh 0.1.7). With `keepInbox` the queued and steering messages
     *  survive for the next turn instead of being dropped. Optional: older dsh has no such call. */
    cancel?(cause: {
        kind: "user";
    }, options?: {
        keepInbox?: boolean;
    }): void;
    /** Resolves once no turn or maintenance task is running (dsh 0.1.7). */
    whenIdle?(): Promise<void>;
    /** dsh-agent-loop's pending input. Present on a live ReactLoopAgent; optional because the mirror
     *  also types agents dsh built some other way. `replace` and `remove` answer false once the
     *  message is no longer pending. */
    readonly inbox?: {
        readonly nextStep: ReadonlyArray<Message>;
        /** The queue: what waits for the running turn to end. */
        readonly nextTurn?: ReadonlyArray<Message>;
        replace(messageId: string, message: Message): boolean;
        remove(messageId: string): boolean;
        /** Put a message at the end of a list without waking the agent. */
        append?(target: "next-turn" | "next-step", message: Message): void;
    };
    /** Aborted once dsh closes this agent, before it empties the queue. dsh's types call it private,
     *  and nothing public says it: the log line of that emptying reads the same as a person's delete.
     *  Without it nothing is written down and the queue is lost, as it is on dsh alone. */
    readonly lifetimeSignal?: AbortSignal;
}
/** Mirrors: @deepseek-ai/dsh-agent/lib/types/index.d.ts */
export interface AgentRegistry {
    currentInitiator(): Agent | undefined;
    requireInitiator(): Agent;
    withInitiator<T>(agent: Agent, operation: () => T): T;
    withoutInitiator<T>(operation: () => T): T;
    create(options: {
        sessionId: SessionId;
        meta?: {
            cwd?: string;
        };
    }): Promise<{
        agent: Agent;
        dispose: () => Promise<void>;
    }>;
    resume(options: {
        resumeSessionId: SessionId;
    }): Promise<{
        agent: Agent;
        dispose: () => Promise<void>;
    }>;
    enter(agent: Agent, owner: Agent | undefined): () => void;
    get(id: SessionId): Agent | undefined;
    list(): Array<Agent>;
}
/** Mirrors: @deepseek-ai/dsh-subprocess/lib/types/types.d.ts */
export interface SubprocessHandle {
    /** Each stream is there only when the spawn spec asked for a pipe. */
    stdin: Writable | undefined;
    stdout: Readable | undefined;
    stderr: Readable | undefined;
    done: Promise<{
        exitCode: number | null;
        signal: string | null;
    }>;
    terminate(): void;
}
export interface SubprocessSpawnSpec {
    argv: ReadonlyArray<string>;
    cwd: string;
    stdio: {
        stdin: "ignore" | "pipe" | {
            data: string;
        };
        stdout: "pipe" | "inherit" | {
            maxBytes: number;
            spill?: {
                maxBytes: number;
            };
        };
        stderr: "pipe" | "inherit" | {
            maxBytes: number;
            spill?: {
                maxBytes: number;
            };
        };
    };
    graceMs: number;
    signal?: AbortSignal;
    env?: NodeJS.ProcessEnv;
}
/** Mirrors: @deepseek-ai/dsh-subprocess/lib/types/index.d.ts */
export interface SubprocessRuntime {
    resolveExecutable(command: string, env?: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<string>;
    spawn(spec: SubprocessSpawnSpec): SubprocessHandle;
    spawnTerminal(spec: SubprocessSpawnSpec & {
        terminal?: true;
    }): Promise<SubprocessHandle>;
}
/** Mirrors: @deepseek-ai/dsh-user-approval/lib/types/index.d.ts */
export type ApprovalOutcome = "allowed-once" | "rejected" | "cancelled" | "unavailable";
export interface ApprovalRequest {
    readonly agent: Agent;
    readonly toolName: string;
    readonly callId?: string;
    readonly reason?: string;
    readonly signal?: AbortSignal;
}
export interface ApprovalService {
    config: {
        policy?: "ask" | "never";
    };
    setPolicy(agent: Agent, policy: "ask" | "never"): void;
    request(req: ApprovalRequest): Promise<ApprovalOutcome>;
    overrideOf(session: Session): "ask" | "never" | undefined;
}
/** Mirrors: @deepseek-ai/dsh-user-questions/lib/types/index.d.ts */
export interface AskUserQuestionItem {
    id: string;
    question: string;
    header?: string;
    options: Array<{
        label: string;
        description?: string;
    }>;
    multiSelect: boolean;
    /** Supporting markdown under the question; with a plan-review intent dsh renders it as the plan. */
    detail?: string;
    /** Presentation intent dsh recognises (`plan-review`: `detail` is a plan, `approve` names the yes option). */
    intent?: {
        kind: "plan-review";
        approve: string;
    };
}
export interface AskUserQuestionRequest {
    agent?: Agent;
    signal?: AbortSignal;
    questions: Array<AskUserQuestionItem>;
}
export interface AskUserQuestionAnswer {
    answers?: Array<{
        id: string;
        custom?: string;
        selected?: Array<string>;
    }>;
}
export interface UserQuestionService {
    ask(request: AskUserQuestionRequest): Promise<AskUserQuestionAnswer>;
}
/** Mirrors: @deepseek-ai/dsh-workspace/lib/types/index.d.ts */
export type WorkspaceId = Branded<"WorkspaceId">;
export interface Workspace {
    id: WorkspaceId;
    title: string;
    sessionIds: ReadonlyArray<SessionId>;
    /** Put a flushed session on this workspace's list; dsh checks its stored cwd is this path. */
    attachSession(sessionId: SessionId): Promise<void>;
}
export interface WorkspaceRegistry {
    create(path: string, title?: string): Promise<Workspace>;
    get(id: WorkspaceId): Workspace | undefined;
    list(): Array<Workspace>;
    delete(id: WorkspaceId): Promise<boolean>;
    insertBefore(id: WorkspaceId, beforeId?: WorkspaceId): Promise<ReadonlyArray<WorkspaceId>>;
    get archivedSessionIds(): ReadonlyArray<SessionId>;
    archiveSession(sessionId: SessionId): Promise<void>;
    resolveByPath(path: string): Promise<Workspace | undefined>;
    /** Takes a session off the archived list, under the registry's own lock. */
    unarchiveSession(sessionId: SessionId): Promise<void>;
}
/** What `sessionController.resolveAgent` answers: its agent controller's own result, `{ agent }` or
 *  `{ error }`, which dsh's callers unwrap (`if ("error" in result) throw result.error; return
 *  result.agent;`). */
export type ResolvedAgent = {
    agent: Agent;
} | {
    error: unknown;
};
/** Mirrors: @deepseek-ai/dsh-session/lib/types/index.d.ts (sessionController shape used by adapter) */
export interface SessionController {
    resolveAgent(id: string): Promise<ResolvedAgent>;
    create(opts: {
        sessionId?: string;
        workspaceId?: WorkspaceId | string;
        cwd?: string;
        agentPreset?: string;
    }): Promise<{
        sessionId: SessionId;
    }>;
    prompt(request: {
        sessionId: SessionId;
        requestId: string;
        /** Queue behind the running turn, or steer into it. */
        mode: "queue" | "steer";
        content: Array<{
            type: "text";
            text: string;
        }>;
    }, signal?: AbortSignal): Promise<{
        readonly accepted: true;
    } | void>;
    /** The session's passive state; `cursor` is the seq of its last committed event. Reading it does
     *  not wake a cold session. */
    state(request: {
        sessionId: SessionId;
    }, signal: AbortSignal): Promise<SessionWaitState>;
    /** Resolves when the session goes idle, needs input (an approval, a question) or `timeoutMs`
     *  passes (dsh's default 30 s), with its assistant messages after `afterSeq`, newest first. */
    wait(request: {
        sessionId: SessionId;
        timeoutMs?: number;
        afterSeq?: number;
        maxMessages?: number;
    }, signal: AbortSignal): Promise<{
        reason: "idle" | "input-required" | "timeout";
        state: SessionWaitState;
        output: {
            records: ReadonlyArray<{
                event: {
                    type: string;
                    seq: number;
                    data: JsonValue;
                };
            }>;
            truncated: boolean;
        };
    }>;
}
/** Mirrors `SessionState` in @deepseek-ai/dsh-api-session-controller, as far as the bridge reads it. */
export interface SessionWaitState {
    cursor: number;
    running: boolean;
    queue: ReadonlyArray<unknown> | null;
    pendingInput: ReadonlyArray<unknown>;
}
/** Mirrors: @deepseek-ai/dsh-attachment/lib/types/index.d.ts */
export interface ImageAttachmentRef {
    readonly attachmentId: string;
    readonly mediaType: string;
    readonly originalDimensions?: {
        width: number;
        height: number;
    };
    /** Intrinsic size and display name, as dsh 0.1.5 stamps them; older refs may lack them. */
    readonly width?: number;
    readonly height?: number;
    readonly name?: string;
}
export interface StoredImageAttachment {
    data: Uint8Array;
    ref: ImageAttachmentRef;
}
/** Mirrors: @deepseek-ai/dsh-tools/lib/types/index.d.ts (minimal tool registry shape) */
export interface ToolSchema {
    name: string;
    description: string;
    parameters: Record<string, JsonValue>;
    /** dsh loads this tool's definition only once something surfaces it (dsh-llm 0.2). */
    deferLoading?: true;
}
/** What one tool call carries into execute(). */
export interface ToolExec {
    agent: Agent;
    signal: AbortSignal;
    name: string;
    arguments: Record<string, JsonValue>;
    callId: string;
}
/** A registered dsh tool as the MCP bridge drives it: execute, then render if the tool renders. */
export interface DshTool {
    execute(args: Record<string, JsonValue>, exec: ToolExec): Promise<JsonValue>;
    output?: {
        render?: (args: Record<string, JsonValue>, returned: JsonValue) => JsonValue;
    };
}
/** Mirrors: @deepseek-ai/dsh-tools `ToolsService` (`ctx.tools`). 0.2.3-alpha.3 dropped `schemas()`:
 *  `getAll` answers the full definitions of the root registry the agent's scope selects (a PTC
 *  root lists only its program entry), narrowed here to their schema fields; the objects also
 *  carry `execute` and the output renderer, so a reader projects them before passing them on. */
export interface DshToolsRegistry {
    getAll(agent: Agent): ReadonlyArray<ToolSchema>;
    get(name: string, agent: Agent): DshTool | undefined;
}
/** Mirrors: @deepseek-ai/dsh-host-webserver/lib/types/index.d.ts */
export interface WebServer {
    /** Undefined until the server listens. */
    readonly port: number | undefined;
    /** The configured bind address (`dsh web --host`); undefined or a wildcard means every interface. */
    readonly host?: string | undefined;
    register(route: {
        /** `exact` matches one path and wins over any prefix that covers it. */
        kind: "prefix" | "exact";
        path: string;
        /** dsh past 0.2.2-rc.5 (harness #8266) checks this before the handler runs, `required` (login cookie) by default; older dsh ignores it. */
        auth?: "anonymous" | "required" | "deny";
        handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
    }): () => void;
}
/** Mirrors: @deepseek-ai/dsh-session-persistence-jsonl/lib/types/index.d.ts */
export interface SessionPersistence {
    /** dsh 0.1.5 answers `{ header, revision, sizeBytes? }` snapshots; older dsh answered headers.
     *  `formatStatus` says whether the stored log is at the version this dsh writes. */
    list(): Promise<ReadonlyArray<SessionHeader | {
        header: SessionHeader;
        formatStatus?: "current" | "migration-required";
    }>>;
    /** Opens the write handle that owns a new session's log; the only way events reach disk. */
    create(header: SessionHeader, options?: {
        inheritedEventCount?: number;
    }): Promise<SessionWriteHandle>;
    /** dsh 0.1.5+: a `read` handle never takes the write lock; `write` throws
     *  `SessionAlreadyOwnedError` while another handle or process owns the log. Both throw the
     *  loader's refusal for a log dsh cannot load. */
    open(id: SessionId, access: "read" | "write"): Promise<SessionWriteHandle & {
        header: SessionHeader;
        read(offset?: number): Promise<{
            events: ReadonlyArray<SessionEvent>;
        }>;
    }>;
    /** dsh 0.1.7: the stored log's absolute path from its header, without touching the disk. */
    locate?(meta: {
        id: string;
        cwd?: string;
    }): {
        kind: string;
        path: string;
    };
}
/** Mirrors: @deepseek-ai/dsh-session-persistence/lib/types/handle.d.ts (write half). */
export interface SessionWriteHandle {
    append(events: ReadonlyArray<SessionEvent>): Promise<void>;
    flush(): Promise<void>;
    close(): Promise<void>;
}
/** The optional services `PluginContext.get` looks up by name, each as dsh provides it. */
export interface OptionalServices {
    commands: NonNullable<PluginContext["commands"]>;
    sessionTitle: NonNullable<PluginContext["sessionTitle"]>;
    workspaceRegistry: WorkspaceRegistry;
    /** Mirrors: @deepseek-ai/dsh-agent-default-model. The model a session runs on before anyone picks one. */
    agentDefaultModel: {
        currentSelection(): {
            provider: string;
        };
    };
    /** Mirrors: @deepseek-ai/dsh-skill `SkillRegistry.get`. dsh expands a typed `/name` itself when it serves that skill. */
    skills: {
        get(name: string, options?: {
            scope?: Agent;
            cwd?: string;
            signal?: AbortSignal;
        }): Promise<{
            invocation: {
                userInvocable: boolean;
            };
        } | undefined>;
    };
    /** Mirrors: @deepseek-ai/dsh-working-directory. The agent's working directory, for project-level skills. */
    workingDirectory: {
        ensure(agent: Agent, signal?: AbortSignal): Promise<string>;
    };
    /**
     * Mirrors: dsh-plugin-desktop/src/desktop-browser-access.ts (the community DSH Desktop shell).
     * Present only when dsh runs under that shell's Electron launcher, whose web server then answers
     * 403 to every request that lacks its window's own header. The plugin reads presence only.
     */
    desktopBrowserAccess: {
        readonly ordinaryBrowserEnabled: boolean;
    };
    /** dsh's settings service, narrowed to the locale namespace the server strings read. */
    settings: LocaleSettingsReader;
    /** Mirrors: @deepseek-ai/dsh-app-boot `ProfileContext`, narrowed to its directory. dsh provides it
     *  on the host before any plugin loads (profile-boot, 0.2.2-rc.1), so it is there at `apply`. */
    profileContext: {
        readonly dir: string;
    };
    /** Mirrors: @deepseek-ai/dsh-headless/startup `HeadlessStartupValues`. Present only in a dsh that
     *  answers one task and ends. The plugin reads presence only. */
    headlessStartup: object;
    /** Mirrors: the launcher's readiness signal (`dsh/profile-boot`), which commits once every plugin
     *  has mounted. dsh-api-gateway admits no page's WebSocket before it. A listener added after the
     *  commit runs inside the call. Absent under a launcher that provides none. */
    appReady: {
        onReady(listener: () => void): () => void;
    };
    /** Mirrors: @deepseek-ai/dsh-session-query `SessionQueryEngine.observeSession`, narrowed to the
     *  header and events a wake reads. Works for a session dsh has not loaded, without loading it. */
    sessionQuery: SessionQueryReader;
    /** Mirrors: @deepseek-ai/dsh-subagent `SubagentRuntime.sendMessage`. The one way to reach a
     *  subagent's session that dsh does not hold live: through its exact live parent. */
    subagents: SubagentMessenger;
    /** dsh's compaction seam (`dsh-compaction`) at the root, mounted when a backend is. dsh's web and
     *  desktop profiles disable it and mount one inside each agent preset; see `agentPresets`. */
    compaction: CompactionService;
    /** Mirrors @deepseek-ai/dsh-agent-preset-registry `AgentPresetRegistry`. `serviceFor` is a service
     *  supplied inside the agent's isolated preset group, undefined when its preset has none; `list`
     *  is the presets a session can start under; `presetForSession` is the one a session runs, fixed
     *  once it has a message, null when none was recorded. */
    agentPresets: {
        serviceFor?(agent: Agent, name: "compaction"): CompactionService | undefined;
        list(): Promise<ReadonlyArray<{
            id: string;
            name?: string;
            broken?: string;
        }>>;
        presetForSession(session: Session): string | null;
    };
}
/** Mirrors: @deepseek-ai/cordis/lib/types/context.d.ts intersected with dsh service augmentations */
export interface PluginContext {
    root: PluginContext;
    baseUrl?: string;
    /** The plugin's cordis fiber; `uid` turns null once a reload or a toggle disposes it. Optional:
     *  the suites' fakes carry none. */
    fiber?: {
        readonly uid: number | null;
    };
    llm: {
        registerConfigurableProviders: (providers: Array<{
            provider: string;
            displayName: string;
            settingsNs: string;
            settingsPath: Array<string>;
        }>) => DirectoryRegistrationHandle;
        registerAdapter: (providers: Array<string>, adapter: LlmAdapter) => AdapterRegistrationHandle;
        /** The `[File …]` text dsh sends for one attached file in this environment, the same string
         *  its request assembly writes. Optional: a dsh without it leaves file steers to the boundary. */
        fileRequestText?: (ref: {
            attachmentId: string;
            name: string;
            bytes: number;
        }) => string;
        /** The retry policy dsh applies to a provider's failures; throws for one not registered. Optional:
         *  the suites' fakes carry none. */
        providerRetryPolicy?: (provider: string) => {
            readonly mode: "normal" | "always";
            readonly retryableCodes?: ReadonlyArray<string>;
            readonly maxDelayMs: number;
        };
        /** Every provider dsh has registered. dsh's own model switch refuses one not listed here. */
        listProviders(): ReadonlyArray<{
            id: string;
            name?: string;
        }>;
        /** The models dsh's picker offers for one provider; rejects when the provider cannot list. */
        listModels(provider: string): Promise<ReadonlyArray<{
            id: string;
            name?: string;
        }>>;
        /** Checks a route's request controls against its model and rejects with dsh's own message when
         *  the model lacks the effort asked for; resolves the route, with any default it fills in. An
         *  adapter may describe any model id, so an unknown model can pass here: dsh's own switch checks
         *  `listModels` first, and so does the bridge. */
        resolveCallConfig(config: ModelRoute, signal?: AbortSignal): Promise<ModelRoute>;
        /** Resolves one call and binds it to the adapter that will stream it, the way dsh's own
         *  session-title call does (dsh-session-title-llm 0.2.3). Optional: the suites' fakes carry
         *  none, and a second opinion without it reports its model as unavailable. */
        prepareCall?(config: {
            provider: string;
            model: string;
            maxTokens?: number;
        }, signal?: AbortSignal): Promise<{
            config: Omit<GenerateOptions<string>, "messages">;
            stream(options: GenerateOptions<string>): AsyncIterable<StreamChunk>;
        }>;
    };
    logger: {
        [level: string]: ((msg: string) => void) | undefined;
    };
    sessions: SessionStore;
    agents: AgentRegistry;
    approval: ApprovalService;
    userQuestions: UserQuestionService;
    /** Optional-service lookup (cordis `ctx.get`); undefined when the provider is absent. */
    get<K extends keyof OptionalServices>(name: K): OptionalServices[K] | undefined;
    /** dsh-commands (`/name` in the composer); optional so a host without it still mounts the plugin. */
    commands?: {
        register(definition: {
            name: string;
            description: string;
            /** `attachments: true` admits composer attachments; without it dsh's executor refuses
             *  an invocation carrying any ("/name does not accept attachments"). */
            input?: {
                hint: string;
                attachments?: boolean;
            };
            recordInput?: boolean;
            handler: (invocation: {
                agent: Agent;
                /** The `command/run` id dsh minted, which a compaction records as its source. */
                commandId?: string;
                rawInput: string;
                /** The admitted image and file blocks, in submission order; empty unless declared. */
                attachments: ReadonlyArray<ContentBlock>;
                signal: AbortSignal;
            }) => {
                kind: "success";
                text?: string;
            } | {
                kind: "error";
                text: string;
            } | Promise<{
                kind: "success";
                text?: string;
            } | {
                kind: "error";
                text: string;
            }>;
        }): () => void;
        find(agent: Agent, name: string): object | undefined;
    };
    /**
     * Mirrors: @deepseek-ai/dsh-session-title/lib/types/index.d.ts. Optional so a host without the
     * service still mounts the plugin. `rename` is synchronous, appends a `session/title` event with
     * source `user` (which pins the title against automatic generation), and throws when the title
     * normalizes to empty or the session is not live.
     */
    sessionTitle?: {
        /** Upstream returns the accepted snapshot; the plugin ignores it, so the mirror says void. */
        rename(session: Session, title: string): void;
        /** The latest folded title, or undefined before any. Upstream's `source` is a union of
         *  `fallback`, `provider` and `user`; the plugin reads only `kind`. */
        get(session: Session): {
            title: string;
            source: {
                kind: string;
            };
        } | undefined;
    };
    workspaceRegistry: WorkspaceRegistry;
    subprocess?: SubprocessRuntime;
    /** Mirrors: @deepseek-ai/dsh-permission-presets `PermissionPresetService.current`, the shield's
     *  preset name for a session. Optional: a host without the service still mounts the plugin. */
    permissionPresets?: {
        current(session: Session): string;
    };
    /** Mirrors: @deepseek-ai/dsh-sandbox-policy `SandboxPolicyService.resolve`, narrowed to the mode:
     *  the file policy dsh enforces for a session, and what its context message to the model names. */
    sandboxPolicy?: {
        resolve(request: {
            session: Session;
        }): {
            readonly mode: string;
        };
    };
    /** Mirrors: @deepseek-ai/dsh-goal `GoalService.get`, narrowed to the phase read. Optional: some
     *  profiles mount no goal service. */
    goals?: {
        get(agent: Agent): {
            readonly phase: string;
        } | undefined;
    };
    attachments: {
        readImage: (ref: ImageAttachmentRef, signal?: AbortSignal) => Promise<StoredImageAttachment>;
    };
    tools?: DshToolsRegistry;
    sessionController?: SessionController;
    sessionPersistence?: SessionPersistence;
    webServer?: WebServer;
    on?(event: string, cb: (...args: Array<unknown>) => void, options?: {
        global?: boolean;
    }): void;
    emit?(event: string, ...args: Array<unknown>): void;
    /** Runs `cb` once every named service is mounted; `host` is the scoped context. */
    inject?(deps: Array<string>, cb: (host: PluginContext) => void): void;
    /** Registers a disposable side effect; the callback returns its disposer. */
    effect?(fn: () => (() => void) | void, label?: string): void;
    /** Mounts a child plugin under this context (cordis); mounted under an agent's `ctx`, its
     *  registrations are scoped to that agent and unwind with it. The fiber it returns is not read. */
    plugin?(definition: {
        name: string;
        inject?: Array<string>;
        apply(ctx: PluginContext): void;
    }): object;
}
/** dsh's compaction service (`dsh-compaction`): its `compactNow` is what dsh's own `/compact` runs.
 *  `shadowedSeqs` and `shadowedTokenCount` are what that command reports; null is nothing to compact. */
export interface CompactionService {
    compactNow(agent: Agent, signal: AbortSignal, sourceCommandId?: string): Promise<{
        shadowedSeqs: ReadonlyArray<number>;
        shadowedTokenCount: number;
    } | null>;
}
