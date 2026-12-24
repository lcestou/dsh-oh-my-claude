// Offline self-check: bun src/process.test.ts. No CLI, no file, no network.
// These decoders read control-response payloads the CLI sends over stream-json. They rename fields
// on the way in (isDeferred -> deferred, autocompactSource -> autocompact, isBinary -> binary), so a
// silent rename or a dropped guard would let malformed CLI output through to the panel unnoticed.
import assert from "node:assert/strict";
import {
  pidAlive,
  controlErrorLine,
  controlRequestLine,
  decodeCliModels,
  decodeContextUsage,
  decodeHooksListing,
  decodeMcpStatus,
  decodePermissionRules,
  decodeRewindResult,
  decodeTitle,
  decodeWorkspaceDiff,
  interruptLine,
  toJsonValue,
  toolResultText,
  turnDelta,
  costStateOf,
  isSshHost,
  ClaudeProcess,
  parseQuestions,
  decodeTaskOutput,
  sshArgs,
} from "./process.js";

// A rewind answer: canRewind is true only for the literal true, and the string list drops non-strings.
{
  assert.deepEqual(decodeRewindResult(undefined), { canRewind: false });
  assert.deepEqual(decodeRewindResult(null), { canRewind: false });
  // A non-object (or an array) is not a rewind answer; the default stands rather than throwing.
  assert.deepEqual(decodeRewindResult([1, 2]), { canRewind: false });
  // A truthy non-boolean must not read as "yes": the CLI only ever sends a real boolean here.
  assert.deepEqual(decodeRewindResult({ canRewind: "yes" }), { canRewind: false });
  assert.deepEqual(
    decodeRewindResult({
      canRewind: true,
      error: "dirty tree",
      filesChanged: ["a.ts", 7, "b.ts", null],
      insertions: 3,
      deletions: 1,
    }),
    {
      canRewind: true,
      error: "dirty tree",
      filesChanged: ["a.ts", "b.ts"],
      insertions: 3,
      deletions: 1,
    },
  );
  // Counts that are not numbers are left off, not coerced to 0, so the panel can tell "absent" apart.
  assert.deepEqual(decodeRewindResult({ canRewind: true, insertions: "3" }), { canRewind: true });
}

