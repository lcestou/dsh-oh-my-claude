import type {
  StreamChunk,
  ContentBlockType,
  FinishReason,
  LlmFailure,
  TokenUsage,
} from "@deepseek-ai/dsh-llm";
import { isRec, stringOf } from "./decode.js";
import { toolResultText, errorText } from "./process.js";
import type {
  ClaudeEvent,
  ClaudeStreamPartial,
  ClaudeContentBlock,
  DshCall,
  SettingsKey,
} from "./process.js";
import { commandNames, nativeToolName } from "./adapter/cli.js";
import type { TurnRecord } from "./adapter/turn.js";
import { finishReason, isThrottled } from "./adapter/turn.js";
import { suggestRule } from "./permissions.js";
import { OWN_TOOL_NAMES } from "./mcp-config.js";
import { pluginErrorsOf } from "./plugins.js";
import type { PluginLoadError } from "./plugins.js";
import { serverIsChinese, serverText } from "./locale.js";
import type { ServerKey } from "./locale.js";
import { gateNoteOf } from "./test-gate.js";

// ---------------------------------------------------------------------------
// stream-json → dsh chunks (moved from src/adapter.ts)

const TOOL_TEXT_LIMIT = 600;

/** Cut text to `n` characters with an ellipsis, or return it whole when it fits. */
const clip = (s: string, n = TOOL_TEXT_LIMIT): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Claude Code's refusal for want of an approval, in the result's first line. A command that ran and
 *  failed starts with its exit code: "Permission denied" in there is the program's own message. */
const DENIED_RE =
  /^(?!Exit code )[^\n]*(?:requires? approval|permission (?:was )?denied|not allowed)/i;

/** Auto mode's own refusal: the CLI's classifier names a reason in brackets, and nothing a dsh
 *  access mode could change would have let the call through, so it is reported apart. */
const AUTO_DENIED_RE = /denied by the Claude Code auto mode classifier\. Reason: \[([^\]]+)\]/;

/** Every Claude Code tool except the dsh MCP relay gets a session row: mapped names pick the
 *  client's bash/read/edit presenters, the rest (TodoWrite, ToolSearch, Skill, mcp__*) the generic one. */
const isNativeTool = (toolName: string) => toolName !== "" && !toolName.startsWith("mcp__dsh__");

// --- inline tool rendering: format a native call/result as text-lane markdown so dsh's
// MarkdownText highlights it, instead of the grey unformatted reasoning lane. -----------

/** File extension → markdown fence language, so a Read result highlights by file type. */
const EXT_LANG = {
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  json: "json",
  md: "md",
  py: "python",
  rs: "rust",
  go: "go",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  css: "css",
  scss: "scss",
  html: "html",
  xml: "xml",
  sql: "sql",
  c: "c",
  h: "c",
  cpp: "cpp",
  java: "java",
  rb: "ruby",
  php: "php",
  swift: "swift",
  kt: "kotlin",
  // The rest of what dsh's highlighter knows (its shiki alias map, 0.1.5): a fence in any other
  // language renders plain, so an extension outside this table is a plain Read or Write row.
  kts: "kotlin",
  cs: "csharp",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  htm: "html",
  jsonc: "jsonc",
  ini: "ini",
  mdx: "mdx",
  less: "less",
  lua: "lua",
} satisfies Record<string, string>;

/** Whether EXT_LANG lists `ext` as its own key (so `constructor` and the like never match). */
const isKnownExt = (ext: string): ext is keyof typeof EXT_LANG => Object.hasOwn(EXT_LANG, ext);

/** The fence language for a file path's extension, or "" when EXT_LANG does not know it. */
const langOf = (path: string): string => {
  const m = /\.([a-z0-9]+)$/i.exec(path);
  const ext = m?.[1]?.toLowerCase() ?? "";

  return isKnownExt(ext) ? EXT_LANG[ext] : "";
};

/** Wrap body in a fence long enough to survive any backtick run inside it. */
const fence = (body: string, lang = ""): string => {
  let ticks = "```";

  while (body.includes(ticks)) {
    ticks += "`";
  }

  return `${ticks}${lang}\n${body}\n${ticks}`;
};

/** The value when it is a string, else "", so a missing tool input field reads as empty. */
const asStr = (v: unknown): string => (typeof v === "string" ? v : "");

/** The background shell a BashOutput or KillShell call names, under either of the CLI's two keys. */
const shellId = (inp: Record<string, unknown>): string => asStr(inp.bash_id ?? inp.shell_id);

const MAX_BODY_LINES = 18;

/** Clamp a fenced body to its first `max` lines, with a count of what was elided. A tool-heavy turn
 *  floods the transcript with full read/bash/diff dumps; the head plus a tail count keeps each row
 *  scannable without hiding that more exists. */
export function capLines(body: string, max = MAX_BODY_LINES): string {
  const lines = body.split("\n");

  if (lines.length <= max) {
    return body;
  }

  return `${lines.slice(0, max).join("\n")}\n${serverText("moreLines", { n: String(lines.length - max) })}`;
}

/** The icon glyph that leads each tool header. The client's fold keys on this leading glyph to spot a
 *  tool header (see TOOL_ICONS in the client), so the set here and there must stay in sync. */
const TOOL_ICON = new Map<string, string>([
  ["bash", "❯"],
  ["pwsh", "❯"],
  ["bash_output", "❯"],
  ["kill_shell", "❯"],
  ["read", "▤"],
  ["write", "✎"],
  ["edit", "✎"],
  ["notebook_edit", "✎"],
  ["grep", "⌕"],
  ["glob", "✳"],
  ["web_fetch", "⤓"],
  ["web_search", "⌕"],
  ["todo_write", "☑"],
  ["task", "⚙"],
  ["exit_plan_mode", "☰"],
  ["enter_plan_mode", "☰"],
  ["slash_command", "⌘"],
]);

/** The string with its first character upper-cased; an empty string stays empty. */
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The word joiner that follows the glyph on every tool header we write.
 *
 * The glyph alone is not proof of a header: a person who pastes a line starting with `◆` or `❯`,
 * or asks about one of these characters, used to have it eaten by the icon swap and any code block
 * under it folded away. This character is invisible, survives the markdown round trip, and is not
 * something prose carries, so the client can require it before claiming a paragraph. Kept in sync
 * with `FOLD_MARK` in the client.
 */
export const HEADER_MARK = "\u2060";

/** `todo_write` → "Todo write": the underscore names read as sentences, not as identifiers. */
const words = (name: string): string => cap(name.replaceAll("_", " "));

/** An MCP tool's own name: `mcp__dsh__subagent` is dsh's `subagent`, not a tool called `Mcp`. */
const mcpName = (name: string): string | undefined => {
  const parts = name.split("__");

  if (parts.length < 3 || parts[0] !== "mcp") {
    return undefined;
  }

  // A server mounted by a Claude Code plugin is registered as `plugin_<plugin>_<server>`, and the
  // two are usually the same word: `plugin_context-mode_context-mode`. The header reads the
  // server's own name.
  // Three parts or more, checked above, so the server part is there.
  let server = parts[1] ?? "";
  const m = /^plugin_(.+)$/.exec(server);

  if (m) {
    const rest = m[1] ?? "";
    const half = rest.slice(0, Math.floor(rest.length / 2));
    server = rest === `${half}_${half}` ? half : rest;
  }

  return `${server} · ${parts.slice(2).join(" ")}`;
};

/** The header word for each built-in tool whose label dsh translates on its own cards, keyed by the
 *  mapped tool name. Bash, Grep, Glob and anything unlisted keep their English name, as dsh does. */
const TOOL_WORD = new Map<string, ServerKey>([
  ["read", "toolRead"],
  ["write", "toolWrite"],
  ["edit", "toolEdit"],
  ["notebook_edit", "toolNotebookEdit"],
  ["web_fetch", "toolWebFetch"],
  ["web_search", "toolWebSearch"],
  ["todo_write", "toolTodoWrite"],
  ["task", "toolTask"],
  ["exit_plan_mode", "toolExitPlanMode"],
  ["enter_plan_mode", "toolEnterPlanMode"],
  ["slash_command", "toolSlashCommand"],
  ["bash_output", "toolBashOutput"],
  ["kill_shell", "toolKillShell"],
]);

/** Icon + a capitalized, human name for a tool header: `❯ Bash`, `▤ Read`, `⤓ Web fetch`, in the
 *  stored language for the words dsh translates. Only the word changes: the client folds a header by
 *  its glyph and HEADER_MARK, never by the word, so a Chinese header folds like an English one. */
const label = (name: string): string => {
  const key = TOOL_WORD.get(name);

  // `pwsh` is the one tool whose name is not its word: it is the product PowerShell, in any language.
  const human =
    mcpName(name) ??
    (key
      ? serverText(key)
      : name.startsWith("web_")
        ? `Web ${name.slice(4)}`
        : name === "pwsh"
          ? "PowerShell"
          : words(name));

  return `${TOOL_ICON.get(name) ?? "◆"}${HEADER_MARK} ${human}`;
};

/** Every line of `text` under one diff marker, so an empty side still renders as a marker line. */
const prefixed = (text: string, mark: "-" | "+"): string =>
  text
    .split("\n")
    .map((l) => `${mark} ${l}`)
    .join("\n");

