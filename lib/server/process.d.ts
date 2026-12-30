import { Writable } from "node:stream";
import type { Readable } from "node:stream";
import type { AskUserQuestionItem, ImageAttachmentRef, JsonValue, SubprocessRuntime } from "./dsh.js";
import type { ContextSizes, ContextSource } from "./context-sources.js";
import type { ShellChoice } from "./shell-choice.js";
import { ScheduleHolds } from "./schedule-hold.js";
export type { JsonValue } from "./dsh.js";
/** Errors reach us as `unknown`; this is the one place they become text. */
export declare const errorText: (e: unknown) => string;
/** Text of a Claude tool_result: a string, or the text blocks of a content array; other block
 *  kinds render as their bracketed type. */
export declare function toolResultText(block: {
    content?: unknown;
}): string;
/** Child env on top of the parent's: dsh subagents over MCP can outlive the CLI's default tool timeout. */
/** What every Claude child gets on top of dsh's environment: a long MCP tool timeout for relayed
 *  dsh tools; file checkpointing, which stream-json runs leave off unless asked, so that the
 *  `rewind_files` control request has something to rewind to; and an entrypoint of the plugin's
 *  own. Left alone, a print-mode CLI records `entrypoint: sdk-cli` in the transcript, and a
 *  terminal `claude --resume` hides every session recorded as sdk-cli, sdk-ts or sdk-py (checked
 *  in 2.1.268), so the dsh sessions never showed in the picker. The CLI keeps any other value as
 *  given, only `cli` is rewritten to sdk-cli in print mode, and an unknown one counts as `other` in
 *  its telemetry and as the plain CLI everywhere else. */
export declare const CHILD_ENV: {
    MCP_TOOL_TIMEOUT: string;
    CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: string;
    CLAUDE_CODE_ENTRYPOINT: string;
    CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: string;
    CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME: string;
};
/** The privacy switches a person sets in the environment dsh runs in: Claude Code's own telemetry, error-reporting and nonessential-traffic switches, its updater
 *  and bug-report switches, and the cross-tool DO_NOT_TRACK. A local child inherits them through
 *  `childEnv`; a child on another machine starts from that machine's shell, so the remote paths
 *  carry each one that is set here, as set. None is ever invented. */
export declare const FORWARDED_ENV: readonly ["DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_AUTOUPDATER", "DISABLE_BUG_COMMAND", "DO_NOT_TRACK"];
/**
 * The credential-shaped entries of `base` that dsh's seam would drop, so `spawn: dsh` gives Claude
 * the login and tokens a keeper or a node child gets: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
 * cloud keys, and the `GH_TOKEN` and `MAX_THINKING_TOKENS` the CLI also reads (the 2.1.318 binary
 * names 62 variables the pattern matches). `DSH_*` names stay dropped, the seam's other rule; no
 * mode needs them in Claude. Wrong for someone who picked the seam to keep a secret away from
 * Claude: dsh's environment reaches Claude in every mode.
 */
export declare function credentialEnv(base: NodeJS.ProcessEnv): Record<string, string>;
/** The FORWARDED_ENV pairs set in `base`, in that order. */
export declare function forwardedEnv(base?: NodeJS.ProcessEnv): Array<[string, string]>;
/** Where the CLI keeps its login when set, apart from CLAUDE_CONFIG_DIR (secureStorageDir). */
export declare const SECURE_STORAGE_ENV = "CLAUDE_SECURESTORAGE_CONFIG_DIR";
/** Whether an override removes `key` rather than setting it: an empty value does, except for
 *  SECURE_STORAGE_ENV, where the empty string is the CLI's name for the default login. */
export declare const removesName: (override: Record<string, string> | undefined, key: string) => boolean;
/** The environment a Claude child runs with: dsh's own, then the plugin's additions, then whatever
 *  the caller passes. CHILD_ENV beats the inherited value on purpose. An `MCP_TOOL_TIMEOUT` that
 *  happens to be in dsh's environment would otherwise cut relayed dsh tools short in one spawn mode
 *  and not the other. A caller that means to override still wins, which is the escape hatch. An
 *  override of the empty string removes the name instead (`isolate` clears CLAUDE_CODE_SIMPLE that
 *  way): the CLI reads some names for their presence, and an empty value is not an absent one. */
export declare function childEnv(base: NodeJS.ProcessEnv, override?: Record<string, string>): Record<string, string>;
/** Where Claude Code's installers put `claude` (the native installer, the old local install, Homebrew,
 *  npm and bun globals, Volta), and where the usual node managers keep a global `claude`. An app
 *  started from the macOS Dock or Finder, DSH Desktop among them, gets a PATH of
 *  `/usr/bin:/bin:/usr/sbin:/sbin`, and a dsh run as a service gets no shell profile, so neither
 *  holds any of these. The manager folders are each tool's documented default:
 *  - pnpm global bin, `PNPM_HOME`: `~/.local/share/pnpm`, `~/Library/pnpm` on macOS,
 *    `%LOCALAPPDATA%\pnpm` on Windows (https://pnpm.io/npmrc#global-bin-dir).
 *  - mise shims: `~/.local/share/mise/shims` (https://mise.jdx.dev/dev-tools/shims.html).
 *  - asdf shims: `~/.asdf/shims` (https://asdf-vm.com/guide/getting-started.html).
 *  - fnm default version: `<fnm dir>/aliases/default/bin`, the dir being `~/.local/share/fnm`,
 *    the older `~/.fnm`, or on macOS `~/Library/Application Support/fnm` (fnm's
 *    src/directories.rs and src/config.rs).
 *  - nvm: `~/.nvm/versions/node/<version>/bin` (https://github.com/nvm-sh/nvm), newest first.
 *    nvm keeps no fixed bin folder, so this one needs a directory read; `list` stands in for it. */
export declare function claudeDirs(home?: string, platform?: NodeJS.Platform, list?: (dir: string) => Array<string>): Array<string>;
/** `path` with every folder from `dirs` it lacks appended, so a name found on the caller's PATH
 *  keeps winning. Appending also lets an npm-installed `claude`, a `#!/usr/bin/env node` script,
 *  find the node that sits beside it. */
export declare function withClaudeDirs(path: string | undefined, dirs?: string[]): string;
/** The absolute path of `command` when it is a bare name found on `path` or in `dirs`, else
 *  `command` unchanged: a path is trusted as given (a `~/` one expanded with `home`), and a name
 *  found nowhere is left for spawn to
 *  fail on with the usual ENOENT. On Windows a bare name matches only `<name>.exe`: npm's global
 *  folder holds an extension-less `#!/bin/sh` shim beside `claude.cmd`, which Windows cannot run,
 *  so for `claude` that folder answers with the binary npm installed under its `node_modules`. */
