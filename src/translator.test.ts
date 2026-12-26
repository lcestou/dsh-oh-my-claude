import { strict as assert } from "node:assert";
import {
  Translator,
  capLines,
  formatToolCall,
  formatToolResult,
  HEADER_MARK,
  applyTaskPatch,
  ENDED_TASKS_KEPT,
  HOOK_OUTPUT_LIMIT,
} from "./translator.js";
import type { LiveTask, HookRun } from "./translator.js";
import type { PluginLoadError } from "./plugins.js";
import type { FallbackRecord } from "./translator.js";
import type { ClaudeContentBlock, ClaudeEvent, ClaudeStreamPartial } from "./process.js";
import type { ContentBlock, StreamChunk } from "@deepseek-ai/dsh-llm";

/** The block the last chunk closes, or undefined when the last chunk closes none. */
const lastBlock = (chunks: Array<StreamChunk>): ContentBlock | undefined => {
  const last = chunks.at(-1);

  return last?.type === "block-end" ? last.block : undefined;
};

/** The text a block carries, or undefined for none or a kind that carries no text. */
const blockText = (block: ContentBlock | undefined): string | undefined =>
  block !== undefined && "text" in block ? block.text : undefined;

/** The text the last chunk streams, or undefined when it is not a text or reasoning delta. */
const deltaText = (chunks: Array<StreamChunk>): string | undefined => {
  const last = chunks.at(-1);

  return last?.type === "text-delta" || last?.type === "reasoning-delta" ? last.text : undefined;
};

// Every header we write carries the mark right behind its glyph, and nothing else does: the client
// requires it before it claims a paragraph as a tool header, so prose that opens with one of these
// characters keeps it. Both sides go together — this is the contract between them.
for (const md of [
  formatToolCall("bash", JSON.stringify({ command: "ls" })),
  formatToolCall("read", JSON.stringify({ file_path: "/a/b.ts" })),
  formatToolCall("todowrite", '{"x":1}'),
  formatToolResult("bash", "", "done", false),
]) {
  assert.equal(md.charAt(1), HEADER_MARK, `header mark missing from ${JSON.stringify(md)}`);
  assert.equal(md.indexOf(HEADER_MARK, 2), -1, "the mark appears once, on the header");
}

// bash: icon + capitalized name lead the header (plain, not bold), command in a bash fence, a middot
// joins the description
{
  const md = formatToolCall("bash", JSON.stringify({ command: "ls -la", description: "list" }));
  assert.equal(md, "❯\u2060 Bash · list\n```bash\nls -la\n```");
}

// read: just the path, no fence
assert.equal(
  formatToolCall("read", JSON.stringify({ file_path: "/a/b.ts" })),
  "▤\u2060 Read `/a/b.ts`",
);

// edit: unified-ish diff with per-line +/- prefixes in a diff fence
{
  const md = formatToolCall(
    "edit",
    JSON.stringify({ file_path: "x.ts", old_string: "a\nb", new_string: "c" }),
  );

  assert.equal(md, "✎\u2060 Edit `x.ts`\n```diff\n- a\n- b\n+ c\n```");
}

// grep with path
assert.equal(
  formatToolCall("grep", JSON.stringify({ pattern: "foo", path: "src" })),
  "⌕\u2060 Grep `foo` in `src`",
);

// web_search: the web_ prefix becomes a "Web " label
assert.equal(
  formatToolCall("web_search", JSON.stringify({ query: "cats" })),
  "⌕\u2060 Web search `cats`",
);

// unknown tool falls back to a json fence of its input, name capitalized with a default icon. The
// input is pretty-printed: one line of JSON has nothing for the 18-line cap to cut, so a Task call
// used to print its whole subagent prompt in the header.
assert.equal(
  formatToolCall("todowrite", '{"x":1}'),
  '◆\u2060 Todowrite\n```json\n{\n  "x": 1\n}\n```',
);

// …and long values are clipped: a Task prompt is one JSON string, so the line cap alone never cut
// it and the header printed the whole prompt.
{
  const md = formatToolCall(
    "task",
    JSON.stringify({ prompt: Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n") }),
  );

  assert.ok(md.includes("…"), md);
  assert.ok(md.length < 500, md);
}

// MultiEdit maps to the edit presenter but carries `edits[]`; every pair reaches the diff.
assert.equal(
  formatToolCall(
    "edit",
    JSON.stringify({
      file_path: "x.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d" },
      ],
    }),
  ),
  "✎\u2060 Edit `x.ts`\n```diff\n- a\n+ b\n- c\n+ d\n```",
);

