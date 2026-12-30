import type { GenerateOptions } from "@deepseek-ai/dsh-llm";
import type { JsonValue, ToolSchema } from "../dsh.js";
import type { McpAllowSettings } from "./mcp-allow.js";
import type { stopHookSettings } from "../test-gate.js";
import type { RowsSupport } from "../rows-probe.js";
import type { Config } from "./config.js";
import type { LooseMessage } from "./prompt.js";
import type { ShellChoice } from "../shell-choice.js";
/** Claude permission mode for a dsh access mode, or undefined for one this table does not know. */
export declare const modeForAccess: (accessMode: string) => string | undefined;
/** dsh's access-mode switch arrives as text in the runtime-context injection; the last snapshot wins. */
export declare function accessModeOf(messages: Array<LooseMessage> | undefined): string | undefined;
/** dsh's approval-policy line rides in the same runtime-context injection as the file policy, and
 *  only while the policy is "never"; the last snapshot wins, so a switch back to "ask" clears it. */
export declare function approvalsDisabled(messages: Array<LooseMessage> | undefined): boolean;
/** The answer Claude reads when auto mode asks about an action its safety check could not judge
 *  and the session is on dsh's full-access shield, which allows without asking (`decide`). */
export declare const AUTO_UNCHECKED_REFUSAL: string;
/** The CLI's permission mode for a turn: the configured one, or the one dsh's access mode maps to. */
export declare function permissionModeFor(config: Schemastery.TypeT<typeof Config>, accessMode: string | undefined): string;
/** The mode a session with no override runs in on each of dsh's three shields, keyed by access
 *  mode. Under `dsh` this is the shield mapping; under a pinned mode every shield gives the pin. The
 *  panel compares a pick against the shield the pick lands on, so a pick equal to it can clear the
 *  override instead of storing one. */
export declare function defaultModesFor(config: Schemastery.TypeT<typeof Config>): Record<string, string>;
/** Probe whether this target supports raw tool rows once and cache the answer, so repeated callers share one ssh probe instead of one per session. */
export declare const rowsSupported: () => Promise<RowsSupport>;
/** Forget what was probed on `host` ("" for this box): after `claude update` there, the flag set
 *  and the denials belong to a binary that is gone, and the next spawn probes the new one. */
export declare function forgetCliProbe(host: string): void;
/** The flags of `GUARDED_FLAGS` that `--help` stopped listing: a Claude Code update dropped or hid
 *  them, so sessions run without what they did. Empty when the probe gave no answer.
 *  `--thinking-display` has never been listed. */
export declare const missingFlags: (flags: Set<string> | null) => Array<string>;
/** The flag in `error: unknown option '--x'`, however the CLI wrapped the line. */
export declare function unknownFlagIn(text: string): string | undefined;
/** Record a flag the target's CLI refused. False when it was already known bad, which is what stops
 * a retry loop: the second refusal of the same flag is a real failure, not something to retry. */
export declare function denyCliFlag(command: string, host: string | undefined, flag: string): boolean;
/** The slice of node's execFile the probe uses; tests hand in a fake with this shape. */
export type ExecLike = (cmd: string, args: Array<string>, opts: {
    timeout: number;
}, cb: (err: Error | null, stdout: string | Buffer) => void) => void;
/** The target binary's version, the flags its `--help` lists, and whether a box is a Windows PC (never
 *  true without a host), probed once per binary. */
export declare function probeCli(exec?: ExecLike, command?: string, host?: string): Promise<{
    flags: Set<string> | null;
    version: string;
    windows: boolean;
}>;
/**
 * Checks if a CLI flag is supported. Returns true if flags are unknown
 * (probe failed) to assume support.
 */