// Context usage: the field renames are the whole point, and a category missing name or tokens is dropped.
{
  const out = decodeContextUsage({
    categories: [
      { name: "system", tokens: 100, isDeferred: true, kind: "deferred" },
      { name: "tools", tokens: 50, kind: "used" },
      { name: "no-tokens" },
      { tokens: 5 },
      "junk",
    ],
    totalTokens: 150,
    maxTokens: 200_000,
    percentage: 0.1,
    model: "claude-opus-4-8",
    autocompactSource: "threshold",
  });

  // `kind` is what the panel classifies a row on — the CLI's description says never to classify on
  // the English name — so a kind the plugin does not know is dropped rather than shown as a row
  // whose tokens count as conversation.
  assert.deepEqual(out.categories, [
    { name: "system", tokens: 100, deferred: true, kind: "deferred" },
    { name: "tools", tokens: 50, deferred: false, kind: "used" },
  ]);
  assert.deepEqual(
    decodeContextUsage({ categories: [{ name: "later", tokens: 1, kind: "something-new" }] })
      .categories,
    [{ name: "later", tokens: 1, deferred: false }],
  );
  assert.equal(out.totalTokens, 150);
  assert.equal(out.maxTokens, 200_000);
  assert.equal(out.percentage, 0.1);
  assert.equal(out.model, "claude-opus-4-8");
  // The CLI names it autocompactSource; the panel reads out.autocompact. A rename breaks the badge.
  assert.equal(out.autocompact, "threshold");

  // A running total read per turn. The CLI's cost and API time climb for the life of a process, and
  // every reader of a turn record sums it, so a rise that was stored whole would bill each turn for
  // the whole session again. A figure below the last one is a total that started over.
  const running = [12.94, 16.15, 16.95, 21.3];
  let soFar = 0;

  const perTurn = running.map((total) => {
    const share = turnDelta(total, soFar);
    soFar = total;

    return share;
  });

  assert.deepEqual(
    perTurn.map((n) => Number(n.toFixed(2))),
    [12.94, 3.21, 0.8, 4.35],
  );
  assert.equal(Number(perTurn.reduce((a, b) => a + b, 0).toFixed(2)), 21.3);
  assert.equal(turnDelta(0.5, 40), 0.5, "a total that restarted is already this turn's own");
  assert.equal(turnDelta(-1, 0), 0, "no negative share from a figure the CLI should never send");

  // What a resumed process counts from: the transcript's last cost-state row. The figures are the
  // ones a real session showed on 2026-10-07, where the next result read 580.71 and was stored as
  // one turn's cost.
  const state = (cost: unknown, api: unknown) =>
    JSON.stringify({ type: "cost-state", totalCostUSD: cost, totalAPIDuration: api });

  const text = [
    JSON.stringify({ type: "user", message: { content: "hi" } }),
    state(330.54, 15_002_317),
    JSON.stringify({ type: "assistant" }),
    state(569.46, 26_371_690),
    "",
  ].join("\n");

  const from = costStateOf(text);
  assert.deepEqual(from, { costUsd: 569.46, apiMs: 26_371_690 }, "the last row wins");
  assert.equal(turnDelta(580.71, from.costUsd).toFixed(2), "11.25", "the turn's own share");
  assert.equal(costStateOf("") ?? costStateOf('{"type":"user"}\n'), undefined);
  assert.deepEqual(
    costStateOf(`${state(1, 2)}\n{"type":"cost-state","totalCostUSD":9`),
    { costUsd: 1, apiMs: 2 },
    "a torn last row falls back to the one before",
  );
  assert.deepEqual(
    costStateOf(`${state(1, 2)}\n${state("9", null)}\n${state(-1, 5)}`),
    { costUsd: 1, apiMs: 2 },
    "rows with the wrong types or a negative total are skipped",
  );
  assert.deepEqual(costStateOf(state(3, 4)), { costUsd: 3, apiMs: 4 }, "no trailing newline");

  // Missing everything: totals fall back to 0, optional strings stay absent, categories is empty.
  const bare = decodeContextUsage({});
  assert.deepEqual(bare, { categories: [], totalTokens: 0, maxTokens: 0, percentage: 0 });
  assert.equal("model" in bare, false);
  assert.equal("autocompact" in bare, false);
}