// malformed input never throws
assert.equal(formatToolCall("bash", "not json"), "❯\u2060 Bash\n```bash\n\n```");

// fence widens past a backtick run in the body so a Markdown fence never breaks
{
  const md = formatToolCall("bash", JSON.stringify({ command: "echo '```'" }));
  assert.ok(md.includes("````bash\n"), md);
}

// read result highlights by file extension; bash result stays plain
assert.equal(
  formatToolResult("read", "/a/b.py", "print(1)", false),
  "▤\u2060 Read · Result\n```python\nprint(1)\n```",
);

assert.equal(formatToolResult("bash", "", "done", false), "❯\u2060 Bash · Result\n```\ndone\n```");

// error results are plain-fenced and labelled error
assert.equal(
  formatToolResult("read", "/a/b.py", "nope", true),
  "▤\u2060 Read · Error\n```\nnope\n```",
);

// capLines: bodies at or under the cap pass through untouched
{
  const short = Array.from({ length: 18 }, (_, i) => `l${i}`).join("\n");
  assert.equal(capLines(short), short);
}

// capLines: an over-cap body keeps its head and gains a tail count of the elided lines
{
  const long = Array.from({ length: 25 }, (_, i) => `l${i}`).join("\n");
  const out = capLines(long);
  assert.equal(out.split("\n").length, 19); // 18 head + 1 tail
  assert.ok(out.startsWith("l0\n"), out);
  assert.ok(out.endsWith("… 7 more lines"), out);
}

// capLines flows into a fenced tool result: the tail count rides inside the fence
{
  const body = Array.from({ length: 20 }, (_, i) => `r${i}`).join("\n");
  const md = formatToolResult("bash", "", body, false);
  assert.ok(md.includes("\n… 2 more lines\n```"), md);
}

// todo_write: the list is the point — a JSON dump of it said nothing at a glance
{
  const md = formatToolCall(
    "todo_write",
    JSON.stringify({
      todos: [
        { content: "wire icons", status: "completed" },
        { content: "add tests", status: "in_progress" },
        { content: "open PR", status: "pending" },
      ],
    }),
  );

  assert.equal(
    md,
    "\u2611\u2060 Todo write 3 items\n```markdown\n- [x] wire icons\n- [~] add tests\n- [ ] open PR\n```",
  );
}

// task: which subagent, what it was told
assert.equal(
  formatToolCall(
    "task",
    JSON.stringify({ subagent_type: "Explore", description: "find callers", prompt: "grep it" }),
  ),
  "\u2699\u2060 Task `Explore` · find callers\n```markdown\ngrep it\n```",
);

// plan modes fence the plan, and stand alone without one
assert.equal(
  formatToolCall("exit_plan_mode", JSON.stringify({ plan: "1. do it" })),
  "\u2630\u2060 Exit plan mode\n```markdown\n1. do it\n```",
);

assert.equal(formatToolCall("enter_plan_mode", "{}"), "\u2630\u2060 Enter plan mode");

// slash_command, bash_output, kill_shell: one-liners naming what they touched
assert.equal(
  formatToolCall("slash_command", JSON.stringify({ command: "/unslop" })),
  "\u2318\u2060 Slash command `/unslop`",
);

assert.equal(
  formatToolCall("bash_output", JSON.stringify({ bash_id: "b12", filter: "error" })),
  "\u276f\u2060 Bash output `b12` matching `error`",
);

assert.equal(
  formatToolCall("kill_shell", JSON.stringify({ shell_id: "b12" })),
  "\u276f\u2060 Kill shell `b12`",
);

// the CLI names the handle `bash_id` on one tool and `shell_id` on the other; both read either
assert.equal(
  formatToolCall("bash_output", JSON.stringify({ shell_id: "b13" })),
  "\u276f\u2060 Bash output `b13`",
);

assert.equal(
  formatToolCall("kill_shell", JSON.stringify({ bash_id: "b13" })),
  "\u276f\u2060 Kill shell `b13`",
);

// notebook_edit reads like an edit: path, cell, then the new source
assert.equal(
  formatToolCall(
    "notebook_edit",
    JSON.stringify({ notebook_path: "n.ipynb", cell_id: "c3", new_source: "print(1)" }),
  ),
  "\u270e\u2060 Notebook edit `n.ipynb` cell `c3`\n```python\nprint(1)\n```",
);

// an MCP tool is named by its own server and verb, not by a tool called "Mcp"
{
  const md = formatToolCall("mcp__dsh__subagent", "{}");
  assert.ok(md.startsWith("\u25c6\u2060 dsh \u00b7 subagent"), md);
}