export declare const supports: (flags: Set<string> | null | undefined, flag: string) => boolean;
/** True once a CLI refused `flag`: the guard for a flag the help probe cannot see. */
export declare const deniedOnly: (flag: string) => boolean;
/** Text mode when the CLI lacks --input-format: prompt goes positional, images are dropped. */
export declare const usesStdin: (flags: Set<string> | null | undefined) => boolean;
/**
 * The text appended to the system prompt whenever dsh tools are bridged. Claude Code's own Agent
 * tool spawns children dsh cannot see (no card, no header count, no notice), so subagents must go
 * through the bridged tools, and a background command through dsh's shell tool.
 *
 * It names only what `tools` holds, the schemas the bridge will list for this session. What dsh
 * offers differs by box and by session: the shell tool is `pwsh` on Windows and `bash` elsewhere,
 * a persistent shell takes no `run_in_background`, the preset subagent tools depend on the agent
 * preset, and `subagent` takes a provider and model (with `list_subagent_models` beside it) only
 * in a session that has a model-selection policy. Naming a tool that is not there sends Claude
 * looking for it and then back to a native background shell dsh cannot see.
 *
 * With `tools` undefined (no live agent to ask) only the opening sentence is sent: the bridge
 * answers that session with nothing either.
 *
 * `builtins` is the CLI's `--tools` list. Once it is narrower than `default`, dsh's own tools stand
 * in for the missing ones, and the text says so: dsh's instructions name its tools bare (`bash`,
 * `read`), and the bridge can only offer them as `mcp__dsh__bash`, `mcp__dsh__read`.
 *
 * `shellChoice` is the computer's Shell choice as it applies to the session (`shellFor`): short
 * commands stay on the shell it names.
 */
export declare function dshToolsGuidance(tools?: ReadonlyArray<ToolSchema>, builtins?: ReadonlyArray<string>, shellChoice?: ShellChoice): string;
/**
 * The argument list for one `claude -p` spawn: every flag this plugin sends, in one place.
 *
 * Almost every flag is guarded by `supports`, which asks what this particular CLI binary
 * advertises, so an older Claude Code on a remote box is never handed a flag it would refuse and
 * die on; the feature quietly goes without instead. The one exception worth knowing is
 * `--tools default`, which looks redundant and is not: without it the CLI keeps
 * `AskUserQuestion` out of `-p` runs, so Claude could never ask the person anything.
 *
 * An auxiliary call, a title or a compaction, returns early with one turn, no tools and no session
 * of its own, and never carries a permission mode, allowed tools, budget or resume. Everything
 * after that early return applies only to a real conversation turn.
 */
export declare function buildArgs({ model, reasoningEffort, system, purpose, config, session, accessMode, flags, promptText, mcp, temporary, permissionMode, dshSystem, testGate, mcpAllow, untrusted, files, shell: chosenShell, }: Pick<GenerateOptions<string>, "reasoningEffort" | "system" | "purpose"> & {
    /** The run's folder is not trusted (`folderTrust`): its project settings are left out. */
    untrusted?: boolean;
    /** dsh's own system prompt (`dshSystemPrompt`), passed only under `systemPrompt: dsh`. It
     *  replaces Claude Code's prompt rather than following it. */
    dshSystem?: string | undefined;
    /** dsh's instruction files and the auto-memory index, for a session whose Claude loads neither. */
    files?: string;
    /** The computer's Shell choice as it applies to this process (`shellFor`); a side call never gets it. */
    shell?: ShellChoice | undefined;
    model: string | undefined;
    config: Schemastery.TypeT<typeof Config>;
    session?: {
        id: string;
        resuming: boolean;
    } | undefined;
    accessMode?: string | undefined;
    flags?: Set<string> | null;
    promptText?: string;
    /** The bridge for this session, with the dsh tools it will list (see `dshToolsGuidance`). */
    mcp?: {
        url: string;
        tools?: ReadonlyArray<ToolSchema> | undefined;
    } | undefined;
    /** /temporary: keep no Claude transcript for this session. */
    temporary?: boolean;
    /** Optional permission mode override; if provided, used instead of computing from config. */
    permissionMode?: string;
    /** The test gate's Stop hook (`stopHookSettings`), when the workspace has the gate on. Merged
     *  into --settings for a session's own process; a side call never gets it. */
    testGate?: ReturnType<typeof stopHookSettings> | undefined;
    /** Settings → Lighter subagents' MCP and plugin settings (`mcpAllowSettings`) for a subagent's own
     *  process. Merged into --settings; a side call never gets it. */
    mcpAllow?: McpAllowSettings | undefined;
}): string[];
/** One stream-json input line: the user turn with text and inline images. `uuid` goes on the line so a later `cancel_async_message` can name it. */
export declare function buildInput(prompt: string, images: Array<{
    mediaType: string;
    data: string;
}>, uuid?: string, 
/** Send it as written (`verbatimPrompts`); never for a line that is a command for the CLI. */
composed?: boolean, 
/** Text the person did not type; the line goes out `isSynthetic` (see `userTurnLine`). */
synthetic?: boolean): string;
/** Names from the CLI's init frame that dsh's command grammar accepts (lowercase, `[a-z0-9_-]`), deduped. */
export declare function commandNames(value: JsonValue | undefined): Array<string>;
/**
 * Bare tool names per MCP server, from the init frame's `mcp__<server>__<tool>` ids. Every known
 * server gets an entry, empty when it contributes nothing; an id whose server is not in the list
 * is dropped rather than guessed at.
 */