export declare function resolveCommand(command: string, path?: string | undefined, dirs?: string[], exists?: (p: string) => boolean, platform?: NodeJS.Platform, home?: string): string;
/** The child process seam this plugin uses: dsh's own spawner and the node one both answer it. */
export interface SubprocessHandle {
    stdin: Writable;
    stdout: Readable;
    stderr: Readable;
    /** `error` is why the child never started (spawn's ENOENT or EACCES text), when that is known. */
    done: Promise<{
        exitCode: number | null;
        signal: string | null;
        error?: string;
    }>;
    terminate(): void;
    /** The stdout line at `index` (0 for this handle's first line) was used by a turn, or consumed
     *  on arrival. A keeper keeps a line until then and replays it to the next dsh; a plain child
     *  has nothing to keep. */
    ack?(index: number): void;
    /** True while the child is still being started: it has read nothing, and `terminate` calls the
     *  start off. Absent on a handle that is there at once. */
    starting?(): boolean;
    /** Whether this child, while it runs, keeps dsh's own process from ending. It does until told
     *  otherwise. Absent on a handle whose child is dsh's to end. */
    holdOpen?(on: boolean): void;
}
/** One line of the CLI's stream-json stdout, in the shapes this plugin reads. */
export type ClaudeEvent = {
    type: "system";
    subtype?: string;
    /** subtype "init": the CLI's slash-command catalog (skills, custom commands, built-ins). */
    slash_commands?: JsonValue;
    /** subtype "init": where the credential for API requests came from (`ANTHROPIC_API_KEY`,
     *  `apiKeyHelper`, `none` for the claude.ai login, and the rest of the CLI's enum). */
    apiKeySource?: string;
    /** subtype "init": every tool name the session has; MCP ones read `mcp__<server>__<tool>`. */
    tools?: JsonValue;
    /** subtype "init": plugins the CLI could not load, `{plugin,type,message}` each. Present only
     *  when there are errors; a clean load omits the key. */
    plugin_errors?: JsonValue;
    /** subtype "init": plugins the CLI loaded with a complaint, `{plugin,type,message}` each
     *  (a shadowed default folder, a suppressed server). Present only when there are warnings. */
    plugin_warnings?: JsonValue;
    /** subtype "compact_boundary": `trigger` and `pre_tokens` always, `post_tokens` and
     *  `duration_ms` when the CLI chose to fill them in. */
    compact_metadata?: Record<string, unknown>;
    status?: string | null;
    compact_result?: string;
    compact_error?: string;
    written_paths?: Array<string>;
    verb?: string;
    memories?: Array<{
        path?: string;
        scope?: string;
    }>;
    hook_name?: string;
    hook_event?: string;
    output?: string;
    stdout?: string;
    stderr?: string;
    exit_code?: number;
    outcome?: string;
    task_id?: string;
    description?: string;
    subagent_type?: string;
    is_backgrounded?: boolean;
    summary?: string;
    /** In auto mode a subagent's report goes to the parent as a message and `summary` only says
     *  so; the report is here, with a `warning` when the CLI cut or altered it (2.1.322). */
    handback_report?: {
        text?: string;
        warning?: string;
    };
    last_tool_name?: string;
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
        total_tokens?: number;
        tool_uses?: number;
        duration_ms?: number;
    };
    workflow_progress?: unknown;
    /** task_notification only, sent only as true with status "completed": the subagent ended a
     *  turn and waits on agents it started. Not its end, and its owner gets no message (2.1.333). */
    waiting_on_agents?: boolean;
    patch?: {
        status?: string;
        error?: string;
        end_time?: number;
        is_backgrounded?: boolean;
    };
    commands?: JsonValue;
    content?: string;
    level?: string;
    trigger?: string;
    original_model?: string;
    fallback_model?: string;
    direction?: "retry" | "revert" | "sticky";
    scope?: "session" | "local";
    api_refusal_category?: string | null;
    api_refusal_explanation?: string | null;
    original_model_name?: string;
    persisted_as_default?: boolean;
    choice?: "consent" | "switch_default" | "cancelled";
    prevent_continuation?: boolean;
    tool_name?: string;
    message?: string;
    decision_reason?: unknown;
    decision_reason_type?: string;
    tasks?: unknown;
    estimated_tokens?: number;
    estimated_tokens_delta?: number;
    attempt?: number;
    max_retries?: number;
    retry_delay_ms?: number;
    /** CLI 2.1.357 writes `error` of "api_retry" as a word, such as "overloaded", and the HTTP
     *  status stands here; null when no answer came at all. */
    error_status?: number | null;
    error?: string | {
        message?: string;
        status?: number;
        formatted?: string;
        rate_limits?: {
            resets_at?: number;
            rate_limit_type?: string;
        } | null;
        /** subtype "api_error": set when the failure was the connection itself, not a response. */
        connection?: string;
        is_network_down?: boolean;
    };
} | {
    /** Top-level frame, not a `system` subtype: the CLI emits one per running tool call every 30
     *  seconds with `heartbeat: true`, and one without it when a subagent retries an API failure. */
    type: "tool_progress";
    tool_use_id?: string;
    tool_name?: string;
    parent_tool_use_id?: string | null;
    elapsed_time_seconds?: number;
    heartbeat?: boolean;
    task_id?: string;
    subagent_type?: string;
    subagent_retry?: {
        agent_id?: string;
        attempt?: number;
        max_retries?: number;
        retry_delay_ms?: number;
        error_status?: number;
        error_category?: string;
    };
} | {
    type: "stream_event";
    event?: ClaudeStreamPartial;
    /** Set when the frame belongs to a nested agent, as on `assistant` and `user` frames. */
    parent_tool_use_id?: string | null;
} | {
    type: "assistant";
    message?: ClaudeAssistantMessage;
    parent_tool_use_id?: string | null;
    /** The CLI's own sentence about a failed request, which the `result` frame repeats. */
    is_api_error_message?: boolean;
} | {
    type: "user";
    /** Blocks for a tool result. A plain string for text the CLI wrote itself: a slash
     *  command's output (`<local-command-stdout>`), the summary that follows a compaction. */
    message?: {
        content?: string | Array<ClaudeContentBlock>;
    };
    parent_tool_use_id?: string | null;
    /** What the CLI records beside a tool result. `handbackReport` holds a subagent's report
     *  when the result text is only the note that it was delivered as a message. */
    tool_use_result?: {
        handbackReport?: {
            text?: string;
        };
    };
    /** Set on text the CLI wrote in the user's place, such as a Stop hook's block reason. */
    isSynthetic?: boolean;
} | {
    type: "result";
    is_error?: boolean;
    stop_reason?: string;
    result?: unknown;
    errors?: Array<unknown>;
    api_error_status?: number;
    /** Why the API refused the turn's last request, such as `usage_limit_reached`. */
    api_error?: string;
    subtype?: string;
    /** The turn's accounting; an older CLI can leave any of these out. */
    total_cost_usd?: number;
    duration_ms?: number;
    duration_api_ms?: number;
    num_turns?: number;
    /** What started the turn, when it was not a prompt: `task-notification` for a turn the CLI
     *  ran by itself because a background task ended. A prompt's result has none (2.1.357). */
    origin?: {
        kind?: string;
    };
    /** The tool calls the turn's permission checks refused; a member can be null. */
    permission_denials?: Array<{
        tool_name?: string;
        tool_use_id?: string;
        tool_input?: Record<string, JsonValue>;
    } | null>;
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
    };
} | {
    type: "rate_limit_event";
    rate_limit_info?: {
        status?: string;
        resetsAt?: number;
        rateLimitType?: string;
        overageStatus?: string;
        overageResetsAt?: number;
        isUsingOverage?: boolean;
    };
} | {
    type: "control_request";
    request_id: string;
    request?: {
        subtype?: string;
        tool_name?: string;
        input?: Record<string, JsonValue>;
        tool_use_id?: string;
        title?: string;
        description?: string;
        mcp_server_name?: string;
        display_name?: string;
        message?: string;
        mode?: string;
        url?: string;
        elicitation_id?: string;
        requested_schema?: JsonValue;
    };
} | {
    type: "control_cancel_request";
    request_id: string;
} | {
    type: "control_response";
    /** The CLI nests the id in `response`; the top-level one is the older form. */
    request_id?: string;
    response?: {
        subtype?: string;
        request_id?: string;
        response?: unknown;
        error?: unknown;
    };
} | {
    type: "timeout";
}
/** A heartbeat the CLI (2.1.318) can send between turns; it carries nothing to draw. */
 | {
    type: "keep_alive";
}
/** Where a stdin line that carries a uuid stands: `queued`, `started`, `completed`, `cancelled`. */
 | {
    type: "command_lifecycle";
    command_uuid?: string;
    state?: string;
}
/** Queued by the adapter's idle watchdog shortly before it stops a silent process. */
 | {
    type: "idle_warning";
    silentSeconds: number;
    leftSeconds: number;
} | RelayEvent;
/** A background task's `task_notification` still in the queue: the CLI's id, status word and
 *  summary, the summary empty when it sent none. */
export interface FinishedTask {
    taskId: string;
    status: string;
    summary: string;
}
/** What dsh hands back for a relayed tool call: the text Claude gets, and whether it failed. */
export interface RelayResult {
    text: string;
    isError?: boolean;
    /** The images in dsh's result (read_image answers with one), as dsh stored them. */
    refs?: Array<ImageAttachmentRef>;
    /** Those images loaded for the MCP reply, which carries them as image content. */
    images?: Array<{
        mediaType: string;
        data: string;
    }>;
    /** The person's own messages appended to `text`, for the reply's `_meta` (`typed-steers.ts`). */
    typed?: Array<string>;
}
/** A dsh tool Claude called over the bridge, as its tool_use block streamed: the name without the
 *  `mcp__dsh__` prefix and the arguments as JSON text, which stays partial until the block stops. */
export interface DshCall {
    name: string;
    args: string;
}
/** A dsh tool call the MCP bridge parks on the live turn; settled when dsh returns its result. */
export interface RelayEvent {
    type: "dsh_relay";
    id: string;
    name: string;
    args: Record<string, JsonValue>;
    /** The tool_use block this call answers, as Claude Code stamps it on the MCP request
     *  (`_meta["claudecode/toolUseId"]`); undefined from a CLI that does not send it. */
    toolUseId?: string;
    resolve: (v: RelayResult) => void;
    reject: (e: Error) => void;
}
/** The `message` of an assistant event: the model that wrote it and its content blocks. */
export interface ClaudeAssistantMessage {
    id?: string;
    model?: string;
    role?: string;
    content?: Array<ClaudeContentBlock>;
    /** "refusal" on the CLI's error frame for a reply the model refused or a classifier stopped. */
    stop_reason?: string | null;
}
/** One block of an assistant message; the translator draws a lane for each of these four. */
export type ClaudeContentBlock = {
    type: "text";
    text: string;
} | {
    type: "thinking";
    thinking: string;
} | {
    type: "tool_use";
    id: string;
    name?: string;
    input?: Record<string, unknown>;
} | {
    type: "tool_result";
    tool_use_id?: string;
    content?: unknown;
    is_error?: boolean;
};
/** One Anthropic streaming event as Claude Code forwards it. Untyped past `type`: only the three
 *  content-block events carry fields the translator reads, and unknown types are logged once. */
export interface ClaudeStreamPartial {
    type: string;
    index?: number;
    /** `message_start` only: the message these deltas belong to. */
    message?: {
        id?: string;
    };
    content_block?: {
        type?: string;
        id?: string;
        name?: string;
    };
    /** `content_block_delta` only; `type` names the kind (`text_delta`, `thinking_delta`,
     *  `input_json_delta`, `signature_delta`). */
    delta?: {
        type?: string;
        text?: string;
        thinking?: string;
        partial_json?: string;
        signature?: string;
    };
    /** `message_delta` only: running token counts for the message so far. */
    usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
        output_tokens_details?: {
            thinking_tokens?: number;
        };
    };
}
/**
 * Node's own spawn, shaped like a dsh `SubprocessHandle` so the process code has one shape to
 * talk to: `stdin`/`stdout`/`stderr` streams, `done` resolving with the exit code, `terminate()`.
 * `envOverride` is merged last so configured values win over the parent's environment.
 */