// api_retry with statusNote: 5xx gets the note appended, 429 does not; seen tracks which codes were asked
{
  const seen: Array<number> = [];

  const t = new Translator({
    statusNote: (code) => {
      seen.push(code);

      return " · Anthropic reports Degraded performance";
    },
  });

  const degraded = t.translate({
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 3,
    retry_delay_ms: 2000,
    error: { status: 529, message: "overloaded" },
  });

  assert.equal(lastBlock(degraded)?.type, "reasoning");
  assert.equal(
    blockText(lastBlock(degraded)),
    "⚠ overloaded · Retrying in 2s · attempt 1/3 · Anthropic reports Degraded performance",
  );
  assert.deepEqual(seen, [529]);

  const rateLimited = t.translate({
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 3,
    retry_delay_ms: 2000,
    error: { status: 429, message: "rate limit" },
  });

  assert.equal(blockText(lastBlock(rateLimited)), "⚠ rate limit · Retrying in 2s · attempt 1/3");
  assert.deepEqual(seen, [529]);

  // As CLI 2.1.357 writes it: a word, and the status beside it.
  const flat = (error: string, status: number | null) =>
    blockText(
      lastBlock(
        t.translate({
          type: "system",
          subtype: "api_retry",
          attempt: 1,
          max_retries: 10,
          retry_delay_ms: 538,
          error_status: status,
          error,
        }),
      ),
    );

  assert.equal(
    flat("overloaded", 529),
    "⚠ API error · Retrying in 1s · attempt 1/10 · 529 overloaded · Anthropic reports Degraded performance",
  );
  assert.equal(
    flat("authentication_failed", 401),
    "⚠ API error · Retrying in 1s · attempt 1/10 · 401 authentication failed",
  );
  assert.equal(flat("unknown", null), "⚠ API error · Retrying in 1s · attempt 1/10");
}

console.log("translator format ok");

// init.plugin_errors: the init frame's plugin_errors reach onInit as its third argument; a clean
// init (no key) clears with []; a commands_changed refresh passes undefined so stored errors are
// left alone.
{
  const t = new Translator();

  let seen:
    | { names: Array<string>; tools: Array<string>; pe: Array<PluginLoadError> | undefined }
    | undefined;

  t.onInit = (names, tools, pe) => {
    seen = { names, tools, pe };
  };

  t.translate({
    type: "system",
    subtype: "init",
    slash_commands: ["verify"],
    tools: [],
    plugin_errors: [{ plugin: "p", type: "generic-error", message: "boom" }],
  });
  assert.deepEqual(
    seen?.pe,
    [{ plugin: "p", type: "generic-error", message: "boom" }],
    "init forwards plugin_errors to onInit",
  );
  seen = { names: [], tools: [], pe: undefined };
  t.translate({ type: "system", subtype: "init", slash_commands: ["verify"], tools: [] });
  assert.deepEqual(seen?.pe, [], "a clean init forwards [] so a prior error is cleared");
  seen = { names: [], tools: [], pe: undefined };
  t.translate({ type: "system", subtype: "commands_changed", commands: ["verify"] });
  assert.equal(
    seen?.pe,
    undefined,
    "commands_changed forwards undefined, leaving errors untouched",
  );
}

console.log("translator plugin-errors ok");

