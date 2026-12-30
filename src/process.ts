// One long-lived `claude -p --input-format stream-json` process per dsh session, plus the control
// channel the Agent SDK uses over the same stream: `control_request` lines from the CLI (permission
// prompts, user questions) answered with `control_response` lines on stdin.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  rmSync,
} from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { delimiter, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough, Writable } from "node:stream";
import type { Readable } from "node:stream";
import { jsonLine, readLines } from "./read-lines.js";
import type {
  AskUserQuestionItem,
  ImageAttachmentRef,
  JsonValue,
  SubprocessRuntime,
} from "./dsh.js";
import type { ContextSizes, ContextSource } from "./context-sources.js";
import { gitPath } from "./git-path.js";
import { STATE_DIR } from "./state.js";
import { SOCKET_PATH_MAX, keeperSocketPath } from "./keeper-socket.js";
import { isWebUrl } from "./web-url.js";
import { isJsonValue, isRec, isResultLine, stringOf } from "./decode.js";
import type { ShellChoice } from "./shell-choice.js";
import { SLICE_NAME } from "./subagent-hints.js";
import { ScheduleHolds } from "./schedule-hold.js";

export type { JsonValue } from "./dsh.js";

/** Errors reach us as `unknown`; this is the one place they become text. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Text of a Claude tool_result: a string, or the text blocks of a content array; other block
 *  kinds render as their bracketed type. */
export function toolResultText(block: { content?: unknown }): string {
  const c = block.content;

  if (typeof c === "string") {
    return c;
  }

  if (Array.isArray(c)) {
    return c.map(toolResultBlockText).join("\n");
  }

  return "";
}

/** One block of a tool_result content array: its text, or its type in brackets. */
function toolResultBlockText(b: unknown): string {
  if (typeof b !== "object" || b === null || !("type" in b)) {
    return "[unknown]";
  }

  if (b.type === "text") {
    return "text" in b ? String(b.text) : "undefined";
  }

  return `[${typeof b.type === "string" ? b.type : "unknown"}]`;
}

/** Child env on top of the parent's: dsh subagents over MCP can outlive the CLI's default tool timeout. */
/** What every Claude child gets on top of dsh's environment: a long MCP tool timeout for relayed
 *  dsh tools; file checkpointing, which stream-json runs leave off unless asked, so that the
 *  `rewind_files` control request has something to rewind to; and an entrypoint of the plugin's
 *  own. Left alone, a print-mode CLI records `entrypoint: sdk-cli` in the transcript, and a
 *  terminal `claude --resume` hides every session recorded as sdk-cli, sdk-ts or sdk-py (checked
 *  in 2.1.268), so the dsh sessions never showed in the picker. The CLI keeps any other value as
 *  given, only `cli` is rewritten to sdk-cli in print mode, and an unknown one counts as `other` in
 *  its telemetry and as the plain CLI everywhere else. */
export const CHILD_ENV = {
  // Past the hour dsh lets `wait_agent` wait: at exactly that, a full wait ended as a failed call,
  // and took the calls made beside it along.
  MCP_TOOL_TIMEOUT: "4200000",
  CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: "1",
  CLAUDE_CODE_ENTRYPOINT: "dsh-oh-my-claude",
  // The CLI stops suggesting the next prompt once any plan window passes its 75% warning (its
  // rate-limit status `allowed_warning`), and after twenty guesses in a row nobody took, which in
  // -p mode is every guess, since nothing tells it that Use or Send was clicked. This is its own
  // override for both, read at startup; it does not lift the mute at a limit actually reached.
  // Seen on 2.1.308: a Fable session at 82% of its weekly window got no suggestion without it and
  // one with it. The initialize request still turns suggestions off when the switch is off, since
  // the CLI checks that first.
  CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true",
  // From 2.1.328 a `-p --resume` runs a tool call a hook deferred in the last session. dsh respawns
  // with --resume after a reload or a crash, not because a person chose to carry on, so the
  // deferred call would run with nobody watching. This keeps it from running on resume.
  CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME: "1",
};

/** The privacy switches a person sets in the environment dsh runs in: Claude Code's own telemetry, error-reporting and nonessential-traffic switches, its updater
 *  and bug-report switches, and the cross-tool DO_NOT_TRACK. A local child inherits them through
 *  `childEnv`; a child on another machine starts from that machine's shell, so the remote paths
 *  carry each one that is set here, as set. None is ever invented. */
export const FORWARDED_ENV = [
  "DISABLE_TELEMETRY",
  "DISABLE_ERROR_REPORTING",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  "DISABLE_AUTOUPDATER",
  "DISABLE_BUG_COMMAND",
  "DO_NOT_TRACK",
] as const;

/** The names dsh's subprocess seam leaves out of a child's environment, copied from
 *  `SENSITIVE_ENV_PATTERN` in @deepseek-ai/dsh-subprocess (0.2.2-rc.1); the package is not a
 *  dependency of this plugin. */
const SCRUBBED_NAME = /KEY|PASSWORD|SECRET|TOKEN/i;

/**
 * The credential-shaped entries of `base` that dsh's seam would drop, so `spawn: dsh` gives Claude
 * the login and tokens a keeper or a node child gets: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`,
 * cloud keys, and the `GH_TOKEN` and `MAX_THINKING_TOKENS` the CLI also reads (the 2.1.318 binary
 * names 62 variables the pattern matches). `DSH_*` names stay dropped, the seam's other rule; no
 * mode needs them in Claude. Wrong for someone who picked the seam to keep a secret away from
 * Claude: dsh's environment reaches Claude in every mode.
 */
export function credentialEnv(base: NodeJS.ProcessEnv) {
  const out: Record<string, string> = {};

  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && SCRUBBED_NAME.test(k) && !/^DSH_/i.test(k)) {
      out[k] = v;
    }
  }

  return out;
}

/** The FORWARDED_ENV pairs set in `base`, in that order. */
export function forwardedEnv(base: NodeJS.ProcessEnv = process.env): Array<[string, string]> {
  return FORWARDED_ENV.flatMap((key): Array<[string, string]> => {
    const value = base[key];

    return value === undefined || value === "" ? [] : [[key, value]];
  });
}

/** Where the CLI keeps its login when set, apart from CLAUDE_CONFIG_DIR (secureStorageDir). */
export const SECURE_STORAGE_ENV = "CLAUDE_SECURESTORAGE_CONFIG_DIR";

/** Whether an override removes `key` rather than setting it: an empty value does, except for
 *  SECURE_STORAGE_ENV, where the empty string is the CLI's name for the default login. */
export const removesName = (override: Record<string, string> | undefined, key: string): boolean =>
  override?.[key] === "" && key !== SECURE_STORAGE_ENV;

/** The environment a Claude child runs with: dsh's own, then the plugin's additions, then whatever
 *  the caller passes. CHILD_ENV beats the inherited value on purpose. An `MCP_TOOL_TIMEOUT` that
 *  happens to be in dsh's environment would otherwise cut relayed dsh tools short in one spawn mode
 *  and not the other. A caller that means to override still wins, which is the escape hatch. An
 *  override of the empty string removes the name instead (`isolate` clears CLAUDE_CODE_SIMPLE that
 *  way): the CLI reads some names for their presence, and an empty value is not an absent one. */