/** A native tool call as markdown: an icon-led plain header, arguments in the fence that suits the tool. */
export function formatToolCall(name: string, inputJson: string): string {
  let inp: Record<string, unknown> = {};

  // inputJson is Claude's own tool_use input, stored verbatim; anything but an object reads as
  // no fields, and each field is read defensively below.
  try {
    const parsed: unknown = JSON.parse(inputJson);

    if (isRec(parsed)) {
      inp = parsed;
    }
  } catch {
    // Not JSON: no fields.
  }

  const file = asStr(inp.file_path);

  switch (name) {
    case "bash":
    case "pwsh": {
      const desc = asStr(inp.description);
      const lang = name === "pwsh" ? "powershell" : "bash";

      return `${label(name)}${desc ? ` · ${desc}` : ""}\n${fence(capLines(asStr(inp.command)), lang)}`;
    }

    case "read":
      return `${label("read")} \`${file}\``;
    case "write":
      return `${label("write")} \`${file}\`\n${fence(capLines(asStr(inp.content)), langOf(file))}`;
    case "edit": {
      // Edit carries one `old_string`/`new_string` pair at the top level; MultiEdit maps to this
      // same presenter but carries `edits[]` instead, and reading the top level for it produced a
      // fence holding one bare `-` and one bare `+`.
      // `edits` is Claude's own MultiEdit input; an entry that is not an object reads as no fields,
      // and each field is read through `asStr`, which answers "" for anything that is not a string.
      const edits: ReadonlyArray<Record<string, unknown>> = Array.isArray(inp.edits)
        ? inp.edits.map((e: unknown) => (isRec(e) ? e : {}))
        : [{ old_string: inp.old_string, new_string: inp.new_string }];

      const diff = edits
        .map((e) => `${prefixed(asStr(e.old_string), "-")}\n${prefixed(asStr(e.new_string), "+")}`)
        .join("\n");

      return `${label("edit")} \`${file}\`\n${fence(capLines(diff), "diff")}`;
    }

    case "grep":
      return `${label("grep")} \`${asStr(inp.pattern)}\`${inp.path ? ` in \`${asStr(inp.path)}\`` : ""}`;
    case "glob":
      return `${label("glob")} \`${asStr(inp.pattern)}\``;
    case "web_fetch":
      return `${label("web_fetch")} ${asStr(inp.url)}`;
    case "web_search":
      return `${label("web_search")} \`${asStr(inp.query)}\``;
    case "todo_write": {
      // The list itself is the point: a JSON dump of it said nothing at a glance.
      const todos = Array.isArray(inp.todos) ? inp.todos : [];

      const rows = todos
        .map((t) => {
          const item = isRec(t) ? t : {};
          const status = asStr(item.status);
          const box = status === "completed" ? "x" : status === "in_progress" ? "~" : " ";

          return `- [${box}] ${asStr(item.content)}`;
        })
        .join("\n");

      return `${label("todo_write")} ${todos.length} item${todos.length === 1 ? "" : "s"}\n${fence(capLines(rows), "markdown")}`;
    }

    case "task": {
      // Which subagent, and what it was told. The prompt is the whole brief, so it rides the cap.
      const kind = asStr(inp.subagent_type);
      const desc = asStr(inp.description);
      const head = `${label("task")}${kind ? ` \`${kind}\`` : ""}${desc ? ` · ${desc}` : ""}`;
      const prompt = asStr(inp.prompt);

      return prompt ? `${head}\n${fence(capLines(prompt), "markdown")}` : head;
    }

    case "exit_plan_mode":
    case "enter_plan_mode": {
      const plan = asStr(inp.plan);

      return plan ? `${label(name)}\n${fence(capLines(plan), "markdown")}` : label(name);
    }

    case "slash_command":
      return `${label("slash_command")} \`${asStr(inp.command)}\``;
    case "bash_output": {
      // The CLI names the same handle two ways: BashOutput takes `bash_id`, KillShell `shell_id`.
      // Both are read either way here so a rename on one side does not blank the header.
      const filter = asStr(inp.filter);

      return `${label("bash_output")} \`${shellId(inp)}\`${filter ? ` matching \`${filter}\`` : ""}`;
    }

    case "kill_shell":
      return `${label("kill_shell")} \`${shellId(inp)}\``;
    case "notebook_edit": {
      const cell = asStr(inp.cell_id);
      const head = `${label("notebook_edit")} \`${asStr(inp.notebook_path)}\`${cell ? ` cell \`${cell}\`` : ""}`;
      const src = asStr(inp.new_source);

      return src ? `${head}\n${fence(capLines(src), "python")}` : head;
    }

    default: {
      // `capLines` caps at 18 lines and `JSON.stringify` writes one, so an unknown tool's header
      // used to print its whole input on a single line, a `Task` call's entire subagent prompt,
      // `ExitPlanMode`'s entire plan. Pretty-printing gives the line cap something to cut.
      const pretty =
        Object.keys(inp).length > 0
          ? JSON.stringify(inp, (_k, v: unknown) => (typeof v === "string" ? clip(v, 300) : v), 2)
          : inputJson;

      return `${label(name)}\n${fence(capLines(pretty), "json")}`;
    }
  }
}

/** A native tool result as markdown: icon-led header + status, body fenced with a language when we can guess one. */
export function formatToolResult(
  name: string,
  filePath: string,
  body: string,
  isError: boolean,
): string {
  // Same shape as the call header (`❯ Bash · List files`): the dot, then a capitalized word.
  const head = `${label(name)} · ${serverText(isError ? "toolError" : "toolResult")}`;

  if (isError) {
    return `${head}\n${fence(capLines(body))}`;
  }

  const lang = name === "read" ? langOf(filePath) : "";

  return `${head}\n${fence(capLines(body), lang)}`;
}

/** A token counter off the wire: the number itself, or 0 for anything else a frame might carry. */
const countOf = (v: unknown): number => (typeof v === "number" && v > 0 ? v : 0);

/** Build a usage StreamChunk from a wire TokenUsage frame. Every counter is written even at zero,
 *  totalTokens sums input, cache reads, cache writes and output, and reasoning_tokens is clamped to
 *  output_tokens so a frame that reports more reasoning than output cannot overstate the step. */
function usageEvent(u: {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  reasoning_tokens?: number;
}): StreamChunk {
  // dsh TokenUsage: inputTokens excludes cache hits; the three prompt counters plus output sum to totalTokens.
  const input = u.input_tokens ?? 0;
  const output = u.output_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0;
  const cacheWrite = u.cache_creation_input_tokens ?? 0;

  // Every counter is written even at zero. `aggregateAttempts` keeps a turn's cache bucket only
  // when *every* attempt of that turn carries one (`cacheRead.every(isCount)`), so a single step
  // that omits a zero drops the cache-hit row off the whole turn rather than adding nothing to it.
  const usage: TokenUsage = {
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    totalTokens: input + cacheRead + cacheWrite + output,
  };

  // Same all-or-nothing rule as the cache bucket, and `normalizeUsage` rejects the turn outright if
  // reasoning ever exceeds output, so the count is clamped rather than trusted.
  if (u.reasoning_tokens !== undefined) {
    usage.reasoningTokens = Math.min(u.reasoning_tokens, output);
  }

  return { type: "usage", usage };
}

/** One open lane of a turn: which kind it is, what has been written into it, and when it started. */
export interface TranslatorBlock {
  index: number;
  /** A dsh block kind, or `hidden` for a native tool's raw block, which never reaches `delta`. */
  blockType: ContentBlockType | "hidden";
  text: string;
  started: boolean;
  tool?: boolean;
}

// Top-level CLI event types we knowingly swallow (protocol/handshake, not renderable content).
// Anything not here and not handled in translate() is a stream-json schema drift worth one warning.
const BENIGN_EVENTS = new Set([
  "system",
  "control_request",
  "control_cancel_request",
  "control_response",
  "timeout",
  "dsh_relay",
  "keep_alive",
  // Where a line that carries a uuid stands: queued, started, completed.
  "command_lifecycle",
]);

// stream_event sub-types with no renderable delta (SSE bookkeeping).
const BENIGN_PARTIALS = new Set(["message_delta", "message_stop", "ping"]);

/** Statuses after which a task is over: `task_updated` ends in `completed`, `failed` or `killed`,
 *  `task_notification` in `completed`, `failed` or `stopped` (a Stop sends `killed` on the update
 *  and `stopped` on the notification, probed 2026-10-20 on 2.1.304). Exported for the live list. */
export const TASK_TERMINAL = new Set(["completed", "failed", "killed", "stopped"]);

/** A background task's status word in the stored language; a status the CLI adds later shows as
 *  it sent it. */
const taskStatus = (status: string): string => {
  const key = TASK_STATUS.get(status);

  return key ? serverText(key) : status;
};

/** The task statuses the CLI reports, as server-text keys. */
const TASK_STATUS = new Map<string, ServerKey>([
  ["completed", "taskCompleted"],
  ["failed", "taskFailed"],
  ["killed", "taskKilled"],
  ["done", "taskDone"],
]);

/** The elapsed marks a long tool call reports at, in seconds; past the last one it repeats every
 *  five minutes. A 30-second call is already the first heartbeat the CLI sends, so a call that
 *  finishes quickly never draws a line at all. */
const HEARTBEAT_STEPS = [30, 60, 120, 300, 600];
const HEARTBEAT_REPEAT = 300;

/**
 * The call a heartbeat belongs to. CLI 2.1.345 gives every beat an id of its own,
 * `<call>-heartbeat-<n>`, and names the call in `parent_tool_use_id`. Keyed by the beat's id, each
 * beat looked like a new call and drew a fresh "running" row every 30 seconds (owner, 2026-12-11).
 * Only that exact shape is folded back to the call; any other id is the call's own, as older CLIs
 * sent it.
 */
const heartbeatCallId = (id: string, parent: string | undefined | null): string =>
  parent && id.startsWith(`${parent}-heartbeat-`) && /^\d+$/.test(id.slice(parent.length + 11))
    ? parent
    : id;

/** The next heartbeat mark after `elapsed` seconds. */
const nextHeartbeat = (elapsed: number): number =>
  HEARTBEAT_STEPS.find((s) => s > elapsed) ??
  (Math.floor(elapsed / HEARTBEAT_REPEAT) + 1) * HEARTBEAT_REPEAT;

/** `45s`, `4m30s`, `1h2m`: how long a call has been running, in the shortest form that stays exact. */
export function elapsedText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));

  if (s < 60) {
    return `${s}s`;
  }

  const m = Math.floor(s / 60);

  if (m < 60) {
    return s % 60 ? `${m}m${s % 60}s` : `${m}m`;
  }

  const h = Math.floor(m / 60);

  return m % 60 ? `${h}h${m % 60}m` : `${h}h`;
}

/** The token marks a silent thinking stretch reports at; past the last one it repeats every 20k.
 *  The counter stays quiet below the floor: short thinking is over before it would help. */
const THINK_FLOOR = 1000;
const THINK_STEPS = [THINK_FLOOR, 2000, 5000, 10_000, 20_000];
const THINK_REPEAT = 20_000;

/** The next thinking mark after `tokens`. */
const nextThinkStep = (tokens: number): number =>
  THINK_STEPS.find((s) => s > tokens) ?? (Math.floor(tokens / THINK_REPEAT) + 1) * THINK_REPEAT;

/** `1k`, `4.6k`, `23k`: an estimate, so one decimal below 10k and none above it. */
export function tokensText(tokens: number): string {
  const k = Math.max(0, tokens) / 1000;

  return `${k < 10 ? Math.round(k * 10) / 10 : Math.round(k)}k`;
}

/** A reset instant as the CLI's error reference prints it: `3:45pm` later today, `Mon 12am`
 *  within the week, `Sep 8, 1pm` beyond it, then the zone. Minutes only when they are not zero.
 *  No year: a plan window reopens within a week, so the nearest future date is the only reading. */
export function resetClock(
  ms: number,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string {
  const away = ms - Date.now();
  const clock: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", timeZone: zone };

  const opts: Intl.DateTimeFormatOptions =
    away <= 24 * 60 * 60 * 1000
      ? clock
      : away <= 7 * 24 * 60 * 60 * 1000
        ? { weekday: "short", ...clock }
        : { month: "short", day: "numeric", ...clock };

  // In Chinese the clock is 24-hour with 周一 and 9月8日, the way a Chinese reader writes it; the
  // English trims ":00" and lowercases am/pm to match the CLI's own banner.
  if (serverIsChinese()) {
    const zh = new Date(ms)
      .toLocaleString("zh-CN", { ...opts, hour: "2-digit", hour12: false })
      .replace(/^(周.)(?=\d)/, "$1 ");

    return `${zh} (${zone})`;
  }

  const text = new Date(ms)
    .toLocaleString("en-US", opts)
    .replace(":00", "")
    .replace(/\s([AP]M)/i, (_, half: string) => half.toLowerCase());

  return `${text} (${zone})`;
}

/** What the CLI calls each limit in its own banner (its `rateLimitType` table), as server-text keys. */
const LIMIT_NAMES = new Map<string, ServerKey>([
  ["five_hour", "limitSession"],
  ["seven_day", "limitWeekly"],
  ["seven_day_opus", "limitOpus"],
  ["seven_day_sonnet", "limitSonnet"],
  ["seven_day_overage_included", "limitFable"],
  ["overage", "limitCredit"],
]);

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
  relay?: { name: string };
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
export const ENDED_TASKS_KEPT = 10;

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
export const HOOK_RUNS_KEPT = 100;

/** The longest hook output a kept run carries. */
export const HOOK_OUTPUT_LIMIT = 4000;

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
export function applyTaskPatch(
  tasks: Map<string, LiveTask>,
  taskId: string,
  patch: LiveTaskPatch,
  now: number,
): number {
  let row = tasks.get(taskId);

  if (!row && patch.description !== undefined) {
    row = {
      id: taskId,
      description: patch.description,
      backgrounded: patch.backgrounded === true,
      subagentType: patch.subagentType,
      status: patch.status ?? "running",
      at: now,
    };
    tasks.set(taskId, row);
  }

  if (!row) {
    return 0;
  }

  // The count only grows; a lower one (a resumed task restarting its count) adds nothing and
  // leaves the row at what it already spent.
  const gained =
    patch.tokens !== undefined && patch.tokens > (row.tokens ?? 0)
      ? patch.tokens - (row.tokens ?? 0)
      : 0;

  if (gained > 0) {
    row.tokens = patch.tokens;
  }

  if (patch.backgrounded !== undefined) {
    row.backgrounded = patch.backgrounded;
  }

  if (patch.waiting === true && row.endedAt === undefined) {
    row.waiting = true;
  }

  if (patch.status === undefined) {
    return gained;
  }

  // Any status ends a wait: a start resumes the subagent, a terminal one ends it.
  if (row.waiting) {
    row.waiting = undefined;
  }

  if (TASK_TERMINAL.has(patch.status)) {
    if (row.endedAt !== undefined) {
      return gained;
    }

    row.status = patch.status;
    row.endedAt = now;

    const ended = [...tasks.values()]
      .filter((t) => t.endedAt !== undefined)
      .toSorted((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));

    for (const old of ended.slice(0, Math.max(0, ended.length - ENDED_TASKS_KEPT))) {
      tasks.delete(old.id);
    }
  } else {
    row.status = patch.status;
  }

  return gained;
}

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
  kind:
    | "model_refusal_fallback"
    | "model_refusal_no_fallback"
    | "model_fallback"
    | "model_consent_fallback";
  from: string;
  to: string;
  direction?: "retry" | "revert" | "sticky";
  scope?: "session" | "local";
  category?: string;
  at: number;
  content?: string;
}

/** The failure code a refused reply ends the turn with under `refusalAsFailure`. */
export const REFUSAL_CODE = "REFUSAL";

/** What a native tool result carries beside its text: an Edit's diff, for dsh's diff view. */
export type ToolResultMeta = {
  diffs: Array<{ path: string; oldText: string; newText: string }>;
};

/** Turns one CLI process's stream-json events into dsh stream chunks, and keeps the per-turn state
 *  that needs: open blocks, streamed ids, tool rows, usage and the result summary. */
export class Translator {
  log: (level: string, msg: string) => void;
  unknownSeen: Set<string>; // (where:type) already warned, so schema drift warns once, not per event
  toolActivity: boolean;
  /** Word the limit failure as "continuing automatically at …": the adapter arms the wait. */
  continueAfterLimit: boolean;
  /** Set when a usage limit ended the turn with a reset time in the future (ms since epoch). */
  limitResetAt: number | undefined;
  /** The result said a usage limit refused the turn. The CLI names the reset only when it changes, so
   *  a second refusal in the same process leaves `limitResetAt` empty. */
  limitRefused = false;
  /** Text Claude wrote went out in this step, so a failure has something to keep. The CLI's own
   *  sentence about the failure does not count. */
  saidText = false;
  /** That sentence, when it came after text: the failure says it again, so it is drawn only if the
   *  turn does not fail after all. */
  private failureText = "";
  /** The result said the API throttled the turn (`isThrottled`). False behind a router: its refusals
   *  are its own, and a session on one is not continued. */
  throttled = false;
  /** How long the session waits before it goes on after such a turn; undefined when it does not. */
  throttleDelay: () => number | undefined;
  /** A limit's failure, held back until the CLI's own message and result frame have gone by. */
  limitFailure: (LlmFailure & { providerRetryAfterMs?: number }) | undefined;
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
  /** This turn's model by name, when it needs a router the box is not behind (`finishReason`).
   *  The turn looks it up once the CLI reports a failure, before that result is translated. */
  routerOnly: string | undefined;
  /** Set when this turn's key came from a settings file: see `finishReason`. */
  settingsKey: SettingsKey | undefined;
  /** The router this turn goes to, so its refusals are named as the router's: see `finishReason`. */
  via: string | undefined;
  /** The suffix for a 5xx retry line, from the adapter's cache of Anthropic's status page. */
  statusNote: ((httpStatus: number) => string) | undefined;
  relay: boolean; // dsh tool calls are relayed to dsh's own loop: hide Claude's view of them
  dshIds: Set<string>; // tool_use ids of dsh tools called over the MCP bridge
  dshCalls: Map<string, DshCall>; // dsh tool_use id → its name and arguments, for its own row
  relayed: Set<string>; // dsh tool_use ids dsh ran natively; results not drawn here
  limit: number;
  index: number;
  open: Map<number, TranslatorBlock>; // api block index → { index, blockType, text }
  sawPartial: boolean;
  /** `message.id` of the message currently streaming, so only its own echo is dropped. */
  streamedId: string | undefined;
  finished: boolean;
  denied: number;
  autoDenied: Array<string>; // tool calls Claude Code refused because a non-interactive run cannot ask
  toolPending: boolean; // a tool_use block closed and its result has not arrived yet
  private calls = new Set<string>(); // tool_use ids of the streamed message not yet echoed as results
  private streaming = false; // a top-level message is between its message_start and message_stop
  /** api block index → tool_use id of the dsh call streaming there, whose arguments are collected. */
  private readonly dshBlocks = new Map<number, string>();
  private wholeId: string | undefined; // the message whose whole frames are filling `calls`
  private tokened = false; // the step's first-token marker has gone out
  private nested = false; // the frame in hand belongs to a nested agent: its modes are not the line's
  /** A compaction announced and not yet closed, so its 30-second heartbeat prints one line, not six.
   *  A Translator lives for one stream() call; a compaction killed mid-flight leaves this set for the
   *  rest of that turn, which costs at most one missing announcement. */
  compacting = false;
  aborting: boolean; // dsh cancelled: the CLI's interrupt result finishes as aborted, not error
  /** task_id → { block, lastSummary, lastToolName } tracks open task blocks across progress frames. */
  readonly taskBlocks = new Map<
    string,
    {
      block: TranslatorBlock;
      lastSummary?: string;
      lastToolName?: string;
      lastDescription?: string;
      lastStatus?: string;
    }
  >();
  /** tool_use_id → { block, nextAt } tracks the block a long-running call reports its elapsed
   *  time into, and the next elapsed mark worth a line. */
  readonly heartbeatBlocks = new Map<string, { block: TranslatorBlock; nextAt: number }>();

  /** The counter a silent thinking stretch draws into, and the thinking block it stands in for. */
  thinking?: { block: TranslatorBlock; nextAt: number };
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
  onInit?: (
    commands: Array<string>,
    tools: Array<string>,
    pluginErrors?: Array<PluginLoadError>,
    pluginWarnings?: Array<PluginLoadError>,
  ) => void;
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
  private turnOutput = 0;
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
  private stepUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    reasoning_tokens: 0,
  };
  /** Whether any `message_delta` was counted, which is what makes `stepUsage` the better source. */
  private sawUsageDelta = false;
  /** The result frame's `usage`: the whole turn's, kept only for a CLI too old to stream partials. */
  private resultUsage: Parameters<typeof usageEvent>[0] | undefined;
  /** callId → original input JSON string, kept so Edit can build meta.diffs from it. */
  readonly callInputs = new Map<string, string>();
  /** callId → the seq onToolCall returned, so a re-fired block never appends `tool/call` twice. */
  readonly firedCalls = new Map<string, number>();
  /** callId → mapped tool name, so an inline result row knows which tool (and file) it belongs to. */
  readonly callNames = new Map<string, string>();

  /**
   * Fires onToolCall at most once per callId. The streaming and whole-message paths can both
   * reach the same tool_use block; a second append gives the client two `tool/call` starts for
   * one callId, which throws in ConversationNodeAssembler and stalls the whole event feed.
   */
  private fireToolCall(callId: string, toolName: string, input: string): number | undefined {
    const seen = this.firedCalls.get(callId);

    if (seen !== undefined) {
      return seen;
    }

    const seq = this.onToolCall?.(callId, toolName, input);

    if (seq !== undefined) {
      this.firedCalls.set(callId, seq);
      this.callInputs.set(callId, input);
    }

    return seq;
  }

  /** Every option is optional: a bare Translator shows tool activity, relays nothing and reports
   *  to no callbacks, which is what a one-shot call wants. */
  constructor({
    toolActivity = true,
    continueAfterLimit = false,
    throttleDelay = () => undefined,
    refusalAsFailure = false,
    timeZone,
    toolTextLimit = TOOL_TEXT_LIMIT,
    relay = false,
    dshIds,
    dshCalls,
    relayed,
    log,
    onToolCall,
    onToolResult,
    onResult,
    redact,
    onInit,
    onProgress,
    onModel,
    noteApiKey,
    onTask,
    onHookRun,
    hostLabel,
    settingsKey,
    via,
    statusNote,
  }: {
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
    onInit?: (
      commands: Array<string>,
      tools: Array<string>,
      pluginErrors?: Array<PluginLoadError>,
      pluginWarnings?: Array<PluginLoadError>,
    ) => void;
    onProgress?: (progress: TurnProgress) => void;
    onModel?: (rec: Omit<FallbackRecord, "sessionId" | "at">) => void;
    noteApiKey?: () => boolean;
    onTask?: (taskId: string, patch: LiveTaskPatch) => void;
    /** Every hook the CLI reports finished, clean ones included, for the Diagnostics tab's log. */
    onHookRun?: (run: HookRun) => void;
    /** The box a remote turn runs on, so a logged-out error names it, not this local host. */
    hostLabel?: string;
    /** Set when this turn's key came from a settings file, so a 401 is not about the login. */
    settingsKey?: SettingsKey;
    /** The router or gateway this turn goes to, when it is not Anthropic. */
    via?: string;
    /** What to append to a 5xx retry line from the Anthropic status page cache. */
    statusNote?: (httpStatus: number) => string;
  } = {}) {
    this.log = log ?? (() => {});
    this.unknownSeen = new Set(); // (where:type) already warned, so schema drift warns once, not per event
    this.toolActivity = toolActivity;
    this.continueAfterLimit = continueAfterLimit;
    this.throttleDelay = throttleDelay;
    this.limitResetAt = undefined;
    this.limitFailure = undefined;
    this.refusalAsFailure = refusalAsFailure;
    this.refusal = undefined;
    this.refusalFinal = false;
    this.refusalEnded = false;
    this.timeZone = timeZone;
    this.hostLabel = hostLabel;
    this.settingsKey = settingsKey;
    this.via = via;
    this.statusNote = statusNote;
    this.relay = relay; // dsh tool calls are relayed to dsh's own loop: hide Claude's view of them
    this.dshIds = dshIds ?? new Set(); // tool_use ids of dsh tools called over the MCP bridge
    // dsh tool_use id → name and arguments, for the row of a call dsh did not draw, and to tell
    // the bridge's own tools apart. Shared across a turn's steps like dshIds: a call can outlive
    // the step that drew it.
    this.dshCalls = dshCalls ?? new Map<string, DshCall>();
    this.relayed = relayed ?? new Set(); // dsh tool_use ids dsh ran natively; results not drawn here
    this.limit = toolTextLimit;
    this.index = 0;
    this.open = new Map(); // api block index → { index, blockType, text }
    this.sawPartial = false;
    this.streamedId = undefined;
    this.finished = false;
    this.denied = 0; // tool calls Claude Code refused because a non-interactive run cannot ask
    this.autoDenied = []; // reasons auto mode's classifier gave for the calls it blocked
    this.toolPending = false; // a tool_use block closed and its result has not arrived yet
    this.aborting = false; // dsh cancelled: the CLI's interrupt result finishes as aborted, not error
    this.onToolCall = onToolCall;
    this.onToolResult = onToolResult;
    this.onResult = onResult;
    this.redact = redact;
    this.onInit = onInit;
    this.onProgress = onProgress;
    this.onModel = onModel;
    this.noteApiKey = noteApiKey;
    this.onTask = onTask;
    this.onHookRun = onHookRun;
  }

  /** The delta chunk kind a block emits. Only a "text" block produces text-delta; any other block
   *  type produces reasoning-delta, so a block is text-delta only when its type is exactly text. */
  deltaType(block: TranslatorBlock): "text-delta" | "reasoning-delta" {
    return block.blockType === "text" ? "text-delta" : "reasoning-delta";
  }

  /** Warn once when a CLI event/block type is neither handled nor knowingly ignored, so a Claude
   *  Code stream-json schema change shows up loud in the log instead of as silently dropped output. */
  noteUnknown(where: string, type: string | null | undefined) {
    if (type === null || type === undefined) {
      return;
    }

    const key = `${where}:${type}`;

    if (this.unknownSeen.has(key)) {
      return;
    }

    this.unknownSeen.add(key);
    this.log(
      "warn",
      `unhandled Claude Code ${where} "${type}"; stream-json schema may have changed`,
    );
  }

  /** A block is announced on its first text. Claude emits thinking blocks that carry only a
   *  signature and never any text; announcing those eagerly draws an empty bubble. */
  startBlock(blockType: ContentBlockType, prefix = "") {
    const block: TranslatorBlock = { index: this.index++, blockType, text: "", started: false };

    return { block, events: prefix ? this.delta(block, prefix) : [] };
  }

  /** Text for a block, with its block-start ahead of the first non-empty piece. Empty in, empty out. */
  delta(block: TranslatorBlock, text: string): Array<StreamChunk> {
    if (!text) {
      return [];
    }

    block.text += text;
    this.saidText ||= block.blockType === "text" && text.trim() !== "";
    const events: Array<StreamChunk> = [];

    // Blocks are opened with "text", "reasoning" or "tool-call"; hidden ones never announce.
    if (!block.started && block.blockType !== "hidden") {
      block.started = true;
      events.push({ type: "block-start", index: block.index, blockType: block.blockType });
    }

    events.push({ type: this.deltaType(block), index: block.index, text });

    return events;
  }

  /** Close a block; one that never got text was never announced and closes silently. */
  endBlock(block: TranslatorBlock): Array<StreamChunk> {
    if (!block.started) {
      return [];
    }

    return [
      {
        type: "block-end",
        index: block.index,
        block:
          block.blockType === "text"
            ? { type: "text", text: block.text }
            : { type: "reasoning", text: block.text },
      },
    ];
  }

  /**
   * Record the turn's refusal, the first one that arrives: the system frame carries the category and
   * the CLI's sentence, and the error frame and the result that follow say only `refusal`. The code
   * is the one dsh-fallback-models switches models on, so a fallback chain can answer instead.
   */
  noteRefusal(category: string, said: string): void {
    if (this.refusal) {
      return;
    }

    const why = category ? ` (${category})` : "";
    this.refusal = {
      message: serverText("refusedReply", { why, said: said ? `: ${said}` : "" }),
      code: REFUSAL_CODE,
    };
  }

  /** Emit a whole block at once, block-start then delta then block-end, for text that arrives in one
   *  piece rather than streamed in fragments. */
  wholeBlock(blockType: ContentBlockType, text: string): Array<StreamChunk> {
    const { block, events } = this.startBlock(blockType);
    events.push(...this.delta(block, text), ...this.endBlock(block));

    return events;
  }

  /** `read`, for a frame whose fields may not be what this version knows: a Claude Code update that
   *  gives a field another type costs that frame and one log line, not the turn and the answer
   *  behind it. A `result` still throws, since a turn that skipped its end would wait for it. */
  translate(event: ClaudeEvent): Array<StreamChunk> {
    try {
      return this.read(event);
    } catch (error) {
      if (event.type === "result") {
        throw error;
      }

      const subtype = event.type === "system" ? ` ${event.subtype}` : "";
      this.noteUnknown(`event it could not read (${String(error)})`, `${event.type}${subtype}`);

      return [];
    }
  }

  /** Map one Claude Code stream-json event into the StreamChunks the client renders, or [] when the
   *  event carries nothing to show. Handshake and benign events return [], and the many system
   *  subtypes ride the reasoning lane so they read as model activity rather than as chat text. */
  private read(event: ClaudeEvent): Array<StreamChunk> {
    // Every frame of model output moves the stall clock the status row reads; the CLI's own line
    // watches its response length for the same purpose.
    if (event?.type === "stream_event" || event?.type === "assistant") {
      this.onProgress?.({ frame: true });
    }

    switch (event?.type) {
      case "system": {
        if (event.subtype === "init") {
          const names = commandNames(event.slash_commands);
          const tools: Array<string> = [];

          if (Array.isArray(event.tools)) {
            for (const t of event.tools) {
              const tool = stringOf(t);

              if (tool !== undefined) {
                tools.push(tool);
              }
            }
          }

          const pluginErrors = pluginErrorsOf(event.plugin_errors ?? null);
          const pluginWarnings = pluginErrorsOf(event.plugin_warnings ?? null);

          if (
            names.length > 0 ||
            tools.length > 0 ||
            pluginErrors.length > 0 ||
            pluginWarnings.length > 0
          ) {
            this.onInit?.(names, tools, pluginErrors, pluginWarnings);
          }

          // In -p mode an ANTHROPIC_API_KEY in the environment wins over the claude.ai login
          // (probed 2026-10-20 on 2.1.304: the init frame names the source and the turn billed
          // the key). dsh loads the launch folder's .env, so a key meant for another tool bills
          // here unseen; one reasoning line per process says so. The init frame repeats with
          // every user message, so the adapter's `noteApiKey` remembers the line on the process;
          // with no hook (a bare translator) the line draws. `apiKeyHelper` is a setting someone
          // chose and gets no line.
          if (event.apiKeySource === "ANTHROPIC_API_KEY" && (this.noteApiKey?.() ?? true)) {
            return this.wholeBlock("reasoning", serverText("apiKeyBilling"));
          }

          return [];
        }

        if (event.subtype === "thinking_tokens") {
          this.onProgress?.({ thinking: event.estimated_tokens ?? 0 });

          return this.thinkingTokens(event.estimated_tokens ?? 0);
        }

        // Compaction opens with a `status:"compacting"` frame, then a long silent stretch while the
        // CLI summarizes, then `compact_boundary` when done. Announce the start at once so the silence
        // is explained; the boundary line reports the result. A failed run gets neither boundary nor a
        // start it can pair with, so surface its error here. All of it rides the reasoning lane so it
        // reads as model activity in the UI, not as chat text the model appears to have typed.
        if (event.subtype === "status") {
          // The CLI's `stream_request_start`, written to stream-json once per API request right
          // before message_start (2.1.280, engine emitter at 205,236,415): the line's `requesting`.
          // A nested agent's request is not the line's; the frame carries no parent id in the probe,
          // so the last partial's owner decides (see the chunk 0 probe).
          if (event.status === "requesting") {
            if (!this.nested) {
              this.onProgress?.({ mode: "requesting" });
            }

            return [];
          }

          if (event.status === "compacting") {
            // The CLI repeats this frame every 30 s until the boundary, so the announcement is guarded
            // but the tick is not: a 141-second compaction was measured on 2026-09-14, and no other
            // frame arrives in that window to move the stall clock the status row reads.
            this.onProgress?.({ frame: true });

            if (this.compacting) {
              return [];
            }

            this.compacting = true;
            this.onProgress?.({ compacting: true });

            return this.wholeBlock("reasoning", serverText("compacting"));
          }

          if (event.compact_result === "failed") {
            this.compacting = false;
            this.onProgress?.({ compacting: false });

            return this.wholeBlock(
              "reasoning",
              serverText("compactFailed", {
                error: event.compact_error ?? serverText("unknownReason"),
              }),
            );
          }

          return [];
        }

        // Auto-memory traffic: one line each way, so the Memory button's count is explained.
        if (event.subtype === "memory_saved") {
          const paths = event.written_paths ?? [];
          const names = paths.map((f) => f.split(/[\\/]/).at(-1) ?? f).join(", ");

          return this.wholeBlock(
            "reasoning",
            `${event.verb ?? "Saved"} ${paths.length} ${paths.length === 1 ? "memory" : "memories"}${names ? `: ${names}` : ""}`,
          );
        }

        if (event.subtype === "memory_recall") {
          const n = event.memories?.length ?? 0;

          return n > 0
            ? this.wholeBlock("reasoning", `Recalled ${n} ${n === 1 ? "memory" : "memories"}`)
            : [];
        }

        // Hook lifecycle: this box runs dozens of hooks per tool call, so only a hook that failed,
        // was cancelled or exited non-zero gets a reasoning line; a clean run and hook_started are
        // silent. Outcome literals in the CLI are "success", "error" and "cancelled".
        if (event.subtype === "hook_response") {
          const exitCode = event.exit_code;

          const failed =
            (event.outcome !== undefined && event.outcome !== "success") ||
            (Number.isFinite(exitCode) && exitCode !== 0);

          const out = (event.output || event.stdout || event.stderr || "").trim();
          this.onHookRun?.({
            name: event.hook_name ?? "?",
            event: event.hook_event ?? "?",
            outcome: event.outcome ?? (failed ? "failed" : "success"),
            exitCode: Number.isFinite(exitCode) ? exitCode : undefined,
            output: out.length > HOOK_OUTPUT_LIMIT ? `${out.slice(0, HOOK_OUTPUT_LIMIT)}…` : out,
            at: Date.now(),
          });

          if (!failed) {
            return [];
          }

          const tail = Number.isFinite(exitCode) ? `exit ${exitCode}` : (event.outcome ?? "failed");

          return this.wholeBlock(
            "reasoning",
            `⚠ Hook ${event.hook_name ?? "?"} (${event.hook_event ?? "?"}) ${tail}${out ? `: ${clip(out)}` : ""}`,
          );
        }

        // Task frames from the CLI's built-in subagent runner. Each task_started opens a block (if it
        // has a task_id) so task_progress can append to it; task_started with no task_id emits the
        // closed one-line form. task_progress appends short lines when something changes (last_tool_name
        // or summary different from the last appended line). task_notification appends completion and
        // closes the block. background_tasks_changed is silent (list churn). On result, every open
        // task block is closed.
        if (event.subtype === "task_started") {
          const taskId = event.task_id;
          const startLine = `Task${event.is_backgrounded ? " (background)" : ""}: ${event.description ?? taskId ?? "?"}${event.subagent_type ? ` [${event.subagent_type}]` : ""}`;

          if (!taskId) {
            return this.wholeBlock("reasoning", startLine);
          }

          const { block, events } = this.startBlock("reasoning", startLine);
          this.taskBlocks.set(taskId, { block, lastSummary: undefined, lastToolName: undefined });
          this.onTask?.(taskId, {
            description: event.description ?? taskId,
            backgrounded: event.is_backgrounded === true,
            subagentType: event.subagent_type,
            status: "running",
          });

          return events;
        }

        if (event.subtype === "task_progress") {
          const taskId = event.task_id ?? "";
          const entry = this.taskBlocks.get(taskId);
          const tokens = event.usage?.total_tokens;

          // Above the block guard, like task_updated: a background task's count keeps climbing
          // after the turn that started it, when no translator holds its block.
          if (taskId && typeof tokens === "number") {
            this.onTask?.(taskId, { tokens });
          }

          if (!entry) {
            return [];
          }

          const summary = (event.summary ?? "").trim();
          const toolName = event.last_tool_name ?? "";
          // The CLI rewrites `description` per step ("Running Count lines in src/process.ts",
          // probed 2026-10-21 on 2.1.306) while the tool name stays "Bash", so the step line is
          // the one a reader follows; the model-written summary comes with the option on and
          // only now and then. Each is drawn once per change.
          const description = (event.description ?? "").trim();
          const summaryChanged = summary && summary !== entry.lastSummary;
          const toolNameChanged = toolName && toolName !== entry.lastToolName;

          const descriptionChanged =
            description && description !== entry.lastDescription && description !== summary;

          if (!summaryChanged && !toolNameChanged && !descriptionChanged) {
            return [];
          }

          const lines: Array<string> = [];

          if (toolNameChanged) {
            let toolLine = clip(toolName);

            // The CLI's task usage is a running total, not an input/output split (2.1.333 sends
            // `usage: {total_tokens, tool_uses, duration_ms}`).
            if (typeof tokens === "number" && tokens > 0) {
              toolLine += ` · ${tokens}t`;
            }

            lines.push(toolLine);
            entry.lastToolName = toolName;
          }

          if (descriptionChanged) {
            lines.push(clip(description));
            entry.lastDescription = description;
          }

          if (summaryChanged) {
            lines.push(clip(summary));
            entry.lastSummary = summary;
          }

          return this.delta(entry.block, `\n${lines.join("\n")}`);
        }

        if (event.subtype === "task_notification") {
          const taskId = event.task_id ?? "";
          const entry = this.taskBlocks.get(taskId);
          // A report handed back as a message leaves `summary` saying only that; the report, and
          // the CLI's warning about it when there is one, is what the line should show.
          const report = event.handback_report;
          const handedRaw = [report?.warning, report?.text].filter(Boolean).join(" ").trim();
          // A report is whatever the subagent wrote, so it is masked like a tool result is.
          const handed = this.redact ? this.redact(handedRaw) : handedRaw;
          const summary = handed || (event.summary ?? "").trim();

          const tokens = event.usage?.total_tokens;

          // A subagent that ended a turn and now waits on agents it started is not done: the
          // notification says `completed`, but its `summary` is no result and the real end comes
          // in a later frame (the CLI's own description of `waiting_on_agents`, 2.1.333). The
          // row stays live and the block stays open for that end.
          if (event.waiting_on_agents === true) {
            if (taskId !== "") {
              const waiting: LiveTaskPatch = { waiting: true };

              if (typeof tokens === "number") {
                waiting.tokens = tokens;
              }

              this.onTask?.(taskId, waiting);
            }

            return entry ? this.delta(entry.block, `\n${serverText("taskWaiting")}`) : [];
          }

          const completionLine = serverText("taskLine", {
            status: taskStatus(event.status ?? "done"),
            detail: summary ? clip(summary) : taskId || "?",
          });

          const ended: LiveTaskPatch = { status: event.status ?? "completed" };

          if (typeof tokens === "number") {
            ended.tokens = tokens;
          }

          if (!entry) {
            if (taskId !== "") {
              this.onTask?.(taskId, ended);
            }

            return this.wholeBlock("reasoning", completionLine);
          }

          const events: Array<StreamChunk> = [];
          events.push(
            ...this.delta(entry.block, `\n${completionLine}`),
            ...this.endBlock(entry.block),
          );
          this.taskBlocks.delete(taskId);
          this.onTask?.(taskId, ended);

          return events;
        }

        // task_updated carries the transitions a notification never sends: a task that dies, is
        // killed or is paused. Without it a dead task's block stays open until the result frame
        // force-closes it at the end of the turn.
        if (event.subtype === "task_updated") {
          const entry = this.taskBlocks.get(event.task_id ?? "");
          const patch = event.patch ?? {};
          const status = typeof patch.status === "string" ? patch.status : "";

          // Above the block guard: a background task outlives the turn that started it, the next
          // turn's translator has no block for it, and its status is still the live list's.
          // A command moved to the background mid-run says so here and nowhere else.
          const backgrounded = patch.is_backgrounded;

          if (event.task_id && (status || backgrounded !== undefined)) {
            this.onTask?.(event.task_id, { status: status || undefined, backgrounded });
          }

          if (!entry || !status || status === entry.lastStatus) {
            return [];
          }

          entry.lastStatus = status;

          if (!TASK_TERMINAL.has(status)) {
            // Only a pause is worth a line: pending and running are the states it passes through.
            return status === "paused"
              ? this.delta(entry.block, `\n${serverText("taskPaused")}`)
              : [];
          }

          const error = typeof patch.error === "string" ? patch.error.trim() : "";

          const events = this.delta(
            entry.block,
            `\n${error ? serverText("taskLine", { status: taskStatus(status), detail: clip(error) }) : serverText("taskEnded", { status: taskStatus(status) })}`,
          );

          events.push(...this.endBlock(entry.block));
          this.taskBlocks.delete(event.task_id ?? "");

          return events;
        }

        // The CLI re-sends the whole command catalog when a skill or custom command appears
        // mid-session; the bridge's copy is otherwise stale until the next spawn. Correctness, not
        // display, so it draws nothing.
        if (event.subtype === "commands_changed") {
          const names = commandNames(event.commands);

          if (names.length > 0) {
            this.onInit?.(names, []);
          }

          return [];
        }

        // A silent switch to a weaker model during a long unattended run is invisible otherwise.
        if (event.subtype === "model_fallback") {
          const from = event.original_model ?? "";
          const to = event.fallback_model ?? "";
          const pair = from && to ? `: ${from} → ${to}` : from || to ? `: ${from || to}` : "";
          const why = event.trigger ? ` (${event.trigger})` : "";
          const said = (event.content ?? "").trim();
          this.onModel?.({ kind: "model_fallback", from, to, content: said || undefined });

          return this.wholeBlock(
            "reasoning",
            said ? `⚠ ${clip(said)}` : `⚠ ${serverText("modelFallback")}${pair}${why}`,
          );
        }

        // The safety classifier flagged the message and the turn fell back to a safer model. This is
        // the Fable→Opus safeguard switch; it rides the reasoning lane like every other system line.
        if (event.subtype === "model_refusal_fallback") {
          const from = event.original_model ?? "";
          const to = event.fallback_model ?? "";
          const cat = (event.api_refusal_category ?? "").trim();
          const said = (event.content ?? "").trim();
          this.onModel?.({
            kind: "model_refusal_fallback",
            from,
            to,
            direction: event.direction,
            scope: event.scope,
            category: cat || undefined,
            content: said || undefined,
          });
          const pair = from && to ? `: ${from} → ${to}` : from || to ? `: ${from || to}` : "";
          const why = cat ? ` (${cat} safeguard)` : "";

          return this.wholeBlock(
            "reasoning",
            said ? `⚠ ${clip(said)}` : `⚠ ${serverText("modelSwitched")}${pair}${why}`,
          );
        }

        // Flagged, and no fallback ran: the turn ends on a refusal. A `result` frame follows on its
        // own, so nothing is awaited here; this line is the record of why the turn stopped.
        if (event.subtype === "model_refusal_no_fallback") {
          const from = event.original_model ?? "";
          const cat = (event.api_refusal_category ?? "").trim();
          // `||`: the CLI sends `content: ""` on this path and the sentence in the explanation.
          const said = (event.content || event.api_refusal_explanation || "").trim();
          this.noteRefusal(cat, said);
          this.refusalFinal = true;
          this.onModel?.({
            kind: "model_refusal_no_fallback",
            from,
            to: "",
            category: cat || undefined,
            content: said || undefined,
          });

          // Under refusalAsFailure nothing is drawn: any chunk past block-start commits the attempt,
          // and a committed attempt is one a fallback plugin (dsh-fallback-models) will not retry.
          // The failure the result frame ends the turn with carries the same words.
          if (this.refusalAsFailure) {
            return [];
          }

          const why = cat ? ` (${cat} safeguard)` : "";

          return this.wholeBlock(
            "reasoning",
            said
              ? `⛔ ${clip(said)}`
              : `⛔ ${from ? serverText("requestBlockedOn", { from }) : serverText("requestBlocked")}${why}`,
          );
        }

        // The usage-credit / switch-default gate (secondary to the refusal frames). The CLI's own
        // `content` is the whole line ("Switched to X — now your default model · …").
        if (event.subtype === "model_consent_fallback") {
          const from = event.original_model_name || event.original_model || "";
          const to = event.fallback_model ?? "";
          const said = (event.content ?? "").trim();
          this.onModel?.({
            kind: "model_consent_fallback",
            from,
            to,
            direction: event.persisted_as_default === true ? "sticky" : "revert",
            scope: "session",
            content: said || undefined,
          });
          const pair = from && to ? `: ${from} → ${to}` : from || to ? `: ${from || to}` : "";

          return this.wholeBlock(
            "reasoning",
            said ? `⚠ ${clip(said)}` : `⚠ ${serverText("modelSwitched")}${pair}`,
          );
        }

        // The loop's own banner. This box runs many hooks and `info` is documented as transcript
        // only, so only a suggestion or worse is drawn, plus anything that ended the turn early,
        // whatever its level, since a turn stopping without explanation is the confusing case.
        if (event.subtype === "informational") {
          const said = (event.content ?? "").trim();
          const loud = event.level === "suggestion" || event.level === "warning";

          if (!said || (!loud && !event.prevent_continuation)) {
            return [];
          }

          const stopped = event.prevent_continuation ? "⛔ " : "⚠ ";

          return this.wholeBlock("reasoning", `${stopped}${clip(said)}`);
        }

        // A denial as it happens, with the reason. The result frame still reports the count at the
        // end of the turn; this is the only place the CLI says which rule refused and why.
        if (event.subtype === "permission_denied") {
          const tool = clip(event.tool_name || "tool");

          const reason =
            typeof event.decision_reason === "string"
              ? event.decision_reason
              : (event.message ?? "");

          const why = reason.trim();

          return this.wholeBlock(
            "reasoning",
            `⚠ ${serverText("denied", { tool })}${why ? `: ${clip(why)}` : ""}`,
          );
        }

        if (event.subtype === "background_tasks_changed") {
          return [];
        }

        // The CLI retries a failed API call by itself (up to max_retries, backing off). Without a
        // line here the turn looks like it is working while nothing happens: dsh only sees silence
        // and keeps the spinner verb. Worded like the CLI's own retry banner: the error, the wait,
        // the reset time when a usage limit is the cause, and the attempt count.
        if (event.subtype === "api_retry" || event.subtype === "api_error") {
          const word = typeof event.error === "string" ? event.error : "";

          const err =
            typeof event.error === "string"
              ? { status: event.error_status ?? undefined }
              : (event.error ?? {});

          const wait = Math.round((event.retry_delay_ms ?? 0) / 1000);
          const resetsAt = err.rate_limits?.resets_at;

          const reset = Number.isFinite(resetsAt)
            ? ` (${serverText("resets", { when: resetClock((resetsAt ?? 0) * 1000, this.timeZone) })})`
            : "";

          // api_error is the same failure without the retry framing, and it alone says whether the
          // connection itself is down. That is worth naming, since it reads as the model hanging.
          const down = err.is_network_down
            ? ` · ${serverText("networkDown")}`
            : err.connection
              ? ` · ${err.connection}`
              : "";

          const head =
            err.formatted ??
            err.message ??
            (word
              ? serverText("apiError")
              : `${serverText("apiError")} ${err.status ?? ""}`.trim());

          // Last, as a phone cuts the end of the line: the wait and the count say more there.
          const cause = word
            ? [err.status, word === "unknown" ? "" : word.replaceAll("_", " ")].filter(Boolean)
            : [];

          const why = cause.length > 0 ? ` · ${cause.join(" ")}` : "";

          const retrying = event.subtype === "api_retry" || event.retry_delay_ms !== undefined;

          const tail = retrying
            ? ` · ${serverText("retryingIn", { s: String(wait) })}${reset} · ${serverText("attempt", { n: String(event.attempt ?? "?"), max: String(event.max_retries ?? "?") })}`
            : reset;

          // A 5xx (529 included) is Anthropic's side; the status page can say whether it is known.
          const code = err.status ?? 0;
          const status = code >= 500 ? (this.statusNote?.(code) ?? "") : "";

          return this.wholeBlock("reasoning", `⚠ ${head}${down}${tail}${why}${status}`);
        }

        // Claude Code compacted its own context (auto or /compact). One line so the user knows
        // why the model may have lost detail; every other system subtype is handshake noise.
        if (event.subtype !== "compact_boundary") {
          return [];
        }

        this.compacting = false; // re-arm: a second compaction in the same turn announces again
        this.onProgress?.({ compacting: false });
        const meta = event.compact_metadata ?? {};
        const how = serverText(meta.trigger === "manual" ? "compactManual" : "compactAuto");
        // `post_tokens` and `duration_ms` are optional in the CLI's own schema, and the boundary
        // frame has arrived here with neither. "after" only reads as a pair with "before", so it
        // is skipped when the CLI withheld the first number. The summary itself never reaches us:
        // the CLI feeds it straight into the next prompt and does not put it on the stream.
        const parts = [how];

        if (Number.isFinite(meta.pre_tokens)) {
          parts.push(serverText("tokensBefore", { n: String(meta.pre_tokens) }));

          if (Number.isFinite(meta.post_tokens)) {
            parts.push(serverText("tokensAfter", { n: String(meta.post_tokens) }));
          }
        }

        if (Number.isFinite(meta.duration_ms)) {
          parts.push(`${(Number(meta.duration_ms) / 1000).toFixed(1)}s`);
        }

        return this.wholeBlock(
          "reasoning",
          `✓ ${serverText("compacted", { parts: parts.join(serverText("listSep")) })}`,
        );
      }

      case "tool_progress":
        return this.toolProgress(event);
      case "stream_event":
        // A nested agent's frames are tagged; its tokens belong to no step of ours, and the result
        // frame this is reconciled against excludes them too.
        return this.partial(
          event.event ?? { type: "" },
          (event.parent_tool_use_id ?? undefined) !== undefined,
        );
      case "assistant":
        // A subagent's refusal is its own; only the conversation's own reply ends the turn.
        if (event.message?.stop_reason === "refusal" && !event.parent_tool_use_id) {
          this.noteRefusal("", "");

          // The CLI's error text for the refusal; drawn, it would commit the attempt (see above).
          if (this.refusalAsFailure) {
            return [];
          }
        }

        if (event.is_api_error_message === true && !event.parent_tool_use_id) {
          return this.failureSentence(event.message?.content ?? [], event.message?.id);
        }

        return this.assistant(
          event.message?.content ?? [],
          event.parent_tool_use_id,
          event.message?.id,
        );
      case "user": {
        // Text the CLI wrote itself carries no tool result: nothing to draw, and no call answered.
        const content = event.message?.content ?? [];
        // The test gate's block reason, which the CLI hands Claude as user text: one line in the
        // turn where Claude goes back to work. Any other Stop hook's feedback stays unshown. The
        // CLI sends that text as a plain string (2.1.332), not as a block array, so both shapes
        // are read before the array-only path below.
        const first = Array.isArray(content) ? content[0] : undefined;

        const text =
          typeof content === "string"
            ? content
            : first?.type === "text" && typeof first.text === "string"
              ? first.text
              : undefined;

        const gate =
          event.isSynthetic === true && text !== undefined ? gateNoteOf(text) : undefined;

        if (gate) {
          return this.wholeBlock(
            "reasoning",
            serverText("testGateFixing", {
              attempt: String(gate.attempt),
              tries: String(gate.tries),
            }),
          );
        }

        if (!Array.isArray(content)) {
          return [];
        }

        return this.toolResults(
          content,
          event.parent_tool_use_id,
          event.tool_use_result?.handbackReport?.text,
        );
      }

      case "result": {
        this.finished = true;
        const events: Array<StreamChunk> = [];

        // Close any open task blocks that were never notified (process killed, turn cancelled).
        for (const [, entry] of this.taskBlocks) {
          events.push(...this.endBlock(entry.block));
        }

        this.taskBlocks.clear();

        // Same for a call that never reported a result: its block would otherwise stay open.
        for (const [, entry] of this.heartbeatBlocks) {
          events.push(...this.endBlock(entry.block));
        }

        this.heartbeatBlocks.clear();
        events.push(...this.endThinking());
        this.closeThinking();

        if (!event.is_error) {
          events.push(...this.drawFailureText());
        }

        if (this.denied > 0 && !event.is_error) {
          const n = this.denied;
          events.push(
            ...this.wholeBlock(
              "text",
              `\n\n_${serverText(n === 1 ? "deniedCallsOne" : "deniedCallsOther", { n: String(n) })}_`,
            ),
          );
        }

        if (this.autoDenied.length > 0 && !event.is_error) {
          const n = this.autoDenied.length;
          const reasons = [...new Set(this.autoDenied)].join(", ");
          events.push(
            ...this.wholeBlock(
              "text",
              `\n\n_${serverText(n === 1 ? "autoBlockedOne" : "autoBlockedOther", { n: String(n), reasons })}_`,
            ),
          );
        }

        if (event.usage) {
          // Kept, not emitted: `takeStepUsage` spends it only if this turn streamed no partials.
          this.resultUsage = event.usage;
          this.onProgress?.({ output: event.usage.output_tokens ?? 0 });
        }

        // Per-turn accounting: forward the summary to the adapter's ring buffer.
        // The CLI emits these on the result frame; they may not be in every schema version, and
        // `Number` of a missing one is NaN, which the checks below read as absent.
        const e = event;

        const totalCost = Number(e.total_cost_usd);
        const durationMs = Number(e.duration_ms);
        const apiMs = Number(e.duration_api_ms);

        if (Number.isFinite(totalCost) || Number.isFinite(durationMs)) {
          const record: TurnRecord = {
            at: Date.now(),
            costUsd: Number.isFinite(totalCost) ? totalCost : 0,
            durationMs: Number.isFinite(durationMs) ? durationMs : 0,
            apiMs: Number.isFinite(apiMs) ? apiMs : 0,
            turns: Number.isFinite(Number(e.num_turns)) ? Number(e.num_turns) : 0,
            input: event.usage?.input_tokens ?? 0,
            output: event.usage?.output_tokens ?? 0,
            cacheRead: event.usage?.cache_read_input_tokens ?? 0,
            cacheWrite: event.usage?.cache_creation_input_tokens ?? 0,
          };

          if (!Number.isFinite(totalCost)) {
            record.noTotals = true;
          }

          // The frame names the calls a rule refused without ever naming the rule: `tool_name`,
          // `tool_use_id` and `tool_input`, nothing else. Only the rule-shaped label is kept, since
          // the record is written to disk and a tool input carries file contents and secrets.
          // Off the wire: the list is checked by Array.isArray, and each member is used only
          // through `?.` and `??`, so a frame of another shape, a null member included, yields the
          // bare tool name rather than throwing.
          const denied = event.permission_denials;

          if (Array.isArray(denied)) {
            const labels = new Set<string>();

            for (const call of denied) {
              labels.add(suggestRule(call?.tool_name ?? "", call?.tool_input ?? {}));
            }

            if (labels.size > 0) {
              record.denials = [...labels];
            }
          }

          // Kept out of `record`, which is written to disk: the reply is read only by a phone
          // notice the person opted in to, and is masked like a tool result first.
          const reply = stringOf(e.result);
          this.onResult?.(record, {
            failed: e.is_error === true,
            reply: reply !== undefined && this.redact ? this.redact(reply) : reply,
          });
        }

        this.limitRefused = event.is_error === true && event.api_error === "usage_limit_reached";
        this.throttled = this.via === undefined && isThrottled(event);

        // What the last step spent, before the chunk that ends the stream: dsh fails a stream that
        // emits anything "after terminal finish", and this frame is what closes the final step of
        // every turn. The adapter's own call after this one then finds nothing left to spend.
        const stepUsage = this.takeStepUsage();

        // A rejection that named no reset, on a turn the CLI itself ended as an error, is the API
        // throttling requests and not a plan window: the result carries the CLI's own sentence
        // ("Server is temporarily limiting requests (not your usage limit)"), and that is what the
        // turn reports. Seen 2026-11-10 with eleven Opus subagents started at once.
        const limit =
          this.limitFailure?.providerRetryAfterMs === undefined && event.is_error
            ? undefined
            : this.limitFailure;

        if (event.stop_reason === "refusal") {
          this.noteRefusal("", "");
        }

        const refused =
          this.refusalAsFailure && (this.refusalFinal || event.stop_reason === "refusal")
            ? this.refusal
            : undefined;

        // A refused attempt's usage is not sent under refusalAsFailure: a usage chunk commits the
        // attempt, and dsh-fallback-models retries on another model only an uncommitted one. Its
        // tokens go unreported to dsh, which is the price of letting the fallback answer.
        this.refusalEnded = refused !== undefined && !this.aborting && !limit;

        if (!this.refusalEnded) {
          events.push(...stepUsage);
        }

        events.push({
          type: "finish",
          reason: this.aborting
            ? { kind: "aborted", failure: { message: "aborted", code: "ABORTED" } }
            : limit
              ? { kind: "error", failure: limit }
              : refused
                ? { kind: "error", failure: refused }
                : this.withThrottleWait(
                    finishReason(
                      event,
                      this.hostLabel,
                      this.routerOnly,
                      this.settingsKey,
                      this.via,
                    ),
                  ),
        });

        return events;
      }

      case "rate_limit_event": {
        // Emitted on every run. Status is allowed | allowed_warning | rejected (SDK types);
        // only "rejected" is a limit. allowed_warning means "near the cap", the turn goes on.
        // Treating it as an error ended turns early and dsh's retry re-sent the prompt.
        const info = event.rate_limit_info ?? {};
        const status = info.status ?? "allowed";

        if (status !== "rejected") {
          return [];
        }

        // Extra usage on and not itself exhausted: the request went through on credits. The CLI
        // shows no limit here, so neither does the turn.
        const covered =
          info.isUsingOverage === true ||
          info.overageStatus === "allowed" ||
          info.overageStatus === "allowed_warning";

        if (covered) {
          return [];
        }

        // With credits used up too, either reset lets Claude go on: the plan's window reopens, or the
        // credits renew. The CLI names the plan's, and the credits' can be a week later.
        const resets = [
          info.resetsAt,
          info.overageStatus === "rejected" ? info.overageResetsAt : undefined,
        ].flatMap((at) => (at !== undefined && at * 1000 > Date.now() ? [at * 1000] : []));

        const resetAt = resets.length > 0 ? Math.min(...resets) : 0;
        const resetMs = resetAt - Date.now();

        if (resetMs > 0) {
          this.limitResetAt = resetAt;
        }

        // Right after this frame the CLI sends its own sentence as a synthetic assistant message
        // ("You've reached your Fable limit. Switch to another model, or manage usage credits at
        // …"), then the result frame. That message is the only authority on what went wrong, so
        // the turn does not end here: it is relayed as text (`failureSentence`), and this failure
        // rides the result.
        // The cause may be a cap, an org setting or an outage, but the user reads the CLI's
        // own words, and this row adds only which window it was and when it reopens.
        const name = serverText(LIMIT_NAMES.get(info.rateLimitType ?? "") ?? "limitUsage");

        const clock =
          resetMs > 0
            ? ` · ${serverText("resets", { when: resetClock(resetAt, this.timeZone) })}`
            : "";

        const waiting =
          resetMs > 0 && this.continueAfterLimit ? ` · ${serverText("continuingAtReset")}` : "";

        // dsh retries a RATE_LIMIT within half a second unless it is told how long to wait. With no
        // reset ahead there is nothing to tell it, and the retry reopens a step whose prompt Claude
        // already has: the turn then died as "no user message" and hid this failure.
        const failure: LlmFailure & { providerRetryAfterMs?: number } = {
          message: `${serverText("hitLimit", { name })}${clock}${waiting}`,
          code: resetMs > 0 ? "RATE_LIMIT" : "PROVIDER_ERROR",
        };

        if (resetMs > 0) {
          failure.providerRetryAfterMs = resetMs;
        }

        this.limitFailure = failure;

        return [];
      }

      default:
        if (!BENIGN_EVENTS.has(event?.type)) {
          this.noteUnknown("event", event?.type);
        }

        return [];
    }
  }

  /** A throttled turn's failure with the wait that follows it, so the chat does not look given up. */
  private withThrottleWait(reason: FinishReason): FinishReason {
    const delay = this.throttled && this.continueAfterLimit ? this.throttleDelay() : undefined;

    if (delay === undefined || reason.kind !== "error") {
      return reason;
    }

    const waiting = serverText("continuingIn", { min: String(Math.round(delay / 60_000)) });
    const message = `${reason.failure.message} · ${waiting}`;

    return { ...reason, failure: { ...reason.failure, message } };
  }

  /** One summed usage chunk for the step that is ending, or nothing when none can be proven.
   *
   *  Called once per `stream()` call, right before its `finish`. The result frame is only a
   *  fallback: it carries the whole turn's usage, so on a turn of several steps charging it to
   *  whichever step happened to see it is what left every other step with no sample at all, and
   *  `deriveTurnTokenUsage` drops the turn's pill unless every step has one. */
  takeStepUsage(): Array<StreamChunk> {
    const summed = this.sawUsageDelta ? usageEvent(this.stepUsage) : undefined;

    // No partials on the wire: an older CLI without `--include-partial-messages`, where the result
    // frame is the only usage there is and the multi-step turn stays unprovable as it is today.
    const fallback =
      summed === undefined && this.resultUsage !== undefined
        ? usageEvent(this.resultUsage)
        : undefined;

    // Both sources are spent whichever one answered. The last step of a turn sees the deltas *and*
    // the result frame, so leaving the unused one behind let the adapter's own call at the step's
    // end fire a second chunk, a duplicate, and after the terminal finish this frame already
    // emitted. dsh fails a stream for either.
    this.stepUsage = {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      reasoning_tokens: 0,
    };
    this.sawUsageDelta = false;
    this.resultUsage = undefined;
    const chunk = summed ?? fallback;

    return chunk === undefined ? [] : [chunk];
  }

  // SAFETY: ev is ClaudeStreamPartial from Claude Code stream-json protocol
  /** Fold one streaming partial frame into translator state and return the chunks it renders, or [].
   *  Only content_block frames open or append a block; message_delta feeds the running usage count
   *  the status row reads rather than drawing, and skips a nested agent so its tokens are not added. */
  partial(ev: ClaudeStreamPartial, subagent = false) {
    this.nested = subagent;

    switch (ev.type) {
      case "message_start": {
        this.sawPartial = true;
        // Which message is being streamed, so the echo of *this* message can be dropped without
        // dropping a different one. See `assistant`.
        this.streamedId = ev.message?.id;
        this.open.clear();

        // A nested agent's message (the CLI's Task tool) is not the line's: the parent's Task is
        // still in flight, so the flag holds, and its calls never enter the set, so clearing here
        // would drop the parent's still-open calls (a Task beside a Bash).
        if (!this.nested) {
          this.setToolPending(false);
          this.calls.clear();
          this.dshBlocks.clear(); // block indexes restart per message; a nested one keeps the line's
          this.streaming = true;
          // The API is answering this turn, so a limit seen before was not the turn's: a subagent on
          // another model hit it, or a retry got through. Kept, it failed a turn that finished and
          // armed a wait for a session with nothing to continue.
          this.limitFailure = undefined;
          this.limitResetAt = undefined;
        }

        // One whitespace token at the step's first message_start, the response's first byte. dsh
        // times a step's first token off the first non-empty delta in its stream, and this plugin
        // streamed none for a silent think (Fable) until the counter's first mark, a thousand
        // tokens in, and none at all for a message that went straight to a tool call, whose block
        // lands whole at its stop: a 23 s step read as 23 s to first token, 0.3 s of decode and
        // 3,980 tokens a second (2026-09-23). dsh draws no block whose text trims to nothing.
        let marker: Array<StreamChunk> = [];

        if (!this.tokened && !this.nested) {
          this.tokened = true;
          const opened = this.startBlock("reasoning", " ");
          marker = [...opened.events, ...this.endBlock(opened.block)];
        }

        this.closeThinking();

        return [...this.endThinking(), ...marker];
      }

      case "content_block_start":
        return this.openBlock(ev.index ?? -1, ev.content_block ?? {});
      case "content_block_delta": {
        const block = this.open.get(ev.index ?? -1);
        // Hidden native-tool blocks still need their input JSON accumulated.
        const apiIndex = ev.index ?? -1;
        const cbMeta = this.cbMeta.get(apiIndex);

        if (cbMeta && ev.delta?.partial_json !== undefined) {
          const partial = ev.delta?.partial_json ?? "";

          // Store accumulated input on the meta so content_block_stop can emit tool/call.
          if (!cbMeta.id) {
            return [];
          }

          const existing = this.callInputs.get(cbMeta.id);
          this.callInputs.set(cbMeta.id, (existing ?? "") + partial);

          return [];
        }

        const dshCall = this.dshCalls.get(this.dshBlocks.get(apiIndex) ?? "");

        if (dshCall && ev.delta?.partial_json !== undefined) {
          dshCall.args += ev.delta.partial_json;

          return [];
        }

        if (!block || block.index < 0) {
          return [];
        }

        const d = ev.delta ?? {};
        const text = d.text ?? d.thinking ?? d.partial_json ?? "";

        return this.delta(block, text);
      }

      case "content_block_stop": {
        const block = this.open.get(ev.index ?? -1);

        if (!block) {
          return [];
        }

        const apiIndex = ev.index ?? -1;
        // Native tool: its input is now complete. Either hand it to the dsh session (onToolCall)
        // or draw it inline as a formatted markdown block that rides this turn's ordered stream.
        const cbMeta = this.cbMeta.get(apiIndex);
        let inlineCall: Array<StreamChunk> = [];

        if (cbMeta?.id) {
          this.cbMeta.delete(apiIndex);
          // Hidden blocks accumulate input via callInputs in the delta handler; live blocks use block.text.
          const input = this.callInputs.get(cbMeta.id) ?? block.text;

          const mapped = nativeToolName(cbMeta.name ?? "") ?? cbMeta.name ?? "";

          // Gate on the id, never on the input: a tool called with no arguments (`ExitPlanMode`,
          // `ListMcpResources`, any MCP tool called with `{}`) streams one `input_json_delta`
          // carrying `""`, and skipping the call for it left the result frame firing alone.
          // That frame only looks up the id, and that orphan is what the assembler throws on.
          const args = input || "{}";

          if (this.onToolCall) {
            this.fireToolCall(cbMeta.id, mapped, args);
          } else {
            // Inline: keep input+name so the result row can format itself, and draw the call now.
            this.callInputs.set(cbMeta.id, args);
            this.callNames.set(cbMeta.id, mapped);
            inlineCall = this.wholeBlock("text", formatToolCall(mapped, args));
          }
        }

        this.open.delete(apiIndex);
        this.dshBlocks.delete(apiIndex);
        // A finished tool_use block means the CLI is now running that tool: no stream events until
        // its result arrives, however long it takes. Callers read this to pause their idle timer.
        this.setToolPending(block.tool === true);
        // The estimate resets at the next content_block_start, so the counter ends with its block.
        let done: Array<StreamChunk> = [];

        if (block === this.thinkingBlock) {
          done = this.endThinking();
          this.closeThinking();
        }

        const tail = block.index < 0 ? done : [...done, ...this.endBlock(block)];

        return [...tail, ...inlineCall];
      }

      default:
        // `message_delta` is the only frame carrying usage while the turn is still running: the
        // `result` frame reports it too, but not until the turn is over, which is too late for a
        // status row that exists to say what is happening now. Measured on 2.1.268: one per
        // assistant message, so the figure climbs a step per tool step. Nothing is rendered from
        // it. It feeds the running count and the frame stays bookkeeping otherwise.
        if (ev?.type === "message_delta") {
          // Off the wire: every field used is checked as a number below, so a frame of another
          // shape counts nothing rather than throwing.
          const u = ev.usage;
          const out = countOf(u?.output_tokens);

          if (out > 0) {
            this.turnOutput += out;
            this.onProgress?.({ output: this.turnOutput });
          }

          if (u !== undefined && !subagent) {
            // Measured on 2.1.270: the four counters summed over a turn's `message_delta` frames
            // equal the result frame's to the token, thinking included. Subagent messages are left
            // out because the result frame leaves them out too, and the two have to agree.
            this.sawUsageDelta = true;
            this.stepUsage.output_tokens += out;

            // The latest call's prompt is the context as it stands; a frame without one (none
            // seen, but a delta that reports output only would do it) leaves the last call's.
            const prompt =
              countOf(u.input_tokens) +
              countOf(u.cache_read_input_tokens) +
              countOf(u.cache_creation_input_tokens);

            if (prompt > 0) {
              this.stepUsage.input_tokens = countOf(u.input_tokens);
              this.stepUsage.cache_read_input_tokens = countOf(u.cache_read_input_tokens);
              this.stepUsage.cache_creation_input_tokens = countOf(u.cache_creation_input_tokens);
            }

            // Passed straight to `countOf`, which yields 0 for anything that is not a positive
            // number, so a frame of another shape adds nothing.
            this.stepUsage.reasoning_tokens += countOf(u.output_tokens_details?.thinking_tokens);
          }

          return [];
        }

        // The CLI's line goes to `tool-use` at message_stop whatever the message held; the belt in
        // setToolPending covers a relay step that exits before this frame is read.
        if (ev?.type === "message_stop" && !this.nested) {
          this.streaming = false;
          this.dropCutCalls();
          this.onProgress?.({ mode: "tool-use" });
        }

        if (!BENIGN_PARTIALS.has(ev?.type)) {
          this.noteUnknown("stream event", ev?.type);
        }

        return [];
    }
  }

  /** Forget the calls whose blocks never closed although their message has: the connection was lost
   *  while one was being written, and the CLI asks again in a new message instead of running it.
   *  That message counts its blocks from 0, so the one closing at a kept index drew the cut call
   *  with half its arguments, and a dsh call kept as outstanding held up every later relay batch. */
  private dropCutCalls(): void {
    for (const { id } of this.cbMeta.values()) {
      this.callInputs.delete(id ?? "");
    }

    this.cbMeta.clear();

    for (const id of this.dshBlocks.values()) {
      this.dshIds.delete(id);
      this.dshCalls.delete(id);
    }

    this.dshBlocks.clear();
  }

  /** Tracks content_block metadata for native-tool blocks whose input we collect via deltas. */
  readonly cbMeta = new Map<number, { id?: string; name?: string }>();

  /** Open the per-index block for a content_block_start frame and return its start events, or [] when
   *  the block is hidden. Native-tool input is accumulated until its stop frame, and a dsh tool under
   *  relay stays hidden, so only visible text, thinking and tool rows get a block-start. */
  openBlock(apiIndex: number, cb: { type?: string; id?: string; name?: string }) {
    let opened: { block: TranslatorBlock; events: Array<StreamChunk> };

    if (cb.type === "text") {
      opened = this.startBlock("text");

      if (!this.nested) {
        this.onProgress?.({ mode: "responding" });
      }
    } else if (cb.type === "thinking") {
      opened = this.startBlock("reasoning");
      this.thinkingBlock = opened.block;
      // The status row's "thinking" is the block being open, the way the CLI's own spinner mode
      // works, not the estimate frames being fresh: Fable-class thinking streams no text, and its
      // estimate frames come every 50 tokens or so, which on a slow think is seconds apart.
      this.onProgress?.(
        this.nested ? { thinkingOpen: true } : { thinkingOpen: true, mode: "thinking" },
      );
    } else if (cb.type === "tool_use") {
      // The CLI's `tool-input`, drawn the same as responding: right-to-left sweep, down arrow.
      if (!this.nested) {
        this.onProgress?.({ mode: "responding" });
      }

      const toolName = cb.name ?? "";

      // A nested agent's call is its own to answer; in the parent's set a child killed before its
      // echo would hold the line in tool-use until the next message.
      if (cb.id && !this.nested) {
        this.calls.add(cb.id);
      }

      const dsh = toolName.startsWith("mcp__dsh__");

      if (dsh && cb.id) {
        this.dshIds.add(cb.id);
        this.dshCalls.set(cb.id, { name: toolName.slice("mcp__dsh__".length), args: "" });
        this.dshBlocks.set(apiIndex, cb.id);
      }

      // Native tools: hide the raw block and accumulate input; content_block_stop draws the row
      // (a dsh session row when onToolCall is wired, else a formatted inline markdown block).
      if (isNativeTool(toolName) && cb.id && (this.onToolCall || this.toolActivity)) {
        this.cbMeta.set(apiIndex, { id: cb.id, name: toolName });
        this.open.set(apiIndex, {
          index: -1,
          blockType: "hidden",
          text: "",
          started: false,
          tool: true,
        });

        return [];
      }

      // A dsh call draws no block of its own: dsh draws a relayed one, and `toolResults` gives one
      // that ran in the bridge a row once its result is in.
      if (!this.toolActivity || dsh) {
        this.open.set(apiIndex, {
          index: -1,
          blockType: "hidden",
          text: "",
          started: false,
          tool: true,
        });

        return [];
      }

      opened = this.startBlock(...this.toolLead(cb));
      opened.block.tool = true;
    } else {
      this.noteUnknown("content block", cb.type);

      return [];
    }

    this.open.set(apiIndex, opened.block);

    return opened.events;
  }

  /** The CLI's sentence about a failed request: kept back after text (`failureText`), drawn at once
   *  when it is all the step has, without making it Claude's text. Under a usage limit with a
   *  reset it is always drawn: the failure is then the plugin's own line, and only the CLI names a
   *  spend cap or a link. */
  private failureSentence(content: Array<ClaudeContentBlock>, id?: string): Array<StreamChunk> {
    const said = this.saidText;

    if (said && this.limitFailure?.providerRetryAfterMs === undefined) {
      this.failureText = content.flatMap((b) => (b.type === "text" ? [b.text ?? ""] : [])).join("");

      return [];
    }

    const events = this.assistant(content, undefined, id);
    this.saidText = said;

    return events;
  }

  /** Draw the sentence kept back, if any: the failure that would have said it is not this step's. */
  drawFailureText(): Array<StreamChunk> {
    const text = this.failureText;
    this.failureText = "";

    return text === "" ? [] : this.wholeBlock("text", text);
  }

  /** A whole assistant message as chunks. A subagent's message folds into one reasoning row, and
   *  the echo of a message that already streamed as deltas is dropped. */
  assistant(
    content: Array<ClaudeContentBlock>,
    parentToolUseId: string | null | undefined,
    id?: string,
  ) {
    // Claude Code subagent output (--forward-subagent-text) arrives as whole messages tagged with the
    // parent tool id; it never comes as partials, so it is always rendered, folded into reasoning.
    if (parentToolUseId) {
      if (!this.toolActivity) {
        return [];
      }

      const text = content.flatMap((b) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");

      return text
        ? this.wholeBlock("reasoning", `↳ ${serverText("subagent")}\n${clip(text, this.limit)}`)
        : [];
    }

    // The whole-message echo of what just streamed as deltas is a duplicate and is dropped. The
    // guard used to be `sawPartial` alone, which latched on the first `message_start` and stayed
    // set for the rest of the run, so it also swallowed the assistant message the CLI sends on its
    // own after refusing a turn on a rate limit, the one text that names the cap that was hit and
    // whether credits still apply. Only the id that was actually streamed is an echo.
    if (this.sawPartial && (id === undefined || id === this.streamedId)) {
      return [];
    }

    const events: Array<StreamChunk> = [];

    // A message that never streamed keeps the same call set the streamed path builds at
    // `message_start` and at each tool block, so `callsOutstanding` holds without partials too.
    // The CLI sends such a message one frame per block under one id, so only a new id starts over.
    if (id === undefined || id !== this.wholeId) {
      this.calls.clear();
      this.wholeId = id;
    }

    for (const b of content) {
      if (b.type === "text" && b.text) {
        events.push(...this.wholeBlock("text", b.text));
      } else if (b.type === "thinking" && b.thinking) {
        events.push(...this.wholeBlock("reasoning", b.thinking));
      } else if (b.type === "tool_use") {
        if (b.id) {
          this.calls.add(b.id);
        }

        const toolName = b.name ?? "";
        const dsh = toolName.startsWith("mcp__dsh__");

        if (dsh) {
          this.dshIds.add(b.id);
          this.dshCalls.set(b.id, {
            name: toolName.slice("mcp__dsh__".length),
            args: JSON.stringify(b.input ?? {}),
          });
        }

        // Native tools render as session rows (onToolCall) or an inline markdown block.
        if (isNativeTool(toolName) && b.id) {
          const args = JSON.stringify(b.input ?? {});
          const mapped = nativeToolName(toolName) ?? toolName;

          if (this.onToolCall) {
            this.fireToolCall(b.id, mapped, args);
          } else if (this.toolActivity) {
            this.callInputs.set(b.id, args);
            this.callNames.set(b.id, mapped);
            events.push(...this.wholeBlock("text", formatToolCall(mapped, args)));
          }

          continue;
        }

        if (!this.toolActivity || dsh) {
          continue;
        }

        const [kind, lead] = this.toolLead(b);
        events.push(
          ...this.wholeBlock(kind, lead + clip(JSON.stringify(b.input ?? {}), this.limit)),
        );
      }
    }

    return events;
  }

  /** Outstanding dsh tool_use ids a relay can still come from, oldest first. The bridge's own tools
   *  (open_session, wait_session…) are answered inside the bridge and never relay: counted here, a
   *  wait_session held open for minutes made the batch wait for a relay that never came and then
   *  took the mark meant for the call beside it. A call already relayed and waiting for its echo
   *  is not a candidate either. An id whose name was never seen counts as relayable, the safe
   *  side: at worst the batch waits out its window. */
  relayableIds(): Array<string> {
    return [...this.dshIds].filter(
      (id) => !this.relayed.has(id) && !OWN_TOOL_NAMES.has(this.dshCalls.get(id)?.name ?? ""),
    );
  }

  /** Mark the tool_use blocks a batch of relayed calls answers, so their results are left to dsh.
   *  A call carrying its tool_use id marks exactly that block; one without (a CLI that does not
   *  stamp the id) takes the oldest candidate left, which is wrong when an older call of the same
   *  message is still on its way. */
  claimRelayed(toolUseIds: ReadonlyArray<string | undefined>) {
    const candidates = this.relayableIds();
    const exact = new Set(toolUseIds.filter((id) => id !== undefined && candidates.includes(id)));
    const rest = candidates.filter((id) => !exact.has(id));

    for (const id of toolUseIds) {
      // A stamped id that is no candidate (a block this translator never saw) marks nothing:
      // giving it the oldest candidate would hide that call's own result.
      const mark = id === undefined ? rest.shift() : exact.has(id) ? id : undefined;

      if (mark !== undefined) {
        this.relayed.add(mark);
      }
    }
  }

  /** Whether a top-level assistant message is still streaming, so more tool_use blocks may come. */
  get messageOpen(): boolean {
    return this.streaming;
  }

  /** The kind and lead text of a non-dsh tool block drawn while it streams: collapsed reasoning
   *  headed by the tool's name. */
  toolLead(cb: { name?: string }): [ContentBlockType, string] {
    return ["reasoning", `${cb.name} `];
  }

  /** The CLI's per-call progress frame. Two variants reach a headless run: a 30-second heartbeat
   *  carrying the live elapsed time, and a subagent retrying an API failure. A call that finishes
   *  inside 30 seconds never sends one, so a block here means "this one is genuinely slow".
   *  Without it a ten-minute Bash call is indistinguishable from a hung process. */
  toolProgress(event: Extract<ClaudeEvent, { type: "tool_progress" }>): Array<StreamChunk> {
    if (!this.toolActivity) {
      return [];
    }

    const name = clip(event.tool_name || "tool");
    const retry = event.subagent_retry;

    if (retry) {
      // Not a heartbeat and not on a clock: the only signal that a subagent is quietly retrying.
      const attempt = retry.attempt ?? 0;
      const max = retry.max_retries ?? 0;
      const count = attempt && max ? ` ${attempt}/${max}` : attempt ? ` ${attempt}` : "";
      const why = retry.error_category || (retry.error_status ? `HTTP ${retry.error_status}` : "");

      const wait = retry.retry_delay_ms
        ? `, ${serverText("retryingInMid", { s: String(Math.round(retry.retry_delay_ms / 1000)) })}`
        : "";

      const who = event.subagent_type ? `${name} [${event.subagent_type}]` : name;

      return this.wholeBlock(
        "reasoning",
        `↻ ${serverText("attemptFailed", { who, count })}${why ? `: ${why}` : ""}${wait}`,
      );
    }

    const id = heartbeatCallId(event.tool_use_id ?? "", event.parent_tool_use_id);

    if (!event.heartbeat || !id) {
      return [];
    }

    const elapsed = event.elapsed_time_seconds ?? 0;
    const entry = this.heartbeatBlocks.get(id);

    if (!entry) {
      // A beat names its own call as parent (see `heartbeatCallId`); only a different parent is a
      // subagent's call.
      const parent = event.parent_tool_use_id;
      const tag = parent && parent !== id ? "↳ " : "";

      const { block, events } = this.startBlock(
        "reasoning",
        `${tag}⏱ ${name} running · ${elapsedText(elapsed)}`,
      );

      this.heartbeatBlocks.set(id, { block, nextAt: nextHeartbeat(elapsed) });

      return events;
    }

    // Every heartbeat after the first only writes when it passes the next mark, so a long call
    // grows a handful of lines rather than one every 30 seconds.
    if (elapsed < entry.nextAt) {
      return [];
    }

    entry.nextAt = nextHeartbeat(elapsed);

    return this.delta(entry.block, `\n⏱ ${elapsedText(elapsed)}`);
  }

  /** A running estimate for the thinking block the model is in the middle of. Only the silent kind
   *  draws: when the thinking text streams, the reasoning block itself is the progress, and a
   *  counter beside it would say the same thing twice. Fable-class models return thinking blocks
   *  that carry a signature and no text, and this is the only sign they are working. */
  thinkingTokens(total: number): Array<StreamChunk> {
    if (this.thinkingBlock?.started) {
      return this.endThinking();
    }

    const entry = this.thinking;

    if (!entry) {
      if (total < THINK_FLOOR) {
        return [];
      }

      const { block, events } = this.startBlock("reasoning", `~${tokensText(total)} tokens`);
      this.thinking = { block, nextAt: nextThinkStep(total) };

      return events;
    }

    // One frame per delta arrives, so only a crossed mark writes.
    if (total < entry.nextAt) {
      return [];
    }

    entry.nextAt = nextThinkStep(total);

    // Each mark on its own line, no ` → ` chain: dsh's Think summary is a nowrap line that follows the
    // end (data-follow-end), so the collapsed row shows the newest figure while the expanded block
    // keeps the ladder.
    return this.delta(entry.block, `\n~${tokensText(total)} tokens`);
  }

  /** A tool call in flight, or not: the status row reads it to hold its thinking and stall ramps
   *  the way the CLI's line does while a tool runs. Reported only on change. A flip to true is the
   *  line's `tool-use` (the CLI sets it at message_stop; the plugin's nearest frame is the tool
   *  block's stop, one block early when a message carries two calls). The flip back is not a mode:
   *  `requesting` is reported by the frames that mean it, since a fresh step's translator starts at
   *  false and would never flip. */
  private setToolPending(v: boolean): void {
    if (this.toolPending !== v) {
      if (v && !this.nested) {
        this.onProgress?.({ tool: v, mode: "tool-use" });
      } else {
        this.onProgress?.({ tool: v });
      }
    }

    this.toolPending = v;
  }

  /** The thinking block is over, or the turn is: tell the status row, once per open block. */
  private closeThinking(): void {
    if (this.thinkingBlock) {
      this.onProgress?.({ thinkingOpen: false });
    }

    this.thinkingBlock = undefined;
  }

  /** Close the counter: the thinking block it stood in for is over, or the turn is. */
  endThinking(): Array<StreamChunk> {
    const entry = this.thinking;

    if (!entry) {
      return [];
    }

    this.thinking = undefined;

    return this.endBlock(entry.block);
  }

  /** Whether a top-level call of the current message has not echoed its result yet, or the
   *  message is still streaming and may open another call. Unlike `toolPending`, which follows
   *  the last block that closed, this holds from the message's start to its last call's result:
   *  the CLI runs a call as soon as its block closes, so a quick one can answer before the next
   *  block has even begun. A fresh step's translator knows only what it saw itself: a call issued
   *  in an earlier step of the same message is not counted. */
  callsOutstanding(): boolean {
    return this.calls.size > 0 || this.streaming;
  }

  /** Close the elapsed-time block a slow call opened, whichever way its result is drawn. */
  endHeartbeat(toolUseId: string): Array<StreamChunk> {
    const entry = this.heartbeatBlocks.get(toolUseId);

    if (!entry) {
      return [];
    }

    this.heartbeatBlocks.delete(toolUseId);

    return this.endBlock(entry.block);
  }

  /** Render the tool_result blocks of a user event into StreamChunks, or [] when tool activity is
   *  off. Each result routes to a dsh session row, an inline markdown block, or a compact reasoning
   *  row, and auto-denied and denied counts are tallied for the result-frame summary. `handback` is
   *  a subagent's report from the frame's `tool_use_result`, drawn in place of the result text,
   *  which then only says the report was delivered as a message. */
  toolResults(
    content: Array<ClaudeContentBlock>,
    parentToolUseId: string | null | undefined,
    handback?: string,
  ) {
    this.nested = parentToolUseId !== null && parentToolUseId !== undefined;

    for (const b of content) {
      if (b.type === "tool_result" && b.tool_use_id) {
        this.calls.delete(b.tool_use_id);
      }
    }

    // The CLI's next request goes out once every call of the message has answered; results echo
    // one frame each, never batched, so an echo with calls still out is a tool still in flight.
    // Reported without the change gate: a step's fresh translator starts at false and the record
    // from a relay still says true. A nested agent's echo answers its own call, not the line's:
    // the parent's Task is still running, so neither the flag nor the stall clock moves.
    if (this.calls.size === 0 && !this.nested) {
      this.toolPending = false;
      // `frame` restarts the stall clock at the tool's end, the CLI's `k.current=l`: without it the
      // row read the whole tool wait as a stall the moment the tool answered.
      this.onProgress?.({ tool: false, frame: true });
    }

    if (!this.toolActivity) {
      return [];
    }

    const events: Array<StreamChunk> = [];
    const single = content.filter((b) => b.type === "tool_result").length === 1;

    for (const b of content) {
      if (b.type !== "tool_result") {
        continue;
      }

      // A subagent's report the CLI delivered as a message: the result text is a note saying so.
      // Only for the frame's one result, and not for a refusal, whose own text is read below.
      const rawText = ((single && !b.is_error && handback?.trim()) || toolResultText(b)).trim();
      const raw = this.redact ? this.redact(rawText) : rawText;
      const auto = b.is_error ? AUTO_DENIED_RE.exec(raw) : null;

      if (auto) {
        // The pattern's one group always matches when the whole does.
        this.autoDenied.push(auto[1] ?? "");
      } else if (b.is_error && DENIED_RE.test(raw)) {
        this.denied++;
      }

      const body = clip(raw || "(empty)", this.limit);
      const tag = parentToolUseId ? "↳ " : "";
      const toolUseId = b.tool_use_id ?? "";
      events.push(...this.endHeartbeat(toolUseId));
      const dsh = this.dshIds.delete(toolUseId);
      const dshCall = this.dshCalls.get(toolUseId);
      this.dshCalls.delete(toolUseId);

      if (dsh && this.relayed.delete(toolUseId)) {
        continue;
      } // dsh drew the native call and result

      // A dsh call dsh never saw: it ran inside the bridge (no live turn to take it, or one of the
      // bridge's own tools). It gets the row a relayed call gets, call and result together, now
      // that both are known. Never answer text: it would read as words the model wrote.
      if (dsh && this.onToolCall && this.onToolResult) {
        const name = dshCall?.name ?? serverText("dshTool");

        // Under its bridge name, so the row's writer can tell it from one of Claude's own tools.
        if (
          this.fireToolCall(toolUseId, `mcp__dsh__${name}`, dshCall?.args || "{}") !== undefined
        ) {
          this.callInputs.delete(toolUseId);
          this.firedCalls.delete(toolUseId);

          try {
            this.onToolResult(toolUseId, raw, b.is_error ?? false);
            continue;
          } catch (error) {
            this.log("warn", `bridge tool result append failed: ${errorText(error)}`);
            // fall through to render it as reasoning, like a native result that failed to append
          }
        }
      }

      // Inline native result: draw a formatted markdown block matching its call, in stream order.
      const inlineName = this.onToolResult ? undefined : this.callNames.get(toolUseId);

      if (inlineName !== undefined) {
        const name = inlineName;
        const argsJson = this.callInputs.get(toolUseId) ?? "";
        this.callNames.delete(toolUseId);
        this.callInputs.delete(toolUseId);
        this.firedCalls.delete(toolUseId);
        let filePath = "";

        try {
          // argsJson is Claude's own tool_use input; only file_path is read, defensively.
          const inp: unknown = JSON.parse(argsJson);
          filePath = isRec(inp) ? asStr(inp.file_path) : "";
        } catch {
          // Not JSON: no path to name.
        }

        events.push(
          ...this.wholeBlock("text", formatToolResult(name, filePath, body, b.is_error ?? false)),
        );
        continue;
      }

      // Native tool result: append a dsh session row, skip reasoning text.
      const argsJson = this.onToolResult ? this.callInputs.get(toolUseId) : undefined;

      // Not a native tool we tracked: fall through to old behavior.
      if (this.onToolResult && argsJson !== undefined) {
        // Result closes the call: both maps only need the entry until here (fire dedupe, Edit diff).
        this.callInputs.delete(toolUseId);
        this.firedCalls.delete(toolUseId);
        let meta: ToolResultMeta | undefined;

        try {
          // argsJson is Claude's tool_use input, stored verbatim; an Edit's three fields make a diff.
          const inp: unknown = JSON.parse(argsJson);
          const path = isRec(inp) ? stringOf(inp.file_path) : undefined;
          const oldText = isRec(inp) ? stringOf(inp.old_string) : undefined;
          const newText = isRec(inp) ? stringOf(inp.new_string) : undefined;

          if (path && oldText !== undefined && newText !== undefined) {
            meta = { diffs: [{ path, oldText, newText }] };
          }
        } catch {
          // ignore malformed input JSON
        }

        try {
          this.onToolResult(toolUseId, raw, b.is_error ?? false, meta);
        } catch (error) {
          this.log("warn", `native tool result append failed: ${errorText(error)}`);
          // fall through to render reasoning text as before
        }

        continue;
      }

      // Without session rows, a dsh call that ran inside the bridge folds into reasoning beside
      // the other tools' results.
      const tool = dshCall?.name ?? serverText("dshTool");
      const lead = dsh ? `⤷ ${this.relay ? serverText("ranInBridge", { tool }) : tool}\n` : "";
      events.push(
        ...this.wholeBlock(
          "reasoning",
          `${lead}${tag}${dsh ? "⤶" : "◀"} ${b.is_error ? "error" : "result"}\n${body}`,
        ),
      );
    }

    return events;
  }
}