export declare function nodeSpawner(command: string, args: Array<string>, cwd: string, envOverride?: Record<string, string>): SubprocessHandle;
/**
 * dsh's subprocess seam (`ctx.subprocess`). Same shape by definition, once the three pipes it asks
 * for are there: dsh types each stream as absent when the spec did not ask for a pipe, so a child
 * without one is a seam that changed its contract, and it is stopped and reported rather than
 * handed on to fail at the first write. The seam owns the whole
 * process tree, so Claude and what it started end when dsh exits. It drops credential-shaped names
 * from the environment it hands a child and keeps the ones the caller passes, so the ones dsh runs
 * with are passed here (`credentialEnv`): an `ANTHROPIC_API_KEY` login keeps working, as it does
 * under a keeper. With a remote provider mounted, Claude Code runs on the remote machine for a
 * remote workspace and those values go with it. `envOverride` is merged last so configured values
 * win.
 */
export declare const seamSpawner: (subprocess: Pick<SubprocessRuntime, "spawn">, base?: NodeJS.ProcessEnv) => Spawner;
/** POSIX single-quote a string for a remote shell: wrap in `'...'`, escaping any embedded quote. */
export declare function shq(value: string): string;
/** `shq` for a command path, except that a leading `~/` stays bare so the shell still expands it
 *  to the home folder: `command: ~/.local/bin/claude` on a box worked unquoted and must keep
 *  working, while a space elsewhere in the path stays one word. */
export declare function shqCommand(command: string): string;
/** The local `ssh` argv that runs `script` on `host`. BatchMode: key auth only, so a missing key or
 * unknown host fails fast instead of hanging on a prompt. */
/**
 * The argument list for `ssh <host> <script>`.
 *
 * `--` ends ssh's own option parsing, so the host is always a destination and never an option.
 * Without it, a host that starts with a dash is read as a flag: `-oProxyCommand=<cmd>` makes ssh
 * run `<cmd>` on this machine before it connects anywhere, which is a local command run by anyone
 * who can pass dsh's login, outside every permission mode Claude has. Two routes took the host
 * straight from the request. The check below refuses such a host outright rather than relying on
 * `--` alone, because a refused request says what went wrong and a quietly failed connect does not.
 * Found by a security review, 2026-09-21.
 */
export declare function sshArgs(host: string, script: string): string[];
/** A destination ssh can be given safely: `host`, `user@host` or `user@host:port`-free forms,
 *  and never anything ssh would read as an option or that carries whitespace or a control. */
export declare function isSshHost(host: string): boolean;
/**
 * Where the multiplex sockets live, or nothing when no directory can hold one.
 *
 * The state dir is one byte too long for a `%C` socket (`~/.local/state/dsh-oh-my-claude/ssh/`
 * plus the name is 108), so every connection through it failed with "too long for Unix domain
 * socket" and the panel showed that instead of the box. The runtime dir is short, is on tmpfs and
 * is cleared at logout, which is where a socket belongs; the state dir stays as the fallback for a
 * session without one, and is skipped when it does not fit.
 */
export declare function controlSocketDir(runtime: string | undefined, state: string, make: (dir: string) => void): string | undefined;
/** What the plugin adds to one far `claude`'s environment, beyond what every child gets. */
export interface FarEnv {
    /** The box's panel login. Left out for a turn that goes to a router: the token is the Claude
     *  account's, and an endpoint that is not Anthropic has no business holding it. */
    token?: string | undefined;
    /** A context window the plugin has to state (`ClaudeProcessSpec.window`). */
    window?: number | undefined;
}
/**
 * `far` as environment pairs for the remote command line. The window goes out under both names the
 * CLI listens to, as it does for a local spawn (`localEnvOverride`). The box token is left out on
 * purpose: argv shows in `ps` on both ends, so it travels on stdin instead (`farTokenLine`).
 */
export declare function farEnvPairs(far?: FarEnv): Array<[string, string]>;
/**
 * A stated context window as the environment pairs the CLI reads, none when no window is stated.
 * The size goes under both names the CLI listens to. A window of 200,000 or less also gets
 * CLAUDE_CODE_DISABLE_1M_CONTEXT: from 2.1.323 the CLI takes a model id it does not know for a
 * 1M model, and a 200K model behind a proxy then never compacts in time and fails its turns.
 */
export declare function windowEnvPairs(window: number | undefined): Array<[string, string]>;
/** POSIX shell that takes the box token from the first stdin line. `read` on a pipe takes bytes one
 *  at a time up to the newline, so whatever follows (the stream-json wire) is left for the CLI. */
export declare const FAR_TOKEN_READ = "IFS= read -r CLAUDE_CODE_OAUTH_TOKEN && export CLAUDE_CODE_OAUTH_TOKEN";
/**
 * The stdin line that carries the box token to the far shell, or "" when there is none. A fresh
 * per-box token from `claude setup-token` is delivered as CLAUDE_CODE_OAUTH_TOKEN, not a stored
 * login, so it must reach the far claude at spawn; on stdin it never shows in `ps` on either box.
 * The writer sends it before anything else. Throws on a token with a line break, which would cut it
 * short and hand the rest to the CLI as input.
 */
export declare function farTokenLine(far?: FarEnv): string;
/**
 * The local `ssh` argv that runs `command args` on `host` in `cwd`, and the line to write on its
 * stdin first (`stdinFirst`, "" when there is no box token). The remote shell inherits none of this
 * box's environment or working directory, so the command carries both: `cd` into `cwd`, then `exec
 * env` with CHILD_ENV (file checkpointing for rewind, the long MCP timeout). `cwd` is this box's
 * workspace path and usually does not exist on the remote, so fall back to the remote `$HOME`
 * rather than let `cd` fail the whole spawn. A remote workspace redirects `cwd` to its real remote
 * path before it reaches here (see `sshSpawner`), so that fallback is only for a plain local path.
 * With a token, a `sh -c` reads it before it execs the CLI, so the read works whatever the far
 * login shell is.
 */
export declare function sshInvocation(host: string, command: string, args: Array<string>, cwd: string, far?: FarEnv, base?: NodeJS.ProcessEnv): {
    command: string;
    args: string[];
    stdinFirst: string;
};
/**
 * Spawner that runs Claude Code on a remote host over SSH: this box's harness drives the far `claude`,
 * nothing runs there but the CLI itself. The stream-json wire flows through the ssh pipe unchanged, so
 * the translator, approvals and control requests are untouched. The remote uses its own `~/.claude`
 * login; the dsh MCP bridge points at this box's port and does not reach it, so `dshTools` is best off.
 */
export declare const sshSpawner: (host: string, resolveCwd?: (cwd: string) => string, far?: FarEnv) => Spawner;
/** stdin line for one user turn. `session_id` empty and `parent_tool_use_id` null match what the SDK
 *  writes. `uuid` names the line for a later `cancel_async_message`; the CLI keeps it as the message's id.
 *  `composed` marks it as the SDK's `verbatimPrompts` does (`client_composed`): the CLI then sends the
 *  text as written, with no `@path` expansion, no slash-command dispatch and none of the context it
 *  attaches at a turn's start (nested CLAUDE.md files, skill and tool listings, reminders).
 *  `synthetic` marks text the person did not type (a child's report, a job line, a notice) as
 *  `isSynthetic`: since 2.1.333 the CLI otherwise hands an unmarked mid-turn line to Claude as "The
 *  user sent a new message", and a marked one as "[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]"
 *  (probed 2026-12-01). */
export declare function userTurnLine(content: unknown, uuid?: string, composed?: boolean, synthetic?: boolean): string;
/** stdin line answering one of the CLI's control requests with a result. */
export declare function controlResponseLine(requestId: string, response: unknown): string;
/** stdin line asking the CLI to stop the current turn; it answers with a result and stays alive. */
export declare function interruptLine(requestId: string): string;
/**
 * The stdout boundary: an object with a string `type` is taken as a CLI event. Only `type` is
 * checked here; every consumer branches on it and checks the fields it reads, with a logged
 * fallback for a type it does not know.
 */
export declare const isClaudeEvent: (v: unknown) => v is ClaudeEvent;
/** A control response payload as JSON, or undefined when it is not representable. The round trip
 *  drops what JSON cannot hold (undefined members, functions) and applies `toJSON`; a cycle or a
 *  bare function makes it throw, which answers undefined. */
export declare function toJsonValue(v: unknown): JsonValue | undefined;
/** The fields of a `rewind_files` answer this plugin reports. */
export interface RewindResult {
    canRewind: boolean;
    error?: string;
    filesChanged?: Array<string>;
    insertions?: number;
    deletions?: number;
}
/** Make `id`, written from the messages `keys`, the prompt of the turn on `proc`, and forget where the
 *  last one stood. With no `id` the turn has written none. Not a method: a process outlives a hot
 *  reload of the plugin, and one started by the build before has only that build's methods. */
export declare function trackPrompt(proc: Pick<ClaudeProcess, "promptId" | "promptKeys" | "promptQueued" | "promptStarted" | "onPromptDropped">, id: string | undefined, keys?: ReadonlySet<string>): void;
/** `ClaudeProcess.taken` for any process: one started by the build before a hot reload has no such
 *  method and gets a short pause, many times what the CLI needs to take a line in. */
export declare const untilTaken: (proc: Partial<Pick<ClaudeProcess, "taken">>, uuid: string, ms: number) => Promise<void>;
/** Whether a `cancel_async_message` reply says the CLI gave the message back. False for anything
 *  else, including a reply shape a newer CLI changed, so a doubt reads as "already sent". */