export function childEnv(base: NodeJS.ProcessEnv, override?: Record<string, string>) {
  const env: Record<string, string> = {};

  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined) {
      env[k] = v;
    }
  }

  if (process.platform !== "win32") {
    env.PATH = withClaudeDirs(env.PATH);
  }

  Object.assign(env, CHILD_ENV, override ?? {});

  for (const k of Object.keys(override ?? {})) {
    if (removesName(override, k)) {
      delete env[k];
    }
  }

  return env;
}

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
export function claudeDirs(
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
  list: (dir: string) => Array<string> = listDir,
): Array<string> {
  const nvm = join(home, ".nvm", "versions", "node");

  return [
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".npm-global", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".volta", "bin"),
    platform === "darwin"
      ? join(home, "Library", "pnpm")
      : platform === "win32"
        ? join(home, "AppData", "Local", "pnpm")
        : join(home, ".local", "share", "pnpm"),
    join(home, ".local", "share", "mise", "shims"),
    join(home, ".asdf", "shims"),
    fnmBin(join(home, ".local", "share", "fnm")),
    fnmBin(join(home, ".fnm")),
    ...(platform === "darwin" ? [fnmBin(join(home, "Library", "Application Support", "fnm"))] : []),
    ...list(nvm)
      .toSorted((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((v) => join(nvm, v, "bin")),
  ];
}

/** fnm's default Node's bin folder under an fnm dir: `aliases/default` links to that version. */
const fnmBin = (base: string): string => join(base, "aliases", "default", "bin");

/** The names in `dir`, or none when it is missing or unreadable. */
function listDir(dir: string): Array<string> {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** `path` with every folder from `dirs` it lacks appended, so a name found on the caller's PATH
 *  keeps winning. Appending also lets an npm-installed `claude`, a `#!/usr/bin/env node` script,
 *  find the node that sits beside it. */
export function withClaudeDirs(path: string | undefined, dirs = claudeDirs()): string {
  const have = (path ?? "").split(delimiter).filter(Boolean);

  return [...have, ...dirs.filter((d) => !have.includes(d))].join(delimiter);
}

/** The absolute path of `command` when it is a bare name found on `path` or in `dirs`, else
 *  `command` unchanged: a path is trusted as given (a `~/` one expanded with `home`), and a name
 *  found nowhere is left for spawn to
 *  fail on with the usual ENOENT. On Windows a bare name matches only `<name>.exe`: npm's global
 *  folder holds an extension-less `#!/bin/sh` shim beside `claude.cmd`, which Windows cannot run,
 *  so for `claude` that folder answers with the binary npm installed under its `node_modules`. */
export function resolveCommand(
  command: string,
  path = process.env.PATH,
  dirs = claudeDirs(),
  exists: (p: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  // `~/` is a shell's expansion and no shell spawns the CLI here, so it is expanded first.
  if (command.startsWith("~/")) {
    return join(home, command.slice(2));
  }

  if (!command || command.includes("/") || command.includes(sep)) {
    return command;
  }

  const win = platform === "win32";
  const name = win && !/\.[a-z0-9]+$/i.test(command) ? `${command}.exe` : command;

  for (const dir of [...(path ?? "").split(delimiter).filter(Boolean), ...dirs]) {
    if (exists(join(dir, name))) {
      return join(dir, name);
    }

    const npm = join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");

    if (win && command === "claude" && exists(npm)) {
      return npm;
    }
  }

  return command;
}

/** The child process seam this plugin uses: dsh's own spawner and the node one both answer it. */
export interface SubprocessHandle {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  /** `error` is why the child never started (spawn's ENOENT or EACCES text), when that is known. */
  done: Promise<{ exitCode: number | null; signal: string | null; error?: string }>;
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
export type ClaudeEvent =
  | {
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
      // subtype "status": `status:"compacting"` opens the silent summarize stretch; a later frame
      // with `status:null` carries `compact_result` ("success"|"failed") and, on failure, `compact_error`.
      status?: string | null;
      compact_result?: string;
      compact_error?: string;
      // subtype "memory_saved": the auto-memory files Claude just wrote; "memory_recall": the ones
      // it pulled into context at the start of a turn.
      written_paths?: Array<string>;
      verb?: string;
      memories?: Array<{ path?: string; scope?: string }>;
      // subtype "hook_started" / "hook_response": hook lifecycle events, only emitted when
      // the process runs with --include-hook-events (SessionStart and Setup always emit).
      hook_name?: string;
      hook_event?: string;
      output?: string;
      stdout?: string;
      stderr?: string;
      exit_code?: number;
      outcome?: string;
      // subtype "task_started" / "task_notification": subagent task lifecycle frames emitted by the CLI.
      task_id?: string;
      description?: string;
      subagent_type?: string;
      is_backgrounded?: boolean;
      summary?: string;
      /** In auto mode a subagent's report goes to the parent as a message and `summary` only says
       *  so; the report is here, with a `warning` when the CLI cut or altered it (2.1.322). */
      handback_report?: { text?: string; warning?: string };
      // subtype "task_progress": progress update for a running task, carries usage, last_tool_name, summary and workflow_progress.
      // subtype "task_notification": carries status.
      last_tool_name?: string;
      // task_progress and task_notification send `{total_tokens, tool_uses, duration_ms}` (2.1.333);
      // the token fields are the shape older frames were typed with and no task frame sends.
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
      // subtype "task_updated": the fields of a task that changed. `status` moves through pending,
      // running, completed, failed, killed and paused; the terminal ones are what a task that dies
      // without a notification reports.
      patch?: {
        status?: string;
        error?: string;
        end_time?: number;
        is_backgrounded?: boolean;
      };
      // subtype "commands_changed": the whole slash-command catalog again, after a skill or custom
      // command appeared mid-session. Same shape as init's `slash_commands`.
      commands?: JsonValue;
      // subtype "model_fallback": the CLI dropped to a weaker model. `content` is display-ready.
      content?: string;
      level?: string;
      trigger?: string;
      original_model?: string;
      fallback_model?: string;
      // subtype "model_refusal_fallback": the safety classifier flagged the message and the turn
      // fell back to a safer model. `direction` "sticky" = the session model swapped for the rest of
      // the conversation; "retry"/"revert" are one-off. `scope` "local" = a subagent, a /btw
      // side-question or a background fork fell back, and the session model is unchanged.
      direction?: "retry" | "revert" | "sticky";
      scope?: "session" | "local";
      // The refusal category ("cyber", "bio", …), an open string; null when neither the API response
      // nor the fallback block carried one. `api_refusal_explanation` is the model_refusal_no_fallback
      // sibling's human reason.
      api_refusal_category?: string | null;
      api_refusal_explanation?: string | null;
      // subtype "model_consent_fallback": the usage-credit / switch-default gate (secondary to the
      // refusal frames). `persisted_as_default` true = the switch became the saved default model.
      original_model_name?: string;
      persisted_as_default?: boolean;
      choice?: "consent" | "switch_default" | "cancelled";
      // subtype "informational": a loop banner. `prevent_continuation` marks the ones that ended
      // the turn early (a Stop hook denying continuation).
      prevent_continuation?: boolean;
      // subtype "permission_denied": the tool the CLI refused, and why, at the moment of refusal.
      tool_name?: string;
      message?: string;
      decision_reason?: unknown;
      decision_reason_type?: string;
      // subtype "background_tasks_changed": list of running background tasks.
      tasks?: unknown;
      // subtype "thinking_tokens": one frame per thinking delta, so the estimate is unthrottled.
      // `estimated_tokens` is the running total for the *current* thinking block and resets at the
      // next content_block_start; it is a spinner estimate, not the billed output_tokens.
      estimated_tokens?: number;
      estimated_tokens_delta?: number;
      // subtype "api_retry": the CLI is retrying a failed API call (a 429 while a limit holds, a
      // 5xx, a dropped connection). `error.rate_limits` is set only for a quota 429.
      attempt?: number;
      max_retries?: number;
      retry_delay_ms?: number;
      /** CLI 2.1.357 writes `error` of "api_retry" as a word, such as "overloaded", and the HTTP
       *  status stands here; null when no answer came at all. */
      error_status?: number | null;
      error?:
        | string
        | {
            message?: string;
            status?: number;
            formatted?: string;
            rate_limits?: { resets_at?: number; rate_limit_type?: string } | null;
            /** subtype "api_error": set when the failure was the connection itself, not a response. */
            connection?: string;
            is_network_down?: boolean;
          };
    }
  | {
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
    }
  | {
      type: "stream_event";
      event?: ClaudeStreamPartial;
      /** Set when the frame belongs to a nested agent, as on `assistant` and `user` frames. */
      parent_tool_use_id?: string | null;
    }
  | {
      type: "assistant";
      message?: ClaudeAssistantMessage;
      parent_tool_use_id?: string | null;
      /** The CLI's own sentence about a failed request, which the `result` frame repeats. */
      is_api_error_message?: boolean;
    }
  | {
      type: "user";
      /** Blocks for a tool result. A plain string for text the CLI wrote itself: a slash
       *  command's output (`<local-command-stdout>`), the summary that follows a compaction. */
      message?: { content?: string | Array<ClaudeContentBlock> };
      parent_tool_use_id?: string | null;
      /** What the CLI records beside a tool result. `handbackReport` holds a subagent's report
       *  when the result text is only the note that it was delivered as a message. */
      tool_use_result?: { handbackReport?: { text?: string } };
      /** Set on text the CLI wrote in the user's place, such as a Stop hook's block reason. */
      isSynthetic?: boolean;
    }
  | {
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
      origin?: { kind?: string };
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
    }
  | {
      type: "rate_limit_event";
      // status "rejected" with overageStatus "allowed" means paid extra usage covers the overflow:
      // the CLI's own banner shows no limit then (its isUsingOverage), and the turn goes on.
      rate_limit_info?: {
        status?: string;
        resetsAt?: number;
        rateLimitType?: string;
        overageStatus?: string;
        overageResetsAt?: number;
        isUsingOverage?: boolean;
      };
    }
  | {
      type: "control_request";
      request_id: string;
      request?: {
        subtype?: string;
        tool_name?: string;
        input?: Record<string, JsonValue>;
        tool_use_id?: string;
        title?: string;
        description?: string;
        // subtype "elicitation": an MCP server asks the user for structured input.
        mcp_server_name?: string;
        display_name?: string;
        message?: string;
        mode?: string;
        url?: string;
        elicitation_id?: string;
        requested_schema?: JsonValue;
      };
    }
  | { type: "control_cancel_request"; request_id: string }
  | {
      type: "control_response";
      /** The CLI nests the id in `response`; the top-level one is the older form. */
      request_id?: string;
      response?: { subtype?: string; request_id?: string; response?: unknown; error?: unknown };
    }
  | { type: "timeout" }
  /** A heartbeat the CLI (2.1.318) can send between turns; it carries nothing to draw. */
  | { type: "keep_alive" }
  /** Where a stdin line that carries a uuid stands: `queued`, `started`, `completed`, `cancelled`. */
  | { type: "command_lifecycle"; command_uuid?: string; state?: string }
  /** Queued by the adapter's idle watchdog shortly before it stops a silent process. */
  | { type: "idle_warning"; silentSeconds: number; leftSeconds: number }
  | RelayEvent;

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
  images?: Array<{ mediaType: string; data: string }>;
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
export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id: string; name?: string; input?: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id?: string; content?: unknown; is_error?: boolean };

/** One Anthropic streaming event as Claude Code forwards it. Untyped past `type`: only the three
 *  content-block events carry fields the translator reads, and unknown types are logged once. */
export interface ClaudeStreamPartial {
  type: string;
  index?: number;
  /** `message_start` only: the message these deltas belong to. */
  message?: { id?: string };
  content_block?: { type?: string; id?: string; name?: string };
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
    output_tokens_details?: { thinking_tokens?: number };
  };
}

/** Whether `handle` can stop keeping this process running. Node types a child's pipes as plain
 *  streams, though they are sockets; a stream without the pair holds nothing open. */
const canHold = (handle: object): handle is { ref(): void; unref(): void } =>
  "ref" in handle && "unref" in handle;

/** Let `handles` keep this process running, or not. */
function setHold(handles: Array<object>, on: boolean): void {
  for (const handle of handles.filter(canHold)) {
    if (on) {
      handle.ref();
    } else {
      handle.unref();
    }
  }
}

/**
 * Node's own spawn, shaped like a dsh `SubprocessHandle` so the process code has one shape to
 * talk to: `stdin`/`stdout`/`stderr` streams, `done` resolving with the exit code, `terminate()`.
 * `envOverride` is merged last so configured values win over the parent's environment.
 */
export function nodeSpawner(
  command: string,
  args: Array<string>,
  cwd: string,
  envOverride?: Record<string, string>,
): SubprocessHandle {
  const child = spawn(command, args, {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    env: childEnv(process.env, envOverride),
  });

  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    done: new Promise((resolve) => {
      // Node emits `error` on the child for ENOENT, EACCES and a failed fork, and an EventEmitter
      // `error` with no listener throws. A `claude` that is not on PATH would take the whole dsh
      // host down with it, every session, not just this one. It reads as an exit here instead.
      child.on("error", (e: Error) =>
        resolve({ exitCode: -1, signal: e.message, error: e.message }),
      );
      child.on("close", (exitCode, signal) => resolve({ exitCode, signal }));
    }),
    // SIGTERM, then SIGKILL if it is still there. A claude inside an uninterruptible tool, or one
    // whose own child holds the process group, ignores the first and would otherwise outlive the
    // session that owned it: an orphan holding the session file and the MCP connections, invisible
    // to the panel. `unref` so the escalation never keeps this process alive on its own.
    terminate: () => {
      child.kill();
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      }, 5000).unref();
    },
    holdOpen: (on) => setHold([child, child.stdin, child.stdout, child.stderr], on),
  };
}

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
export const seamSpawner =
  (subprocess: Pick<SubprocessRuntime, "spawn">, base: NodeJS.ProcessEnv = process.env): Spawner =>
  (command, args, cwd, envOverride) => {
    const child = subprocess.spawn({
      argv: [command, ...args],
      cwd,
      // An override of the empty string removes the name, as in childEnv: `isolate` clears
      // CLAUDE_CODE_SIMPLE that way, and an empty value is not an absent one to the CLI.
      env: Object.fromEntries(
        Object.entries({
          ...credentialEnv(base),
          ...seamPath(base),
          ...Object.fromEntries(forwardedEnv(base)),
          ...CHILD_ENV,
          ...envOverride,
        }).filter(([k]) => !removesName(envOverride, k)),
      ),
      graceMs: 5000,
      stdio: { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
    });

    const { stdin, stdout, stderr } = child;

    if (!stdin || !stdout || !stderr) {
      child.terminate();
      throw new Error(`dsh's subprocess seam started ${command} without its stdio pipes`);
    }

    return { stdin, stdout, stderr, done: child.done, terminate: () => child.terminate() };
  };

/** The PATH a seam child gets: dsh's own, then the installer folders, as `childEnv` gives a node
 *  child. DSH Desktop started from the macOS Dock has `/usr/bin:/bin:/usr/sbin:/sbin`, where an npm
 *  or Volta `claude` cannot find its `node` and Claude's Bash loses `~/.local/bin`. Nothing on
 *  Windows, or with no PATH in `base` to extend: the seam's own PATH stands then. Wrong for a
 *  remote seam provider: this box's folders go to the other machine, where they are most likely
 *  absent and harmless. */
function seamPath(base: NodeJS.ProcessEnv) {
  if (process.platform === "win32" || base.PATH === undefined) {
    return {};
  }

  return { PATH: withClaudeDirs(base.PATH) };
}

/** POSIX single-quote a string for a remote shell: wrap in `'...'`, escaping any embedded quote. */
export function shq(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

/** `shq` for a command path, except that a leading `~/` stays bare so the shell still expands it
 *  to the home folder: `command: ~/.local/bin/claude` on a box worked unquoted and must keep
 *  working, while a space elsewhere in the path stays one word. */
export function shqCommand(command: string): string {
  return command.startsWith("~/") ? `~/${shq(command.slice(2))}` : shq(command);
}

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
export function sshArgs(host: string, script: string) {
  if (!isSshHost(host)) {
    throw new Error(`not an ssh host: ${JSON.stringify(host.slice(0, 80))}`);
  }

  return [...SSH_OPTS, "--", host, script];
}

/** A destination ssh can be given safely: `host`, `user@host` or `user@host:port`-free forms,
 *  and never anything ssh would read as an option or that carries whitespace or a control. */
export function isSshHost(host: string): boolean {
  return host.length > 0 && host.length <= 253 && !host.startsWith("-") && !/[\s\0]/.test(host);
}

/** `%C` is a SHA-1 in hex, and ssh appends `.` plus 16 random characters while it builds the master. */
const CONTROL_NAME = "cm-".length + 40 + ".XXXXXXXXXXXXXXXX".length;

/**
 * Where the multiplex sockets live, or nothing when no directory can hold one.
 *
 * The state dir is one byte too long for a `%C` socket (`~/.local/state/dsh-oh-my-claude/ssh/`
 * plus the name is 108), so every connection through it failed with "too long for Unix domain
 * socket" and the panel showed that instead of the box. The runtime dir is short, is on tmpfs and
 * is cleared at logout, which is where a socket belongs; the state dir stays as the fallback for a
 * session without one, and is skipped when it does not fit.
 */
export function controlSocketDir(
  runtime: string | undefined,
  state: string,
  make: (dir: string) => void,
): string | undefined {
  const candidates =
    runtime === undefined ? [join(state, "ssh")] : [join(runtime, "omc-ssh"), join(state, "ssh")];

  for (const dir of candidates) {
    if (dir.length + 1 + CONTROL_NAME > SOCKET_PATH_MAX) {
      continue;
    }

    try {
      make(dir);

      return dir;
    } catch {
      // Unwritable: try the next one, and share nothing rather than fail every ssh.
    }
  }

  return undefined;
}

const SSH_CONTROL_DIR = controlSocketDir(process.env.XDG_RUNTIME_DIR, STATE_DIR, (dir) =>
  mkdirSync(dir, { recursive: true, mode: 0o700 }),
);

/**
 * The options every ssh in this plugin carries.
 *
 * BatchMode: key auth only, so a missing key or unknown host fails fast instead of hanging on a
 * prompt. ConnectTimeout bounds the handshake.
 *
 * ControlMaster shares one connection between all of them. Opening the panel on a box costs about
 * 33 remote reads. The CLAUDE.md walk alone is 25 of them, one probe per ancestor directory.
 * Without multiplexing each pays a full TCP connect, key exchange and auth: seconds of dead panel
 * on a LAN, more over a WAN. With it the first read pays that once and the rest reuse the socket,
 * which ControlPersist keeps for a minute after the last one closes.
 *
 * ServerAlive turns a dead network into an error. The session pipe is a long-lived ssh, and a
 * suspend, a Wi-Fi switch or a NAT timeout leaves it blocked on a socket TCP will not give up on
 * for hours; the session sits thinking with nothing to report because the child never exits.
 */
const SSH_OPTS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=10",
  // Errors only: at the default level a multiplexed connection ends with "Shared connection to
  // <host> closed." on stderr, which every probe reads as the box's failure text.
  "-o",
  "LogLevel=ERROR",
  ...(SSH_CONTROL_DIR === undefined
    ? []
    : [
        "-o",
        "ControlMaster=auto",
        "-o",
        `ControlPath=${join(SSH_CONTROL_DIR, "cm-%C")}`,
        "-o",
        "ControlPersist=60",
      ]),
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ServerAliveCountMax=4",
];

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
export function farEnvPairs(far: FarEnv = {}): Array<[string, string]> {
  return windowEnvPairs(far.window);
}

/** Largest window that is not a 1M one: Claude Code's standard context size. */
const STANDARD_WINDOW = 200_000;

/**
 * A stated context window as the environment pairs the CLI reads, none when no window is stated.
 * The size goes under both names the CLI listens to. A window of 200,000 or less also gets
 * CLAUDE_CODE_DISABLE_1M_CONTEXT: from 2.1.323 the CLI takes a model id it does not know for a
 * 1M model, and a 200K model behind a proxy then never compacts in time and fails its turns.
 */
export function windowEnvPairs(window: number | undefined): Array<[string, string]> {
  if (window === undefined) {
    return [];
  }

  const pairs: Array<[string, string]> = [
    ["CLAUDE_CODE_MAX_CONTEXT_TOKENS", String(window)],
    ["CLAUDE_CODE_AUTO_COMPACT_WINDOW", String(window)],
  ];

  if (window <= STANDARD_WINDOW) {
    pairs.push(["CLAUDE_CODE_DISABLE_1M_CONTEXT", "1"]);
  }

  return pairs;
}

/** POSIX shell that takes the box token from the first stdin line. `read` on a pipe takes bytes one
 *  at a time up to the newline, so whatever follows (the stream-json wire) is left for the CLI. */
export const FAR_TOKEN_READ =
  "IFS= read -r CLAUDE_CODE_OAUTH_TOKEN && export CLAUDE_CODE_OAUTH_TOKEN";

/**
 * The stdin line that carries the box token to the far shell, or "" when there is none. A fresh
 * per-box token from `claude setup-token` is delivered as CLAUDE_CODE_OAUTH_TOKEN, not a stored
 * login, so it must reach the far claude at spawn; on stdin it never shows in `ps` on either box.
 * The writer sends it before anything else. Throws on a token with a line break, which would cut it
 * short and hand the rest to the CLI as input.
 */
export function farTokenLine(far: FarEnv = {}): string {
  if (!far.token) {
    return "";
  }

  if (/[\r\n]/.test(far.token)) {
    throw new Error("the box token has a line break in it");
  }

  return `${far.token}\n`;
}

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
export function sshInvocation(
  host: string,
  command: string,
  args: Array<string>,
  cwd: string,
  far?: FarEnv,
  base: NodeJS.ProcessEnv = process.env,
) {
  const envPairs = [...forwardedEnv(base), ...Object.entries(CHILD_ENV), ...farEnvPairs(far)];
  const env = envPairs.map(([key, val]) => `${key}=${shq(val)}`).join(" ");
  const stdinFirst = farTokenLine(far);
  const cli = [command, ...args].map(shq).join(" ");
  const remote = stdinFirst ? `sh -c ${shq(`${FAR_TOKEN_READ} && exec "$@"`)} sh ${cli}` : cli;
  const script = `cd ${shq(cwd)} 2>/dev/null || cd "$HOME"; exec env ${env} ${remote}`;

  return { command: "ssh", args: sshArgs(host, script), stdinFirst };
}

/**
 * Spawner that runs Claude Code on a remote host over SSH: this box's harness drives the far `claude`,
 * nothing runs there but the CLI itself. The stream-json wire flows through the ssh pipe unchanged, so
 * the translator, approvals and control requests are untouched. The remote uses its own `~/.claude`
 * login; the dsh MCP bridge points at this box's port and does not reach it, so `dshTools` is best off.
 */
export const sshSpawner =
  (host: string, resolveCwd: (cwd: string) => string = (c) => c, far?: FarEnv): Spawner =>
  (command, args, cwd) => {
    const inv = sshInvocation(host, command, args, resolveCwd(cwd), far);
    const child = nodeSpawner(inv.command, inv.args, ".");

    // Before the caller has the handle, so no stream-json can go ahead of the token.
    if (inv.stdinFirst) {
      child.stdin.write(inv.stdinFirst);
    }

    return child;
  };

/** stdin line for one user turn. `session_id` empty and `parent_tool_use_id` null match what the SDK
 *  writes. `uuid` names the line for a later `cancel_async_message`; the CLI keeps it as the message's id.
 *  `composed` marks it as the SDK's `verbatimPrompts` does (`client_composed`): the CLI then sends the
 *  text as written, with no `@path` expansion, no slash-command dispatch and none of the context it
 *  attaches at a turn's start (nested CLAUDE.md files, skill and tool listings, reminders).
 *  `synthetic` marks text the person did not type (a child's report, a job line, a notice) as
 *  `isSynthetic`: since 2.1.333 the CLI otherwise hands an unmarked mid-turn line to Claude as "The
 *  user sent a new message", and a marked one as "[MESSAGE FROM NON-USER SOURCE - NOT USER INPUT]"
 *  (probed 2026-12-01). */
export function userTurnLine(
  content: unknown,
  uuid?: string,
  composed = false,
  synthetic = false,
): string {
  // Built in order, not spread: the key order is the byte order of the line, and the line without a
  // uuid must stay what it was before the steer card.
  const line: { type: "user"; uuid?: string } & Record<string, unknown> = { type: "user" };

  if (uuid) {
    line.uuid = uuid;
  }

  line.session_id = "";
  line.message = { role: "user", content };
  line.parent_tool_use_id = null;

  if (composed) {
    line.client_composed = true;
  }

  if (synthetic) {
    line.isSynthetic = true;
  }

  return `${JSON.stringify(line)}\n`;
}

/** stdin line answering one of the CLI's control requests with a result. */
export function controlResponseLine(requestId: string, response: unknown): string {
  return `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } })}\n`;
}

/** stdin line asking the CLI to stop the current turn; it answers with a result and stays alive. */
export function interruptLine(requestId: string): string {
  return `${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "interrupt" } })}\n`;
}

/**
 * The stdout boundary: an object with a string `type` is taken as a CLI event. Only `type` is
 * checked here; every consumer branches on it and checks the fields it reads, with a logged
 * fallback for a type it does not know.
 */
export const isClaudeEvent = (v: unknown): v is ClaudeEvent =>
  isRec(v) && typeof v.type === "string";

/** A control response payload as JSON, or undefined when it is not representable. The round trip
 *  drops what JSON cannot hold (undefined members, functions) and applies `toJSON`; a cycle or a
 *  bare function makes it throw, which answers undefined. */
export function toJsonValue(v: unknown): JsonValue | undefined {
  if (v === undefined) {
    return undefined;
  }

  try {
    const text = JSON.stringify(v);
    const copy: unknown = JSON.parse(text);

    return isJsonValue(copy) ? copy : undefined;
  } catch {
    return undefined;
  }
}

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
export function trackPrompt(
  proc: Pick<
    ClaudeProcess,
    "promptId" | "promptKeys" | "promptQueued" | "promptStarted" | "onPromptDropped"
  >,
  id: string | undefined,
  keys: ReadonlySet<string> = new Set(),
): void {
  proc.promptId = id;
  proc.promptKeys = keys;
  proc.promptQueued = false;
  proc.promptStarted = false;
  proc.onPromptDropped = undefined;
}

/** `ClaudeProcess.taken` for any process: one started by the build before a hot reload has no such
 *  method and gets a short pause, many times what the CLI needs to take a line in. */
export const untilTaken = (
  proc: Partial<Pick<ClaudeProcess, "taken">>,
  uuid: string,
  ms: number,
): Promise<void> =>
  proc.taken?.(uuid, ms) ??
  new Promise((resolve) => {
    setTimeout(resolve, 150);
  });

/** Whether a `cancel_async_message` reply says the CLI gave the message back. False for anything
 *  else, including a reply shape a newer CLI changed, so a doubt reads as "already sent". */
export function decodeCancelled(v: JsonValue | undefined): boolean {
  return isRecord(v) && v.cancelled === true;
}

/** A `rewind_conversation` answer, keeping only the fields the panel shows. */
export function decodeRewindResult(v: JsonValue | undefined): RewindResult {
  const r = typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
  const out: RewindResult = { canRewind: r.canRewind === true };

  if (typeof r.error === "string") {
    out.error = r.error;
  }

  if (Array.isArray(r.filesChanged)) {
    out.filesChanged = r.filesChanged.filter((f): f is string => typeof f === "string");
  }

  if (typeof r.insertions === "number") {
    out.insertions = r.insertions;
  }

  if (typeof r.deletions === "number") {
    out.deletions = r.deletions;
  }

  return out;
}

/**
 * A running total read as one turn's own share: the rise since the previous result, or the whole
 * figure when the total started over. `total_cost_usd` and `duration_api_ms` climb for the life of
 * a CLI process, and a new process, a resume or a mid-session `/clear` starts them
 * again from zero, which arrives here as a figure below the last one. Each result carries the
 * running total so far, so read the latest result rather than summing across results.
 */
export const turnDelta = (total: number, soFar: number): number =>
  total >= soFar ? total - soFar : Math.max(0, total);

/** The effort level a `get_settings` answer says is in force (`applied.effort`), or undefined when
 *  the answer has none: a model without effort levels, or a reply of another shape. */
export const appliedEffort = (response: JsonValue | undefined): string | undefined => {
  const applied = isRecord(response) ? response.applied : undefined;
  const effort = isRecord(applied) ? applied.effort : undefined;

  return str(effort);
};

/** The true and false members of a decoded JSON object, by key; any other member, or a value that
 *  is not an object, yields none. */
export const flagsOf = (value: JsonValue | undefined): Array<[string, boolean]> =>
  isRecord(value)
    ? Object.entries(value).flatMap(([key, v]): Array<[string, boolean]> =>
        v === true || v === false ? [[key, v]] : [],
      )
    : [];

/** Where ultracode stands in a `get_settings` answer: whether it is in force, and whether the
 *  model in use offers it at all. Undefined for a reply of another shape. */
export const appliedUltracode = (
  response: JsonValue | undefined,
): { on: boolean; available: boolean } | undefined => {
  const applied = isRecord(response) ? response.applied : undefined;

  if (!isRecord(applied)) {
    return undefined;
  }

  return { on: applied.ultracode === true, available: applied.ultracodeAvailable === true };
};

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
export const costStateOf = (transcript: string): RunningTotals | undefined => {
  for (let end = transcript.length; end > 0;) {
    const at = transcript.lastIndexOf('"type":"cost-state"', end - 1);

    if (at < 0) {
      return undefined;
    }

    const start = transcript.lastIndexOf("\n", at) + 1;
    const stop = transcript.indexOf("\n", at);

    try {
      const row: unknown = JSON.parse(transcript.slice(start, stop < 0 ? undefined : stop));

      if (isRec(row)) {
        const { totalCostUSD: cost, totalAPIDuration: api } = row;

        if (typeof cost === "number" && typeof api === "number" && cost >= 0 && api >= 0) {
          return { costUsd: cost, apiMs: api };
        }
      }
    } catch {
      // A torn line: the row before it is the last one the CLI could have read back.
    }

    end = start;
  }

  return undefined;
};

/** Every `cost-state` row of a transcript that parses, in file order: the totals each process
 *  that exited left behind. Empty for a transcript with none. */
export const costStatesOf = (transcript: string): Array<RunningTotals> => {
  const out: Array<RunningTotals> = [];

  for (let at = transcript.indexOf('"type":"cost-state"'); at >= 0;) {
    const start = transcript.lastIndexOf("\n", at) + 1;
    const stop = transcript.indexOf("\n", at);
    const row = costStateOf(transcript.slice(start, stop < 0 ? undefined : stop));

    if (row) {
      out.push(row);
    }

    at = stop < 0 ? -1 : transcript.indexOf('"type":"cost-state"', stop);
  }

  return out;
};

/** What a breakdown row is. The CLI's own words for the field: "'used' content occupies the window;
 *  'free' is the remaining window; 'buffer' is the compaction reserve; 'deferred' rows are
 *  out-of-window tool schemas. Classify on this, never on the English name." Absent from a CLI
 *  older than 2.1, where the name and `isDeferred` are all there is. */
export type ContextRowKind = "used" | "free" | "buffer" | "deferred";

const ROW_KINDS: Array<ContextRowKind> = ["used", "free", "buffer", "deferred"];

/** The slice of a `get_context_usage` answer this plugin reports: the CLI's own token count per category. */
export interface ContextUsage {
  categories: Array<{ name: string; tokens: number; deferred: boolean; kind?: ContextRowKind }>;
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
export function decodeContextUsage(v: JsonValue | undefined): ContextUsage {
  const r = typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
  const categories: ContextUsage["categories"] = [];

  if (Array.isArray(r.categories)) {
    for (const c of r.categories) {
      if (typeof c !== "object" || c === null || Array.isArray(c)) {
        continue;
      }

      if (typeof c.name !== "string" || typeof c.tokens !== "number") {
        continue;
      }

      const row: ContextUsage["categories"][number] = {
        name: c.name,
        tokens: c.tokens,
        deferred: c.isDeferred === true,
      };

      const kind = ROW_KINDS.find((k) => k === c.kind);

      if (kind) {
        row.kind = kind;
      }

      categories.push(row);
    }
  }

  const out: ContextUsage = {
    categories,
    totalTokens: typeof r.totalTokens === "number" ? r.totalTokens : 0,
    maxTokens: typeof r.maxTokens === "number" ? r.maxTokens : 0,
    percentage: typeof r.percentage === "number" ? r.percentage : 0,
  };

  if (typeof r.model === "string") {
    out.model = r.model;
  }

  if (typeof r.autocompactSource === "string") {
    out.autocompact = r.autocompactSource;
  }

  return out;
}

/** The text of a `get_task_output` answer: its `output` string when the CLI sent one, else the
 *  whole answer as JSON so an unexpected shape is still readable, and "" for nothing. */
export function decodeTaskOutput(v: JsonValue | undefined): string {
  if (v === undefined || v === null) {
    return "";
  }

  const r = typeof v === "object" && !Array.isArray(v) ? v : {};

  if (typeof r.output === "string") {
    return r.output;
  }

  return JSON.stringify(v);
}

/** The `title` of a `generate_session_title` answer, trimmed; undefined when absent or empty. */
export function decodeTitle(v: JsonValue | undefined): string | undefined {
  const r = typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
  const title = typeof r.title === "string" ? r.title.trim() : "";

  return title.length > 0 ? title : undefined;
}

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
    hunks: Array<{ oldStart: number; newStart: number; lines: Array<string> }>;
  }>;
}