// Workspace diff: stats live under an optional `diff` wrapper, and hunks join to files by path.
{
  const wrapped = decodeWorkspaceDiff({
    diff: {
      stats: { filesCount: 2, linesAdded: 10, linesRemoved: 4 },
      perFileStats: [
        { path: "a.ts", added: 8, removed: 4, isBinary: false, isUntracked: false },
        { path: "logo.png", isBinary: true, isUntracked: true },
      ],
      hunks: [
        {
          path: "a.ts",
          hunks: [{ oldStart: 1, newStart: 1, lines: ["-old", "+new", 42] }],
        },
      ],
    },
  });

  assert.equal(wrapped.filesCount, 2);
  assert.equal(wrapped.linesAdded, 10);
  assert.equal(wrapped.linesRemoved, 4);
  assert.equal(wrapped.files.length, 2);
  // isBinary/isUntracked are renamed, and missing numbers coerce to 0 rather than NaN or undefined.
  assert.deepEqual(wrapped.files[1], {
    path: "logo.png",
    added: 0,
    removed: 0,
    binary: true,
    untracked: true,
    hunks: [],
  });
  // A non-string line inside a hunk is dropped, keeping the rendered diff text clean.
  const first = wrapped.files[0];
  assert.ok(first);
  assert.deepEqual(first.hunks, [{ oldStart: 1, newStart: 1, lines: ["-old", "+new"] }]);

  // The same payload without the `diff` wrapper is read the same way: the CLI has sent both shapes.
  const flat = decodeWorkspaceDiff({
    stats: { filesCount: 1, linesAdded: 1, linesRemoved: 0 },
    perFileStats: [{ path: "x", added: 1, removed: 0 }],
  });

  assert.equal(flat.filesCount, 1);
  assert.deepEqual(flat.files[0], {
    path: "x",
    added: 1,
    removed: 0,
    binary: false,
    untracked: false,
    hunks: [],
  });

  // Names as git quotes them, sent by 2.1.357: file rows and hunks carry the same ones.
  const named = (path: string) =>
    decodeWorkspaceDiff({
      perFileStats: [{ path, isUntracked: true }],
      hunks: [{ path, hunks: [{ oldStart: 1, newStart: 1, lines: ["+x"] }] }],
    }).files.map((f) => [f.path, f.hunks.length]);

  for (const [sent, name] of [
    [String.raw`"\303\261.txt"`, "ñ.txt"],
    [String.raw`"q\"uote.txt"`, 'q"uote.txt'],
    [String.raw`"ta\tb.txt"`, "ta\tb.txt"],
    [String.raw`"back\\slash.txt"`, String.raw`back\slash.txt`],
    [String.raw`"back\\303.txt"`, String.raw`back\303.txt`],
    [String.raw`"d\303\255r/a.txt" => "d\303\255r/\303\261.txt"`, "dír/a.txt => dír/ñ.txt"],
    [String.raw`"p/\303\261.txt" => p/new.txt`, "p/ñ.txt => p/new.txt"],
    [String.raw`"\"a\" => b"`, '"a" => b'],
    ["a => b.txt", "a => b.txt"],
    ["src/{a => b}/c.ts", "src/{a => b}/c.ts"],
    ["sp ace.txt", "sp ace.txt"],
    [String.raw`"\377.txt"`, String.raw`"\377.txt"`],
  ] as const) {
    assert.deepEqual(named(sent), [[name, 1]], sent);
  }

  // No stats at all: every count is 0 and the file list is empty, not undefined.
  assert.deepEqual(decodeWorkspaceDiff(undefined), {
    filesCount: 0,
    linesAdded: 0,
    linesRemoved: 0,
    files: [],
  });
}

// MCP status: name is required, status defaults, version comes from serverInfo, error beats message.
{
  const out = decodeMcpStatus({
    mcpServers: [
      { name: "fs", status: "connected", serverInfo: { version: "1.2.3" } },
      { name: "api" },
      { status: "connected" },
      { name: "broke", status: "failed", error: "boom", message: "ignored when error is present" },
      { name: "warned", message: "just a message" },
    ],
  });

  assert.equal(out.length, 4);
  assert.deepEqual(out[0], { name: "fs", status: "connected", version: "1.2.3" });
  // A server with no status reads as "unknown", not the empty string.
  assert.deepEqual(out[1], { name: "api", status: "unknown" });
  // error takes precedence over message; when only message is present it fills error instead.
  const broke = out[2];
  const warned = out[3];
  assert.ok(broke);
  assert.ok(warned);
  assert.equal(broke.error, "boom");
  assert.equal(warned.error, "just a message");
}

// CLI models: value is required, resolvedModel and displayName fall back to value, efforts filters.
{
  const out = decodeCliModels({
    models: [
      {
        value: "opus",
        resolvedModel: "claude-opus-4-8",
        displayName: "Opus",
        supportedEffortLevels: ["low", 5, "high"],
      },
      { value: "sonnet" },
      { displayName: "no value" },
    ],
  });

  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    value: "opus",
    resolvedModel: "claude-opus-4-8",
    displayName: "Opus",
    efforts: ["low", "high"],
  });
  // A bare model shows its value in both slots so the picker never renders a blank row.
  assert.deepEqual(out[1], {
    value: "sonnet",
    resolvedModel: "sonnet",
    displayName: "sonnet",
    efforts: [],
  });
}