export declare function decodeCancelled(v: JsonValue | undefined): boolean;
/** A `rewind_conversation` answer, keeping only the fields the panel shows. */
export declare function decodeRewindResult(v: JsonValue | undefined): RewindResult;
/**
 * A running total read as one turn's own share: the rise since the previous result, or the whole
 * figure when the total started over. `total_cost_usd` and `duration_api_ms` climb for the life of
 * a CLI process, and a new process, a resume or a mid-session `/clear` starts them
 * again from zero, which arrives here as a figure below the last one. Each result carries the
 * running total so far, so read the latest result rather than summing across results.
 */
export declare const turnDelta: (total: number, soFar: number) => number;
/** The effort level a `get_settings` answer says is in force (`applied.effort`), or undefined when
 *  the answer has none: a model without effort levels, or a reply of another shape. */
export declare const appliedEffort: (response: JsonValue | undefined) => string | undefined;
/** The true and false members of a decoded JSON object, by key; any other member, or a value that
 *  is not an object, yields none. */
export declare const flagsOf: (value: JsonValue | undefined) => Array<[string, boolean]>;
/** Where ultracode stands in a `get_settings` answer: whether it is in force, and whether the
 *  model in use offers it at all. Undefined for a reply of another shape. */
export declare const appliedUltracode: (response: JsonValue | undefined) => {
    on: boolean;
    available: boolean;
} | undefined;
/** The CLI's running totals for a session: what `total_cost_usd` and `duration_api_ms` stood at. */
export interface RunningTotals {
    costUsd: number;
    apiMs: number;
}
/**
 * The totals a resumed CLI process starts counting from: the last `cost-state` row of the session's
 * transcript. The CLI writes one when a process exits and reads it back on `--resume`, so its
 * totals carry on across processes instead of starting at zero, and the first result of a new
 * process reports the whole session so far. Read as a turn's own share, that put $580.71 on one
 * turn of a session whose total had been $569.46 at the last exit (2026-10-07; 914 of 2,934
 * stored turns carried a total this way). Undefined for a transcript with no such row, where the
 * CLI starts from zero too; a row that does not parse is skipped for the one before it.
 */
export declare const costStateOf: (transcript: string) => RunningTotals | undefined;
/** Every `cost-state` row of a transcript that parses, in file order: the totals each process
 *  that exited left behind. Empty for a transcript with none. */
export declare const costStatesOf: (transcript: string) => Array<RunningTotals>;
/** What a breakdown row is. The CLI's own words for the field: "'used' content occupies the window;
 *  'free' is the remaining window; 'buffer' is the compaction reserve; 'deferred' rows are
 *  out-of-window tool schemas. Classify on this, never on the English name." Absent from a CLI
 *  older than 2.1, where the name and `isDeferred` are all there is. */
export type ContextRowKind = "used" | "free" | "buffer" | "deferred";
/** The slice of a `get_context_usage` answer this plugin reports: the CLI's own token count per category. */
export interface ContextUsage {
    categories: Array<{
        name: string;
        tokens: number;
        deferred: boolean;
        kind?: ContextRowKind;
    }>;
    totalTokens: number;
    maxTokens: number;
    percentage: number;
    model?: string;
    autocompact?: string;
    /** Set when the CLI's window is below the plugin's table for this model while
     *  `ANTHROPIC_BASE_URL` points off api.anthropic.com: the base URL, for the popover's notice. */
    assumedBehind?: string;
    /** With `assumedBehind`: the Proxy reaches Anthropic switch is on and this process predates it,
     *  so the session's next turn replaces the process and the guess ends there. */
    followsNext?: true;
}
/** Decodes a `get_context_usage` answer, returning an all-zero report when the payload is missing
 *  or not an object rather than throwing. */
export declare function decodeContextUsage(v: JsonValue | undefined): ContextUsage;
/** The text of a `get_task_output` answer: its `output` string when the CLI sent one, else the
 *  whole answer as JSON so an unexpected shape is still readable, and "" for nothing. */
export declare function decodeTaskOutput(v: JsonValue | undefined): string;
/** The `title` of a `generate_session_title` answer, trimmed; undefined when absent or empty. */
export declare function decodeTitle(v: JsonValue | undefined): string | undefined;
/** The slice of a `get_workspace_diff` answer this plugin reports. */
export interface WorkspaceDiff {
    filesCount: number;
    linesAdded: number;
    linesRemoved: number;
    files: Array<{
        path: string;
        added: number;
        removed: number;
        binary: boolean;
        untracked: boolean;
        hunks: Array<{
            oldStart: number;
            newStart: number;
            lines: Array<string>;
        }>;
    }>;
}
/** A `get_workspace_diff` answer as totals, per-file counts and hunks, skipping malformed entries.
 *  Paths lose git's quoting here, so every reader has the name the file has on disk. */
export declare function decodeWorkspaceDiff(v: JsonValue | undefined): WorkspaceDiff;
/** The slice of a `list_permission_rules` answer this plugin reports. `text` is the CLI's own
 *  display line, which is why nothing here re-words a rule. */
export interface PermissionRules {
    rules: Array<{
        behavior: string;
        source: string;
        rule: string;
        text: string;
    }>;
    directories: Array<{
        path: string;
        source: string;
    }>;
    managedOnly: boolean;
}
/** A `list_permission_rules` answer as rules, workspace directories and a managed-only flag,
 *  skipping malformed entries. */
export declare function decodePermissionRules(v: JsonValue | undefined): PermissionRules;
/** The slice of a `get_hooks_listing` answer this plugin reports, one row per configured hook. */
export interface HooksListing {
    hooks: Array<{
        event: string;
        matcher: string;
        source: string;
        text: string;
    }>;
}
/** A `get_hooks_listing` answer as per-hook rows, skipping malformed entries. */
export declare function decodeHooksListing(v: JsonValue | undefined): HooksListing;
/** One MCP server as `mcp_status` reports it. */
export interface McpServerStatus {
    name: string;
    status: string;
    version?: string;
    error?: string;
    /** Bare tool names this server contributes. Filled from the init frame by the adapter, not by
     *  `mcp_status`, which does not report tools; absent when no init frame has been seen. */
    tools?: Array<string>;
    /** This server's tools have been pinned back to asking on the live process. The adapter's own
     *  record, not the CLI's: `mcp_status` reports connection and nothing about permissions. */
    asking?: boolean;
}
/** An `mcp_status` answer as one row per server, with its own error kept when it is not connected. */
export declare function decodeMcpStatus(v: JsonValue | undefined): Array<McpServerStatus>;
/** The sign-in page from an `mcp_authenticate` reply: the URL, undefined when the reply carries
 *  none, or null when it carries one that is not an http(s) page. The server picks that link, so a
 *  hostile one (`javascript:`, `data:`) is refused here rather than handed to the browser. Probed
 *  against 2.1.278 on 2026-09-20. */
export declare function mcpAuthUrl(v: JsonValue | undefined): string | null | undefined;
/** True when the CLI answered success with nothing for the person to do: the server's token is
 *  still good, so there is no page to open. Distinguishing this from a failure matters, because the
 *  panel would otherwise tell someone their login failed when they are already signed in. */
export declare function mcpAuthNeedsNothing(v: JsonValue | undefined): boolean;
/** One entry of the CLI's own model picker, as `list_models` reports it. */
export interface CliModel {
    value: string;
    resolvedModel: string;
    displayName: string;
    /** The CLI picker's one-line blurb ("Opus 5 with 1M context · Best for everyday, complex tasks"). */
    description?: string;
    efforts: Array<string>;
}
/** A `list_models` answer: what `claude --model` accepts for this login, aliases included. */
export declare function decodeCliModels(v: JsonValue | undefined): Array<CliModel>;
/** The request fields of an `elicitation` control request this plugin reads. */
export interface ElicitationRequest {
    mcp_server_name?: string;
    display_name?: string;
    message?: string;
    mode?: string;
    url?: string;
    requested_schema?: JsonValue;
}
/**
 * An MCP elicitation as dsh questions: one per top-level schema property. Enum and boolean
 * properties become choices, strings and numbers a custom answer, and a form with no properties one
 * yes or no. Undefined when the schema has no properties to read, or the mode is not a form.
 */
export declare function elicitationQuestions(request: ElicitationRequest, requestId: string): Array<AskUserQuestionItem> | undefined;
/** dsh's answers → the elicitation result the CLI relays: accept with content, or cancel. Each
 *  value goes back as its schema types it; one that cannot is left out, for the server to refuse. */
export declare function elicitationResult(request: ElicitationRequest, response: {
    answers?: Array<{
        id: string;
        custom?: string;
        selected?: Array<string>;
    }>;
}, requestId: string): Record<string, JsonValue>;
/** True for the CLI's notice that a background task ended; a text that mentions the name is not. */
export declare function isTaskNotice(line: string): boolean;
/** True for the CLI's `background_tasks_changed` frame, the snapshot of its live background tasks;
 *  a tool's text that merely mentions the name is another frame type and is false. */
export declare function isBackgroundTasksFrame(line: string): boolean;
/**
 * A `result` line that arrived while no turn was reading, and that is worth a wake: a completed
 * reply. An error result is not: on a rate limit the CLI retries on its own and emits one error
 * result per attempt, and waking on each opened a rejected turn every 73 s until the limit reset
 * (2026-09-06 22:51 to 23:00, eight turns).
 */