/** True only for a non-null, non-array object, so a decoded CLI answer can be read by key without a
 *  guard on every field. */
const isRecord = (v: JsonValue | undefined): v is Record<string, JsonValue> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Return the number as-is, or 0 when the CLI omitted or mis-typed the field, so a missing count
 *  reads as zero rather than NaN. */
const num = (x: JsonValue | undefined) => (typeof x === "number" ? x : 0);

/** Return the string as-is, or undefined when the CLI omitted or mis-typed the field. */
const str = (x: JsonValue | undefined) => (typeof x === "string" ? x : undefined);

/** A `get_workspace_diff` answer as totals, per-file counts and hunks, skipping malformed entries.
 *  Paths lose git's quoting here, so every reader has the name the file has on disk. */
export function decodeWorkspaceDiff(v: JsonValue | undefined): WorkspaceDiff {
  const outer = isRecord(v) ? v : {};
  const d = isRecord(outer.diff) ? outer.diff : outer;
  const stats = isRecord(d.stats) ? d.stats : {};
  const hunksByPath = new Map<string, WorkspaceDiff["files"][number]["hunks"]>();

  if (Array.isArray(d.hunks)) {
    for (const entry of d.hunks) {
      if (!isRecord(entry) || typeof entry.path !== "string" || !Array.isArray(entry.hunks)) {
        continue;
      }

      const list: WorkspaceDiff["files"][number]["hunks"] = [];

      for (const h of entry.hunks) {
        if (!isRecord(h)) {
          continue;
        }

        const lines = Array.isArray(h.lines)
          ? h.lines.filter((l): l is string => typeof l === "string")
          : [];

        list.push({ oldStart: num(h.oldStart), newStart: num(h.newStart), lines });
      }

      hunksByPath.set(gitPath(entry.path), list);
    }
  }

  const files: WorkspaceDiff["files"] = [];

  if (Array.isArray(d.perFileStats)) {
    for (const f of d.perFileStats) {
      if (!isRecord(f) || typeof f.path !== "string") {
        continue;
      }

      const path = gitPath(f.path);

      files.push({
        path,
        added: num(f.added),
        removed: num(f.removed),
        binary: f.isBinary === true,
        untracked: f.isUntracked === true,
        hunks: hunksByPath.get(path) ?? [],
      });
    }
  }

  return {
    filesCount: num(stats.filesCount),
    linesAdded: num(stats.linesAdded),
    linesRemoved: num(stats.linesRemoved),
    files,
  };
}

/** The slice of a `list_permission_rules` answer this plugin reports. `text` is the CLI's own
 *  display line, which is why nothing here re-words a rule. */
export interface PermissionRules {
  rules: Array<{ behavior: string; source: string; rule: string; text: string }>;
  directories: Array<{ path: string; source: string }>;
  managedOnly: boolean;
}

/** A `list_permission_rules` answer as rules, workspace directories and a managed-only flag,
 *  skipping malformed entries. */
export function decodePermissionRules(v: JsonValue | undefined): PermissionRules {
  const outer = isRecord(v) ? v : {};
  const state = isRecord(outer.state) ? outer.state : {};
  const rules: PermissionRules["rules"] = [];

  if (Array.isArray(state.rules)) {
    for (const r of state.rules) {
      if (!isRecord(r)) {
        continue;
      }

      const behavior = typeof r.behavior === "string" ? r.behavior : "";
      const source = typeof r.source === "string" ? r.source : "";
      const rule = typeof r.rule === "string" ? r.rule : "";
      const desc = isRecord(r.description) ? r.description : {};
      const prefix = typeof desc.prefix === "string" ? desc.prefix : undefined;
      const emphasis = typeof desc.emphasis === "string" ? desc.emphasis : undefined;
      const text = prefix !== undefined && emphasis !== undefined ? `${prefix} ${emphasis}` : rule;
      rules.push({ behavior, source, rule, text });
    }
  }

  const directories: PermissionRules["directories"] = [];

  if (Array.isArray(state.workspaceDirectories)) {
    for (const d of state.workspaceDirectories) {
      if (!isRecord(d) || typeof d.path !== "string") {
        continue;
      }

      const source = typeof d.source === "string" ? d.source : "";
      directories.push({ path: d.path, source });
    }
  }

  return {
    rules,
    directories,
    managedOnly: state.managedOnly === true,
  };
}