// The control-request wire line: the CLI matches on request_id, so the field names and the trailing
// newline are the contract, not cosmetics.
{
  const line = controlRequestLine("req-1", { subtype: "get_context_usage" });
  assert.ok(line.endsWith("\n"), "one framed line per request");
  const parsed = JSON.parse(line);
  assert.deepEqual(parsed, {
    type: "control_request",
    request_id: "req-1",
    request: { subtype: "get_context_usage" },
  });
}

// toolResultText renders a tool_result for the transcript. The CLI writes content as a bare string
// or as a block array, and a block it has no text for still has to render as something: a throw here
// would take out the whole turn's rows, and an empty string would silently drop an image result.
{
  assert.equal(toolResultText({ content: "plain text" }), "plain text");

  assert.equal(
    toolResultText({
      content: [
        { type: "text", text: "line 1" },
        { type: "text", text: "line 2" },
      ],
    }),
    "line 1\nline 2",
  );

  // A block that is not text keeps its type as a label, and a block with no type at all is named.
  assert.equal(
    toolResultText({
      content: [{ type: "text", text: "text" }, { type: "image" }, { foo: "bar" }],
    }),
    "text\n[image]\n[unknown]",
  );

  // Nothing usable is an empty string, never a throw.
  assert.equal(toolResultText({}), "");
  assert.equal(toolResultText({ content: undefined }), "");

  assert.equal(toolResultText({ content: null }), "");
  assert.equal(toolResultText({ content: 42 }), "");
  assert.equal(toolResultText({ content: {} }), "");

  // Real behaviour worth pinning: a text block with no text renders the word, not an empty line.
  assert.equal(toolResultText({ content: [{ type: "text" }] }), "undefined");

  assert.equal(toolResultText({ content: [{ type: 123 }] }), "[unknown]");
}

// decodeTitle names a session in the sidebar. A blank or non-string answer has to come back as
// undefined so the caller keeps the title it already had, rather than renaming a session to "".
{
  assert.equal(decodeTitle({ title: "Session Title" }), "Session Title");
  assert.equal(decodeTitle({ title: "  Trimmed  " }), "Trimmed");

  assert.equal(decodeTitle({ title: "" }), undefined);
  assert.equal(decodeTitle({ title: "   " }), undefined);

  assert.equal(decodeTitle({}), undefined);
  assert.equal(decodeTitle(undefined), undefined);
  assert.equal(decodeTitle(null), undefined);

  assert.equal(decodeTitle([{ title: "ignored" }]), undefined);

  assert.equal(decodeTitle({ title: 123 }), undefined);
  assert.equal(decodeTitle({ title: true }), undefined);
  assert.equal(decodeTitle({ title: { nested: "object" } }), undefined);
}

// toJsonValue guards the wire: a control response carries whatever a tool handed back, and a value
// JSON cannot hold has to be dropped here rather than throwing inside the write.
{
  assert.equal(toJsonValue("text"), "text");
  assert.equal(toJsonValue(42), 42);
  assert.equal(toJsonValue(true), true);
  assert.deepEqual(toJsonValue({ key: "value" }), { key: "value" });
  assert.deepEqual(toJsonValue([1, 2, 3]), [1, 2, 3]);

  assert.equal(toJsonValue(undefined), undefined);

  const circular: Record<string, unknown> = { a: 1 };
  circular.self = circular;
  assert.equal(toJsonValue(circular), undefined);

  assert.equal(
    toJsonValue(() => {}),
    undefined,
  );

  assert.equal(toJsonValue(Symbol("test")), undefined);

  assert.equal(toJsonValue(BigInt(9_007_199_254_740_992)), undefined);
}