// model_fallback / refusal / consent frames: each draws its reasoning line and fires onModel once
// with the fields the notice and picker read. Synthetic frames built from the 2.1.277 schemas
// (byte search, notes/design/2026-09-19-model-fallback.md); the model_fallback frame is the shape
// the Haiku probe produced live.
{
  const t = new Translator();

  const seen: Array<Omit<FallbackRecord, "sessionId" | "at">> = [];
  t.onModel = (rec) => {
    seen.push(rec);
  };

  const refusal = t.translate({
    type: "system",
    subtype: "model_refusal_fallback",
    direction: "sticky",
    scope: "session",
    original_model: "Fable 5.1",
    fallback_model: "Opus 4.8",
    api_refusal_category: "cyber",
  });

  assert.equal(lastBlock(refusal)?.type, "reasoning", "refusal line is a reasoning block");
  assert.equal(
    blockText(lastBlock(refusal)),
    "⚠ Model switched: Fable 5.1 → Opus 4.8 (cyber safeguard)",
    "sticky refusal line names the category",
  );
  assert.equal(
    seen.at(-1)?.kind,
    "model_refusal_fallback",
    "onModel kind is model_refusal_fallback",
  );
  assert.equal(seen.at(-1)?.direction, "sticky", "onModel carries direction sticky");
  assert.equal(seen.at(-1)?.scope, "session", "onModel carries scope session");
  assert.equal(seen.at(-1)?.category, "cyber", "onModel carries category cyber");

  const noFallback = t.translate({
    type: "system",
    subtype: "model_refusal_no_fallback",
    original_model: "Fable 5.1",
    api_refusal_category: "cyber",
  });

  assert.equal(
    blockText(lastBlock(noFallback)),
    "⛔ Request blocked on Fable 5.1 (cyber safeguard)",
    "no-fallback line blocks with the category",
  );
  assert.equal(
    seen.at(-1)?.kind,
    "model_refusal_no_fallback",
    "onModel kind is model_refusal_no_fallback",
  );
  assert.equal(seen.at(-1)?.to, "", "no-fallback record has empty to");

  const consent = t.translate({
    type: "system",
    subtype: "model_consent_fallback",
    original_model_name: "Fable 5",
    fallback_model: "Opus 5",
    persisted_as_default: true,
    content: "Switched to Opus 5 — now your default model",
  });

  assert.equal(
    blockText(lastBlock(consent)),
    "⚠ Switched to Opus 5 — now your default model",
    "consent line uses the CLI content",
  );
  assert.equal(
    seen.at(-1)?.kind,
    "model_consent_fallback",
    "onModel kind is model_consent_fallback",
  );
  assert.equal(seen.at(-1)?.direction, "sticky", "persisted consent maps to sticky");

  const primary = t.translate({
    type: "system",
    subtype: "model_fallback",
    trigger: "model_not_found",
    original_model: "claude-nonexistent-9-9",
    fallback_model: "claude-haiku-4-5-20251001",
    content: "Switched to Haiku 4.5 because claude-nonexistent-9-9 is not available",
  });

  assert.equal(
    blockText(lastBlock(primary)),
    "⚠ Switched to Haiku 4.5 because claude-nonexistent-9-9 is not available",
    "model_fallback line uses the CLI content",
  );
  assert.equal(seen.at(-1)?.kind, "model_fallback", "onModel kind is model_fallback");
}

console.log("translator model-fallback ok");

// init.plugin_warnings: the init frame's plugin_warnings reach onInit as its fourth argument,
// alongside plugin_errors; a clean init clears both with []; a commands_changed refresh passes
// undefined so stored warnings are left alone. reload carries no warning_count, so warnings refresh
// only from a fresh init frame.
{
  const t = new Translator();

  let seen:
    | { pe: Array<PluginLoadError> | undefined; pw: Array<PluginLoadError> | undefined }
    | undefined;

  t.onInit = (_names, _tools, pe, pw) => {
    seen = { pe, pw };
  };

  t.translate({
    type: "system",
    subtype: "init",
    slash_commands: ["verify"],
    tools: [],
    plugin_errors: [{ plugin: "p", type: "generic-error", message: "boom" }],
    plugin_warnings: [
      { plugin: "w@inline", type: "folder-shadowed-by-manifest", message: "warned" },
    ],
  });
  assert.deepEqual(
    seen?.pw,
    [{ plugin: "w@inline", type: "folder-shadowed-by-manifest", message: "warned" }],
    "init forwards plugin_warnings to onInit",
  );
  assert.deepEqual(
    seen?.pe,
    [{ plugin: "p", type: "generic-error", message: "boom" }],
    "the same frame forwards plugin_errors independently",
  );
  seen = { pe: undefined, pw: undefined };
  t.translate({ type: "system", subtype: "init", slash_commands: ["verify"], tools: [] });
  assert.deepEqual(seen?.pw, [], "a clean init forwards [] so a prior warning is cleared");
  seen = { pe: undefined, pw: undefined };
  t.translate({ type: "system", subtype: "commands_changed", commands: ["verify"] });
  assert.equal(
    seen?.pw,
    undefined,
    "commands_changed forwards undefined, leaving warnings untouched",
  );
}

console.log("translator plugin-warnings ok");