export declare function isIdleReply(line: string): boolean;
/** stdin line for any control request this plugin sends; the CLI answers with a `control_response`. */
export declare function controlRequestLine(requestId: string, request: Record<string, JsonValue>): string;
/** stdin line answering one of the CLI's control requests with a failure. */
export declare function controlErrorLine(requestId: string, error: unknown): string;
/** Lets a tool call run, with the input dsh approved, which may differ from the one asked for. */
export declare const allowResult: (toolUseId: string, input: unknown) => {
    behavior: "allow";
    updatedInput: unknown;
    toolUseID: string;
    decisionClassification: "user_temporary";
};
/** Refuses a tool call and tells Claude why; the CLI reads this as the user rejecting it. */
export declare const denyResult: (toolUseId: string, message: string) => {
    behavior: "deny";
    message: string;
    toolUseID: string;
    decisionClassification: "user_reject";
};
/** Claude's AskUserQuestion input → dsh question items. Undefined when the shape is not what the tool documents. */
export declare function parseQuestions(input: Record<string, unknown>, toolUseId: string): Array<AskUserQuestionItem> | undefined;
/** dsh answers → the `answers` map Claude expects back in updatedInput, keyed by question text. */
export declare function answersFor(questions: Array<{
    id: string;
    question: string;
    multiSelect?: boolean;
}>, response: {
    answers?: Array<{
        id: string;
        custom?: string;
        selected?: Array<string>;
    }>;
}): Record<string, string>;
/** One-line human reason for the approval dialog. */
export declare function permissionReason(toolName: string, input: Record<string, unknown>, request: Record<string, unknown>): string;
/** Returned by `next(timeoutMs)` when nothing arrived in time; the waiter is withdrawn, no line is lost. */
export declare const TIMEOUT: unique symbol;
/** What the line queue holds: a raw stdout line, or an event put there already parsed (the MCP
 *  bridge's relays, and the partial frames tests inject). */
type QueuedLine = string | ClaudeEvent | Record<string, unknown>;
/** Async line queue over a child's stdout: `next()` resolves with the next line, or null once the child is gone. */
export declare class LineQueue {
    lines: Array<QueuedLine>;
    waiters: Array<(line: QueuedLine | typeof TIMEOUT | null) => void>;
    closed: boolean;
    /** Start with no queued lines, no waiters and no close flag; every field stays empty until the
     *  first push. */
    constructor();
    /** Hand a line to the earliest waiter if one is waiting, else buffer it, so a line never arrives
     *  before its reader. */
    push(line: QueuedLine): void;
    /** Mark the queue closed and resolve every pending waiter with null, so a stopped child's
     *  readers see the end. */
    close(): void;
    /** Resolve with the next queued line, a timeout after `timeoutMs` with nothing, or null once the
     *  queue is closed. */
    next(timeoutMs?: number): Promise<QueuedLine | typeof TIMEOUT | null>;
}
/** Everything one turn needs, as `prepare()` returns it; the process keeps the last one. */
export interface TurnPrep {
    cwd: string;
    args: Array<string>;
    session?: {
        id: string;
        resuming: boolean;
    };
    spec: ClaudeProcessSpec;
    accessMode?: string;
    /** dsh's own name for the access preset when the turn was prepared, for the permission asks. */
    preset?: string | undefined;
    input: string | null;
    /** The uuid on `input`'s line, which the CLI's `command_lifecycle` frames name. */
    promptId?: string;
    /** The context blocks the Settings switches withhold, read once when this turn was assembled. */
    drops?: ReadonlySet<ContextSource>;
    /** What Claude Code adds of its own this turn, so dsh's copies of it are left out (`NativeCopies`
     *  in adapter/prompt.ts; absent means both). */
    copies?: {
        claudeMd: boolean;
        skills: boolean | ReadonlyArray<string>;
    };
    /** What each of those blocks cost this turn in characters, before any of them were withheld.
     *  Absent on a side call, which has no workspace to record a number against. */
    sizes?: ContextSizes;
    /** Set when this turn's key comes from a settings file's `env`, not from the Claude login:
     *  see `ClaudeCodeAdapter.settingsKey`. */
    settingsKey?: SettingsKey;
    /** The host this turn's requests go to when it is not Anthropic and does not forward there:
     *  see `TurnRecord.via`. */
    via?: string;
}
/** Where a turn's request goes when its key was set by a settings file, and, when the address
 *  and the key were set by two different files, a sentence saying which. */
export interface SettingsKey {
    host: string;
    split?: string;
}
/** Everything a Claude process needs at spawn: where it runs, how it is reached, what it may do. */
export interface ClaudeProcessSpec {
    cwd: string;
    model: string | undefined;
    effort: string | null;
    mode: string;
    sessionId: string | null;
    /** Launched with --no-session-persistence: Claude keeps no transcript for this session. */
    temporary: boolean;
    /** Spawned with the CLI's "the proxy is Anthropic" flag (the Proxy reaches Anthropic switch).
     *  Present only when on, so a spec saved before the switch existed still keys the same; a flip
     *  changes the key, and the session's next turn replaces the process, as an effort change does. */
    firstParty?: true;
    /** Spawned with the test gate's Stop hook in --settings. Present only when on, so every spec saved
     *  before the gate existed keys the same; a flip replaces the process on the next turn. */
    testGate?: true;
    /** Hash of the Settings → Lighter subagents MCP and plugin settings a subagent was spawned with. Present
     *  only when they trim anything, so every spec saved before it existed keys the same. */
    mcpAllow?: string;
    /** The base URL a settings file gave the CLI at spawn, when it is not the one dsh itself was
     *  started with: a router switched on in settings.json. Absent otherwise, so every spec saved
     *  before the field existed keys the same. A process reads its environment once, so a router
     *  switched on or off under a running session changes the key and the session's next turn
     *  replaces the process; without that it would go on talking to wherever it was started for. */
    route?: string;
    /** The turn was proven to go to a router (`TurnPrep.via`), so the process is started without
     *  the Claude account's panel login in its environment. On the spec, like `firstParty`, so the
     *  environment and the key that names the process are one decision: a flag on the adapter could
     *  be flipped by another session's `prepare` between the two. Present only when on. */
    routed?: true;
    /** The context window the CLI was told to run this model with (`CLAUDE_CODE_MAX_CONTEXT_TOKENS`
     *  and `CLAUDE_CODE_AUTO_COMPACT_WINDOW` at spawn), for a row whose window is the plugin's or
     *  the user's to say: a router's alias, an added model with a stated size. Absent otherwise, so
     *  every other spec keys as before; a size changed in Settings changes the key and the
     *  session's next turn starts a process that knows it. */
    window?: number;
    /** Started as dsh's child rather than under a keeper: the Settings switch off, or `spawn: node` or
     *  `dsh` in the config. Absent for a keeper, so a keeper's saved spec keys the same as it did
     *  before the field existed; a flip changes the key and the session's next turn respawns, never
     *  the turn in flight. */
    child?: "node" | "dsh";
    /** A digest of dsh's system prompt when the `dsh` system prompt mode passed it with
     *  `--system-prompt`. Absent otherwise, so every other spec keys as before; a prompt dsh changed
     *  changes the key, and the session's next turn starts a process that reads the new one. */
    system?: string;
    /** A digest of the bridged dsh tools (names, parameter schemas, deferral) under
     *  `followToolSet`. Claude Code lists an MCP server's tools once, at start, so a changed set
     *  changes the key and the session's next turn starts a process that lists it again. */
    tools?: string;
    /** A digest of the config that decides how the CLI is started beyond the fields above
     *  (`builtinTools`, `toolLoading`, `isolate`), present only when one of them is not its default.
     *  A keeper outlives a dsh restart, and a config change comes with one: without this the new
     *  config would reattach to a Claude started under the old. */
    engine?: string;
    /** Set when the process runs under `isolate` (the config's, or engine mode's for the session's
     *  preset): the spawner hands it isolate's environment, which is fixed at spawn like the rest. */
    isolate?: true;
    /** Set when the session runs on dsh's instruction files: the variable that switches Claude Code's
     *  own off (`instruction-files.ts`), fixed at spawn. Absent otherwise, so other specs key as
     *  before; moving the switch keys a new process on the session's next turn. */
    instructionEnv?: Readonly<Record<string, string>>;
    /** Spawned in a folder nobody trusted, with the user's settings only (`folderTrust`). Present
     *  only then, so a trusted folder's spec keys as before; a Trust click changes the key and the
     *  session's next turn starts a process that loads the project's settings. */
    untrusted?: true;
    /** The Settings → Shell choice the process was started with. Present only when one applies, so
     *  every other spec keys as before; another choice changes the key and the session's next turn
     *  starts a process with those tools. */
    shell?: ShellChoice;
}
/**
 * A process spec read back from one of the plugin's own files (holds.json), where it was written
 * from a ClaudeProcessSpec. Any object is taken as one, on purpose: a file an older plugin wrote
 * may lack a field added since, and refusing it would drop a live hold on upgrade, while a stale
 * shape only mis-keys a respawn (`specKey` compares the spec whole, so it is kept as written).
 */