export declare function mcpToolsByServer(serverNames: ReadonlyArray<string>, toolIds: ReadonlyArray<string>): Map<string, Array<string>>;
/** Bridged Claude commands are registered as `/claude-<name>` in dsh. */
export declare const BRIDGE_PREFIX = "claude-";
/**
 * Names dsh's own client half owns, which the host registry cannot answer for. A host command of
 * one of these makes dsh's menu throw where it merges the two lists ("contribution /X collides with
 * a host command"), and the menu goes blank rather than losing one row. Read out of dsh's client
 * bundles, where a contribution is a `commandUi.register({ name })`; a host command dsh registers
 * normally needs no entry here, since its own registry throws on the duplicate and the bridge falls
 * back to the prefixed name.
 */
export declare const CLIENT_COMMANDS: Set<string>;
/**
 * Names dsh's own host plugins register (`dsh-command-goal` and the rest, read out of their
 * bundles). On dsh 0.2.2 the registry scopes a name per plugin, so the bridge's bare registration
 * of one of these does not throw: both exist, dsh's wins at dispatch, and Claude's never gets a
 * name (found on `/compact`, 2026-10-29). These take the prefixed form from the start. `compact`
 * is not here: the adapter shadows dsh's for Claude sessions with an agent-scoped command of the
 * same name (`mountCompactOverride`), so the bridge leaves it alone.
 */
export declare const HOST_COMMANDS: Set<string>;
/**
 * The dsh title a bridged command should set: the trimmed argument when this is Claude's rename
 * with one. An empty argument returns undefined so the line reaches Claude unchanged and the CLI
 * answers with its own usage message.
 */
export declare function renameTitle(cmd: string, rawInput: string): string | undefined;
export declare const NATIVE_TOOL_MAP: {
    readonly Bash: "bash";
    readonly PowerShell: "pwsh";
    readonly Read: "read";
    readonly Edit: "edit";
    readonly Write: "write";
    readonly Grep: "grep";
    readonly Glob: "glob";
    readonly WebFetch: "web_fetch";
    readonly WebSearch: "web_search";
    readonly MultiEdit: "edit";
    readonly TodoWrite: "todo_write";
    readonly Task: "task";
    readonly NotebookEdit: "notebook_edit";
    readonly BashOutput: "bash_output";
    readonly KillShell: "kill_shell";
    readonly ExitPlanMode: "exit_plan_mode";
    readonly EnterPlanMode: "enter_plan_mode";
    readonly SlashCommand: "slash_command";
};
/** dsh's name for one of Claude Code's native tools, or undefined for a name the map does not list. */
export declare const nativeToolName: (name: string) => string | undefined;
/**
 * A session title as a model wrote it, without the wrappers dsh's prompt forbids and a model still
 * sends now and then: a JSON object with a `title` (the framed input is a JSON array, and Haiku
 * answers in kind) or a code fence around the answer. dsh keeps the first non-empty line, so a
 * fenced answer would name the session "```json". Anything else comes back trimmed and unchanged,
 * and "" when nothing is left.
 */
export declare function cleanTitle(text: string): string;
/** The text dsh's title provider sends: its one framed user message, joined when there are more. */
export declare function titleInput(messages: GenerateOptions["messages"]): string;