/** The slice of a `get_hooks_listing` answer this plugin reports, one row per configured hook. */
export interface HooksListing {
  hooks: Array<{ event: string; matcher: string; source: string; text: string }>;
}

/** A `get_hooks_listing` answer as per-hook rows, skipping malformed entries. */
export function decodeHooksListing(v: JsonValue | undefined): HooksListing {
  const outer = isRecord(v) ? v : {};
  const hooks: HooksListing["hooks"] = [];

  if (Array.isArray(outer.hooks)) {
    for (const h of outer.hooks) {
      if (!isRecord(h) || typeof h.event !== "string") {
        continue;
      }

      const event = h.event;
      const matcher = typeof h.matcher === "string" ? h.matcher : "";

      const source =
        typeof h.sourceLabel === "string"
          ? h.sourceLabel
          : typeof h.source === "string"
            ? h.source
            : "";

      const text =
        typeof h.displayText === "string" && h.displayText.length > 0
          ? h.displayText
          : typeof h.commandText === "string"
            ? h.commandText
            : "";

      hooks.push({ event, matcher, source, text });
    }
  }

  return { hooks };
}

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
export function decodeMcpStatus(v: JsonValue | undefined): Array<McpServerStatus> {
  const r = isRecord(v) ? v : {};
  const out: Array<McpServerStatus> = [];

  if (Array.isArray(r.mcpServers)) {
    for (const m of r.mcpServers) {
      if (!isRecord(m) || typeof m.name !== "string") {
        continue;
      }

      const entry: McpServerStatus = {
        name: m.name,
        status: typeof m.status === "string" ? m.status : "unknown",
      };

      const info = isRecord(m.serverInfo) ? m.serverInfo : {};

      if (typeof info.version === "string") {
        entry.version = info.version;
      }

      // SAFETY: defensive typeof checks match I/O boundary style; keep error or message if present
      if (typeof m.error === "string") {
        entry.error = m.error;
      } else if (typeof m.message === "string") {
        entry.error = m.message;
      }

      out.push(entry);
    }
  }

  return out;
}

/** The sign-in page from an `mcp_authenticate` reply: the URL, undefined when the reply carries
 *  none, or null when it carries one that is not an http(s) page. The server picks that link, so a
 *  hostile one (`javascript:`, `data:`) is refused here rather than handed to the browser. Probed
 *  against 2.1.278 on 2026-09-20. */
export function mcpAuthUrl(v: JsonValue | undefined): string | null | undefined {
  const r = isRecord(v) ? v : {};

  if (typeof r.authUrl !== "string" || r.authUrl === "") {
    return undefined;
  }

  return isWebUrl(r.authUrl) ? r.authUrl : null;
}

/** True when the CLI answered success with nothing for the person to do: the server's token is
 *  still good, so there is no page to open. Distinguishing this from a failure matters, because the
 *  panel would otherwise tell someone their login failed when they are already signed in. */
export function mcpAuthNeedsNothing(v: JsonValue | undefined): boolean {
  const r = isRecord(v) ? v : {};

  return r.requiresUserAction === false;
}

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
export function decodeCliModels(v: JsonValue | undefined): Array<CliModel> {
  const r = isRecord(v) ? v : {};
  const out: Array<CliModel> = [];

  if (Array.isArray(r.models)) {
    for (const m of r.models) {
      if (!isRecord(m) || typeof m.value !== "string") {
        continue;
      }

      const row: CliModel = {
        value: m.value,
        resolvedModel: typeof m.resolvedModel === "string" ? m.resolvedModel : m.value,
        displayName: typeof m.displayName === "string" ? m.displayName : m.value,
        // The CLI answers `supportedEffortLevels`; the on-disk seed (`cli-models.json`) holds this
        // row shape back, keyed `efforts`. Read both, or a restart seeds every row with no efforts
        // and dsh refuses the effort a session still carries (2026-09-18).
        efforts: (Array.isArray(m.supportedEffortLevels)
          ? m.supportedEffortLevels
          : Array.isArray(m.efforts)
            ? m.efforts
            : []
        ).filter((e): e is string => typeof e === "string"),
      };

      if (typeof m.description === "string") {
        row.description = m.description;
      }

      out.push(row);
    }
  }

  return out;
}

/** The request fields of an `elicitation` control request this plugin reads. */
export interface ElicitationRequest {
  mcp_server_name?: string;
  display_name?: string;
  message?: string;
  mode?: string;
  url?: string;
  requested_schema?: JsonValue;
}

/** One answer a field offers: the value its server expects and the words shown for it. */
type SchemaChoice = { value: JsonValue; label: string };

type SchemaProp = {
  key: string;
  type: string;
  /** What a list field holds, when its schema says so. */
  itemType?: string;
  /** Empty when the field takes free text. */
  choices: Array<SchemaChoice>;
  title?: string;
  description?: string;
};

/** The words for a choice its schema gives no title. */
const choiceText = (v: JsonValue): string => (typeof v === "string" ? v : JSON.stringify(v));

/** The one type a schema allows beside null, or undefined when it names none or several. */
const typeOf = (def: Record<string, JsonValue>): string | undefined => {
  const named = (Array.isArray(def.type) ? def.type : [def.type]).filter(
    (t) => typeof t === "string" && t !== "null",
  );

  return named.length === 1 ? str(named[0]) : undefined;
};

/** A field's schema with "or null" taken out, in either form a server writes it: a `type` list, or
 *  an `anyOf` / `oneOf` entry of its own beside the real schema. Any other schema comes back as it
 *  is; an unanswered field is left out of the reply. A null among the listed choices is not touched. */
function withoutNull(def: Record<string, JsonValue>): Record<string, JsonValue> {
  const type = typeOf(def);

  if (type !== undefined) {
    return { ...def, type };
  }

  const either = Array.isArray(def.anyOf) ? def.anyOf : def.oneOf;
  const real = (Array.isArray(either) ? either : []).filter((o) => isRecord(o) && typeOf(o));
  const [only] = real;

  return real.length === 1 && isRecord(only) ? { ...only, ...def, type: typeOf(only) ?? "" } : def;
}

/** The choices a field's schema lists, in either form MCP has for them: `enum`, with `enumNames` for
 *  the words, or `oneOf` / `anyOf` entries with a `const` and a `title`. A list field (`array`)
 *  keeps them under `items`. */
function schemaChoices(def: Record<string, JsonValue>): Array<SchemaChoice> {
  const from = def.type === "array" && isRecord(def.items) ? def.items : def;

  if (Array.isArray(from.enum)) {
    const names = Array.isArray(from.enumNames) ? from.enumNames : [];

    return from.enum.map((value, i) => ({ value, label: str(names[i]) ?? choiceText(value) }));
  }

  const listed = Array.isArray(from.oneOf) ? from.oneOf : from.anyOf;

  return (Array.isArray(listed) ? listed : []).flatMap((o) =>
    isRecord(o) && o.const !== undefined
      ? [{ value: o.const, label: str(o.title) ?? choiceText(o.const) }]
      : [],
  );
}

/** Pull a schema's top-level properties out of an MCP elicitation request, or undefined when it has
 *  none it can read or more than 20. An empty list is a form that asks only for a yes. */
function schemaProps(schema: JsonValue | undefined): Array<SchemaProp> | undefined {
  const s = isRecord(schema) ? schema : {};
  const props = isRecord(s.properties) ? s.properties : undefined;

  if (!props) {
    return undefined;
  }

  const out: Array<SchemaProp> = [];

  for (const [key, given] of Object.entries(props)) {
    if (!isRecord(given)) {
      return undefined;
    }

    const def = withoutNull(given);
    const type = typeof def.type === "string" ? def.type : "string";
    const prop: SchemaProp = { key, type, choices: schemaChoices(def) };
    const itemType = isRecord(def.items) ? typeOf(def.items) : undefined;

    if (itemType !== undefined) {
      prop.itemType = itemType;
    }

    if (typeof def.title === "string") {
      prop.title = def.title;
    }

    if (typeof def.description === "string") {
      prop.description = def.description;
    }

    out.push(prop);
  }

  return out.length <= 20 ? out : undefined;
}

/**
 * An MCP elicitation as dsh questions: one per top-level schema property. Enum and boolean
 * properties become choices, strings and numbers a custom answer, and a form with no properties one
 * yes or no. Undefined when the schema has no properties to read, or the mode is not a form.
 */
export function elicitationQuestions(
  request: ElicitationRequest,
  requestId: string,
): Array<AskUserQuestionItem> | undefined {
  if (request.mode === "url") {
    return undefined;
  }

  const props = schemaProps(request.requested_schema);

  if (!props) {
    return undefined;
  }

  const header = request.display_name ?? request.mcp_server_name ?? "MCP server";
  const yesNo = [{ label: "Yes" }, { label: "No" }];

  if (props.length === 0) {
    const question = request.message ?? header;

    return [{ id: `${requestId}:`, header, question, options: yesNo, multiSelect: false }];
  }

  return props.map((p, index) => {
    const item: AskUserQuestionItem = {
      id: `${requestId}:${p.key}`,
      header,
      question: p.title ?? p.description ?? p.key,
      options: p.type === "boolean" ? yesNo : p.choices.map(({ label }) => ({ label })),
      multiSelect: p.type === "array",
    };

    if (index === 0 && request.message) {
      item.detail = request.message;
    }

    return item;
  });
}

/** What a yes or no button, or a typed word, means; undefined for words that say neither. */
const yesOrNo = (text: string): boolean | undefined =>
  /^(yes|y|true|1|是)$/i.test(text) ? true : /^(no|n|false|0|否)$/i.test(text) ? false : undefined;

/** Whether a schema type is answered with a number. */
const isNumeric = (type: string | undefined): boolean => type === "number" || type === "integer";

/** dsh's answers → the elicitation result the CLI relays: accept with content, or cancel. Each
 *  value goes back as its schema types it; one that cannot is left out, for the server to refuse. */
export function elicitationResult(
  request: ElicitationRequest,
  response: { answers?: Array<{ id: string; custom?: string; selected?: Array<string> }> },
  requestId: string,
): Record<string, JsonValue> {
  const props = schemaProps(request.requested_schema);
  const byId = new Map((response?.answers ?? []).map((a) => [a.id, a]));
  const content: Record<string, JsonValue> = {};

  /** The answer given to one field: the typed one, else the first picked, else empty. */
  const given = (key: string): string => {
    const a = byId.get(`${requestId}:${key}`);

    return ((typeof a?.custom === "string" && a.custom) || a?.selected?.[0] || "").trim();
  };

  if (props?.length === 0) {
    const said = yesOrNo(given(""));

    return said === undefined
      ? { action: "cancel" }
      : said
        ? { action: "accept", content }
        : { action: "decline" };
  }

  for (const p of props ?? []) {
    const raw = given(p.key);

    /** The value behind a picked label, which may be null; a typed word stands for itself. */
    const valueOf = (word: string) => {
      const choice = p.choices.find((c) => c.label === word);

      return choice ? choice.value : word;
    };

    if (raw === "") {
      continue;
    }

    if (p.type === "array") {
      const a = byId.get(`${requestId}:${p.key}`);
      const typed = (a?.custom ?? "").split(/[,，\n]/).map((w) => w.trim());
      const words = new Set([...(a?.selected ?? []), ...typed]);
      const values = [...words].flatMap((w) => (w ? [valueOf(w)] : []));

      const fit = isNumeric(p.itemType)
        ? values.flatMap((v) => (v === null ? [v] : Number.isFinite(Number(v)) ? [Number(v)] : []))
        : values;

      if (fit.length > 0) {
        content[p.key] = fit;
      }
    } else if (p.type === "boolean") {
      const said = yesOrNo(raw);

      if (said !== undefined) {
        content[p.key] = said;
      }
    } else if (isNumeric(p.type)) {
      const value = valueOf(raw);
      const n = Number(value);

      if (value === null) {
        content[p.key] = value;
      } else if (Number.isFinite(n)) {
        content[p.key] = n;
      }
    } else {
      content[p.key] = valueOf(raw);
    }
  }

  return Object.keys(content).length > 0 ? { action: "accept", content } : { action: "cancel" };
}

/** True for the CLI's notice that a background task ended; a text that mentions the name is not. */
export function isTaskNotice(line: string): boolean {
  if (!line.includes("task_notification")) {
    return false;
  }

  try {
    const parsed: unknown = JSON.parse(line);

    return isRec(parsed) && parsed.type === "system" && parsed.subtype === "task_notification";
  } catch {
    return false;
  }
}

/** True for the CLI's `background_tasks_changed` frame, the snapshot of its live background tasks;
 *  a tool's text that merely mentions the name is another frame type and is false. */
export function isBackgroundTasksFrame(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);

    return (
      isRec(parsed) && parsed.type === "system" && parsed.subtype === "background_tasks_changed"
    );
  } catch {
    return false;
  }
}

/**
 * A `result` line that arrived while no turn was reading, and that is worth a wake: a completed
 * reply. An error result is not: on a rate limit the CLI retries on its own and emits one error
 * result per attempt, and waking on each opened a rejected turn every 73 s until the limit reset
 * (2026-09-06 22:51 to 23:00, eight turns).
 */
export function isIdleReply(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line);

    return (
      isRec(parsed) &&
      parsed.type === "result" &&
      parsed.is_error !== true &&
      parsed.subtype !== "error_during_execution"
    );
  } catch {
    return false; // not JSON: nextEvent() files it under `stray`
  }
}

/** stdin line for any control request this plugin sends; the CLI answers with a `control_response`. */
export function controlRequestLine(requestId: string, request: Record<string, JsonValue>): string {
  return `${JSON.stringify({ type: "control_request", request_id: requestId, request })}\n`;
}

/** stdin line answering one of the CLI's control requests with a failure. */
export function controlErrorLine(requestId: string, error: unknown): string {
  return `${JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: requestId, error } })}\n`;
}

/** Lets a tool call run, with the input dsh approved, which may differ from the one asked for. */
export const allowResult = (toolUseId: string, input: unknown) => ({
  behavior: "allow" as const,
  updatedInput: input,
  toolUseID: toolUseId,
  decisionClassification: "user_temporary" as const,
});

/** Refuses a tool call and tells Claude why; the CLI reads this as the user rejecting it. */
export const denyResult = (toolUseId: string, message: string) => ({
  behavior: "deny" as const,
  message,
  toolUseID: toolUseId,
  decisionClassification: "user_reject" as const,
});