export declare const isStoredProcessSpec: (v: unknown) => v is ClaudeProcessSpec;
/** What the caller wants to know when a Claude process ends, live or after a restart. */
export interface ClaudeProcessOnExit {
    (proc: ClaudeProcess): void;
}
/** Where a keeper lives: its socket, spec, info and the Claude process it owns. */
export interface KeeperPaths {
    dir: string;
    sock: string;
    spec: string;
    info: string;
}
/** What `keeper.json` says about a keeper; `exit` is set once Claude has left. */
export interface KeeperInfo {
    pid: number;
    claudePid: number;
    sessionId: string;
    startedAt: number;
    exit: {
        code: number | null;
        signal: string | null;
    } | null;
    /** Who ended Claude: a kill message from dsh, Claude itself, the keeper crashing, or the keeper's
     *  orphan timer (nobody attached for orphanMs); null while it runs. */
    endedBy: "client" | "child" | "keeper-crash" | "orphan" | null;
    /** Claude was given a prompt whose result no turn has used. False from a keeper that an older
     *  plugin started, which does not say. */
    prompted: boolean;
    /** No user message ever reached this Claude. False from a keeper that does not say. */
    unheard: boolean;
}
/** The keeper record in a spawn directory, or undefined when it is missing or damaged. */
export declare function readKeeperInfo(dir: string): KeeperInfo | undefined;
/** True when a pid is alive (signal 0). Only a positive pid is one process: `kill(0, …)` is the
 *  caller's own process group and `kill(-1, …)` is every process this user owns, so a record that
 *  lost its pid (a keeper whose spawn failed writes none, read back as -1) must answer "not
 *  alive" here, or the orphan kill that follows sends SIGTERM to the user's whole login session
 *  (2026-09-17: a dsh-web restart logged the owner out of the desktop). */
export declare const pidAlive: (pid: number) => boolean;
/**
 * The pid of another live process attached to the keeper in `dir`, or undefined when the last one
 * to attach was this process, has exited, or left no record. A keeper takes whichever client
 * connects last, so a second dsh booting the same profile (`dsh web --help` boots the whole web
 * profile to print the app's help) attached to every live keeper, and the server's running turns
 * died with "claude exited -1 while dsh ran its tool call" (2026-11-14 01:34). The recorded command
 * line guards a pid the system handed to something else after that dsh exited; where /proc is
 * missing, a live pid is enough.
 */
export declare function keeperHolder(dir: string): number | undefined;
/**
 * Attach to a keeper's socket and present it as a SubprocessHandle: stdin lines become `in`
 * messages, `out`/`err` lines feed the readable sides, `exit` settles `done`, terminate sends
 * `kill`. Rejects when the socket does not answer within `timeoutMs`, or sooner once `gone` says
 * the keeper ended. Records this process as the keeper's holder (see `keeperHolder`).
 */
export declare function attachKeeper(dir: string, timeoutMs?: number, gone?: () => boolean): Promise<SubprocessHandle>;
/**
 * A SubprocessHandle that is usable at once while the real one is still being attached: stdin
 * writes queue until then, stdout/stderr are piped through, done and terminate follow the real one.
 * With `cancel`, a terminate that comes before the real one calls it and ends this handle at once;
 * a real one that turns up all the same is ended, and what was queued for it is not written.
 */
export declare function lazyHandle(pending: Promise<SubprocessHandle>, cancel?: () => void): SubprocessHandle;
/** The keeper's record of the process it babysits, written at spawn and read after a restart. */
export interface KeeperSpec {
    command: string;
    args: Array<string>;
    cwd: string;
    env: Record<string, string>;
    sessionId: string;
    /** The adapter's process spec, so an adopted keeper matches the next request's spec. */
    procSpec?: ClaudeProcessSpec;
    /** The dsh that started it (spawn-mode.ts `keeperOwner`); another dsh on the box leaves it alone. */
    owner?: string;
    /** keeper.ts ends Claude after this long with no dsh attached and no output; absent, never. */
    orphanMs?: number;
    /** The socket the keeper listens on (`keeperSocketPath`), set by spawnKeeper; absent in a spec
     *  written before #328, whose keeper listens at `<dir>/keeper.sock`. */
    sock?: string;
}
/** The spawn arguments a keeper was started with, for adopting or respawning it after a restart. */
export declare function readKeeperSpec(dir: string): KeeperSpec | undefined;
/** The `systemd-run` arguments that start `argv` as scope `unit`, placed in `slice` when that is a
 *  valid slice name. Any other slice value (empty, a typo) adds no flag rather than failing the
 *  launch: systemd-run would refuse the whole scope and the keeper would fall back to detached. */
export declare function scopeArgv(argv: Array<string>, unit: string, slice?: string): Array<string>;
/** Launch the keeper in its own systemd user scope when possible (a service restart's cgroup kill
 *  then misses it), else as a detached process with its own group. `slice` places the scope in that
 *  user slice (Settings → Lighter subagents); the detached fallback (macOS, Windows, no user bus) has no
 *  slices and ignores it. `onGone` is called when the keeper has ended or could not be started. */
export declare function launchKeeper(argv: Array<string>, unit: string, slice?: string, onGone?: () => void): void;
/** Whether a `systemd-run --scope` that exited with `code` failed to start the keeper rather than
 *  outliving it. `ran` is whether the keeper wrote its log, the first thing it does; time does not
 *  tell, since a refusal can take seconds on a busy box. */
export declare function scopeFailed(code: number | null, ran: boolean): boolean;
/**
 * Runtime flags every keeper starts with. `--lite-mode` makes V8 trade speed for memory: a keeper
 * only relays lines, and one runs per Claude process, so a swarm of sessions pays for each. Measured
 * 2026-12-01 on Node 24 (private memory, RssAnon + swap): 14 MB at start and 28 MB after relaying
 * 25 MB of output without it, 13 MB and 17 MB with it, for about 50% more CPU on that relay (under
 * a second). A plain V8 flag, so it means the same on Linux, macOS and Windows; Bun ignores it.
 * `--max-semi-space-size=1`, `--jitless`, `--single-threaded` and `--v8-pool-size=0` saved less
 * or nothing, and a heap cap would risk the keeper's buffer while no dsh is attached.
 */
export declare const KEEPER_RUNTIME_FLAGS: ReadonlyArray<string>;
/** How long a new keeper may take to answer. Normally about a second; 37 s was measured on
 *  2026-12-23 on a box at load 130, where the former 8 s failed the turn. One that ends before it
 *  answers fails at once (`launch`'s `onGone`), so only a slow start waits this long. */
export declare const KEEPER_START_MS = 120000;
/**
 * Start a keeper for one Claude process and attach to it. `launch` runs the keeper command line
 * (plain detached spawn, or a systemd user scope so a service restart's cgroup kill misses it) and
 * calls its second argument if the keeper ends. A keeper given up on, because it is too slow or
 * `signal` calls it off, is dropped (`dropKeeper`).
 */
export declare function spawnKeeper(dir: string, spec: KeeperSpec, launch: (argv: Array<string>, onGone: () => void) => void, startMs?: number, signal?: AbortSignal): Promise<SubprocessHandle>;
/** How a child is started: locally, or on a box over ssh. The adapter holds one per provider. */
export type Spawner = (command: string, args: Array<string>, cwd: string, envOverride?: Record<string, string>) => SubprocessHandle;
/** What the steer card shows of a message's file or image: enough to name it, never its bytes. */
export type SteerAttachment = {
    kind: "file" | "image";
    name?: string;
    bytes: number;
};
/** A typed steer Claude has not read yet, keyed by its dsh message id in `steers`. Three kinds:
 *  written to stdin during a native tool (has the line's `uuid`, and `cancel_async_message`
 *  takes it back); left in dsh's inbox during a dsh tool (`relayed`, never written, so there is
 *  nothing to cancel; dsh staples it to the relay result at the tool's end); or left in dsh's inbox
 *  during a native tool because it carries a file or image, which stdin cannot take (`boundary`:
 *  counted in `forwarded`, it parks the step at the next tool result, where dsh delivers it
 *  whole). */
export type WaitingSteer = {
    /** Its steerKey, the entry in the process's `sent` set (never added for a steer dsh holds). */
    key: string;
    /** What Claude will read: the latest edit. Empty for a message that is only a file or image. */
    text: string;
    /** Epoch ms of the first record, for ordering. */
    at: number;
    /** Present only when the message carries a file or image. */
    attachments?: Array<SteerAttachment>;
} & ({
    /** The stdin line's uuid, which `cancel_async_message` names. */
    uuid: string;
    relayed?: false;
    boundary?: false;
} | {
    uuid?: undefined;
    /** Waiting in dsh's inbox while the CLI is inside a dsh tool. */
    relayed: true;
    boundary?: false;
} | {
    uuid?: undefined;
    relayed?: false;
    /** Waiting in dsh's inbox for the next tool result, since its file or image cannot go over
     *  stdin. Named apart from `ClaudeProcess.parked`, the step's own state. */
    boundary: true;
});
/**
 * The permission mode a CLI stdout line reports, else undefined. The CLI writes
 * `{"type":"system","subtype":"status","permissionMode":…}` whenever its mode changes, including a
 * change it makes itself (EnterPlanMode, an approved ExitPlanMode), the only way the plugin learns
 * of those (CLI 2.1.322). The `init` frame that opens every turn names the mode the CLI is in at
 * that moment too (probed on 2.1.322: switched to plan between two turns, the second turn's init
 * said plan). That one matters after a dsh restart: the kept process is adopted with the mode it
 * was launched in, and until its mode next changed the plan-mode gate read the wrong one. Lines
 * without the key are not parsed, so the hot path stays cheap.
 */
export declare function statusMode(line: string): string | undefined;
/**
 * A running Claude Code process bound to one dsh session. `spec` is what the process was spawned
 * with (cwd, model, effort, permission mode, session flags); a turn whose spec differs replaces it.
 */