// The line's mode, the way the CLI's own reducer sets it: requesting from the CLI's own status
// frame, thinking or responding at a block start, tool-use when a tool block closes and at
// message_stop; message_start sets nothing. `tool` drops on the echo that answers the last call,
// and that echo is a frame (the stall clock restarts at the tool's end).
{
  const modes: Array<string> = [];
  const tools: Array<{ tool: boolean; frame: boolean }> = [];

  const t = new Translator({
    onProgress: (p) => {
      if (p.mode) {
        modes.push(p.mode);
      }

      if (p.tool !== undefined) {
        tools.push({ tool: p.tool, frame: p.frame === true });
      }
    },
  });

  const ev = (event: ClaudeStreamPartial, parent?: string) =>
    t.translate({ type: "stream_event", event, parent_tool_use_id: parent ?? null });

  const echo = (id: string, parent?: string) =>
    t.translate({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id }] },
      parent_tool_use_id: parent ?? null,
    });

  t.translate({ type: "system", subtype: "status", status: "requesting" });
  ev({ type: "message_start", message: { id: "m1" } });
  ev({ type: "content_block_start", index: 0, content_block: { type: "thinking" } });
  ev({ type: "content_block_stop", index: 0 });
  ev({ type: "content_block_start", index: 1, content_block: { type: "text" } });
  ev({ type: "content_block_stop", index: 1 });
  ev({
    type: "content_block_start",
    index: 2,
    content_block: { type: "tool_use", id: "c1", name: "Bash" },
  });
  ev({ type: "content_block_stop", index: 2 });
  ev({
    type: "content_block_start",
    index: 3,
    content_block: { type: "tool_use", id: "c2", name: "Read" },
  });
  ev({ type: "content_block_stop", index: 3 });
  ev({ type: "message_stop" });
  assert.deepEqual(
    modes,
    ["requesting", "thinking", "responding", "responding", "tool-use", "responding", "tool-use"],
    "message_start sets no mode; the tool block's stop and message_stop both say tool-use",
  );
  echo("c1");
  assert.deepEqual(tools, [{ tool: true, frame: false }], "first echo leaves the tool in flight");
  echo("c2");
  assert.deepEqual(
    tools.at(-1),
    { tool: false, frame: true },
    "the last echo ends it and moves the stall clock",
  );
  assert.equal(modes.at(-1), "tool-use", "no mode from an echo");
  t.translate({ type: "system", subtype: "status", status: "requesting" });
  assert.equal(modes.at(-1), "requesting", "the CLI's own frame requests");
  // A nested agent's frames (the CLI's Task tool) never drive the line: no mode, no tool flag,
  // no stall-clock frame, and its message_start leaves the parent's open calls alone.
  ev({
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", id: "c9", name: "Task" },
  });
  ev({ type: "content_block_stop", index: 0 });
  const before = modes.length;
  const toolsBefore = tools.length;
  ev({ type: "message_start", message: { id: "m2" } }, "c9");
  t.translate({ type: "system", subtype: "status", status: "requesting" });
  ev({ type: "content_block_start", index: 0, content_block: { type: "text" } }, "c9");
  // The child's own calls never enter the parent's set: one it never answers (a child killed
  // mid-tool) must not hold the line in tool-use after the Task itself is answered.
  ev(
    {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id: "c7", name: "Bash" },
    },
    "c9",
  );
  ev({ type: "content_block_stop", index: 1 }, "c9");
  ev({ type: "message_stop" }, "c9");
  echo("c8", "c9");
  assert.equal(modes.length, before, "nested frames emit no mode");
  assert.equal(tools.length, toolsBefore, "a nested echo moves neither the flag nor the clock");
  echo("c9");
  assert.deepEqual(
    tools.at(-1),
    { tool: false, frame: true },
    "the Task's own echo ends it: the nested message_start did not clear the parent's set",
  );
  console.log("live-mode ok");
}

// init frame: an environment API key draws one reasoning line; the login draws nothing
{
  const t = new Translator();
  const keyed = t.translate({ type: "system", subtype: "init", apiKeySource: "ANTHROPIC_API_KEY" });
  assert.equal(lastBlock(keyed)?.type, "reasoning", "the key is announced on the reasoning lane");
  assert.ok(
    String(blockText(lastBlock(keyed))).includes("ANTHROPIC_API_KEY"),
    "the line names the variable",
  );
  assert.deepEqual(t.translate({ type: "system", subtype: "init", apiKeySource: "none" }), []);
  assert.deepEqual(
    t.translate({ type: "system", subtype: "init" }),
    [],
    "an old CLI without the field",
  );
  const noted = new Translator({ noteApiKey: () => false });
  assert.deepEqual(
    noted.translate({ type: "system", subtype: "init", apiKeySource: "ANTHROPIC_API_KEY" }),
    [],
    "a hook that says the line was drawn already draws nothing",
  );
}