/** Claude's AskUserQuestion input → dsh question items. Undefined when the shape is not what the tool documents. */
export function parseQuestions(
  input: Record<string, unknown>,
  toolUseId: string,
): Array<AskUserQuestionItem> | undefined {
  const list = input?.questions;

  if (!Array.isArray(list) || list.length === 0 || list.length > 20) {
    return undefined;
  }

  const out: Array<AskUserQuestionItem> = [];
  const items: ReadonlyArray<unknown> = list;

  for (const [index, item] of items.entries()) {
    if (!isRec(item) || typeof item.question !== "string" || !item.question) {
      return undefined;
    }

    const options: AskUserQuestionItem["options"] = [];
    // dsh's option has a label and a description only; a preview (a mockup, a snippet) rides
    // under the question as `detail`, one fenced block per option, four backticks so a preview
    // that holds a fence of its own survives.
    const previews: Array<string> = [];

    const offered: ReadonlyArray<unknown> = Array.isArray(item.options) ? item.options : [];

    for (const o of offered) {
      if (!isRec(o) || typeof o.label !== "string" || !o.label) {
        return undefined;
      }

      const optObj: AskUserQuestionItem["options"][number] = {
        label: o.label,
      };

      if (typeof o.description === "string" && o.description) {
        optObj.description = o.description;
      }

      options.push(optObj);

      if (typeof o.preview === "string" && o.preview.trim() !== "") {
        previews.push(`**${o.label}**\n\n\`\`\`\`\n${o.preview.trim()}\n\`\`\`\``);
      }
    }

    const outItem: AskUserQuestionItem = {
      id: `${toolUseId}:${index}`,
      question: item.question,
      options,
      multiSelect: item.multiSelect === true,
    };

    if (typeof item.header === "string" && item.header) {
      outItem.header = item.header;
    }

    if (previews.length > 0) {
      outItem.detail = previews.join("\n\n");
    }

    out.push(outItem);
  }

  return out;
}

/** dsh answers → the `answers` map Claude expects back in updatedInput, keyed by question text. */
export function answersFor(
  questions: Array<{ id: string; question: string; multiSelect?: boolean }>,
  response: { answers?: Array<{ id: string; custom?: string; selected?: Array<string> }> },
) {
  const byId = new Map((response?.answers ?? []).map((a) => [a.id, a]));
  const answers: Record<string, string> = {};

  for (const q of questions) {
    const a = byId.get(q.id);
    const custom = typeof a?.custom === "string" && a.custom ? a.custom : undefined;

    if (!a) {
      answers[q.question] = "";
    } else if (!q.multiSelect && custom) {
      answers[q.question] = custom;
    } else {
      answers[q.question] = [...(a.selected ?? []), ...(custom ? [custom] : [])].join(", ");
    }
  }

  return answers;
}

/** One-line human reason for the approval dialog. */
export function permissionReason(
  toolName: string,
  input: Record<string, unknown>,
  request: Record<string, unknown>,
): string {
  const named = request?.title ?? request?.description;
  const head = typeof named === "string" ? named : "";
  let detail = "";

  // Any tool that runs a command line (`Bash`, and `PowerShell` on Windows) shows the command.
  if (typeof input?.command === "string") {
    detail = input.command;
  } else if (typeof input?.file_path === "string") {
    detail = input.file_path;
  } else if (typeof input?.url === "string") {
    detail = input.url;
  } else if (input && typeof input === "object") {
    detail = JSON.stringify(input);
  }

  const text = [head, detail].filter(Boolean).join(": ");

  return text.length > 400 ? `${text.slice(0, 400)}…` : text || toolName;
}

/** Returned by `next(timeoutMs)` when nothing arrived in time; the waiter is withdrawn, no line is lost. */
export const TIMEOUT = Symbol("timeout");

/** What the line queue holds: a raw stdout line, or an event put there already parsed (the MCP
 *  bridge's relays, and the partial frames tests inject). */
type QueuedLine = string | ClaudeEvent | Record<string, unknown>;

/** Async line queue over a child's stdout: `next()` resolves with the next line, or null once the child is gone. */
export class LineQueue {
  lines: Array<QueuedLine>;
  waiters: Array<(line: QueuedLine | typeof TIMEOUT | null) => void>;
  closed: boolean;

  /** Start with no queued lines, no waiters and no close flag; every field stays empty until the
   *  first push. */
  constructor() {
    this.lines = [];
    this.waiters = [];
    this.closed = false;
  }
  /** Hand a line to the earliest waiter if one is waiting, else buffer it, so a line never arrives
   *  before its reader. */
  push(line: QueuedLine) {
    const w = this.waiters.shift();

    if (w) {
      w(line);
    } else {
      this.lines.push(line);
    }
  }
  /** Mark the queue closed and resolve every pending waiter with null, so a stopped child's
   *  readers see the end. */
  close() {
    this.closed = true;

    for (const w of this.waiters.splice(0)) {
      w(null);
    }
  }
  /** Resolve with the next queued line, a timeout after `timeoutMs` with nothing, or null once the
   *  queue is closed. */
  next(timeoutMs?: number): Promise<QueuedLine | typeof TIMEOUT | null> {
    if (this.lines.length > 0) {
      return Promise.resolve(this.lines.shift() ?? null);
    }

    if (this.closed) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const waiter = (line: QueuedLine | typeof TIMEOUT | null) => {
        clearTimeout(timer);
        resolve(line);
      };

      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              const i = this.waiters.indexOf(waiter);

              if (i >= 0) {
                this.waiters.splice(i, 1);
              }

              resolve(TIMEOUT);
            }, timeoutMs);

      this.waiters.push(waiter);
    });
  }
}

/** Everything one turn needs, as `prepare()` returns it; the process keeps the last one. */
export interface TurnPrep {
  cwd: string;
  args: Array<string>;
  session?: { id: string; resuming: boolean };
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
  copies?: { claudeMd: boolean; skills: boolean | ReadonlyArray<string> };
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
export const isStoredProcessSpec = (v: unknown): v is ClaudeProcessSpec => isRec(v);

/** What the caller wants to know when a Claude process ends, live or after a restart. */
export interface ClaudeProcessOnExit {
  (proc: ClaudeProcess): void;
}

/** The stream-json frame types that only come out of a turn Claude is running; a queued one is a
 *  reply nobody has seen yet. `control_request` is the CLI asking something a turn has to answer
 *  (a permission, a dsh tool call). `tool_progress` comes every 30 s while a tool runs (probed on
 *  2.1.318 with a 100 s Bash), so an adopted session mid-tool gets its reattached notice within
 *  30 s, as before the allow list; the output itself is drawn when the turn's result wakes it. */
const TURN_FRAMES = new Set([
  "assistant",
  "user",
  "result",
  "stream_event",
  "control_request",
  "tool_progress",
]);

/** The same frames found by text, for the line handler's cheap "Claude is working" check; a match
 *  inside a tool's own text only delays the idle reaper. */
const TURN_FRAME_TEXT =
  /"type":"(?:assistant|user|result|stream_event|control_request|tool_progress)"/;

/** Where a keeper lives: its socket, spec, info and the Claude process it owns. */
export interface KeeperPaths {
  dir: string;
  sock: string;
  spec: string;
  info: string;
}

/** The keeper's socket, spec and info files, all one level under the keeper's directory. */
const keeperPaths = (dir: string): KeeperPaths => ({
  dir,
  sock: join(dir, "keeper.sock"),
  spec: join(dir, "spec.json"),
  info: join(dir, "keeper.json"),
});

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
export function readKeeperInfo(dir: string): KeeperInfo | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(keeperPaths(dir).info, "utf8"));

    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }

    // SAFETY: keeper.json is written by keeper.ts from a typed object; each field is re-checked below
    const p = parsed as Partial<KeeperInfo>;

    if (typeof p.pid !== "number" || typeof p.sessionId !== "string") {
      return undefined;
    }

    return {
      pid: p.pid,
      claudePid: typeof p.claudePid === "number" ? p.claudePid : -1,
      sessionId: p.sessionId,
      startedAt: typeof p.startedAt === "number" ? p.startedAt : 0,
      exit: p.exit ?? null,
      endedBy:
        p.endedBy === "client" ||
        p.endedBy === "child" ||
        p.endedBy === "keeper-crash" ||
        p.endedBy === "orphan"
          ? p.endedBy
          : null,
      prompted: p.prompted === true,
      unheard: isRec(parsed) && parsed.heard === false,
    };
  } catch {
    return undefined;
  }
}

/** True when a pid is alive (signal 0). Only a positive pid is one process: `kill(0, …)` is the
 *  caller's own process group and `kill(-1, …)` is every process this user owns, so a record that
 *  lost its pid (a keeper whose spawn failed writes none, read back as -1) must answer "not
 *  alive" here, or the orphan kill that follows sends SIGTERM to the user's whole login session
 *  (2026-09-17: a dsh-web restart logged the owner out of the desktop). */
export const pidAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

/** The file in a keeper's directory naming the dsh process attached to it last. */
const HOLDER_FILE = "holder.json";

/** This process's command line as /proc shows it, or "" where there is no /proc. */
function cmdlineOf(pid: number | "self"): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8");
  } catch {
    return "";
  }
}

/** Record this process as the one attached to the keeper in `dir`. Best effort: a keeper whose
 *  record is missing is adopted the way every keeper was before the record existed. Written to a
 *  temporary file and renamed into place, so a second dsh booting at the same moment reads the
 *  old record or the new one, never a half-written file it would take for no holder at all. */
function recordHolder(dir: string): void {
  const tmp = join(dir, `${HOLDER_FILE}.${process.pid}.tmp`);

  try {
    writeFileSync(tmp, JSON.stringify({ pid: process.pid, cmdline: cmdlineOf("self") }), {
      mode: 0o600,
    });
    renameSync(tmp, join(dir, HOLDER_FILE));
  } catch {
    // the directory went with its keeper; a temporary file left behind would outlive the record
    try {
      unlinkSync(tmp);
    } catch {
      // never written, or gone with the directory
    }
  }
}

/**
 * The pid of another live process attached to the keeper in `dir`, or undefined when the last one
 * to attach was this process, has exited, or left no record. A keeper takes whichever client
 * connects last, so a second dsh booting the same profile (`dsh web --help` boots the whole web
 * profile to print the app's help) attached to every live keeper, and the server's running turns
 * died with "claude exited -1 while dsh ran its tool call" (2026-11-14 01:34). The recorded command
 * line guards a pid the system handed to something else after that dsh exited; where /proc is
 * missing, a live pid is enough.
 */
export function keeperHolder(dir: string): number | undefined {
  let pid: number;
  let cmdline = "";

  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, HOLDER_FILE), "utf8"));

    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }

    // SAFETY: holder.json is written by recordHolder from a typed object; each field is re-checked
    const p = parsed as { pid?: unknown; cmdline?: unknown };

    if (typeof p.pid !== "number") {
      return undefined;
    }

    pid = p.pid;

    if (typeof p.cmdline === "string") {
      cmdline = p.cmdline;
    }
  } catch {
    return undefined;
  }

  if (pid === process.pid || !pidAlive(pid)) {
    return undefined;
  }

  const now = cmdlineOf(pid);

  if (cmdline && now && now !== cmdline) {
    return undefined;
  }

  return pid;
}

/** The last line of a keeper's `keeper.log` other than its closing `exit code=` record, as
 *  `: <line>` for an error message, or "" when it wrote none. That line says why a keeper never
 *  listened (a socket path too long, a bind refused), which the turn's error otherwise leaves to a
 *  hunt through the state dir. */
function keeperLogTail(dir: string): string {
  try {
    const last = readFileSync(join(dir, "keeper.log"), "utf8")
      .trimEnd()
      .split("\n")
      // drop the ISO timestamp the keeper puts on every line
      .map((l) => l.replace(/^\S+ /, ""))
      .filter((l) => l && !l.startsWith("exit code="))
      .pop();

    return last ? `: ${last}` : "";
  } catch {
    return "";
  }
}

/**
 * Attach to a keeper's socket and present it as a SubprocessHandle: stdin lines become `in`
 * messages, `out`/`err` lines feed the readable sides, `exit` settles `done`, terminate sends
 * `kill`. Rejects when the socket does not answer within `timeoutMs`, or sooner once `gone` says
 * the keeper ended. Records this process as the keeper's holder (see `keeperHolder`).
 */
export function attachKeeper(
  dir: string,
  timeoutMs = 5000,
  gone: () => boolean = () => false,
): Promise<SubprocessHandle> {
  const paths = keeperPaths(dir);
  const sockPath = readKeeperSpec(dir)?.sock ?? paths.sock;

  return new Promise((resolve, reject) => {
    const started = Date.now();

    const tryConnect = () => {
      const sock = connect(sockPath);
      sock.once("error", () => {
        if (gone() || Date.now() - started > timeoutMs) {
          reject(new Error(`keeper at ${dir} did not answer${keeperLogTail(dir)}`));
        } else {
          setTimeout(tryConnect, 150);
        }
      });
      sock.once("connect", () => {
        sock.removeAllListeners("error");
        sock.on("error", () => {});
        recordHolder(dir);
        const stdout = new PassThrough();
        const stderr = new PassThrough();

        let resolveDone:
          | ((v: { exitCode: number | null; signal: string | null }) => void)
          | undefined;

        const done = new Promise<{ exitCode: number | null; signal: string | null }>((r) => {
          resolveDone = r;
        });

        let settled = false;
        // The keeper's number for each stdout line, by its index on this handle, until acked.
        const numbers = new Map<number, number>();
        let lineIndex = 0;

        const settle = (code: number | null, signal: string | null) => {
          if (settled) {
            return;
          }

          settled = true;
          stdout.end();
          stderr.end();
          resolveDone?.({ exitCode: code, signal });
        };

        readLines(sock, (raw) => {
          // The peer is this plugin's keeper.ts; each field is checked before use.
          let msg: Record<string, unknown>;

          try {
            const parsed: unknown = JSON.parse(raw);

            if (!isRec(parsed)) {
              return;
            }

            msg = parsed;
          } catch {
            return;
          }

          if (msg.t === "out" && typeof msg.line === "string") {
            // A keeper from before acks sends no number; its lines are not kept, so nothing is acked.
            if (typeof msg.n === "number") {
              numbers.set(lineIndex, msg.n);
            }

            lineIndex++;
            stdout.write(`${msg.line}\n`);
          } else if (msg.t === "err" && typeof msg.line === "string") {
            stderr.write(`${msg.line}\n`);
          } else if (msg.t === "exit") {
            settle(
              typeof msg.code === "number" ? msg.code : null,
              typeof msg.signal === "string" ? msg.signal : null,
            );
          }
        });
        // A closed socket with no `exit` first means the keeper is gone (crashed, or another dsh
        // took the connection); either way this handle's process is over for us.
        sock.on("close", () => settle(-1, "socket-closed"));

        const stdin = new Writable({
          write(chunk, _enc, cb) {
            const text = String(chunk);

            for (const line of text.split("\n")) {
              if (line !== "") {
                sock.write(jsonLine({ t: "in", line: `${line}\n` }));
              }
            }

            cb();
          },
        });

        sock.write(`${JSON.stringify({ t: "hello", acks: true })}\n`);
        resolve({
          stdin,
          stdout,
          stderr,
          done,
          terminate: () => {
            sock.write(`${JSON.stringify({ t: "kill" })}\n`);
          },
          ack: (index) => {
            const n = numbers.get(index);

            if (n === undefined) {
              return;
            }

            numbers.delete(index);

            if (!sock.destroyed) {
              sock.write(`${JSON.stringify({ t: "ack", n })}\n`);
            }
          },
          holdOpen: (on) => setHold([sock], on),
        });
      });
    };

    tryConnect();
  });
}