export declare class ClaudeProcess {
    spec: ClaudeProcessSpec;
    /** The permission mode the CLI is running in right now: `spec.mode` at spawn, then whatever the
     *  last accepted `set_permission_mode` or the CLI's own status frame set. `spec.mode` stays the launch mode on purpose, since
     *  the CLI takes a live switch to bypassPermissions only from a process launched in it. */
    liveMode: string;
    args: Array<string>;
    cwd: string;
    busy: boolean;
    /** How many turns of this dsh have taken the process, a running one included. */
    turnsRead: number;
    /** A turn has taken this process and has not marked it `busy` yet: the spawn's own waits (the
     *  initialize reply, up to 15 s) come first. The spawn cap skips it meanwhile. Without this a
     *  second session starting in that gap evicted the newborn as the longest-idle process, and its
     *  turn ended as "claude exited 143: no output" (2026-11-10, eleven subagents started at once
     *  against a cap of four). */
    claimed: boolean;
    /** When acquire() last claimed this process, in ms; how old a claim is, apart from `lastUsed`,
     *  which every caller and every output line refresh. */
    claimedAt: number;
    /** Session cron jobs and `/loop` wakes this CLI holds in memory; the idle reaper spares the
     *  process while one is pending, since ending it loses them. */
    readonly schedules: ScheduleHolds;
    /** When this Claude started, in ms: construction time, or the keeper's own start for a process
     *  adopted after a dsh restart, so the load view's age is the process's, not this object's. */
    startedAt: number;
    lastUsed: number;
    stderr: string;
    stray: string;
    sent: Set<string>;
    relays: Map<string, RelayEvent>;
    /** The relayed calls that were open when the child ended: it never read what dsh answered. */
    unheardCalls: ReadonlySet<string>;
    exitCode: number | undefined;
    queue: LineQueue;
    /** The stdout index of each line in `queue`, in order, for `used` once nextEvent takes it. */
    queuedIndexes: Array<number>;
    child: SubprocessHandle;
    key?: string;
    resuming?: boolean;
    /** Reattached after a restart with `resumeAfterRestart` off. A reply Claude finished meanwhile must
     *  not open a turn of its own: it would show the reply and end, and whatever resumes cut turns
     *  would then see a session that had moved on. It waits in the queue for the turn that one opens. */
    heldForResume?: boolean;
    /** The adapter's wake for a turn Claude runs on its own with no dsh turn reading: called at that
     *  turn's first output and, when that wake queued nothing, again at its `result`. Its answer says
     *  whether a notice went into the session's inbox, which dsh opens a turn for. */
    onIdleResult?(): Promise<boolean> | void;
    /** The wake sent at the first output of the turn Claude is running on its own: "pending" until
     *  the adapter answers, then "sent" when its notice is in the session's inbox (the turn dsh opens
     *  for it reads the result) or "failed" when nothing was queued. Cleared at that turn's `result`,
     *  so each such turn wakes at most once, and again at its end only if the early wake queued
     *  nothing. A queued notice that dsh never opens a turn for leaves the reply to the next prompt,
     *  as the wake at the result always did. */
    idleWake: "pending" | "sent" | "failed" | undefined;
    /** That turn's `result` came while its early wake was still pending: if the wake then opens no
     *  turn, it wakes again for the result instead, so the reply is never left for the next prompt. */
    idleResultOwed: boolean;
    /** Counts early wakes, so the answer of one that settles after its turn ended (and the next
     *  turn's wake began) touches nothing of the next turn's. */
    idleWakeSeq: number;
    /** An interrupt was written and the CLI has not answered it yet. dsh ends the turn's generator
     *  on a user Stop before that answer lands, so the answer reaches an idle process; a stopped
     *  turn answers with an error, which the wake filter drops, but a stopped `/compact` answers
     *  with a plain result that read as a finished background task and woke the session
     *  (2026-10-29). The next `result` line clears this and wakes nobody. The CLI's interrupt answer
     *  carries no id to match on, so if a result of Claude's own (a turn a background task woke)
     *  lands in the few ms before it, that one is the one swallowed and the interrupt's answer wakes
     *  in its place: a wake is never lost, only credited to the other result. */
    interruptOwed: boolean;
    /** Set just before a person's Stop kills this process (the interrupt was refused or ignored), so
     *  its exit does not raise the stopped-tasks card: the person asked for the stop. */
    stoppedByPerson: boolean;
    /** How many lines the queue held when the interrupt went out. Everything queued after it and
     *  up to the answer is the interrupted turn's tail (probed on 2.1.312: a status frame, a fresh
     *  init frame and an `assistant` frame saying "Compaction canceled."), which the next turn would
     *  otherwise read as its own and draw. */
    interruptMark?: number;
    /** The interrupt's answer, when it landed with a turn still attached (`dropStoppedTail`). */
    interruptAnswer?: string;
    /** A `/compact` dsh asked for (`compactOnCli`) is running. It holds `busy` like a turn, but no
     *  turn is reading: a line written to stdin now would start a turn of its own after it. */
    compacting: boolean;
    dshIds?: Set<string>;
    dshCalls?: Map<string, DshCall>;
    relayed?: Set<string>;
    steerPending: boolean;
    /** Typed steers Claude has not read yet, by dsh message id: written to stdin during a native
     *  tool, or left in dsh's inbox during a dsh tool (`relayed`) or, carrying a file or image, until
     *  the next tool result (`boundary`). Cleared at the park that absorbs
     *  them, at the relay result that carries them, at the turn's end and on interrupt; the steer
     *  card lists these. */
    steers: Map<string, WaitingSteer>;
    /** How many mid-turn messages (typed or not, and file steers waiting to park) the CLI still has to
     *  take. Holding a steer for an edit lowers it; at zero nothing is left to park on. */
    forwarded: number;
    parked: "steer" | undefined;
    /** The CLI's `dsh` MCP session belongs to a dsh that is gone (adopted after a restart) and no
     *  reconnect has landed yet: the one after adoption is still retrying, or gave up because dsh had
     *  no live agent for the session. The next turn, which implies one, reconnects before its prompt
     *  goes out. */
    bridgeStale: boolean;
    /** Reattached with the last dsh's turn cut short: that turn's messages are in dsh's log without a
     *  reply, so dsh sends them again. Cleared by the next turn, which marks them as sent. */
    cutTurn: boolean;
    /** Claude is in a turn: it has written output of one and no `result` yet, or was reattached in the
     *  middle of one. Says so for a turn it runs by itself too, which `busy` does not. */
    turnOpen: boolean;
    /** With `cutTurn`: that turn's prompt is known to be Claude's, or on its way to the box again, so
     *  no output is needed as proof. A hold's record says so, and a keeper's. */
    cutPromptHanded: boolean;
    /** With `cutTurn`: this Claude never got a prompt, since the last dsh went down while it started.
     *  It has nothing to show, so the turn is continued as one whose Claude is gone. */
    unheard: boolean;
    /** The messages (`steerKey`) of a turn that a person stopped after they were written. dsh sends
     *  them again when the turn drew no reply, but the CLI keeps a stopped prompt, in its memory and
     *  in its transcript (probed on 2.1.356). Cleared by the next turn. */
    stoppedPrompt: ReadonlySet<string> | undefined;
    /** Set by the idle watchdog when it kills the process. */
    idleKilled: boolean;
    /** The silence it was allowed before that kill: longer while a tool call is out. */
    idleKilledAfterMs?: number;
    /** MCP servers this process has been told to ask about, by name. The CLI holds the override in
     *  its own tool-permission context and offers no read-back, so the only record is the one kept
     *  where the override was sent from. It hangs off the process for the same reason the override
     *  does: both end when the process does, so nothing has to remember to clear it. */
    mcpAsking: Set<string>;
    staleResults: number;
    /** The uuid of the prompt this turn wrote (`TurnPrep.promptId`); undefined on a turn that wrote
     *  none. Kept across the steps of a turn, whose result can come several steps later. */
    promptId: string | undefined;
    /** The messages (`steerKey`) that prompt was written from. */
    promptKeys: ReadonlySet<string>;
    /**
     * That prompt waits in the CLI behind a turn the CLI runs by itself: resumed with a background
     * command left over, it answers that notice first. A `result` marked with an `origin` then ends
     * only the CLI's own turn. The mark alone does not tell: a prompt written while such a turn runs a
     * tool is taken into it, and its one result, marked the same, is the prompt's answer too (probed
     * 2026-12-23 on 2.1.250, 2.1.299 and 2.1.357; 2.1.200 sends no such frames, and nothing is skipped).
     */
    promptQueued: boolean;
    /** The CLI has begun to answer that prompt. Noted as the frame arrives, read by a turn or not. */
    promptStarted: boolean;
    /** Called once when the CLI gives that prompt up before beginning it: it is in neither Claude's
     *  memory nor its transcript. Set by a Stop, forgotten with the next prompt. */
    onPromptDropped: (() => void) | undefined;
    /** Who waits for the CLI to say it has a mid-turn line, by the line's uuid (`taken`). */
    private takenWaits;
    /** When this turn's prompt was written, for time-to-first-token; 0 once a result has read it. */
    promptSentAt: number;
    /** `total_cost_usd` and `duration_api_ms` as of the last result frame. Both are running totals
     *  for the life of the process, not this turn's figures, so each turn's own is the difference
     *  from here. They hang off the process because a Translator lives for one turn and the CLI's
     *  totals restart with the process. */
    costSoFar: number;
    apiMsSoFar: number;
    /** This handle was attached to a CLI process that was already running and nothing recorded
     *  where its totals stood, so its first result cannot be split into a turn's own share. */
    totalsUnknown: boolean;
    /** The model whose context window was last asked for, as `spec.model ?? ""`. A session started on
     *  the mount's default model names no model at all, so "asked" cannot be read off the bank alone. */
    windowAskedFor?: string;
    prep?: TurnPrep;
    /** A terminal wrote turns into this session's transcript since this process last spoke, so its
     *  context is behind the file; the next prompt replaces it and resumes from the transcript. */
    staleContext: boolean;
    /** Sees every `control_response` line as it arrives, even between turns; true means consumed. */
    controlListener?: (event: ClaudeEvent) => boolean;
    /** The API-key line was drawn for this process. The init frame that carries `apiKeySource`
     *  comes with every user message in -p mode, and each turn has a fresh translator, so the
     *  once-per-process memory lives here. */
    apiKeyNoted: boolean;
    /** The CLI's guess at the next prompt, from a `prompt_suggestion` frame, kept until the next
     *  prompt is written so the composer card can offer it between turns. Absent most of the time:
     *  the CLI withholds one below two assistant messages, in plan mode, behind a pending
     *  permission, on a rate-limit warning, with a cold prompt cache, or when its own quality
     *  filter rejects the text. */
    suggestion?: {
        text: string;
        at: number;
    };
    /** Fires when a suggestion arrives, so the adapter can push it to every open tab. */
    onSuggestion?: () => void;
    /** Fires for a `prompt_suggestion` frame the process did not keep, with the reason, so a
     *  session that never shows a card can be read back from resume.log. */
    onSuggestionDropped?: (reason: string) => void;
    /** The session's name as the CLI last reported it in a `session_title_changed` frame: a name
     *  someone set, never the CLI's own generated title. Set before `onTitle` fires; also the value
     *  the adapter compares against before sending dsh's rename back, so an echo of a rename the
     *  host itself sent costs no second write. */
    title?: string;
    /** The mode dsh last chose for this process: the one it was launched in, or the last one sent to
     *  it; empty while the last one sent has no yes. `liveMode` differs while Claude is in plan mode by
     *  itself. */
    askedMode: string;
    /** Fires each time the CLI reports its permission mode, after `liveMode` took it. */
    onMode?: () => void;
    /** Fires after `title` changes, so the adapter can rename dsh's session to match. */
    onTitle?: (title: string) => void;
    /** A result line passed since the last prompt went out. A suggestion is stored only then: the
     *  CLI aborts its in-flight guess on new input, so a frame that still lands after a prompt was
     *  written is for the turn before it. Set by the readline handler, cleared by the prompt write. */
    resultSeen: boolean;
    /** Spawn the child Claude and feed its stdout into the line queue, noting idle completion replies
     *  so the adapter can open a dsh turn. */
    constructor({ args, cwd, spec, onExit, command, spawner, }: {
        args: Array<string>;
        cwd: string;
        spec: ClaudeProcessSpec;
        onExit?: ClaudeProcessOnExit;
        command?: string;
        spawner?: Spawner;
    });
    /** When the child ends, reject every relayed tool call as failed, close the queue and run the
     *  exit callback. A throw from the callback goes to the process warning log, never further:
     *  this runs in the child's `done` settlement, where it would be an unhandled rejection, and dsh
     *  exits the whole host on one (#251). */
    closed(code: number, onExit: ClaudeProcessOnExit | undefined): void;
    /** True while the child has not exited, so a write to a finished process is refused. */
    get alive(): boolean;
    /** Write a stdin line to the child, returning false when it has exited, so a line to a dead
     *  process is not silently dropped. */
    write(line: string): boolean;
    /** The stdout index of each request of the CLI's that has no answer yet, by request id. */
    private readonly asked;
    /** An answer went out: the request it names counts as used now. Until then the keeper keeps it,
     *  so a dsh that goes down with the dialog open leaves it for the next one to show. */
    private answered;
    /** Mark one held request as used, if it is held: answered, or withdrawn by the CLI. */
    private release;
    /** Whether the child is still being started: Claude has read nothing yet. */
    get starting(): boolean;
    /** Let the child keep dsh's own process running, or not; the child itself goes on either way. */
    holdOpen(on: boolean): void;
    /** Terminate the child while it is alive, so killing an already-dead process is a no-op. */
    kill(): void;
    /** Resolves once the CLI says it has the line `uuid`, which it does within milliseconds, or after
     *  `ms`: a CLI that is busy or sends no such frames must not hold up the caller. Call it right
     *  after the write, before anything else is awaited, or the answer can pass unseen. */
    taken(uuid: string, ms: number): Promise<void>;
    /** Follow this turn's prompt through its `command_lifecycle` frames. `cancelled` also ends a prompt
     *  that was stopped while Claude answered it, so it means "given up" only with no `started` before.
     *  The reply to `cancel_async_message` does not tell: 2.1.357 answers `cancelled: false` and drops
     *  the prompt all the same (probed 2026-12-23). A line that is not JSON is left to the queue. */
    private notePromptState;
    /** Queue a synthetic event for the turn loop (the MCP bridge relaying a dsh tool call). */
    inject(event: ClaudeEvent): void;
    /** True when `line` is a `prompt_suggestion` frame, which is then consumed; it is stored on
     *  `suggestion` only when a result has passed since the last prompt went out (`resultSeen`),
     *  and an empty text is consumed without storing. A line that is not JSON, or JSON of another
     *  type, is left for the queue. The hook's own throw is swallowed: this runs inside readline's
     *  data handler, and a hot-reloaded adapter behind it would take the host down. */
    noteSuggestion(line: string): boolean;
    /** True when `line` is a `session_title_changed` frame, which is then consumed. The name is
     *  stored on `title` and `onTitle` fires only when it differs from the last one, so the echo
     *  the CLI sends back for a `rename_session` the adapter wrote is a no-op. An empty name (the
     *  CLI clearing one) is consumed and ignored: dsh has no notion of an unnamed live session. */
    noteTitle(line: string): boolean;
    /** A turn Claude runs on its own (a background task finished) with no turn reading: wake the
     *  adapter (`onIdleResult`) at its first output, so dsh opens a turn while Claude still works,
     *  the session shows as running and the output streams. Until 2026-12-07 the wake waited for the
     *  `result`, and dsh showed the session idle for the whole turn, then the reply all at once. The
     *  `result` still wakes when that early wake opened no turn (the agent was not up yet). */
    noteIdleResult(line: string): void;
    /** The first `assistant` or `stream_event` frame of a turn Claude started on its own while no
     *  turn reads: wake once, early. Not while an interrupt's answer is owed, whose tail frames are
     *  the end of a stopped turn, not a new one; and not while the CLI is mid-turn with no dsh step
     *  reading (held on relayed dsh calls, or parked on a steer), where `busy` is false but the
     *  frames are the dsh turn's own and its next step reads them. */
    noteIdleStart(line: string): void;
    /** Whether the queue ends inside a turn Claude is running on its own: output after the last
     *  queued `result`. A turn that opens now has that turn's `result` still to come, and must read
     *  up to it before the queue is its own. */
    idleTurnOpen(): boolean;
    /** Called as a turn closes. The answer to its Stop can land in that same moment: `busy` still set,
     *  so `noteIdleResult` left it to the turn, which reads no more. What is unread up to and with
     *  that answer is the stopped turn's, and the next turn would draw it as its own. Kept for that
     *  next turn: the rest of a background reply the stopped turn had not read to its end
     *  (`staleResults`), and the notice that a background task ended. */
    dropStoppedTail(): void;
    /** Count buffered `result` events with no turn reading them, so the loop can tell a real reply
     *  from a stale background-task completion. */
    countStaleResults(): number;
    /** Whether the queue holds a turn Claude finished on its own (a successful `result`, as
     *  `noteIdleResult` would wake for), not only a notice it has yet to answer. */
    hasIdleReply(): boolean;
    /** True when the queue holds a frame a turn has to read out: a frame of a turn Claude ran while
     *  dsh was away (TURN_FRAMES), a relayed call injected for a turn, or the `task_notification` of
     *  a background task that finished meanwhile, which the translator draws as a completion line.
     *  Everything else waits for the next turn and wakes nobody: the CLI's `system` notices, the
     *  `keep_alive`, `rate_limit_event` and `auth_status` frames 2.1.318 can send between turns, and
     *  non-JSON noise. Before #241 this listed what not to wake for, and each frame the list missed
     *  woke an idle session after a restart. Wrong for a frame type a later CLI adds for real output:
     *  it waits for the next prompt instead of opening a turn. */
    hasTurnOutput(): boolean;
    /** The background tasks whose `task_notification` waits in the queue, oldest first: what Claude
     *  is answering when it replies with no turn reading. Empty when it replied for another reason
     *  (a scheduled wakeup), or when a turn already read the frames. */
    finishedTasks(): Array<FinishedTask>;
    /** Tell the child a stdout line was used: a keeper keeps a line until then, so a line a dsh
     *  read but never used (its turn ended as it shut down) reaches the next dsh (automagik#62). */
    used(index: number): void;
    /** Next parsed JSON line; plain text lines are kept in `stray` for error messages. Null when the
     *  process ended, `{ type: "timeout" }` when `timeoutMs` passed first. */
    nextEvent(timeoutMs?: number): Promise<ClaudeEvent | null>;
}