// task frames reach onTask: start inserts, updated carries the status, notification ends it
{
  const seen: Array<[string, string]> = [];
  const t = new Translator({ onTask: (id, patch) => seen.push([id, patch.status ?? ""]) });
  t.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t1",
    description: "lint",
    is_backgrounded: true,
  });
  t.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t1",
    patch: { status: "paused" },
  });
  t.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "t1",
    status: "completed",
    summary: "done",
  });
  assert.deepEqual(seen, [
    ["t1", "running"],
    ["t1", "paused"],
    ["t1", "completed"],
  ]);
  // Moved to the background mid-run: the frame has no status, only the flag.
  const moved = new Map<string, LiveTask>();
  const mover = new Translator({ onTask: (id, patch) => applyTaskPatch(moved, id, patch, 1) });
  mover.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t3",
    description: "build",
  });
  assert.equal(moved.get("t3")?.backgrounded, false);
  mover.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t3",
    patch: { is_backgrounded: true },
  });
  assert.equal(moved.get("t3")?.backgrounded, true);
  assert.equal(moved.get("t3")?.status, "running");
  // A background task outlives its turn: the next turn's translator has no block for it, and the
  // status still has to reach the list.
  const late: Array<[string, string]> = [];
  const fresh = new Translator({ onTask: (id, patch) => late.push([id, patch.status ?? ""]) });
  fresh.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t2",
    patch: { status: "killed" },
  });
  fresh.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "t2",
    status: "stopped",
  });
  assert.deepEqual(
    late,
    [
      ["t2", "killed"],
      ["t2", "stopped"],
    ],
    "no block, still reported",
  );
}

// waiting_on_agents: the subagent ended a turn and waits on agents it started; not a result. Frame
// shape from the 2.1.333 binary's task_notification emit (`...r?.waitingOnAgents&&{waiting_on_agents:!0}`
// beside `status`, `summary` and `usage:{total_tokens,tool_uses,duration_ms}`) and its schema text:
// "Sent only as true, with status 'completed' ... The wait is over at the task's next task_started
// or <task-notification> message, or at a task_updated with status 'killed'".
{
  const tasks = new Map<string, LiveTask>();
  const t = new Translator({ onTask: (id, patch) => applyTaskPatch(tasks, id, patch, 1) });
  t.translate({
    type: "system",
    subtype: "task_started",
    task_id: "a1",
    description: "swarm",
    subagent_type: "general-purpose",
    is_backgrounded: true,
  });
  t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "a1",
    description: "swarm",
    last_tool_name: "Agent",
    usage: { total_tokens: 1200, tool_uses: 3, duration_ms: 900 },
  });
  assert.equal(tasks.get("a1")?.tokens, 1200, "task_progress usage.total_tokens reaches the row");

  const waitChunks = t.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "a1",
    status: "completed",
    summary: "Started 3 agents",
    usage: { total_tokens: 1500, tool_uses: 4, duration_ms: 1200 },
    waiting_on_agents: true,
  });

  const row = tasks.get("a1");
  assert.equal(row?.endedAt, undefined, "a waiting subagent stays live");
  assert.equal(row?.status, "running", "its status is not the notification's completed");
  assert.equal(row?.waiting, true, "the row says it waits on its agents");
  assert.equal(row?.tokens, 1500, "the notification's usage still counts");
  assert.ok(
    !waitChunks.some((c) => c.type === "block-end"),
    "the task's block stays open for the real end",
  );
  t.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "a1",
    status: "completed",
    summary: "All three agents reported",
    usage: { total_tokens: 4000, tool_uses: 9, duration_ms: 5000 },
  });
  assert.equal(tasks.get("a1")?.status, "completed", "the next notification ends it");
  assert.equal(tasks.get("a1")?.waiting, undefined, "and clears the wait");
  assert.equal(tasks.get("a1")?.tokens, 4000);
}

// applyTaskPatch: a start inserts, a status moves, a stop (killed, then stopped) removes, strays drop
{
  const tasks = new Map<string, LiveTask>();
  applyTaskPatch(
    tasks,
    "t1",
    { description: "sleep 90", backgrounded: true, status: "running" },
    5,
  );
  assert.deepEqual(
    [...tasks.values()],
    [
      {
        id: "t1",
        description: "sleep 90",
        backgrounded: true,
        subagentType: undefined,
        status: "running",
        at: 5,
      },
    ],
  );
  applyTaskPatch(tasks, "t1", { status: "paused" }, 6);
  assert.equal(tasks.get("t1")?.status, "paused", "a status moves the row");
  applyTaskPatch(tasks, "t9", { status: "running" }, 7);
  assert.equal(tasks.size, 1, "a status for an unknown task inserts nothing");
  applyTaskPatch(tasks, "t1", { status: "killed" }, 8);
  assert.deepEqual(
    [tasks.get("t1")?.status, tasks.get("t1")?.endedAt],
    ["killed", 8],
    "killed keeps the row, ended at the frame's time",
  );
  applyTaskPatch(tasks, "t1", { status: "stopped" }, 9);
  assert.deepEqual(
    [tasks.get("t1")?.status, tasks.get("t1")?.endedAt],
    ["killed", 8],
    "the stopped that follows a kill changes nothing",
  );
  applyTaskPatch(tasks, "t2", { status: "completed" }, 10);
  assert.equal(tasks.size, 1, "a terminal status for an unknown task inserts nothing");

  // Past ENDED_TASKS_KEPT ended rows, the oldest ended one goes; running rows are never counted.
  for (let i = 0; i < ENDED_TASKS_KEPT; i++) {
    applyTaskPatch(tasks, `e${i}`, { description: `job ${i}`, status: "running" }, 20 + i);
    applyTaskPatch(tasks, `e${i}`, { status: "completed" }, 40 + i);
  }

  applyTaskPatch(tasks, "live", { description: "still going", status: "running" }, 99);
  assert.equal(tasks.has("t1"), false, "the oldest ended row went");
  assert.equal(tasks.has("e0"), true, "the newest ten ended rows stay");
  assert.equal(tasks.size, ENDED_TASKS_KEPT + 1, "ten ended plus the running one");
}