/**
 * A SubprocessHandle that is usable at once while the real one is still being attached: stdin
 * writes queue until then, stdout/stderr are piped through, done and terminate follow the real one.
 * With `cancel`, a terminate that comes before the real one calls it and ends this handle at once;
 * a real one that turns up all the same is ended, and what was queued for it is not written.
 */
export function lazyHandle(
  pending: Promise<SubprocessHandle>,
  cancel?: () => void,
): SubprocessHandle {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const queued: Array<string> = [];
  let real: SubprocessHandle | undefined;
  let killed = false;
  let held = true;
  let starting = cancel !== undefined;
  let callOff: (() => void) | undefined;

  const calledOff = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    callOff = () => {
      starting = false;
      stdout.end();
      stderr.end();
      resolve({ exitCode: -1, signal: null });
    };
  });

  const settled = pending.then(
    (h) => {
      real = h;
      starting = false;

      if (!held) {
        h.holdOpen?.(false);
      }

      if (killed) {
        h.terminate();
      }

      if (killed && cancel) {
        return h.done;
      }

      h.stdout.pipe(stdout);
      h.stderr.pipe(stderr);

      if (!killed) {
        for (const line of queued) {
          h.stdin.write(line);
        }
      }

      queued.length = 0;

      return h.done;
    },
    (cause: unknown) => {
      starting = false;

      if (!stderr.writableEnded) {
        stderr.write(`keeper: ${errorText(cause)}\n`);
        stdout.end();
        stderr.end();
      }

      return { exitCode: -1, signal: null };
    },
  );

  const stdin = new Writable({
    write(chunk, _enc, cb) {
      if (real) {
        real.stdin.write(String(chunk));
      } else {
        queued.push(String(chunk));
      }

      cb();
    },
  });

  return {
    stdin,
    stdout,
    stderr,
    done: Promise.race([settled, calledOff]),
    terminate: () => {
      const first = !killed;
      killed = true;

      if (real) {
        real.terminate();
      } else if (cancel && first) {
        cancel();
        callOff?.();
      }
    },
    starting: () => starting,
    // stdout is the real handle's piped through, so its line indexes are the real one's.
    ack: (index) => real?.ack?.(index),
    holdOpen: (on) => {
      held = on;
      real?.holdOpen?.(on);
    },
  };
}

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

/**
 * spec.json is written by spawnKeeper from a KeeperSpec, so a file that has the fields a respawn
 * cannot do without (command, args, session id) is taken as one; the rest are not re-checked.
 */
const isKeeperSpec = (v: unknown): v is KeeperSpec =>
  isRec(v) &&
  typeof v.command === "string" &&
  Array.isArray(v.args) &&
  typeof v.sessionId === "string";