// interruptLine is what Stop writes to stdin. The CLI reads stdin line by line, so a missing
// newline would leave the request sitting in its buffer and the turn running.
{
  const line = interruptLine("req-123");
  assert.ok(line.endsWith("\n"), "wire line ends with newline");
  const parsed = JSON.parse(line);
  assert.equal(parsed.type, "control_request");
  assert.equal(parsed.request_id, "req-123");
  assert.equal(parsed.request.subtype, "interrupt");

  const emptyLine = interruptLine("");
  const emptyParsed = JSON.parse(emptyLine);
  assert.equal(emptyParsed.request_id, "");

  // The id is JSON-escaped, so a quote in it cannot split the line.
  const specialLine = interruptLine(String.raw`req-"quote\"end`);
  const specialParsed = JSON.parse(specialLine);
  assert.equal(specialParsed.request_id, String.raw`req-"quote\"end`);
}

// controlErrorLine answers a control request the plugin could not satisfy. The CLI waits for that
// answer, so the line has to be written even when the error itself is not representable.
{
  const line = controlErrorLine("req-1", "operation failed");
  assert.ok(line.endsWith("\n"), "wire line ends with newline");
  const parsed = JSON.parse(line);
  assert.equal(parsed.type, "control_response");
  assert.equal(parsed.response.subtype, "error");
  assert.equal(parsed.response.request_id, "req-1");
  assert.equal(parsed.response.error, "operation failed");

  const objLine = controlErrorLine("req-2", { code: "FAILED", message: "boom" });
  const objParsed = JSON.parse(objLine);
  assert.deepEqual(objParsed.response.error, { code: "FAILED", message: "boom" });

  const undefinedLine = controlErrorLine("req-3", undefined);
  const undefinedParsed = JSON.parse(undefinedLine);
  assert.equal(undefinedParsed.response.error, undefined);

  // A field JSON cannot hold is dropped; the rest of the error still reaches the CLI.
  const funcLine = controlErrorLine("req-4", { fn: () => {}, str: "text" });
  const funcParsed = JSON.parse(funcLine);
  assert.equal("fn" in funcParsed.response.error, false);
  assert.equal(funcParsed.response.error.str, "text");
}

// Permission rules: text is description.prefix + " " + description.emphasis when both strings,
// else rule. Malformed entries drop without throwing; missing state means empty lists.
{
  const out = decodePermissionRules({
    state: {
      rules: [
        {
          behavior: "allow",
          source: "project",
          rule: "ReadFile",
          description: { prefix: "Allow", emphasis: "reading" },
          editability: "editable",
        },
        { behavior: "deny", source: "global", rule: "EditFile" },
        { behavior: "ask", source: "user", rule: "Bash", description: { prefix: "Run" } },
        { behavior: "ask", description: { prefix: "X", emphasis: "Y" } },
        "junk",
        null,
      ],
      workspaceDirectories: [
        { path: "/home/user/proj", source: "workspace" },
        { path: "/tmp/build", source: "cache" },
        { source: "no-path" },
      ],
      originalCwd: "/home/user/proj",
      managedOnly: true,
    },
  });

  assert.equal(out.rules.length, 4);
  assert.deepEqual(out.rules[0], {
    behavior: "allow",
    source: "project",
    rule: "ReadFile",
    text: "Allow reading",
  });
  assert.deepEqual(out.rules[1], {
    behavior: "deny",
    source: "global",
    rule: "EditFile",
    text: "EditFile",
  });
  assert.deepEqual(out.rules[2], { behavior: "ask", source: "user", rule: "Bash", text: "Bash" });
  assert.deepEqual(out.rules[3], { behavior: "ask", source: "", rule: "", text: "X Y" });
  assert.equal(out.directories.length, 2);
  assert.deepEqual(out.directories[0], { path: "/home/user/proj", source: "workspace" });
  assert.deepEqual(out.directories[1], { path: "/tmp/build", source: "cache" });
  assert.equal(out.managedOnly, true);

  // Empty state yields empty lists; managedOnly defaults to false.
  const empty = decodePermissionRules({});
  assert.deepEqual(empty, { rules: [], directories: [], managedOnly: false });

  // Non-object input is a no-op.
  assert.deepEqual(decodePermissionRules(undefined), {
    rules: [],
    directories: [],
    managedOnly: false,
  });
  assert.deepEqual(decodePermissionRules("x"), {
    rules: [],
    directories: [],
    managedOnly: false,
  });
}