// hook_response: every finished hook reaches onHookRun, clean ones included, with its output cut
// to HOOK_OUTPUT_LIMIT; only a failed one also draws a line.
{
  const runs: Array<HookRun> = [];
  const t = new Translator({ onHookRun: (r) => runs.push(r) });

  const clean = t.translate({
    type: "system",
    subtype: "hook_response",
    hook_name: "SessionStart:startup",
    hook_event: "SessionStart",
    outcome: "success",
    exit_code: 0,
    stdout: "CAVEMAN MODE ACTIVE",
  });

  assert.equal(clean.length, 0, "a clean hook draws nothing");

  const failed = t.translate({
    type: "system",
    subtype: "hook_response",
    hook_name: "PreToolUse:Bash",
    hook_event: "PreToolUse",
    outcome: "error",
    exit_code: 2,
    stderr: "x".repeat(HOOK_OUTPUT_LIMIT + 50),
  });

  assert.ok(failed.length > 0, "a failed hook draws its line");
  assert.deepEqual(
    runs.map((r) => [r.name, r.event, r.outcome, r.exitCode, r.output.length]),
    [
      ["SessionStart:startup", "SessionStart", "success", 0, "CAVEMAN MODE ACTIVE".length],
      ["PreToolUse:Bash", "PreToolUse", "error", 2, HOOK_OUTPUT_LIMIT + 1],
    ],
    "both runs kept, the long output cut with an ellipsis",
  );
  assert.ok(
    runs.every((r) => Number.isFinite(r.at)),
    "each run is stamped",
  );
}

// task_progress draws the CLI's per-step description once per change, beside the tool name
{
  const t = new Translator();
  t.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t3",
    description: "count lines",
  });

  const first = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t3",
    last_tool_name: "Bash",
    description: "Running Count lines in a.ts",
  });

  assert.ok(
    String(deltaText(first)).includes("Bash\nRunning Count lines in a.ts"),
    "tool and step on the first frame",
  );

  const same = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t3",
    last_tool_name: "Bash",
    description: "Running Count lines in a.ts",
  });

  assert.deepEqual(same, [], "nothing changed, nothing drawn");

  const next = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t3",
    last_tool_name: "Bash",
    description: "Running Count lines in b.ts",
  });

  assert.equal(String(deltaText(next)), "\nRunning Count lines in b.ts", "a new step alone");

  const summed = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t3",
    last_tool_name: "Bash",
    description: "Counting b",
    summary: "Counting b",
  });

  assert.equal(String(deltaText(summed)), "\nCounting b", "a summary equal to the step draws once");
}

// A user frame whose content is a string is text the CLI wrote itself, not a tool result. The two
// here are the ones 2.1.322 sends at the end of `/compact`; read as blocks they threw
// "content.filter is not a function" and the turn was drawn as failed (#273).
{
  const t = new Translator();

  const call = {
    type: "assistant" as const,
    message: { content: [{ type: "tool_use" as const, id: "tu1", name: "Read", input: {} }] },
  };

  Array.from(t.translate(call));
  assert.equal(t.callsOutstanding(), true);

  for (const content of [
    "This session is being continued from a previous conversation that ran out of context.",
    "<local-command-stdout>Compacted </local-command-stdout>",
  ]) {
    assert.deepEqual([...t.translate({ type: "user", message: { content } })], []);
  }

  assert.equal(t.callsOutstanding(), true, "CLI text answers no call");
  const result = { type: "tool_result" as const, tool_use_id: "tu1", content: "file text" };
  const drawn = [...t.translate({ type: "user", message: { content: [result] } })];
  assert.ok(drawn.length > 0, "a real tool result is still drawn");
  assert.equal(t.callsOutstanding(), false);
}