/** The spawn arguments a keeper was started with, for adopting or respawning it after a restart. */
export function readKeeperSpec(dir: string): KeeperSpec | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(keeperPaths(dir).spec, "utf8"));

    return isKeeperSpec(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The `systemd-run` arguments that start `argv` as scope `unit`, placed in `slice` when that is a
 *  valid slice name. Any other slice value (empty, a typo) adds no flag rather than failing the
 *  launch: systemd-run would refuse the whole scope and the keeper would fall back to detached. */
export function scopeArgv(argv: Array<string>, unit: string, slice?: string): Array<string> {
  const inSlice = slice && SLICE_NAME.test(slice) ? [`--slice=${slice}`] : [];

  return ["--user", "--scope", "--quiet", "--collect", `--unit=${unit}`, ...inSlice, ...argv];
}

/** Launch the keeper in its own systemd user scope when possible (a service restart's cgroup kill
 *  then misses it), else as a detached process with its own group. `slice` places the scope in that
 *  user slice (Settings → Lighter subagents); the detached fallback (macOS, Windows, no user bus) has no
 *  slices and ignores it. `onGone` is called when the keeper has ended or could not be started. */
export function launchKeeper(
  argv: Array<string>,
  unit: string,
  slice?: string,
  onGone: () => void = () => {},
): void {
  /** Launch the keeper fully detached with stdio discarded, so it survives the parent that started
   *  it. */
  const detached = () => {
    const c = spawn(argv[0] ?? process.execPath, argv.slice(1), {
      detached: true,
      stdio: "ignore",
    });

    c.on("error", onGone);
    c.on("exit", onGone);
    c.unref();
  };

  try {
    const c = spawn("systemd-run", scopeArgv(argv, unit, slice), {
      detached: true,
      stdio: "ignore",
    });

    c.on("error", detached);
    // With --scope, systemd-run runs the keeper itself and lives as long as it does. One that exits
    // with an error straight away never started it: it is installed but cannot reach the user bus
    // (a container, WSL, an SSH login with no user manager, a launcher that clears the environment)
    // and printed "Failed to connect to bus". The spawn succeeded, so `error` never fires; without
    // this every turn died as "keeper did not answer" (found 2026-09-21 running dsh under Electron
    // with a cleared environment). Decided on exit, not by a probe up front, so nothing blocks.
    c.on("exit", (code) => {
      if (scopeFailed(code, existsSync(join(argv.at(-1) ?? "", "keeper.log")))) {
        detached();
      } else {
        onGone();
      }
    });
    c.unref();
  } catch {
    detached();
  }
}

/** Whether a `systemd-run --scope` that exited with `code` failed to start the keeper rather than
 *  outliving it. `ran` is whether the keeper wrote its log, the first thing it does; time does not
 *  tell, since a refusal can take seconds on a busy box. */
export function scopeFailed(code: number | null, ran: boolean): boolean {
  return code !== 0 && code !== null && !ran;
}

/**
 * Runtime flags every keeper starts with. `--lite-mode` makes V8 trade speed for memory: a keeper
 * only relays lines, and one runs per Claude process, so a swarm of sessions pays for each. Measured
 * 2026-12-01 on Node 24 (private memory, RssAnon + swap): 14 MB at start and 28 MB after relaying
 * 25 MB of output without it, 13 MB and 17 MB with it, for about 50% more CPU on that relay (under
 * a second). A plain V8 flag, so it means the same on Linux, macOS and Windows; Bun ignores it.
 * `--max-semi-space-size=1`, `--jitless`, `--single-threaded` and `--v8-pool-size=0` saved less
 * or nothing, and a heap cap would risk the keeper's buffer while no dsh is attached.
 */
export const KEEPER_RUNTIME_FLAGS: ReadonlyArray<string> = ["--lite-mode"];

/** How long a new keeper may take to answer. Normally about a second; 37 s was measured on
 *  2026-12-23 on a box at load 130, where the former 8 s failed the turn. One that ends before it
 *  answers fails at once (`launch`'s `onGone`), so only a slow start waits this long. */
export const KEEPER_START_MS = 120_000;

/** Make sure a keeper nobody waits for any more holds no Claude: one that has not read its spec yet
 *  finds none and exits, and one that has started its Claude loses it, which ends the keeper too. */
function dropKeeper(dir: string): void {
  rmSync(keeperPaths(dir).spec, { force: true });

  // -1 when the record has none, and `kill(-1)` is every process of this user: pidAlive refuses it.
  const claudePid = readKeeperInfo(dir)?.claudePid ?? -1;

  if (pidAlive(claudePid)) {
    try {
      process.kill(claudePid, "SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

/**
 * Start a keeper for one Claude process and attach to it. `launch` runs the keeper command line
 * (plain detached spawn, or a systemd user scope so a service restart's cgroup kill misses it) and
 * calls its second argument if the keeper ends. A keeper given up on, because it is too slow or
 * `signal` calls it off, is dropped (`dropKeeper`).
 */
export async function spawnKeeper(
  dir: string,
  spec: KeeperSpec,
  launch: (argv: Array<string>, onGone: () => void) => void,
  startMs = KEEPER_START_MS,
  signal?: AbortSignal,
): Promise<SubprocessHandle> {
  const paths = { ...keeperPaths(dir), sock: keeperSocketPath(dir) };
  // Owner-only: the spec holds the child's whole environment, a login token and the bridge key
  // among it, and the socket beside it takes stdin lines from whoever can open it.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(paths.spec, JSON.stringify({ ...spec, sock: paths.sock }), { mode: 0o600 });

  // A respawn reuses the session's directory while the previous keeper still listens for up to
  // 3 s after its Claude died. Left in place, that socket is what attachKeeper connects to first,
  // binding the new handle to the dying process (2026-09-06 21:27: "claude exited 143" on a model
  // switch, and the fresh Claude orphaned). Unlink it so only the new keeper can answer.
  try {
    unlinkSync(paths.sock);
  } catch {
    // no stale socket
  }

  // fileURLToPath, not `.pathname`: the pathname keeps %20 for a space and a leading slash before a
  // Windows drive letter, so the keeper script is not found under either.
  const keeperJs = fileURLToPath(new URL("./keeper.js", import.meta.url));
  let gone = false;

  // Before it answers, so a second dsh booting this profile sees that somebody waits for it.
  recordHolder(dir);
  launch([process.execPath, ...KEEPER_RUNTIME_FLAGS, keeperJs, dir], () => {
    gone = true;
  });

  try {
    return await attachKeeper(dir, startMs, () => gone || signal?.aborted === true);
  } catch (error) {
    dropKeeper(dir);
    throw error;
  }
}

/** How a child is started: locally, or on a box over ssh. The adapter holds one per provider. */
export type Spawner = (
  command: string,
  args: Array<string>,
  cwd: string,
  envOverride?: Record<string, string>,
) => SubprocessHandle;

/** What the steer card shows of a message's file or image: enough to name it, never its bytes. */
export type SteerAttachment = { kind: "file" | "image"; name?: string; bytes: number };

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
} & (
  | {
      /** The stdin line's uuid, which `cancel_async_message` names. */
      uuid: string;
      relayed?: false;
      boundary?: false;
    }
  | {
      uuid?: undefined;
      /** Waiting in dsh's inbox while the CLI is inside a dsh tool. */
      relayed: true;
      boundary?: false;
    }
  | {
      uuid?: undefined;
      relayed?: false;
      /** Waiting in dsh's inbox for the next tool result, since its file or image cannot go over
       *  stdin. Named apart from `ClaudeProcess.parked`, the step's own state. */
      boundary: true;
    }
);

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
export function statusMode(line: string): string | undefined {
  if (!line.includes('"permissionMode"')) {
    return undefined;
  }

  if (!line.includes('"status"') && !line.includes('"init"')) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }

  // SAFETY: a non-null object; each field is compared to a literal or type-checked before use
  const r = parsed as { type?: unknown; subtype?: unknown; permissionMode?: unknown };

  if (r.type !== "system" || (r.subtype !== "status" && r.subtype !== "init")) {
    return undefined;
  }

  return typeof r.permissionMode === "string" ? r.permissionMode : undefined;
}

/**
 * A running Claude Code process bound to one dsh session. `spec` is what the process was spawned
 * with (cwd, model, effort, permission mode, session flags); a turn whose spec differs replaces it.
 */
export class ClaudeProcess {
  spec: ClaudeProcessSpec;
  /** The permission mode the CLI is running in right now: `spec.mode` at spawn, then whatever the
   *  last accepted `set_permission_mode` or the CLI's own status frame set. `spec.mode` stays the launch mode on purpose, since
   *  the CLI takes a live switch to bypassPermissions only from a process launched in it. */
  liveMode: string;
  args: Array<string>;
  cwd: string;
  busy: boolean;
  /** How many turns of this dsh have taken the process, a running one included. */
  turnsRead = 0;
  /** A turn has taken this process and has not marked it `busy` yet: the spawn's own waits (the
   *  initialize reply, up to 15 s) come first. The spawn cap skips it meanwhile. Without this a
   *  second session starting in that gap evicted the newborn as the longest-idle process, and its
   *  turn ended as "claude exited 143: no output" (2026-11-10, eleven subagents started at once
   *  against a cap of four). */
  claimed = false;
  /** When acquire() last claimed this process, in ms; how old a claim is, apart from `lastUsed`,
   *  which every caller and every output line refresh. */
  claimedAt = 0;
  /** Session cron jobs and `/loop` wakes this CLI holds in memory; the idle reaper spares the
   *  process while one is pending, since ending it loses them. */
  readonly schedules = new ScheduleHolds();
  /** When this Claude started, in ms: construction time, or the keeper's own start for a process
   *  adopted after a dsh restart, so the load view's age is the process's, not this object's. */
  startedAt = Date.now();
  lastUsed: number;
  stderr: string;
  stray: string;
  sent: Set<string>;
  relays: Map<string, RelayEvent>;
  /** The relayed calls that were open when the child ended: it never read what dsh answered. */
  unheardCalls: ReadonlySet<string> = new Set();
  exitCode: number | undefined;
  queue: LineQueue;
  /** The stdout index of each line in `queue`, in order, for `used` once nextEvent takes it. */
  queuedIndexes: Array<number> = [];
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
  idleWake: "pending" | "sent" | "failed" | undefined = undefined;
  /** That turn's `result` came while its early wake was still pending: if the wake then opens no
   *  turn, it wakes again for the result instead, so the reply is never left for the next prompt. */
  idleResultOwed = false;
  /** Counts early wakes, so the answer of one that settles after its turn ended (and the next
   *  turn's wake began) touches nothing of the next turn's. */
  idleWakeSeq = 0;
  /** An interrupt was written and the CLI has not answered it yet. dsh ends the turn's generator
   *  on a user Stop before that answer lands, so the answer reaches an idle process; a stopped
   *  turn answers with an error, which the wake filter drops, but a stopped `/compact` answers
   *  with a plain result that read as a finished background task and woke the session
   *  (2026-10-29). The next `result` line clears this and wakes nobody. The CLI's interrupt answer
   *  carries no id to match on, so if a result of Claude's own (a turn a background task woke)
   *  lands in the few ms before it, that one is the one swallowed and the interrupt's answer wakes
   *  in its place: a wake is never lost, only credited to the other result. */
  interruptOwed: boolean = false;
  /** Set just before a person's Stop kills this process (the interrupt was refused or ignored), so
   *  its exit does not raise the stopped-tasks card: the person asked for the stop. */
  stoppedByPerson: boolean = false;
  /** How many lines the queue held when the interrupt went out. Everything queued after it and
   *  up to the answer is the interrupted turn's tail (probed on 2.1.312: a status frame, a fresh
   *  init frame and an `assistant` frame saying "Compaction canceled."), which the next turn would
   *  otherwise read as its own and draw. */
  interruptMark?: number;
  /** The interrupt's answer, when it landed with a turn still attached (`dropStoppedTail`). */
  interruptAnswer?: string;
  /** A `/compact` dsh asked for (`compactOnCli`) is running. It holds `busy` like a turn, but no
   *  turn is reading: a line written to stdin now would start a turn of its own after it. */
  compacting: boolean = false;
  dshIds?: Set<string>;
  dshCalls?: Map<string, DshCall>;
  relayed?: Set<string>;
  steerPending: boolean = false;
  /** Typed steers Claude has not read yet, by dsh message id: written to stdin during a native
   *  tool, or left in dsh's inbox during a dsh tool (`relayed`) or, carrying a file or image, until
   *  the next tool result (`boundary`). Cleared at the park that absorbs
   *  them, at the relay result that carries them, at the turn's end and on interrupt; the steer
   *  card lists these. */
  steers: Map<string, WaitingSteer> = new Map();
  /** How many mid-turn messages (typed or not, and file steers waiting to park) the CLI still has to
   *  take. Holding a steer for an edit lowers it; at zero nothing is left to park on. */
  forwarded = 0;
  parked: "steer" | undefined = undefined;
  /** The CLI's `dsh` MCP session belongs to a dsh that is gone (adopted after a restart) and no
   *  reconnect has landed yet: the one after adoption is still retrying, or gave up because dsh had
   *  no live agent for the session. The next turn, which implies one, reconnects before its prompt
   *  goes out. */
  bridgeStale: boolean = false;
  /** Reattached with the last dsh's turn cut short: that turn's messages are in dsh's log without a
   *  reply, so dsh sends them again. Cleared by the next turn, which marks them as sent. */
  cutTurn: boolean = false;
  /** Claude is in a turn: it has written output of one and no `result` yet, or was reattached in the
   *  middle of one. Says so for a turn it runs by itself too, which `busy` does not. */
  turnOpen: boolean = false;
  /** With `cutTurn`: that turn's prompt is known to be Claude's, or on its way to the box again, so
   *  no output is needed as proof. A hold's record says so, and a keeper's. */
  cutPromptHanded: boolean = false;
  /** With `cutTurn`: this Claude never got a prompt, since the last dsh went down while it started.
   *  It has nothing to show, so the turn is continued as one whose Claude is gone. */
  unheard: boolean = false;
  /** The messages (`steerKey`) of a turn that a person stopped after they were written. dsh sends
   *  them again when the turn drew no reply, but the CLI keeps a stopped prompt, in its memory and
   *  in its transcript (probed on 2.1.356). Cleared by the next turn. */
  stoppedPrompt: ReadonlySet<string> | undefined = undefined;
  /** Set by the idle watchdog when it kills the process. */
  idleKilled: boolean = false;
  /** The silence it was allowed before that kill: longer while a tool call is out. */
  idleKilledAfterMs?: number;
  /** MCP servers this process has been told to ask about, by name. The CLI holds the override in
   *  its own tool-permission context and offers no read-back, so the only record is the one kept
   *  where the override was sent from. It hangs off the process for the same reason the override
   *  does: both end when the process does, so nothing has to remember to clear it. */
  mcpAsking: Set<string> = new Set();
  staleResults: number = 0;
  /** The uuid of the prompt this turn wrote (`TurnPrep.promptId`); undefined on a turn that wrote
   *  none. Kept across the steps of a turn, whose result can come several steps later. */
  promptId: string | undefined;
  /** The messages (`steerKey`) that prompt was written from. */
  promptKeys: ReadonlySet<string> = new Set();
  /**
   * That prompt waits in the CLI behind a turn the CLI runs by itself: resumed with a background
   * command left over, it answers that notice first. A `result` marked with an `origin` then ends
   * only the CLI's own turn. The mark alone does not tell: a prompt written while such a turn runs a
   * tool is taken into it, and its one result, marked the same, is the prompt's answer too (probed
   * 2026-12-23 on 2.1.250, 2.1.299 and 2.1.357; 2.1.200 sends no such frames, and nothing is skipped).
   */
  promptQueued: boolean = false;
  /** The CLI has begun to answer that prompt. Noted as the frame arrives, read by a turn or not. */
  promptStarted: boolean = false;
  /** Called once when the CLI gives that prompt up before beginning it: it is in neither Claude's
   *  memory nor its transcript. Set by a Stop, forgotten with the next prompt. */
  onPromptDropped: (() => void) | undefined = undefined;
  /** Who waits for the CLI to say it has a mid-turn line, by the line's uuid (`taken`). */
  private takenWaits: Map<string, () => void> = new Map();
  /** When this turn's prompt was written, for time-to-first-token; 0 once a result has read it. */
  promptSentAt: number = 0;
  /** `total_cost_usd` and `duration_api_ms` as of the last result frame. Both are running totals
   *  for the life of the process, not this turn's figures, so each turn's own is the difference
   *  from here. They hang off the process because a Translator lives for one turn and the CLI's
   *  totals restart with the process. */
  costSoFar: number = 0;
  apiMsSoFar: number = 0;
  /** This handle was attached to a CLI process that was already running and nothing recorded
   *  where its totals stood, so its first result cannot be split into a turn's own share. */
  totalsUnknown: boolean = false;
  /** The model whose context window was last asked for, as `spec.model ?? ""`. A session started on
   *  the mount's default model names no model at all, so "asked" cannot be read off the bank alone. */
  windowAskedFor?: string;
  prep?: TurnPrep;
  /** A terminal wrote turns into this session's transcript since this process last spoke, so its
   *  context is behind the file; the next prompt replaces it and resumes from the transcript. */
  staleContext: boolean = false;
  /** Sees every `control_response` line as it arrives, even between turns; true means consumed. */
  controlListener?: (event: ClaudeEvent) => boolean;
  /** The API-key line was drawn for this process. The init frame that carries `apiKeySource`
   *  comes with every user message in -p mode, and each turn has a fresh translator, so the
   *  once-per-process memory lives here. */
  apiKeyNoted = false;
  /** The CLI's guess at the next prompt, from a `prompt_suggestion` frame, kept until the next
   *  prompt is written so the composer card can offer it between turns. Absent most of the time:
   *  the CLI withholds one below two assistant messages, in plan mode, behind a pending
   *  permission, on a rate-limit warning, with a cold prompt cache, or when its own quality
   *  filter rejects the text. */
  suggestion?: { text: string; at: number };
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
  resultSeen = false;

  /** Spawn the child Claude and feed its stdout into the line queue, noting idle completion replies
   *  so the adapter can open a dsh turn. */
  constructor({
    args,
    cwd,
    spec,
    onExit,
    command = "claude",
    spawner = nodeSpawner,
  }: {
    args: Array<string>;
    cwd: string;
    spec: ClaudeProcessSpec;
    onExit?: ClaudeProcessOnExit;
    command?: string;
    spawner?: Spawner;
  }) {
    this.spec = spec;
    this.liveMode = spec.mode;
    this.askedMode = spec.mode;
    this.args = args;
    this.cwd = cwd;
    this.busy = false;
    this.lastUsed = Date.now();
    this.stderr = "";
    this.stray = "";
    this.sent = new Set(); // steerKeys of messages already forwarded to Claude mid-turn (a typed steer's rpcId, a dsh message's id)
    this.relays = new Map(); // relayed dsh tool call id → { resolve, reject, ... } awaiting dsh's result
    this.exitCode = undefined;
    this.queue = new LineQueue();
    this.child = spawner(command, args, cwd);
    this.child.stdin?.on("error", () => {});
    this.child.stderr?.on("data", (d) => {
      this.stderr = (this.stderr + d).slice(-2000);
    });
    let lineIndex = 0;
    readLines(this.child.stdout, (line) => {
      const index = lineIndex++;
      // The CLI's own mode changes (EnterPlanMode, an approved plan) reach the plugin only here;
      // the bridge's plan-mode gate reads liveMode. The frame still queues as before.
      const reported = statusMode(line);

      if (reported !== undefined) {
        this.liveMode = reported;
        this.onMode?.();
      }

      this.schedules.note(line);

      // Consumed here, not queued: the frame lands after the result that ended the turn, when no
      // turn is reading, and a queued copy would open the next turn as an unknown event.
      if (line.includes('"prompt_suggestion"') && this.noteSuggestion(line)) {
        return this.used(index);
      }

      // Same reason: the frame lands at startup and after a rename, outside any turn.
      if (line.includes('"session_title_changed"') && this.noteTitle(line)) {
        return this.used(index);
      }

      // The CLI sends this snapshot right behind the answer to a re-sent `initialize` (an adoption),
      // and the translator draws nothing for it. Queued, it woke idle sessions after every dsh
      // restart, and the keeper replayed it on the next one, since no turn ever used it.
      if (line.includes('"background_tasks_changed"') && isBackgroundTasksFrame(line)) {
        return this.used(index);
      }

      // `"type":"result"` is how the CLI's JSON spells it; a result inside a tool's text would
      // need the space-free key too, and a false positive only lets a suggestion through early.
      if (line.includes('"type":"result"')) {
        this.resultSeen = true;
        // The guess that stood before this turn is for a prompt that has gone; the frame that
        // follows this result, if the CLI sends one, is the new guess.
        this.suggestion = undefined;
      }

      if (line.includes('"control_response"')) {
        try {
          // The listener branches on `type` and ignores anything else.
          const event: unknown = JSON.parse(line);

          if (isClaudeEvent(event) && this.controlListener?.(event)) {
            return this.used(index);
          }

          // Every control_response answers a request this plugin sent. One nobody took came after
          // its waiter gave up (initialize waits 15 s, mcp_reconnect 10 s) or answers an interrupt
          // whose turn had ended. Queued, it woke an idle session after a restart, and the keeper
          // replayed it to every boot until a turn read it (#241). No turn reads it for anything.
          if (isClaudeEvent(event) && event.type === "control_response") {
            return this.used(index);
          }
        } catch {
          // not JSON: queue it like any other line
        }
      }

      if (line.includes('"command_lifecycle"')) {
        this.notePromptState(line);
      }

      // Output of a turn the CLI is running counts as use, so the idle reaper never ends a process
      // mid-turn only because no dsh turn is attached to it: an adopted keeper whose drain wake gave
      // up, or a tool that outlasts the drain window after a restart (#241 review).
      if (TURN_FRAME_TEXT.test(line)) {
        this.lastUsed = Date.now();

        // A background subagent's frames name the call they belong to and come after the turn too.
        if (isResultLine(line)) {
          this.turnOpen = false;
        } else if (!line.includes('"parent_tool_use_id":"')) {
          this.turnOpen = true;
        }
      }

      // Only nextEvent takes from the queue, and it takes lines in the order they were queued.
      this.queuedIndexes.push(index);
      this.queue.push(line);
      this.noteIdleResult(line);

      return undefined;
    });
    this.child.done.then(
      (outcome) => {
        // A child that never started printed nothing: its spawn error is the only account of why,
        // and without it the turn ended "claude exited -1: no output".
        if (outcome?.error) {
          this.stderr = `${this.stderr}${outcome.error}\n`.slice(-2000);
        }

        return this.closed(outcome?.exitCode ?? -1, onExit);
      },
      () => this.closed(-1, onExit),
    );
  }

  /** When the child ends, reject every relayed tool call as failed, close the queue and run the
   *  exit callback. A throw from the callback goes to the process warning log, never further:
   *  this runs in the child's `done` settlement, where it would be an unhandled rejection, and dsh
   *  exits the whole host on one (#251). */
  closed(code: number, onExit: ClaudeProcessOnExit | undefined) {
    this.exitCode = code;
    this.queue.close();

    for (const r of this.relays.values()) {
      r.reject(new Error(`claude exited ${this.exitCode} while dsh ran its tool call`));
    }

    this.unheardCalls = new Set(this.relays.keys());
    this.relays.clear();

    try {
      onExit?.(this);
    } catch (error) {
      // The known throw: a plugin reload disposed the adapter before its process ended, and the
      // callback's read of a dsh service fails on the inactive context. That mount has no tab
      // left to update, and the new mount republishes its own state. Any other throw still shows.
      process.emitWarning(`claude exit callback failed: ${errorText(error)}`);
    }
  }

  /** True while the child has not exited, so a write to a finished process is refused. */
  get alive() {
    return this.exitCode === undefined;
  }

  /** Write a stdin line to the child, returning false when it has exited, so a line to a dead
   *  process is not silently dropped. */
  write(line: string): boolean {
    if (!this.alive) {
      return false;
    }

    this.child.stdin.write(line);

    if (line.includes('"control_response"')) {
      this.answered(line);
    }

    return true;
  }

  /** The stdout index of each request of the CLI's that has no answer yet, by request id. */
  private readonly asked = new Map<string, number>();

  /** An answer went out: the request it names counts as used now. Until then the keeper keeps it,
   *  so a dsh that goes down with the dialog open leaves it for the next one to show. */
  private answered(line: string): void {
    const parsed: unknown = JSON.parse(line);
    const id = isRec(parsed) && isRec(parsed.response) ? stringOf(parsed.response.request_id) : "";
    this.release(id ?? "");
  }

  /** Mark one held request as used, if it is held: answered, or withdrawn by the CLI. */
  private release(requestId: string): void {
    const index = this.asked.get(requestId);

    if (index !== undefined) {
      this.asked.delete(requestId);
      this.used(index);
    }
  }

  /** Whether the child is still being started: Claude has read nothing yet. */
  get starting(): boolean {
    return this.alive && this.child.starting?.() === true;
  }

  /** Let the child keep dsh's own process running, or not; the child itself goes on either way. */
  holdOpen(on: boolean) {
    if (this.alive) {
      this.child.holdOpen?.(on);
    }
  }

  /** Terminate the child while it is alive, so killing an already-dead process is a no-op. */
  kill() {
    if (this.alive) {
      this.child.terminate();
    }
  }

  /** Resolves once the CLI says it has the line `uuid`, which it does within milliseconds, or after
   *  `ms`: a CLI that is busy or sends no such frames must not hold up the caller. Call it right
   *  after the write, before anything else is awaited, or the answer can pass unseen. */
  taken(uuid: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.takenWaits.delete(uuid);
        resolve();
      };

      const timer = setTimeout(done, ms);
      this.takenWaits.set(uuid, done);
    });
  }

  /** Follow this turn's prompt through its `command_lifecycle` frames. `cancelled` also ends a prompt
   *  that was stopped while Claude answered it, so it means "given up" only with no `started` before.
   *  The reply to `cancel_async_message` does not tell: 2.1.357 answers `cancelled: false` and drops
   *  the prompt all the same (probed 2026-12-23). A line that is not JSON is left to the queue. */
  private notePromptState(line: string): void {
    let frame: unknown;

    try {
      frame = JSON.parse(line);
    } catch {
      return;
    }

    if (isRec(frame) && typeof frame.command_uuid === "string") {
      this.takenWaits.get(frame.command_uuid)?.();
    }

    if (
      !isRec(frame) ||
      frame.type !== "command_lifecycle" ||
      this.promptId === undefined ||
      frame.command_uuid !== this.promptId
    ) {
      return;
    }

    if (frame.state === "started") {
      this.promptStarted = true;
    } else if (frame.state === "cancelled" && !this.promptStarted) {
      const dropped = this.onPromptDropped;
      this.onPromptDropped = undefined;
      dropped?.();
    }
  }

  /** Queue a synthetic event for the turn loop (the MCP bridge relaying a dsh tool call). */
  inject(event: ClaudeEvent) {
    this.queue.push(event);
  }

  /** True when `line` is a `prompt_suggestion` frame, which is then consumed; it is stored on
   *  `suggestion` only when a result has passed since the last prompt went out (`resultSeen`),
   *  and an empty text is consumed without storing. A line that is not JSON, or JSON of another
   *  type, is left for the queue. The hook's own throw is swallowed: this runs inside readline's
   *  data handler, and a hot-reloaded adapter behind it would take the host down. */
  noteSuggestion(line: string): boolean {
    let parsed: unknown;

    try {
      parsed = JSON.parse(line);
    } catch {
      return false;
    }

    if (typeof parsed !== "object" || parsed === null) {
      return false;
    }

    // SAFETY: a non-null object; each field is compared to a literal before use
    const r = parsed as { type?: unknown; suggestion?: unknown };

    if (r.type !== "prompt_suggestion" || typeof r.suggestion !== "string") {
      return false;
    }

    const text = r.suggestion.trim();

    if (text === "" || !this.resultSeen) {
      try {
        this.onSuggestionDropped?.(text === "" ? "empty" : "before a result");
      } catch {
        // as below: readline's data handler must not throw
      }

      return true;
    }

    this.suggestion = { text, at: Date.now() };

    try {
      this.onSuggestion?.();
    } catch {
      // logged by the adapter when it can; nothing else to do here
    }

    return true;
  }

  /** True when `line` is a `session_title_changed` frame, which is then consumed. The name is
   *  stored on `title` and `onTitle` fires only when it differs from the last one, so the echo
   *  the CLI sends back for a `rename_session` the adapter wrote is a no-op. An empty name (the
   *  CLI clearing one) is consumed and ignored: dsh has no notion of an unnamed live session. */
  noteTitle(line: string): boolean {
    let parsed: unknown;

    try {
      parsed = JSON.parse(line);
    } catch {
      return false;
    }

    if (typeof parsed !== "object" || parsed === null) {
      return false;
    }

    // SAFETY: a non-null object; each field is compared to a literal before use
    const r = parsed as { type?: unknown; subtype?: unknown; title?: unknown };

    if (r.type !== "system" || r.subtype !== "session_title_changed") {
      return false;
    }

    const title = typeof r.title === "string" ? r.title.trim() : "";

    if (title === "" || title === this.title) {
      return true;
    }

    this.title = title;

    try {
      this.onTitle?.(title);
    } catch {
      // as above: readline's data handler must not throw
    }

    return true;
  }

  /** A turn Claude runs on its own (a background task finished) with no turn reading: wake the
   *  adapter (`onIdleResult`) at its first output, so dsh opens a turn while Claude still works,
   *  the session shows as running and the output streams. Until 2026-12-07 the wake waited for the
   *  `result`, and dsh showed the session idle for the whole turn, then the reply all at once. The
   *  `result` still wakes when that early wake opened no turn (the agent was not up yet). */
  noteIdleResult(line: string) {
    if (!line.includes('"result"')) {
      this.noteIdleStart(line);

      return;
    }

    if (!isResultLine(line)) {
      this.noteIdleStart(line);

      return;
    }

    const early = this.idleWake;
    this.idleWake = undefined;

    if (this.interruptOwed && isResultLine(line)) {
      this.interruptOwed = false;

      // The answer and the tail before it are spent: queued since the interrupt by the reader
      // above, and left there they would reach the next turn as its own frames (the CLI's cancel
      // notice as a line of text, the answer as a stale result drawing a rule). Only taken when
      // no turn is reading (a turn that kept reading through the interrupt takes the answer
      // itself) and the answer is the queue's last line, in case a reader already took it.
      if (!this.busy && this.queue.lines.at(-1) === line) {
        const from = Math.min(
          this.interruptMark ?? this.queue.lines.length - 1,
          this.queue.lines.length - 1,
        );

        const spent = this.queue.lines.splice(from).filter((l) => typeof l === "string").length;

        // Counted from the end: an injected line has no index, so the two lists can differ in length.
        for (const index of this.queuedIndexes.splice(-spent)) {
          this.used(index);
        }
      }

      this.interruptMark = undefined;
      this.interruptAnswer = this.busy ? line : undefined;

      return;
    }

    if (this.busy || this.heldForResume || !this.onIdleResult) {
      return;
    }

    if (!isIdleReply(line)) {
      return;
    }

    // The turn dsh opens for the early wake's notice reads this result, now or once it starts and
    // finds it queued. A pending wake owes this result a wake if it ends up queuing nothing.
    if (early === "sent") {
      return;
    }

    if (early === "pending") {
      this.idleResultOwed = true;

      return;
    }

    try {
      // A throw here is inside readline's data handler: it would take the whole host down.
      // The adapter behind the callback may have been hot-reloaded away (dead cordis scope).
      // Fire and forget: the wake logs its own failures; this only keeps a rejection unhandled
      // by it from reaching the host.
      void Promise.resolve(this.onIdleResult()).catch(() => {});
    } catch {
      // logged by the adapter when it can; nothing else to do here
    }
  }

  /** The first `assistant` or `stream_event` frame of a turn Claude started on its own while no
   *  turn reads: wake once, early. Not while an interrupt's answer is owed, whose tail frames are
   *  the end of a stopped turn, not a new one; and not while the CLI is mid-turn with no dsh step
   *  reading (held on relayed dsh calls, or parked on a steer), where `busy` is false but the
   *  frames are the dsh turn's own and its next step reads them. */
  noteIdleStart(line: string) {
    if (
      this.busy ||
      this.heldForResume ||
      this.relays.size > 0 ||
      this.parked !== undefined ||
      !this.onIdleResult ||
      this.idleWake !== undefined ||
      this.interruptOwed
    ) {
      return;
    }

    if (!line.includes('"assistant"') && !line.includes('"stream_event"')) {
      return;
    }

    try {
      const parsed: unknown = JSON.parse(line);

      if (!isRec(parsed) || (parsed.type !== "assistant" && parsed.type !== "stream_event")) {
        return;
      }
    } catch {
      return; // not JSON: nextEvent() files it under `stray`
    }

    this.idleWake = "pending";
    this.idleResultOwed = false;
    const seq = ++this.idleWakeSeq;

    /** The early wake's answer: its notice was queued, or nothing was, in which case a result that
     *  already went by unwoken is woken for now. Ignored once a later turn's wake has begun. */
    const settle = (took: boolean) => {
      if (seq !== this.idleWakeSeq) {
        return;
      }

      if (this.idleWake === "pending") {
        this.idleWake = took ? "sent" : "failed";
      }

      if (this.idleResultOwed) {
        this.idleResultOwed = false;

        if (!took && !this.busy && this.onIdleResult) {
          void Promise.resolve(this.onIdleResult()).catch(() => {});
        }
      }
    };

    try {
      // Fire and forget, as at the result: this runs in readline's data handler.
      void Promise.resolve(this.onIdleResult()).then(
        (took) => settle(took === true),
        () => settle(false),
      );
    } catch {
      settle(false);
    }
  }

  /** Whether the queue ends inside a turn Claude is running on its own: output after the last
   *  queued `result`. A turn that opens now has that turn's `result` still to come, and must read
   *  up to it before the queue is its own. */
  idleTurnOpen(): boolean {
    let open = false;

    for (const line of this.queue.lines) {
      if (typeof line !== "string") {
        continue;
      }

      try {
        const parsed: unknown = JSON.parse(line);

        if (!isRec(parsed)) {
          continue;
        }

        if (parsed.type === "result") {
          open = false;
        } else if (parsed.type === "assistant" || parsed.type === "stream_event") {
          open = true;
        }
      } catch {
        // not JSON: no turn frame
      }
    }

    return open;
  }

  /** Called as a turn closes. The answer to its Stop can land in that same moment: `busy` still set,
   *  so `noteIdleResult` left it to the turn, which reads no more. What is unread up to and with
   *  that answer is the stopped turn's, and the next turn would draw it as its own. Kept for that
   *  next turn: the rest of a background reply the stopped turn had not read to its end
   *  (`staleResults`), and the notice that a background task ended. */
  dropStoppedTail() {
    const at = this.interruptAnswer ? this.queue.lines.lastIndexOf(this.interruptAnswer) : -1;
    this.interruptAnswer = undefined;

    if (at === -1) {
      return;
    }

    const unread = this.queue.lines.splice(0, at + 1);

    const older = unread
      .slice(0, at)
      .flatMap((l, i) => (typeof l === "string" && isResultLine(l) ? [i] : []))
      .slice(0, this.staleResults);

    const keepTo = older.at(-1) ?? -1;
    const kept: typeof unread = [];
    const keptIndexes: Array<number> = [];

    for (const [i, line] of unread.entries()) {
      const keep = i <= keepTo || (typeof line === "string" && isTaskNotice(line));

      if (keep) {
        kept.push(line);
      }

      // An injected line is an object and has no index of its own.
      const index = typeof line === "string" ? this.queuedIndexes.shift() : undefined;

      if (index !== undefined && keep) {
        keptIndexes.push(index);
      } else if (index !== undefined) {
        this.used(index);
      }
    }

    this.queue.lines.unshift(...kept);
    this.queuedIndexes.unshift(...keptIndexes);
  }

  /** Count buffered `result` events with no turn reading them, so the loop can tell a real reply
   *  from a stale background-task completion. */
  countStaleResults() {
    let n = 0;

    for (const line of this.queue.lines) {
      if (typeof line !== "string" || !line.includes('"result"')) {
        continue;
      }

      try {
        const parsed: unknown = JSON.parse(line);

        if (isRec(parsed) && parsed.type === "result") {
          n++;
        }
      } catch {
        // not JSON: nextEvent() files it under `stray`
      }
    }

    return n;
  }

  /** Whether the queue holds a turn Claude finished on its own (a successful `result`, as
   *  `noteIdleResult` would wake for), not only a notice it has yet to answer. */
  hasIdleReply(): boolean {
    return this.queue.lines.some((line) => typeof line === "string" && isIdleReply(line));
  }

  /** True when the queue holds a frame a turn has to read out: a frame of a turn Claude ran while
   *  dsh was away (TURN_FRAMES), a relayed call injected for a turn, or the `task_notification` of
   *  a background task that finished meanwhile, which the translator draws as a completion line.
   *  Everything else waits for the next turn and wakes nobody: the CLI's `system` notices, the
   *  `keep_alive`, `rate_limit_event` and `auth_status` frames 2.1.318 can send between turns, and
   *  non-JSON noise. Before #241 this listed what not to wake for, and each frame the list missed
   *  woke an idle session after a restart. Wrong for a frame type a later CLI adds for real output:
   *  it waits for the next prompt instead of opening a turn. */
  hasTurnOutput(): boolean {
    return this.queue.lines.some((line) => {
      if (typeof line !== "string") {
        return true;
      }

      try {
        const parsed: unknown = JSON.parse(line);

        if (typeof parsed !== "object" || parsed === null) {
          return false;
        }

        // SAFETY: a non-null object; each field is compared to a literal, never trusted as typed
        const r = parsed as { type?: unknown; subtype?: unknown; waiting_on_agents?: unknown };

        // A subagent waiting on its own agents is not done, and its owner gets no message for it:
        // nothing for a turn to read, so it wakes no one.
        if (r.type === "system") {
          return r.subtype === "task_notification" && r.waiting_on_agents !== true;
        }

        return typeof r.type === "string" && TURN_FRAMES.has(r.type);
      } catch {
        return false;
      }
    });
  }

  /** The background tasks whose `task_notification` waits in the queue, oldest first: what Claude
   *  is answering when it replies with no turn reading. Empty when it replied for another reason
   *  (a scheduled wakeup), or when a turn already read the frames. */
  finishedTasks(): Array<FinishedTask> {
    const tasks: Array<FinishedTask> = [];

    for (const line of this.queue.lines) {
      if (typeof line !== "string" || !line.includes("task_notification")) {
        continue;
      }

      try {
        const r: unknown = JSON.parse(line);

        // Each field is checked for its type before use.
        if (
          !isRec(r) ||
          r.type !== "system" ||
          r.subtype !== "task_notification" ||
          r.waiting_on_agents === true
        ) {
          continue;
        }

        tasks.push({
          taskId: typeof r.task_id === "string" ? r.task_id : "",
          status: typeof r.status === "string" ? r.status : "completed",
          summary: typeof r.summary === "string" ? r.summary.trim() : "",
        });
      } catch {
        // not JSON: nothing to name
      }
    }

    return tasks;
  }

  /** Tell the child a stdout line was used: a keeper keeps a line until then, so a line a dsh
   *  read but never used (its turn ended as it shut down) reaches the next dsh (automagik#62). */
  used(index: number): void {
    this.child.ack?.(index);
  }

  /** Next parsed JSON line; plain text lines are kept in `stray` for error messages. Null when the
   *  process ended, `{ type: "timeout" }` when `timeoutMs` passed first. */
  async nextEvent(timeoutMs?: number): Promise<ClaudeEvent | null> {
    // The deadline is fixed when the wait starts, not renewed per line: a child printing text that
    // is not JSON would otherwise hand this loop a fresh timeout on every line and hold a call
    // that is never going to answer open forever. A warning, a progress bar or a shell banner
    // would each do it.
    const deadline = timeoutMs === undefined ? undefined : Date.now() + timeoutMs;

    for (;;) {
      const left = deadline === undefined ? undefined : Math.max(0, deadline - Date.now());
      const line = await this.queue.next(left);

      if (line === null) {
        return null;
      }

      if (line === TIMEOUT) {
        return { type: "timeout" };
      }

      // Injected by inject(): already parsed, so only the shape is checked.
      if (typeof line === "object") {
        if (isClaudeEvent(line)) {
          return line;
        }

        continue;
      }

      const index = this.queuedIndexes.shift();

      try {
        const parsed: unknown = JSON.parse(line);

        if (isClaudeEvent(parsed)) {
          if (parsed.type === "control_request" && index !== undefined) {
            this.asked.set(parsed.request_id, index);
          } else if (index !== undefined) {
            this.used(index);
          }

          if (parsed.type === "control_cancel_request") {
            this.release(parsed.request_id);
          } else if (
            parsed.type === "command_lifecycle" &&
            parsed.command_uuid !== undefined &&
            parsed.command_uuid === this.promptId
          ) {
            this.promptQueued = parsed.state === "queued";
          }

          return parsed;
        }

        if (index !== undefined) {
          this.used(index);
        }

        this.stray = (this.stray + line + "\n").slice(-2000);
      } catch {
        if (index !== undefined) {
          this.used(index);
        }

        this.stray = (this.stray + line + "\n").slice(-2000);
      }
    }
  }
}