// Hooks listing: text prefers displayText over commandText; source prefers sourceLabel.
// Malformed entries drop without throwing; missing hooks means empty list.
{
  const out = decodeHooksListing({
    events: [{ name: "PreToolUse", hookCount: 2 }],
    hooks: [
      {
        event: "PreToolUse",
        matcher: "Bash",
        source: "project",
        sourceLabel: "proj hook",
        displayText: "Before bash",
        commandText: "cmd",
        editable: true,
      },
      {
        event: "PostToolUse",
        matcher: "",
        source: "global",
        displayText: "",
        commandText: "fallback text",
      },
      { event: "SessionInit", source: "user", commandText: "init hook" },
      { event: "PreToolUse" },
      "junk",
      null,
    ],
  });

  assert.equal(out.hooks.length, 4);
  assert.deepEqual(out.hooks[0], {
    event: "PreToolUse",
    matcher: "Bash",
    source: "proj hook",
    text: "Before bash",
  });
  assert.deepEqual(out.hooks[1], {
    event: "PostToolUse",
    matcher: "",
    source: "global",
    text: "fallback text",
  });
  assert.deepEqual(out.hooks[2], {
    event: "SessionInit",
    matcher: "",
    source: "user",
    text: "init hook",
  });
  assert.deepEqual(out.hooks[3], { event: "PreToolUse", matcher: "", source: "", text: "" });

  // No hooks key at all is an empty list, not undefined.
  const empty = decodeHooksListing({ events: [] });
  assert.deepEqual(empty, { hooks: [] });
  assert.deepEqual(decodeHooksListing(undefined), { hooks: [] });
}

// pidAlive answers only about one process. 0 and negatives are process groups (and -1 is every
// process the user owns): signal 0 to those "succeeds" for a pid nothing runs under, and the
// orphan kill built on that answer would SIGTERM the whole login session.
{
  assert.equal(pidAlive(process.pid), true, "this process is alive");
  assert.equal(pidAlive(-1), false, "-1 is everyone, not a process");
  assert.equal(pidAlive(0), false, "0 is our own group, not a process");
  assert.equal(pidAlive(-process.pid), false, "a negative pid is a group");
  assert.equal(pidAlive(1.5), false, "not a pid at all");
  console.log("pid-alive ok");
}

// ssh host injection. A host that starts with a dash is read by ssh as an option, and
// `-oProxyCommand=<cmd>` runs `<cmd>` on this machine before connecting anywhere. Two routes passed
// a request field straight through as the host. Both defences are pinned: the host is refused, and
// `--` sits before it, so even a host that slipped past the check would be a destination.
{
  const evil = "-oProxyCommand=touch /tmp/pwned;false";
  assert.equal(isSshHost(evil), false, "a dash-led host is refused");
  assert.throws(
    () => sshArgs(evil, "true"),
    /not an ssh host/,
    "sshArgs will not build the command",
  );

  for (const bad of ["", " box", "box\nmore", "a\0b", "-p22"]) {
    assert.equal(isSshHost(bad), false, `refused: ${JSON.stringify(bad)}`);
  }

  for (const good of ["box", "user@box", "box.lan", "10.0.0.5", "user@host.example.com"]) {
    assert.equal(isSshHost(good), true, `accepted: ${good}`);
  }

  const args = sshArgs("user@box", "echo hi");
  const at = args.indexOf("user@box");
  assert.equal(args[at - 1], "--", "option parsing ends immediately before the host");
  assert.equal(args.at(-1), "echo hi", "the script stays last");
}