// The test gate's block reason arrives as a synthetic user frame whose content is a plain string
// (CLI 2.1.332, seen on a live run 2026-11-25), and must draw one reasoning line all the same.
{
  const t = new Translator();

  const text =
    "Stop hook feedback:\n[test gate 1/3] The tests failed, so your turn did not end.\nCommand: x";

  const contents: Array<string | Array<ClaudeContentBlock>> = [text, [{ type: "text", text }]];

  for (const content of contents) {
    const out = t.translate({
      type: "user",
      isSynthetic: true,
      message: { content },
    });

    assert.equal(lastBlock(out)?.type, "reasoning", `gate line drawn for ${typeof content}`);
    assert.match(blockText(lastBlock(out)) ?? "", /1\/3/);
  }

  // Other synthetic string text still draws nothing.
  const other = t.translate({
    type: "user",
    isSynthetic: true,
    message: { content: "Stop hook feedback:\nsomething else" },
  });

  assert.equal(other.length, 0);
  console.log("translator test gate line ok");
}

// A Claude Code update that gives a field another type costs that frame and one log line, not the
// turn; the frame that ends a turn is never skipped.
{
  const logged: Array<string> = [];
  const t = new Translator({ log: (_level, msg) => logged.push(msg) });

  const moved: ClaudeEvent = JSON.parse(
    '{"type":"system","subtype":"informational","content":[{"type":"text","text":"new shape"}]}',
  );

  assert.deepEqual(t.translate(moved), []);
  assert.deepEqual(t.translate(moved), []);
  assert.equal(logged.length, 1, "logged once");
  assert.match(logged[0] ?? "", /could not read .*"system informational"/);
  assert.equal(
    blockText(
      lastBlock(
        t.translate({
          type: "assistant",
          message: { content: [{ type: "text", text: "the answer" }] },
        }),
      ),
    ),
    "the answer",
    "what follows is still shown",
  );
  console.log("translator odd frame ok");
}

// A connection lost while a tool call was being written: the CLI (2.1.355) closes the message with
// message_stop alone, never the block, and starts a new message whose blocks count from 0 again. A
// text block at the cut call's index used to draw that call, half its arguments and no result.
{
  const drawn: Array<string> = [];

  const cut = new Translator({
    onToolCall: (id) => drawn.push(id),
    onToolResult: () => {},
  });

  const se = (event: ClaudeStreamPartial) => cut.translate({ type: "stream_event", event });

  const half = (index: number, id: string, name: string) => {
    se({ type: "content_block_start", index, content_block: { type: "tool_use", id, name } });
    se({
      type: "content_block_delta",
      index,
      delta: { type: "input_json_delta", partial_json: '{"comm' },
    });
  };

  se({ type: "message_start", message: { id: "m1" } });
  half(0, "cut-bash", "Bash");
  half(1, "cut-dsh", "mcp__dsh__subagent");
  se({ type: "message_stop" });
  se({ type: "message_start", message: { id: "m2" } });

  for (const index of [0, 1]) {
    se({ type: "content_block_start", index, content_block: { type: "text" } });
    se({ type: "content_block_delta", index, delta: { type: "text_delta", text: "again" } });
    se({ type: "content_block_stop", index });
  }

  assert.deepEqual(drawn, [], "a call cut before its end is never drawn");
  assert.deepEqual(cut.relayableIds(), [], "and no relay batch waits for one");
  console.log("translator cut tool call ok");
}

// An Edit's diff rides its result: dsh drops the one it draws while the call runs. An edit that only
// deletes, or one that fills an empty file, has an empty side and still is one.
for (const [old_string, new_string] of [
  ["gone\n", ""],
  ["", "first\n"],
]) {
  const metas: Array<unknown> = [];

  const t = new Translator({
    onToolCall: () => 1,
    onToolResult: (_id, _text, _isError, meta) => void metas.push(meta),
  });

  const input = { file_path: "/x/y.ts", old_string, new_string };

  t.translate({
    type: "assistant",
    message: { id: "m1", content: [{ type: "tool_use", id: "e1", name: "Edit", input }] },
  });
  t.translate({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "e1", content: "ok" }] },
  });
  assert.deepEqual(metas, [
    { diffs: [{ path: "/x/y.ts", oldText: old_string, newText: new_string }] },
  ]);
}

console.log("translator empty-sided edit ok");