// AskUserQuestion option previews ride under the question as `detail`, one fenced block each
{
  const q = parseQuestions(
    {
      questions: [
        {
          question: "Which layout?",
          options: [
            { label: "Grid", preview: "| a | b |" },
            { label: "List", description: "one per row" },
          ],
        },
      ],
    },
    "tu1",
  );

  assert.ok(q, "parsed");
  const first = q[0];
  assert.ok(first, "one question");
  assert.equal(first.options.length, 2, "both options kept");
  assert.equal(first.options[1]?.description, "one per row", "descriptions still pass through");
  assert.equal(first.detail, "**Grid**\n\n````\n| a | b |\n````", "the preview is the detail");

  const plain = parseQuestions(
    { questions: [{ question: "Go?", options: [{ label: "Yes" }] }] },
    "tu2",
  );

  assert.equal(plain?.[0]?.detail, undefined, "no detail without a preview");
}

// get_task_output answers: the output string, else the JSON, else nothing
{
  assert.equal(decodeTaskOutput({ output: "line 1\nline 2" }), "line 1\nline 2");
  assert.equal(decodeTaskOutput({ status: "running" }), '{"status":"running"}');
  assert.equal(decodeTaskOutput(undefined), "");
}

// prompt_suggestion frames are consumed by noteSuggestion and parked on the process once a
// result has passed; before one, the frame is for the turn before and is dropped
{
  const proc: {
    suggestion?: { text: string; at: number };
    resultSeen: boolean;
    fired: number;
    onSuggestion?: () => void;
  } = { resultSeen: false, fired: 0 };

  proc.onSuggestion = () => {
    proc.fired += 1;
  };

  const storedText = (): string | undefined => proc.suggestion?.text;
  const note = ClaudeProcess.prototype.noteSuggestion;
  const frame = '{"type":"prompt_suggestion","suggestion":"  Step 3?  "}';
  assert.equal(note.call(proc, frame), true, "before a result: consumed");
  assert.equal(proc.suggestion, undefined, "before a result: not stored");
  proc.resultSeen = true;
  assert.equal(note.call(proc, frame), true, "after a result: consumed");
  assert.equal(storedText(), "Step 3?", "stored trimmed");
  assert.equal(proc.fired, 1, "the hook fired once");
  assert.equal(
    note.call(proc, '{"type":"prompt_suggestion","suggestion":""}'),
    true,
    "empty: consumed",
  );
  assert.equal(storedText(), "Step 3?", "empty: the old text stays");
  assert.equal(
    note.call(proc, '{"type":"result","suggestion":"x"}'),
    false,
    "another type is queued",
  );
  assert.equal(note.call(proc, "not json {"), false, "not JSON is queued");
}

// session_title_changed frames are consumed by noteTitle: the name is kept, onTitle fires once
// per change, and the echo of a name the adapter already set is a no-op
{
  const proc: { title?: string; seen: Array<string>; onTitle?: (t: string) => void } = { seen: [] };
  proc.onTitle = (t) => proc.seen.push(t);
  const note = ClaudeProcess.prototype.noteTitle;

  const frame = (title: string) =>
    JSON.stringify({ type: "system", subtype: "session_title_changed", title });

  assert.equal(note.call(proc, frame("  Probe title ")), true, "consumed");
  assert.deepEqual(proc.seen, ["Probe title"], "fired with the trimmed name");
  assert.equal(note.call(proc, frame("Probe title")), true, "the echo is consumed too");
  assert.deepEqual(proc.seen, ["Probe title"], "but fires nothing");
  assert.equal(note.call(proc, frame("")), true, "an empty name is consumed");
  assert.equal(proc.title, "Probe title", "and changes nothing");
  assert.equal(note.call(proc, '{"type":"system","subtype":"init"}'), false, "other frames queue");
  assert.equal(note.call(proc, "not json {"), false, "not JSON is queued");
}

console.log("process ok");
