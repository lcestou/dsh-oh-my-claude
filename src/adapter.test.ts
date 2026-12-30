// Offline self-check: node src/adapter.test.js. No CLI, no network.
import { ScheduleHolds } from "./schedule-hold.js";
import assert from "node:assert/strict";
import { anthropicStatus, forgetStatus } from "./anthropic-status.js";
import {
  attachmentsOf,
  nativeToolRows,
  Config,
  KNOWN_MODELS,
  Translator,
  commandNames,
  renameTitle,
  mcpToolsByServer,
  hasPendingTodo,
  ClaudeCodeAdapter,
  contextSourceOf,
  ADAPTER_CURRENT,
  accessModeOf,
  approvalsDisabled,
  buildArgs,
  dshToolsGuidance,
  permissionModeFor,
  defaultModesFor,
  isStaleResume,
  probeCli,
  boxFor,
  remoteCwdFor,
  remoteWorkspaceFor,
  setRemoteWorkspaces,
  denyCliFlag,
  unknownFlagIn,
  supports,
  usesStdin,
  buildInput,
  buildPrompt,
  attachmentNotes,
  relayFileHandles,
  isOrphanedStandIn,
  claudeSessionId,
  getCatalog,
  modelFromApi,
  stableModelId,
  projectDirName,
  noteLiveWindow,
  proxyBaseUrl,
  resolveModelInfo,
  resolvedAgent,
  selectTurns,
  TOOL_TEXT_CAP,
  relayBlocks,
  toolResultFor,
  sideQuestionsIn,
  stepContextFor,
  typedStepContext,
  forkPoint,
  userPromptCount,
  keepsLiveTurn,
  dropSent,
  steerKey,
  afterLastAssistant,
  wakeOnlyTurn,
  hasPendingInput,
  WAKE_TEXT,
  finishedTasksText,
  withoutNativeInstructions,
  finishReason,
  isLoginFailure,
  RESTART_TEXT,
  markBusy,
  takeInterrupted,
  registryKey,
  mergeCatalog,
  parseCatalogCache,
  interruptOnAbort,
  noteInterrupt,
  forgetSteers,
  noticeSource,
  RECONNECT_TEXT,
  LIMIT_TEXT,
  THROTTLE_TEXT,
  clientTimeZone,
  killAfterGrace,
  asideAnswerText,
  diffContext,
  contextSizes,
  skillDoctorReply,
  localConfig,
  selectionContext,
  OUTCOME_MESSAGE,
} from "./adapter.js";
import type { ExecLike, ToolResultMeta, TranslatorBlock, TurnRecord } from "./adapter.js";
import { PERMISSION_MODES } from "./state.js";
import { isJsonValue, isRec } from "./decode.js";
import { isBlocks } from "./adapter/prompt.js";
import { AUTO_UNCHECKED_REFUSAL, missingFlags } from "./adapter/cli.js";
import {
  CHILD_ENV,
  childEnv,
  claudeDirs,
  resolveCommand,
  scopeFailed,
  withClaudeDirs,
  ClaudeProcess,
  LineQueue,
  TIMEOUT,
  seamSpawner,
  elicitationQuestions,
  elicitationResult,
  isClaudeEvent,
  isIdleReply,
  mcpAuthUrl,
  mcpAuthNeedsNothing,
} from "./process.js";
import type { WorkspaceDiff } from "./process.js";
import {
  buildRedactor,
  CLAUDE_HOME,
  COMMAND_UNSEEN_MS,
  hasPendingNotice,
  loadCommandCatalog,
  noteBoot,
  resolveClaudeHome,
  saveCommandCatalog,
  stateDir,
} from "./state.js";
import type {
  ClaudeEvent,
  ClaudeProcessSpec,
  ClaudeStreamPartial,
  SubprocessHandle,
  RelayEvent,
  RelayResult,
  SteerAttachment,
  ElicitationRequest,
  TurnPrep,
  WaitingSteer,
} from "./process.js";
import type { LooseMessage } from "./adapter.js";
import { elapsedText, formatToolCall, resetClock, tokensText } from "./translator.js";
import type { TurnEnd } from "./translator.js";
import { MessageId, ReasoningEffortId, ToolCallId } from "@deepseek-ai/dsh-llm";
import type {
  ContentBlock,
  FileBlock,
  FinishReason,
  GenerateOptions,
  ImageBlock,
  LlmFailure,
  Message,
  MessageSource,
  StreamChunk,
  TextBlock,
} from "@deepseek-ai/dsh-llm";
import type {
  Agent,
  ApprovalOutcome,
  ApprovalRequest,
  AskUserQuestionAnswer,
  JsonValue,
  OptionalServices,
  PluginContext,
  Session,
  SessionController,
  SessionEvent,
  SubprocessSpawnSpec,
} from "./dsh.js";
import type { SubprocessHandle as SeamHandle } from "./dsh.js";
import { asSessionId, asToolCallId, COMMAND_CATALOG } from "./dsh.js";
import { fakeAgent, fakePluginContext, fakeSession, notFaked } from "./test-context.js";
import { isTypedSteerUuid } from "./typed-steers.js";
import type { PluginContextOverrides } from "./test-context.js";

// Every real process carries a `steers` map, and the publish paths reach `steersFor` from most
// mutations now, so a fake without one would throw where the product never does.
const fakeProc = (o: Partial<ClaudeProcess>): ClaudeProcess => {
  // SAFETY: a partial fake of the class. Each suite hands in the members its path reads, checked
  // against ClaudeProcess.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a real ClaudeProcess spawns the CLI, and a stub of every member would change what the adapter's optional reads see
  const p = o as ClaudeProcess;

  // In place, not a copy: some blocks keep the original object and read what the adapter set on it.
  if (!p.steers) {
    p.steers = new Map();
  }

  p.turnsRead ??= 0;
  // The CLI says it has a line within milliseconds.
  p.taken ??= () => Promise.resolve();

  // The reaper and the processes view ask every process whether it holds a pending wake.
  if (!("schedules" in p)) {
    Object.assign(p, { schedules: new ScheduleHolds() });
  }

  return p;
};

/** A line off the CLI's stdout, checked the way the process reads one: any object with a string
 *  `type` passes, so a test can feed the translator a type it has never seen. Throws otherwise. */
const wireEvent = (line: string): ClaudeEvent => {
  const v: unknown = JSON.parse(line);

  if (isClaudeEvent(v)) {
    return v;
  }

  throw new Error(`not a stream-json event: ${line}`);
};

/** Message fixtures: the shapes dsh sends, written loosely and checked against `LooseMessage`. */
const message = (m: LooseMessage) => m;
const messageList = (list: Array<LooseMessage>) => list;

const emptySpec: ClaudeProcessSpec = {
  cwd: "",
  model: undefined,
  effort: null,
  mode: "",
  sessionId: null,
  temporary: false,
};

/** Reads a stream to its end and drops the chunks; a throw from the stream propagates. */
const drain = async (chunks: AsyncIterable<StreamChunk>) => {
  for await (const _ of chunks) {
    // Read to the end only: the checks after a drain look at what the turn recorded.
  }
};

/** The value at `path` inside parsed JSON, or undefined where the path leaves an object. Reads what
 *  the adapter wrote to the CLI's stdin without trusting its shape. */
const pathIn = (value: JsonValue | undefined, ...path: Array<string>): JsonValue | undefined => {
  let at = value;

  for (const key of path) {
    if (typeof at !== "object" || at === null) {
      return undefined;
    }

    at = Object.entries(at).find(([k]) => k === key)?.[1];
  }

  return at;
};

/** The inner `response` of every control_response among `lines`; a line that is not JSON (the
 *  prompt itself goes down the same pipe) is skipped. */
const controlAnswers = (lines: Array<string>): Array<JsonValue | undefined> =>
  lines.flatMap((line) => {
    let parsed: JsonValue;

    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }

    return pathIn(parsed, "type") === "control_response"
      ? [pathIn(parsed, "response", "response")]
      : [];
  });

/** Turn options for `sessionId` on the provider and model the suites use, with no messages unless
 *  `overrides` gives some. */
const turnOptions = (
  sessionId: string,
  overrides: Partial<GenerateOptions> = {},
): SessionOptions => ({
  provider: "claude-code",
  model: "m",
  messages: [],
  ...overrides,
  sessionId: asSessionId(sessionId),
});

/** One content block of a user line the adapter wrote to the CLI's stdin. */
type StdinBlock = {
  type: string;
  text?: string;
  source?: { type?: string; media_type?: string; data?: string };
};

/** Whether `b` is a stdin content block: a string `type`, and `text` and `source` of the right
 *  kind where present. The object itself is kept, so a deepEqual still sees every key it has. */
const isStdinBlock = (b: JsonValue): b is { [key: string]: JsonValue } & StdinBlock => {
  if (typeof b !== "object" || b === null || Array.isArray(b)) {
    return false;
  }

  const { type, text, source } = b;

  const sourceOk =
    source === undefined ||
    (typeof source === "object" &&
      source !== null &&
      !Array.isArray(source) &&
      ["type", "media_type", "data"].every(
        (k) => source[k] === undefined || typeof source[k] === "string",
      ));

  return typeof type === "string" && (text === undefined || typeof text === "string") && sourceOk;
};

/** The uuid and content blocks of a user line the adapter wrote to the CLI's stdin; a missing
 *  line, or one that is not a user line, reads as no uuid and no blocks. */
const stdinLine = (line: string | undefined) => {
  const parsed: JsonValue = JSON.parse(line ?? "{}");
  const content = pathIn(parsed, "message", "content");
  const uuid = pathIn(parsed, "uuid");

  return {
    uuid: typeof uuid === "string" ? uuid : undefined,
    blocks: Array.isArray(content) ? content.filter(isStdinBlock) : [],
  };
};

/** A one-prompt request with no model picked: the empty id reads as unset everywhere the adapter
 *  checks a model, as dsh's request without one did. */
const promptRequest = (text: string, model = ""): GenerateOptions => ({
  provider: "claude-code",
  model,
  messages: [userTurn(text)],
});

/** The text of a message's first block, or undefined when there is no message or it starts with
 *  something other than text. */
const firstText = (m: Message | undefined) => {
  const first = m?.content[0];

  return first?.type === "text" ? first.text : undefined;
};

/** A dsh session controller that resolves agents with `resolveAgent`; its other methods throw. */
const fakeController = (resolveAgent: SessionController["resolveAgent"]): SessionController => ({
  resolveAgent,
  create: notFaked("sessionController.create"),
  prompt: notFaked("sessionController.prompt"),
  state: notFaked("sessionController.state"),
  wait: notFaked("sessionController.wait"),
});

/** A dsh call the CLI is waiting on, for fakes that only count or clear `relays`. */
const pendingRelay = (id: string): RelayEvent => ({
  type: "dsh_relay",
  id,
  name: "bash",
  args: {},
  resolve: () => {},
  reject: () => {},
});

/** A dsh tool bridge on a loopback port nobody listens on, with no tools and no open calls. */
const fakeBridge = (overrides: Partial<McpBridge> = {}): McpBridge => ({
  base: "http://127.0.0.1:1",
  key: "k",
  via: "loopback",
  toolsFor: () => [],
  openCalls: () => 0,
  ...overrides,
});

/** A host context with `on` and nothing loaded: `sessions.get` and `agents.get` answer undefined,
 *  as they do for a session dsh does not hold live, and every other service method throws until
 *  faked. `overrides` replace those defaults member by member. */
const bareCtx = (overrides: PluginContextOverrides = {}): PluginContext =>
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    ...overrides,
  });

/** `ctx` on a dsh with no attachment store: `ctx.attachments` reads undefined, which the plugin
 *  checks for before it loads an image, though dsh's type always carries the service. Redefines
 *  the member on `ctx` itself and returns it. */
const withoutAttachments = (ctx: PluginContext): PluginContext =>
  Object.defineProperty(ctx, "attachments", { get: () => undefined });

/** The failure of an error or aborted finish; throws when the reason has none, which fails the test. */
const failureOf = (r: FinishReason | undefined): LlmFailure => {
  if (r && (r.kind === "error" || r.kind === "aborted")) {
    return r.failure;
  }

  throw new Error(`no failure on finish reason ${r?.kind}`);
};

/** Whether `c` is a chunk of `type`, so the caller sees that variant's fields. */
const isChunk = <K extends StreamChunk["type"]>(
  c: StreamChunk | undefined,
  type: K,
): c is Extract<StreamChunk, { type: K }> => c?.type === type;

/** Narrow a chunk to one type or fail the test with the type it actually had. */
const chunkOf = <K extends StreamChunk["type"]>(c: StreamChunk | undefined, type: K) => {
  if (!isChunk(c, type)) {
    throw new Error(`expected a ${type} chunk, got ${c?.type}`);
  }

  return c;
};

/** A session event as dsh's log holds it; `seq` and `time` default to 0 for fakes that read neither. */
const sessionEvent = (
  type: string,
  data: Record<string, JsonValue> = {},
  seq = 0,
): SessionEvent => ({
  type,
  seq,
  time: 0,
  data,
});

/** What dsh's session log keeps of an append's data: a JSON copy, the way it lands on disk. Covers
 *  both `append` overloads, `tool/result`'s typed message included; throws when the copy is not an
 *  object, which no append writes. */
const loggedData = (data: unknown): Record<string, JsonValue> => {
  // The line written to disk and read back, not a clone: JSON drops what the log cannot hold.
  const line = JSON.stringify(data);
  const copy: unknown = JSON.parse(line);

  if (!isJsonValue(copy) || !isJsonRecord(copy)) {
    throw new TypeError("append data is not a JSON object");
  }

  return copy;
};

/** A JSON value that is an object, not an array or null. */
const isJsonRecord = (v: JsonValue): v is Record<string, JsonValue> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** Messages as they reach the adapter off the wire. dsh's `Message` type names four source kinds,
 *  requires an id and a complete block; these fixtures carry the producer-named kinds, id-less rows
 *  and bare blocks the plugin also meets, which no typed value can express, so this one cast
 *  stands in for the wire. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one entry point for wire rows dsh's Message type cannot express: producer-named source kinds, id-less rows, attachment-less images
const wireMessages = (list: Array<object>): Array<Message> => list as Array<Message>;

/** A typed user prompt as dsh hands it to the provider. */
const userTurn = (text: string, id = "u1"): Message => ({
  id: MessageId(id),
  role: "user",
  source: { kind: "user" },
  content: [{ type: "text", text }],
});

/** A user message as dsh's inbox holds it, for fakes that read only its id. */
const inboxMessage = (id: string): Message => ({
  id: MessageId(id),
  role: "user",
  source: { kind: "user" },
  content: [],
});

/** The text of a text or reasoning block-end. */
const blockTextOf = (c: StreamChunk | undefined): string => {
  const b = chunkOf(c, "block-end").block;

  if (b.type === "text" || b.type === "reasoning") {
    return b.text;
  }

  throw new Error(`block has no text: ${b.type}`);
};

/** The block a block-end chunk closes; throws on any other chunk. */
const endBlockOf = (c: StreamChunk | undefined) => chunkOf(c, "block-end").block;

/** The reason a finish chunk carries; throws on any other chunk. */
const finishOf = (c: StreamChunk | undefined) => chunkOf(c, "finish").reason;

/** The token usage a usage chunk carries; throws on any other chunk. */
const usageOf = (c: StreamChunk | undefined) => chunkOf(c, "usage").usage;

/** The block index of a block-start, delta or block-end chunk; throws on usage and finish. */
const indexOf = (c: StreamChunk | undefined): number => {
  if (c && "index" in c) {
    return c.index;
  }

  throw new Error(`chunk has no index: ${c?.type}`);
};

/** The text of a text or reasoning delta; throws on any other chunk. */
const deltaTextOf = (c: StreamChunk | undefined): string => {
  if (c?.type === "text-delta" || c?.type === "reasoning-delta") {
    return c.text;
  }

  throw new Error(`expected a text or reasoning delta, got ${c?.type}`);
};

import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { tmpdir } from "node:os";
import { firstPartyOf, forgetFirstParty } from "./first-party.js";
import { unwatchSettings, watchSettingsIn } from "./adapter/routing.js";
import { homedir } from "node:os";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { serverText } from "./locale.js";
import { join as joinPath } from "node:path";
import { STATE_DIR } from "./state.js";
import { LINEUP_PROBE_ARGS, withCustomModels } from "./adapter/catalog.js";
import { removeOnExit, tempDir } from "./test-tmp.js";
import { forkTranscriptTo } from "./transcript.js";
import type { ForkPoint } from "./transcript.js";
import type { McpBridge } from "./mcp.js";
import type { Decision, SessionOptions } from "./adapter/types.js";

/** Poll `cond` every 5 ms for up to 2 s; a fixed sleep flakes under a loaded suite. */
async function until(cond: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400 && !(await cond()); i++) {
    await sleep(5);
  }
}

// The plugin hands a Claude Code it starts with a stated window these two variables, and that
// Claude's shell passes them on, so a suite run from such a session saw a window the person had
// set and the router-row window checks failed. The suite only ever sets them in settings files.
delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;

delete process.env.CLAUDE_CODE_MAX_CONTEXT_TOKENS;

declare module "./adapter.js" {
  interface Translator {
    finished: boolean;
    toolPending: boolean;
    relayed: Set<string>;
    open: Map<number, TranslatorBlock>;
    index: number;
    dshIds: Set<string>;
    aborting: boolean;
    log: (level: string, msg: string) => void;
  }
}

const config = new Config({});

assert.equal(config.permissionMode, "dsh");

assert.deepEqual(config.allowedTools, []);

assert.equal(config.titleModel, "haiku");

assert.equal(config.resume, true);

// providerId defaults to claude-code; settingsNs and displayName derive correctly
assert.equal(config.providerId, "claude-code");

const workConfig = new Config({
  providerId: "claude-code-work",
  providerName: "Work",
});

assert.equal(workConfig.providerId, "claude-code-work");

// registry key separates instances even with the same sessionId
assert.notEqual(
  registryKey("claude-code-work", "s1"),
  registryKey("claude-code", "s1"),
  "different provider ids produce different keys",
);

assert.equal(registryKey("claude-code-work", "s1").slice(0, 15), "claude-code-wor");

// invalid provider id throws at construction
const badCtx = fakePluginContext({ on() {} });

assert.throws(
  () => new ClaudeCodeAdapter(badCtx, new Config({ providerId: "gpt" })),
  /invalid providerId/,
);

// displayName and settingsNs derive from config
const defaultAdapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

assert.equal(defaultAdapter.providerId, "claude-code");

assert.equal(defaultAdapter.displayName, "Oh My Claude");

assert.equal(defaultAdapter.settingsNs, "llm-claude-code");

const workAdapter = new ClaudeCodeAdapter(bareCtx(), workConfig);

assert.equal(workAdapter.providerId, "claude-code-work");

assert.equal(workAdapter.displayName, "Work");

// empty providerName falls back to auto-derived name
const autoWorkAdapter = new ClaudeCodeAdapter(
  bareCtx(),
  new Config({ providerId: "claude-code-work" }),
);

assert.equal(autoWorkAdapter.displayName, "Oh My Claude (work)");

assert.equal(workAdapter.settingsNs, "llm-claude-code-work");

// A logged-out box carries the hint in its provider name and re-registers its route once per
// change, so the picker learns it without a restart; a repeat of the same state is a no-op.
{
  const replaced: Array<Array<string>> = [];
  workAdapter.registration = { replace: (p) => void replaced.push(p) };
  workAdapter.setLoggedIn(true);
  assert.equal(workAdapter.providerInfo("claude-code-work").name, "Work");
  assert.deepEqual(replaced, []);
  workAdapter.setLoggedIn(false);
  workAdapter.setLoggedIn(false);
  assert.equal(workAdapter.providerInfo("claude-code-work").name, "Work (not logged in)");
  assert.deepEqual(replaced, [["claude-code-work"]]);
  workAdapter.setLoggedIn(true);
  assert.equal(workAdapter.providerInfo("claude-code-work").name, "Work");
  assert.equal(replaced.length, 2);
}

// state dir for non-default id nests under STATE_DIR/<providerId>; STATE_DIR itself is the
// suite's tmp dir, or on a bare run the temp dir state.ts made and exported to DSH_OMC_STATE_DIR.
assert.equal(
  stateDir("claude-code"),
  process.env.DSH_OMC_STATE_DIR || joinPath(homedir(), ".local", "state", "dsh-oh-my-claude"),
);

assert.equal(
  stateDir("claude-code-work"),
  joinPath(stateDir("claude-code"), "claude-code-work"),
  "non-default state dir nests under the shared one",
);

// resolveModelInfo echoes the requested id and only borrows the display name
const rmi = (id: string) => resolveModelInfo("claude-code", id);

assert.equal(rmi("claude-opus-4").id, "claude-opus-4");

assert.equal(rmi("claude-fable-5-1").name, "Claude Fable 5.1");

assert.equal(rmi("bogus").name, "bogus");

assert.equal(rmi("bogus").context, undefined);

assert.equal(rmi("claude-fable-5-1").context?.contextWindow, 1_000_000);

assert.equal(rmi("claude-fable-5-1").reasoning?.defaultEffort, undefined);

assert.equal(rmi("claude-fable-5-1").reasoning?.efforts.length, 5);

// maxEffortLevel caps the offered efforts; an absent cap keeps the full ladder.
assert.deepEqual(
  resolveModelInfo("claude-code", "claude-fable-5-1", undefined, "medium").reasoning?.efforts,
  [
    { id: "low", name: "low" },
    { id: "medium", name: "medium" },
  ],
  "a medium cap trims fable's efforts to low and medium",
);

assert.deepEqual(
  resolveModelInfo("claude-code", "claude-fable-5-1").reasoning?.efforts,
  [
    { id: "low", name: "low" },
    { id: "medium", name: "medium" },
    { id: "high", name: "high" },
    { id: "xhigh", name: "xhigh" },
    { id: "max", name: "max" },
  ],
  "no cap keeps the full five-level ladder",
);

assert.equal(rmi("claude-haiku-4-5").reasoning, undefined);

assert.deepEqual(rmi("claude-haiku-4-5").inputModalities, ["text", "image"]);

// session mapping is deterministic and UUID-shaped
const sid = claudeSessionId("abc");

assert.equal(sid, claudeSessionId("abc"));

assert.match(sid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

assert.notEqual(sid, claudeSessionId("abd"));

assert.equal(projectDirName("/home/me/.dsh/x"), "-home-me--dsh-x");

// Past 200 characters the CLI cuts the name and appends a hash of the whole path. The expected
// name is the one Claude Code 2.1.287 itself used for this directory.
{
  const segments = Array.from(
    { length: 14 },
    (_, i) => `segment-number-${String(i + 1).padStart(2, "0")}`,
  );

  assert.equal(
    projectDirName(`/tmp/omc-long-probe/${segments.join("/")}`),
    `-tmp-omc-long-probe-${segments.slice(0, 10).join("-")}--csc9ne`,
  );
}

// turn selection: fresh sends everything, resume sends only what follows the last assistant turn
const inj = message({
  role: "user",
  content: [{ type: "text", text: "<system-reminder>ctx</system-reminder>" }],
});

const toolMsg = message({
  role: "tool",
  toolCallId: "x",
  content: [],
});

const history = messageList([
  { role: "user", content: "hi" },
  { role: "assistant", content: "yo" },
  toolMsg,
  { role: "user", content: "again" },
  inj,
]);

assert.equal(selectTurns(history, false).length, 4);

assert.deepEqual(
  selectTurns(history, true).map((m) => textOf(m)),
  ["again", "<system-reminder>ctx</system-reminder>"],
);

function textOf(m: LooseMessage) {
  if (typeof m.content === "string") {
    return m.content;
  }

  const first = m.content?.[0];

  return first?.type === "text" ? first.text : "";
}

assert.equal(
  buildPrompt(selectTurns([{ role: "user", content: "hi" }, inj], false)),
  "hi\n\n<system-reminder>ctx</system-reminder>",
);

assert.equal(
  buildPrompt(selectTurns(history, false)),
  "[user]\nhi\n\n[assistant]\nyo\n\n[user]\nagain\n\n[user]\n<system-reminder>ctx</system-reminder>",
);

assert.throws(() => buildPrompt([{ role: "assistant", content: "x" }]));

// Back on Claude after another model: everything since Claude's OWN last reply goes over, the other
// model's tool use included, so the turns it made reach the resumed CLI session. Claude's own tool
// results stay out: they already sit in its transcript.
{
  const switched: Array<LooseMessage> = [
    { role: "user", content: "read note-1" },
    {
      role: "assistant",
      source: { kind: "model", provider: "claude-code", model: "claude-haiku-5-5" },
      content: [
        {
          type: "tool-call",
          id: ToolCallId("toolu_own"),
          name: "read",
          arguments: '{"file_path":"note-1.txt"}',
        },
      ],
    },
    {
      role: "tool",
      toolCallId: "toolu_own",
      content: [{ type: "text", text: "nonce-1: apricot" }],
    },
    {
      role: "assistant",
      source: { kind: "model", provider: "claude-code" },
      content: "now=apricot",
    },
    { role: "user", content: "read note-2" },
    {
      role: "assistant",
      source: { kind: "model", provider: "deepseek-official", model: "deepseek-flash" },
      content: [
        {
          type: "tool-call",
          id: ToolCallId("call_ds"),
          name: "read",
          arguments: '{"file_path":"note-2.txt"}',
        },
      ],
    },
    { role: "tool", toolCallId: "call_ds", content: [{ type: "text", text: "nonce-2: basalt" }] },
    {
      role: "assistant",
      source: { kind: "model", provider: "deepseek-official" },
      content: "now=basalt",
    },
    { role: "user", content: "what did note-2 say?" },
  ];

  const turns = selectTurns(switched, true, "claude-code");
  assert.equal(turns.length, 5, "the other model's turn, its tool use and the new prompt");
  const sent = buildPrompt(turns);
  assert.match(sent, /\[user\]\nread note-2/);
  assert.match(sent, /\(called read \{"file_path":"note-2\.txt"\}\)/);
  assert.match(sent, /\[tool\]\nread returned:\nnonce-2: basalt/);
  assert.match(sent, /\[assistant\]\nnow=basalt/);
  assert.doesNotMatch(sent, /apricot/, "Claude's own turn is already in its session");
  // Without a provider to match, resume keeps the old cut after the last reply of any model.
  assert.equal(selectTurns(switched, true).length, 1);
  // A fresh session gets the whole transcript, both models' tool results included.
  assert.match(buildPrompt(selectTurns(switched, false)), /nonce-1: apricot[\s\S]*nonce-2: basalt/);

  // A long tool output is cut, saying how much was left out.
  const long: Array<LooseMessage> = [
    {
      role: "assistant",
      source: { provider: "openai" },
      content: [{ type: "tool-call", id: ToolCallId("c"), name: "bash", arguments: "{}" }],
    },
    {
      role: "tool",
      toolCallId: "c",
      content: [{ type: "text", text: "x".repeat(TOOL_TEXT_CAP + 50) }],
    },
    { role: "user", content: "and?" },
  ];

  assert.match(buildPrompt(selectTurns(long, false)), /… \(50 more characters\)/);
}

// dsh's own system prompt arrives as role "system" and never reaches the CLI. Verified against a
// fresh session on 2026-09-14: the block sits in the dsh log as a system/message, and neither the
// Claude Code transcript nor the spawned process argv carries a word of it. The card says so, so
// the drop is pinned here rather than left to hold by accident.
const dshSystem = message({
  role: "system",
  content: [{ type: "text", text: "You are an AI agent powered by DeepSeek Harness." }],
});

assert.deepEqual(selectTurns([dshSystem], false), []);

assert.equal(
  buildPrompt(selectTurns(messageList([{ role: "user", content: "hi" }, dshSystem]), false)),
  "hi",
);

// A skill dsh knows: dsh injects its body as this user message, tagged by source.kind and name.
const skill = (name: string): LooseMessage =>
  message({
    role: "user",
    source: { kind: "skill-invocation", name, form: "instructions" },
    content: [
      {
        type: "text",
        text: `<skill_content name="${name}">body</skill_content>`,
      },
    ],
  });

{
  // dsh and Claude Code both know these skills, so the CLI lists them; save/restore the global the
  // CLI writes in bridgeCommands.
  const g: typeof globalThis & { [COMMAND_CATALOG]?: Array<string> } = globalThis;
  const saved = g[COMMAND_CATALOG];

  try {
    g[COMMAND_CATALOG] = ["ic-logos", "commit"];
    // A skill the CLI lists reaches Claude once: dsh's copy is dropped as a duplicate, the typed line stays.
    assert.equal(
      buildPrompt(
        selectTurns(
          messageList([{ role: "user", content: "/ic-logos what file" }, skill("ic-logos")]),
          false,
        ),
      ),
      "/ic-logos what file",
      "the CLI lists the skill, so dsh's copy of the body stays behind",
    );
    // A skill only dsh lists keeps its body: dsh's copy is the only one, so it is not dropped.
    assert.equal(
      buildPrompt(
        selectTurns(
          messageList([{ role: "user", content: "/dsh-only go" }, skill("dsh-only")]),
          false,
        ),
      ),
      '/dsh-only go\n\n<skill_content name="dsh-only">body</skill_content>',
      "a skill the CLI does not list keeps dsh's copy, the only one",
    );
    // Mid-step, the same listed skill dropped from the prompt is also dropped from the step context.
    assert.equal(
      stepContextFor(
        messageList([
          { role: "user", content: "go" },
          { role: "assistant", content: "on it" },
          {
            role: "user",
            source: { kind: "user", rpcId: "s1" },
            content: "/ic-logos again",
          },
          skill("ic-logos"),
        ]),
      ),
      "\n\n<user_messages_during_tool_call>\n/ic-logos again\n</user_messages_during_tool_call>",
      "a skill invoked mid-turn is filtered the same way on the steer path",
    );

    // Of what rides on a tool result, only what the person typed is listed for the reply's `_meta`.
    const midTurn = messageList([
      { role: "user", content: "go" },
      { role: "assistant", content: "on it" },
      { role: "user", source: { kind: "user", rpcId: "s2" }, content: "is it done?" },
      {
        role: "user",
        source: { kind: "subagent-settled" },
        content: "Background subagent x finished",
      },
    ]);

    assert.deepEqual(typedStepContext(midTurn), ["is it done?"]);
    assert.match(stepContextFor(midTurn), /is it done\?\n\nBackground subagent x finished/);
  } finally {
    if (saved === undefined) {
      delete g[COMMAND_CATALOG];
    } else {
      g[COMMAND_CATALOG] = saved;
    }
  }
}

// image-only / attachment-only user turn: no typed text, but not rejected — synthesize a prompt
assert.equal(
  buildPrompt([
    {
      role: "user",
      content: [{ type: "image", attachment: { path: "/x.png" } }],
    },
  ]),
  "(see attached)",
);

// no user turn at all still rejects
assert.throws(() => buildPrompt([{ role: "assistant", content: [{ type: "text", text: "x" }] }]));

// args: chat call carries permission mode and session flags; aux calls are one turn, no tools
const chat = buildArgs({
  model: "claude-fable-5-1",
  reasoningEffort: ReasoningEffortId("max"),
  system: "sys",
  config,
  session: { id: "u", resuming: true },
});

assert.ok(chat.includes("--include-partial-messages") && chat.includes("--input-format"));

assert.deepEqual(chat.slice(-2), ["--resume", "u"]);

assert.ok(
  chat.join(" ").includes("--permission-prompt-tool stdio") &&
    chat.join(" ").includes("--tools default"),
);

assert.ok(chat.join(" ").includes("--permission-mode acceptEdits"));

// Permission mode override is passed through to args
const override = buildArgs({
  model: "m",
  config,
  permissionMode: "plan",
});

assert.ok(override.join(" ").includes("--permission-mode plan"), "override takes precedence");

assert.ok(
  chat.join(" ").includes("--effort max") && chat.join(" ").includes("--append-system-prompt sys"),
);

assert.ok(!chat.join(" ").includes("mcp__dsh__"), "no dsh guidance without the bridge");

// bridged dsh tools: the system prompt gains the subagent guidance so Claude uses mcp__dsh__*
/** A bridged tool schema with the named parameters, as far as the guidance reads one. */
const bridgedTool = (name: string, ...params: Array<string>) => ({
  name,
  description: "",
  parameters: {
    type: "object",
    properties: Object.fromEntries(params.map((p) => [p, {}])),
  },
});

const bridged = buildArgs({
  model: "m",
  system: "sys",
  config,
  session: { id: "u", resuming: false },
  mcp: {
    url: "http://x/mcp/u",
    tools: [
      bridgedTool("subagent", "provider", "model"),
      bridgedTool("list_subagent_models"),
      bridgedTool("subagent_fork"),
      bridgedTool("bash", "run_in_background"),
      bridgedTool("job_output"),
      bridgedTool("job_kill"),
    ],
  },
});

const bridgedSystem = bridged[bridged.indexOf("--append-system-prompt") + 1]!;

// The command line names the variable the key arrives in, never the key: `ps` shows argv to
// every local user.
assert.deepEqual(JSON.parse(bridged[bridged.indexOf("--mcp-config") + 1]!).mcpServers.dsh.headers, {
  "x-dsh-oh-my-claude-key": "${DSH_OMC_MCP_KEY}",
});

{
  const keyed = new ClaudeCodeAdapter(bareCtx(), Config({}));
  keyed.mcp = fakeBridge({ base: "http://x", key: "secret" });
  assert.equal(keyed.localEnvOverride()?.DSH_OMC_MCP_KEY, "secret", "the key rides in the env");

  // Claude's Bash inherits it, so what it prints is masked like the secrets dsh started with.
  keyed.mcp = fakeBridge({ base: "http://x", key: "bridge-key-0001" });
  assert.equal(
    keyed.redact?.("DSH_OMC_MCP_KEY=bridge-key-0001"),
    "DSH_OMC_MCP_KEY=[redacted:DSH_OMC_MCP_KEY]",
  );
}

assert.ok(bridgedSystem.startsWith("sys\n\n"), "dsh system prompt comes first");

assert.ok(bridgedSystem.includes("never the built-in Agent/Task tool"));

assert.ok(bridgedSystem.includes("mcp__dsh__list_subagent_models"));

assert.ok(bridgedSystem.includes("mcp__dsh__subagent_fork runs a child too."));

assert.ok(bridgedSystem.includes("mcp__dsh__bash"), "guidance names the bridged bash tool");

assert.ok(
  bridgedSystem.includes("run_in_background: true"),
  "guidance tells Claude to use run_in_background on it",
);

// The guidance names only the tools the session really has. A Windows session without a
// model-selection policy: the shell tool is pwsh, `subagent` takes no route, and nothing mentions
// bash, list_subagent_models or a preset tool that is not there.
{
  const windows = dshToolsGuidance([
    bridgedTool("subagent"),
    bridgedTool("pwsh", "run_in_background"),
    bridgedTool("job_output"),
  ]);

  assert.ok(windows.includes("`mcp__dsh__pwsh` with `run_in_background: true`"));
  assert.ok(windows.includes("mcp__dsh__subagent runs a child on the default route."));
  assert.ok(windows.includes("read output with `mcp__dsh__job_output`."));

  for (const absent of ["mcp__dsh__bash", "list_subagent_models", "researcher", "job_kill"]) {
    assert.ok(!windows.includes(absent), `${absent} is not offered, so it is not named`);
  }

  assert.ok(!windows.includes("provider"), "no route arguments without a selection policy");
  // dsh's continuable subagent rows take no run_in_background: the hint says how the answer
  // really comes back instead of naming a switch the tool lacks.
  assert.ok(!windows.includes("run_in_background: false"), "the subagent tool has no such switch");
  assert.ok(windows.includes("its answer arrives as a completion notice."));
  // A persistent shell takes no run_in_background, so nothing sends background work to it.
  const persistent = dshToolsGuidance([bridgedTool("bash"), bridgedTool("open_session")]);
  assert.ok(!persistent.includes("run_in_background"));
  assert.ok(!persistent.includes("Agent/Task"), "no subagent tools, no subagent rule");
  assert.ok(persistent.includes("mcp__dsh__open_session makes a new top-level session"));
  assert.ok(!persistent.includes("prompt_session"), "not offered, so not named");

  const followUp = dshToolsGuidance([
    bridgedTool("open_session"),
    bridgedTool("prompt_session"),
    bridgedTool("wait_session"),
  ]);

  assert.ok(followUp.includes("mcp__dsh__prompt_session sends a session a follow-up"));
  assert.ok(followUp.includes("mcp__dsh__wait_session reads a session's replies back."));
  // The host offers the two independently, so each is named only when it is listed.
  const promptOnly = dshToolsGuidance([bridgedTool("prompt_session")]);
  assert.ok(promptOnly.includes("mcp__dsh__prompt_session"));
  assert.ok(!promptOnly.includes("wait_session"), "not offered, so not named");
  assert.equal(dshToolsGuidance(), "dsh tools are available as mcp__dsh__* over MCP.");
  // Code mode lists only run_code (and the bridge's own tools), and still keeps Claude off
  // native Agent children, pointing it at run_code programs instead.
  const code = dshToolsGuidance([bridgedTool("run_code"), bridgedTool("open_session")]);
  assert.ok(code.includes("called from a mcp__dsh__run_code program"));
  assert.ok(code.includes("never the built-in Agent/Task tool"));
  assert.ok(!code.includes("mcp__dsh__subagent"), "no direct subagent tool is named");
}

const fresh = buildArgs({
  model: "m",
  config,
  session: { id: "u", resuming: false },
});

assert.deepEqual(fresh.slice(-2), ["--session-id", "u"]);

const aux = buildArgs({
  model: "haiku",
  purpose: "session-title",
  config,
  session: undefined,
});

assert.deepEqual(aux.slice(-5), ["--tools", "", "--max-turns", "1", "--no-session-persistence"]);

const auxOld = buildArgs({
  model: "haiku",
  purpose: "session-title",
  config,
  session: undefined,
  flags: new Set(["--tools", "--max-turns"]),
});

assert.deepEqual(auxOld.slice(-4), ["--tools", "", "--max-turns", "1"], "older CLI: flag left out");

assert.equal(aux.filter((a) => a === "--tools").length, 1);

assert.ok(!aux.includes("--permission-mode"));

const custom = buildArgs({
  model: "m",
  config: new Config({ allowedTools: ["Bash"], addDirs: ["/x"], maxTurns: 3 }),
});

assert.ok(
  custom.join(" ").includes("--allowedTools Bash") &&
    custom.join(" ").includes("--add-dir /x") &&
    custom.join(" ").includes("--max-turns 3"),
);

// session-only plugins map to repeated --plugin-dir/--plugin-url, gated on flag support
const withPlugins = buildArgs({
  model: "m",
  config: new Config({
    pluginDirs: ["/a", "/b.zip"],
    pluginUrls: ["https://x/p.zip"],
  }),
  flags: new Set(["--plugin-dir", "--plugin-url"]),
});

assert.ok(
  withPlugins.join(" ").includes("--plugin-dir /a --plugin-dir /b.zip") &&
    withPlugins.includes("--plugin-url") &&
    withPlugins.includes("https://x/p.zip"),
);

// A probe that answered but did not list the flag (empty-but-present set): left out. A null/absent
// probe means "assume supported", so it is not the no-support case.
const noFlag = buildArgs({
  model: "m",
  config: new Config({ pluginDirs: ["/a"] }),
  flags: new Set<string>(),
});

assert.ok(!noFlag.includes("--plugin-dir"), "older CLI without the flag: left out");

// The spend cap is the only money guard the plugin hands the CLI: a chat turn carries it, a CLI
// that does not list the flag is not handed one it would die on, unset means no cap (not a cap of
// 0), and title and compaction one-shots never carry it.
{
  const valueOf = (args: Array<string>, flag: string) => {
    const i = args.indexOf(flag);

    return i === -1 ? undefined : args[i + 1];
  };

  const capped = new Config({ maxBudgetUsd: 2.5 });
  assert.equal(valueOf(buildArgs({ model: "m", config: capped }), "--max-budget-usd"), "2.5");
  const listed = new Set(["--max-budget-usd"]);
  assert.equal(
    valueOf(buildArgs({ model: "m", config: capped, flags: listed }), "--max-budget-usd"),
    "2.5",
  );
  const unlisted = new Set(["--model"]);
  assert.ok(
    !buildArgs({ model: "m", config: capped, flags: unlisted }).includes("--max-budget-usd"),
  );
  assert.ok(!buildArgs({ model: "m", config: new Config({}) }).includes("--max-budget-usd"));
  assert.ok(
    !buildArgs({ model: "m", config: capped, purpose: "session-title" }).includes(
      "--max-budget-usd",
    ),
  );
  console.log("budget cap ok");
}

// input line: text first, then images
const line = JSON.parse(buildInput("hi", [{ mediaType: "image/png", data: "AAA" }]));

assert.equal(line.type, "user");

assert.equal(line.message.content[0].text, "hi");

assert.equal(line.message.content[1].source.media_type, "image/png");

// translator: partial deltas become live text/reasoning, whole assistant messages are then ignored
const tr = new Translator();
const se = (event: ClaudeStreamPartial) => tr.translate({ type: "stream_event", event });

// The step's first message_start writes one whitespace reasoning block, dsh's first-token time,
// which dsh does not draw; it takes index 0, so the blocks below start at 1.
assert.deepEqual(se({ type: "message_start" }), [
  { type: "block-start", index: 0, blockType: "reasoning" },
  { type: "reasoning-delta", index: 0, text: " " },
  { type: "block-end", index: 0, block: { type: "reasoning", text: " " } },
]);

assert.deepEqual(
  se({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking" },
  }),
  [],
  "a block is announced with its first text, not at start",
);

assert.deepEqual(
  se({
    type: "content_block_delta",
    index: 0,
    delta: { type: "thinking_delta", thinking: "hmm" },
  }),
  [
    { type: "block-start", index: 1, blockType: "reasoning" },
    { type: "reasoning-delta", index: 1, text: "hmm" },
  ],
);

assert.deepEqual(
  se({
    type: "content_block_delta",
    index: 0,
    delta: { type: "signature_delta", signature: "x" },
  }),
  [],
);

assert.deepEqual(se({ type: "content_block_stop", index: 0 }), [
  { type: "block-end", index: 1, block: { type: "reasoning", text: "hmm" } },
]);

assert.deepEqual(
  se({
    type: "content_block_start",
    index: 1,
    content_block: { type: "tool_use", name: "Read" },
  }).map((e: { type: string }) => e.type),
  ["block-start", "reasoning-delta"],
);

se({
  type: "content_block_delta",
  index: 1,
  delta: { type: "input_json_delta", partial_json: '{"a":1}' },
});

assert.equal(blockTextOf(se({ type: "content_block_stop", index: 1 })[0]), 'Read {"a":1}');

assert.deepEqual(
  tr.translate({
    type: "assistant",
    message: { content: [{ type: "text", text: "dup" }] },
  }),
  [],
);

const res = tr.translate({
  type: "user",
  message: {
    content: [{ type: "tool_result", tool_use_id: "t", content: "1\thello" }],
  },
});

assert.equal(blockTextOf(res.at(-1)), "◀ result\n1\thello");

se({ type: "message_start" });

se({ type: "content_block_start", index: 0, content_block: { type: "text" } });

assert.deepEqual(
  se({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "pong" },
  }),
  [
    { type: "block-start", index: 4, blockType: "text" },
    { type: "text-delta", index: 4, text: "pong" },
  ],
);

assert.equal(tr.finished, false);

const done = tr.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
  usage: { input_tokens: 2, output_tokens: 4, cache_read_input_tokens: 10 },
});

// Usage before finish, never after: dsh fails a stream that emits anything past a terminal finish.
assert.deepEqual(
  done.map((e: { type: string }) => e.type),
  ["usage", "finish"],
);

assert.equal(finishOf(done[1]).kind, "stop");

assert.equal(tr.finished, true);

// This CLI streamed no `message_delta`, so the result frame's own usage is the fallback the last
// step closes with. Every counter is written even at zero: one attempt omitting the cache bucket
// drops the cache-hit row off the whole turn.
assert.deepEqual(usageOf(done[0]), {
  inputTokens: 2,
  outputTokens: 4,
  cacheReadTokens: 10,
  cacheWriteTokens: 0,
  totalTokens: 16,
});

// Spent once: the adapter's own call at the step's end must not re-report the turn's figures.
assert.deepEqual(tr.takeStepUsage(), []);

// With partials on the wire, a step reports its last message's prompt (the context as it stands,
// which dsh's meter reads) and every message's output, not the turn's total. Two messages, as when
// the CLI runs its own Read between them; summing the prompts read five calls at 740k as 3.7M.
const trs = new Translator();

const delta = (usage: NonNullable<ClaudeStreamPartial["usage"]>) =>
  trs.translate({
    type: "stream_event",
    event: { type: "message_delta", usage },
  });

delta({
  input_tokens: 10,
  output_tokens: 337,
  cache_read_input_tokens: 4163,
  cache_creation_input_tokens: 16_576,
  output_tokens_details: { thinking_tokens: 256 },
});

delta({
  input_tokens: 10,
  output_tokens: 544,
  cache_read_input_tokens: 20_739,
  cache_creation_input_tokens: 1354,
  output_tokens_details: { thinking_tokens: 453 },
});

// A nested agent's frames are the result frame's business, not this step's.
trs.translate({
  type: "stream_event",
  parent_tool_use_id: "t1",
  event: {
    type: "message_delta",
    usage: { input_tokens: 99, output_tokens: 99 },
  },
});

assert.deepEqual(trs.takeStepUsage(), [
  {
    type: "usage",
    usage: {
      inputTokens: 10,
      outputTokens: 881,
      cacheReadTokens: 20_739,
      cacheWriteTokens: 1354,
      reasoningTokens: 709,
      totalTokens: 22_984,
    },
  },
]);

// A delta that reports output only leaves the last call's prompt standing, not a zero context.
const tro = new Translator();

tro.translate({
  type: "stream_event",
  event: {
    type: "message_delta",
    usage: { input_tokens: 5, output_tokens: 10, cache_read_input_tokens: 800 },
  },
});

tro.translate({
  type: "stream_event",
  event: { type: "message_delta", usage: { output_tokens: 4 } },
});

const [lone] = tro.takeStepUsage();

assert.equal(usageOf(lone).cacheReadTokens, 800);

assert.equal(usageOf(lone).outputTokens, 14);

// The last step of a turn sees both sources: its own deltas, then the result frame carrying the
// turn's total. It reports the deltas once and the fallback never — a second chunk would be a
// duplicate, and after the terminal finish the same frame emits, which dsh fails a stream for.
const trb = new Translator();

trb.translate({
  type: "stream_event",
  event: {
    type: "message_delta",
    usage: { input_tokens: 3, output_tokens: 7 },
  },
});

const closing = trb.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
  usage: { input_tokens: 40, output_tokens: 90, cache_read_input_tokens: 500 },
});

assert.deepEqual(
  closing.map((e: { type: string }) => e.type),
  ["usage", "finish"],
);

assert.equal(usageOf(closing[0]).outputTokens, 7);

// Nothing left for the adapter's own call at the step's end to spend.
assert.deepEqual(trb.takeStepUsage(), []);

// A dsh tool that ran in the bridge, with no session rows to draw on, folds into reasoning beside
// the other tools: never answer text, which reads as words the model wrote.
const trd = new Translator();

const dshCall = trd.translate({
  type: "assistant",
  message: {
    content: [
      {
        type: "tool_use",
        id: "d1",
        name: "mcp__dsh__subagent_local",
        input: { prompt: "x" },
      },
    ],
  },
});

assert.deepEqual(dshCall, [], "the call draws nothing until its result is in");

const dshResult = trd.translate({
  type: "user",
  message: {
    content: [{ type: "tool_result", tool_use_id: "d1", content: "abc" }],
  },
});

assert.equal(
  chunkOf(dshResult[0], "block-start").blockType,
  "reasoning",
  "bridge result is reasoning, not answer text",
);

assert.match(
  deltaTextOf(dshResult[1]),
  /^⤷ subagent_local\n⤶ result\nabc/,
  "named without the mcp prefix",
);

const nativeResult = trd.translate({
  type: "user",
  message: {
    content: [{ type: "tool_result", tool_use_id: "other", content: "y" }],
  },
});

assert.equal(
  chunkOf(nativeResult[0], "block-start").blockType,
  "reasoning",
  "other tools stay in reasoning",
);

// translator fallback: no partials seen → whole assistant message is emitted
const tr2 = new Translator({ toolActivity: false });

const whole = tr2.translate({
  type: "assistant",
  message: {
    content: [
      { type: "thinking", thinking: "t" },
      { type: "text", text: "pong" },
      { type: "tool_use", id: "toolu_1", name: "Bash", input: {} },
    ],
  },
});

assert.deepEqual(
  whole.map((e: { type: string }) => e.type),
  ["block-start", "reasoning-delta", "block-end", "block-start", "text-delta", "block-end"],
);

assert.deepEqual(
  tr2.translate({
    type: "user",
    message: { content: [{ type: "tool_result", content: "x" }] },
  }),
  [],
);

assert.equal(
  new Translator().translate({
    type: "rate_limit_event",
    rate_limit_info: { status: "allowed" },
  }).length,
  0,
);

// "allowed_warning" = near the cap, not a limit: the turn must go on (ending it made dsh's
// retry re-send the prompt, seen live 2026-09-04)
const warned = new Translator();

// `utilization` rides along on the wire; the translator does not read it.
const warningInfo = { status: "allowed_warning", utilization: 0.9, resetsAt: 1 };

assert.deepEqual(
  warned.translate({
    type: "rate_limit_event",
    rate_limit_info: warningInfo,
  }),
  [],
);

assert.equal(warned.finished, false, "allowed_warning does not end the turn");

const limitedTr = new Translator();

assert.deepEqual(
  limitedTr.translate({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected" },
  }),
  [],
  "the CLI's own message follows, so the turn does not end on this frame",
);

const limited = limitedTr.translate({ type: "result", is_error: false });

// SAFETY: a held limit failure always produces a finish chunk with error reason
const limitedFirst = limited.at(-1);

assert.ok(limitedFirst && "reason" in limitedFirst && limitedFirst.reason.kind === "error");

assert.equal(
  failureOf(chunkOf(limitedFirst, "finish").reason).code,
  "PROVIDER_ERROR",
  "no reset ahead: not a code dsh retries, its retry reopens the step with nothing to send",
);

// SAFETY: result error always produces a finish chunk with error reason
const resultChunk = new Translator()
  .translate({ type: "result", is_error: true, result: "boom" })
  .at(-1);

assert.ok(resultChunk && "reason" in resultChunk && resultChunk.reason.kind === "error");

assert.equal(failureOf(chunkOf(resultChunk, "finish").reason).message, "boom");

assert.deepEqual(new Translator().translate({ type: "system", subtype: "init" }), []);

// Models API mapping + fallback
const api = modelFromApi({
  id: "claude-x",
  display_name: "X",
  max_input_tokens: 500,
  capabilities: {
    effort: {
      supported: true,
      low: { supported: true },
      max: { supported: false },
    },
  },
});

assert.deepEqual(api, {
  provider: "claude-code",
  id: "claude-x",
  name: "X",
  contextWindow: 500,
  efforts: ["low"],
});

// Aim the cache at an empty dir so this exercises the offline floor, not whatever this box cached.
// The runner's own value goes back afterwards, so a child spawned later still inherits it.
const runnerStateDir = process.env.DSH_OMC_STATE_DIR;

process.env.DSH_OMC_STATE_DIR = removeOnExit(joinPath(tmpdir(), `omc-catalog-${process.pid}`));

const failing = await getCatalog(async () => {
  throw new Error("offline");
});

assert.equal(failing, KNOWN_MODELS);

if (runnerStateDir === undefined) {
  delete process.env.DSH_OMC_STATE_DIR;
} else {
  process.env.DSH_OMC_STATE_DIR = runnerStateDir;
}

// A dated id for a model we know is advertised the way the fallback list spells it, so the lineup
// reads the same whether the API answered or not; one we do not know keeps the API's spelling.
assert.equal(stableModelId("claude-haiku-4-5-20251001"), "claude-haiku-4-5");

assert.equal(stableModelId("claude-sonnet-4-5-20250929"), "claude-sonnet-4-5");

assert.equal(stableModelId("claude-opus-5"), "claude-opus-5", "undated ids are left alone");

assert.equal(
  stableModelId("claude-opus-9-20261231"),
  "claude-opus-9-20261231",
  "a model the fallback list does not name keeps its date",
);

assert.equal(modelFromApi({ id: "claude-haiku-4-5-20251001" }).id, "claude-haiku-4-5");

// The persisted catalog round-trips, and any corruption reads as empty so the caller falls back to
// the floor or a fresh fetch rather than feeding a malformed row into the catalog dsh validates.
{
  const good = [modelFromApi({ id: "claude-haiku-4-5-20251001", display_name: "Haiku" })];
  assert.deepEqual(parseCatalogCache(JSON.stringify(good)), good, "clean cache round-trips");

  // A cache written before `createdAt` existed (1.5.x) still reads: the field is optional, as
  // every schemastery field is unless marked required, so an upgrade keeps its catalog.
  const dated = modelFromApi({
    id: "claude-haiku-4-5-20251001",
    display_name: "Haiku",
    created_at: "2026-01-01T00:00:00Z",
  });

  const old = [
    {
      id: dated.id,
      name: dated.name,
      contextWindow: dated.contextWindow,
      efforts: dated.efforts,
    },
  ];

  const read = parseCatalogCache(JSON.stringify(old));
  assert.equal(read.length, 1, "a cache row without createdAt still parses");
  assert.equal(read[0]?.createdAt, undefined, "and carries no date");
  assert.equal(
    parseCatalogCache(JSON.stringify([dated]))[0]?.createdAt,
    dated.createdAt,
    "a dated row keeps its date",
  );
  assert.deepEqual(parseCatalogCache("not json"), [], "garbage reads empty");
  assert.deepEqual(parseCatalogCache(JSON.stringify({ models: [] })), [], "non-array reads empty");

  const wrongProvider = JSON.stringify([
    { provider: "other", id: "x", name: "X", contextWindow: 1, efforts: [] },
  ]);

  assert.deepEqual(parseCatalogCache(wrongProvider), [], "a bad row voids the whole cache");

  const badTypes = JSON.stringify([
    {
      provider: "claude-code",
      id: "y",
      name: "Y",
      contextWindow: "big",
      efforts: [],
    },
  ]);

  assert.deepEqual(parseCatalogCache(badTypes), [], "a mistyped field voids the whole cache");
}

assert.equal(
  resolveModelInfo("claude-code", "claude-haiku-4-5-20251001").context?.contextWindow,
  200_000,
  "a session stored under the dated id still resolves",
);

// A base URL is a proxy exactly when the CLI says so: any host but api.anthropic.com, port included.
assert.equal(proxyBaseUrl(undefined), undefined);

assert.equal(proxyBaseUrl(""), undefined);

assert.equal(proxyBaseUrl("https://api.anthropic.com"), undefined);

assert.equal(proxyBaseUrl("https://api.anthropic.com/v1/"), undefined);

assert.equal(proxyBaseUrl("http://127.0.0.1:8787"), "http://127.0.0.1:8787");

assert.equal(proxyBaseUrl("https://api.anthropic.com:8443"), "https://api.anthropic.com:8443");

assert.equal(proxyBaseUrl("not a url"), "not a url");

// The window a live session reported outranks the table, which only ever holds a guess.
{
  const window = (id: string) => resolveModelInfo("claude-code", id).context?.contextWindow;
  assert.equal(window("claude-opus-5"), 1_000_000, "the table's figure until a session answers");
  noteLiveWindow("claude-opus-5", 500_000);
  assert.equal(
    window("claude-opus-5"),
    500_000,
    "a session's own answer is believed over the table",
  );
  // Switching models reads the other model's own answer, not the one just banked.
  assert.equal(window("claude-sonnet-4-6"), 200_000, "another model keeps its own window");
  // The `[1m]` variant and the dated spelling are the same model wearing a different name.
  noteLiveWindow("claude-haiku-4-5-20251001", 500_000);
  assert.equal(window("claude-haiku-4-5"), 500_000, "a dated id banks under the stable one");
  noteLiveWindow("claude-opus-4-8[1m]", 1_000_000);
  assert.equal(window("claude-opus-4-8"), 1_000_000, "the [1m] suffix banks under the plain id");

  // Nothing usable leaves the last good answer standing.
  for (const bad of [0, -1, Number.NaN, undefined]) {
    noteLiveWindow("claude-opus-5", bad);
  }

  assert.equal(window("claude-opus-5"), 500_000, "a nonsense figure is not banked");
  noteLiveWindow(undefined, 123);
  // A model no table knows still gets a window once a session has run it.
  assert.equal(window("claude-unheard-of-9"), undefined, "unknown model, no guess to offer");
  noteLiveWindow("claude-unheard-of-9", 750_000);
  assert.equal(window("claude-unheard-of-9"), 750_000, "unknown model, answered by its session");
  console.log("live context window ok");
}

// access-mode switch from the dsh UI → Claude Code permission mode, unless config pins one
const policy = (mode: string): LooseMessage => ({
  role: "user",
  content: [
    {
      type: "text",
      text: `Current runtime context.\n\nCurrent DSH file policy: ${mode}. Any`,
    },
  ],
});

assert.equal(accessModeOf([{ role: "user", content: "hi" }]), undefined);

assert.equal(
  accessModeOf([policy("read-only"), policy("danger-full-access")]),
  "danger-full-access",
);

// dsh's approval policy rides in the same snapshot; the last snapshot decides, so a switch back
// to "ask" (a snapshot without the line) clears it, and a plain user message changes nothing.
{
  const never: LooseMessage = {
    role: "user",
    content: [
      {
        type: "text",
        text: "Current runtime context.\n\nCurrent DSH file policy: workspace-write.\n\nApproval prompts are disabled in this session: actions that require approval are rejected automatically.",
      },
    ],
  };

  assert.equal(approvalsDisabled(undefined), false);
  assert.equal(approvalsDisabled([policy("read-only")]), false);
  assert.equal(approvalsDisabled([never]), true);
  assert.equal(approvalsDisabled([never, { role: "user", content: "hi" }]), true);
  assert.equal(approvalsDisabled([never, policy("workspace-write")]), false);
}

assert.equal(permissionModeFor(config, "read-only"), "plan");

assert.equal(permissionModeFor(config, "workspace-write"), "acceptEdits");

assert.equal(permissionModeFor(config, "danger-full-access"), "bypassPermissions");

assert.equal(permissionModeFor(config, undefined), "acceptEdits");

assert.equal(
  permissionModeFor(new Config({ permissionMode: "plan" }), "danger-full-access"),
  "plan",
);

const switched = buildArgs({
  model: "m",
  config,
  accessMode: "danger-full-access",
});

assert.ok(switched.join(" ").includes("--permission-mode bypassPermissions"));

// Ceiling: permissionModeInfo reports allowed modes; setPermissionMode rejects loosening
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.accessModes.set("s", "read-only");
  const infoRo = a.permissionModeInfo("s");
  assert.equal(infoRo.accessMode, "read-only");
  assert.equal(infoRo.ceiling, "plan");
  assert.deepEqual(infoRo.allowed, ["plan"]);
  // With no override each shield gives dsh's mapping; a pinned mode gives the pin on every shield.
  // The Access menu clears a stored override only for a pick equal to these.
  assert.deepEqual(infoRo.defaultModes, {
    "read-only": "plan",
    "workspace-write": "acceptEdits",
    "danger-full-access": "bypassPermissions",
  });
  assert.deepEqual(defaultModesFor(new Config({ permissionMode: "auto" })), {
    "read-only": "auto",
    "workspace-write": "auto",
    "danger-full-access": "auto",
  });

  {
    const r = await a.setPermissionMode("s", "bypassPermissions");
    assert.equal(r.live, false);
    assert.match(r.error!, /looser than/);
  }

  a.accessModes.set("s2", "danger-full-access");
  const infoDfa = a.permissionModeInfo("s2");
  assert.deepEqual(infoDfa.allowed, PERMISSION_MODES);
  const rPlan = await a.setPermissionMode("s2", "plan");
  assert.equal(rPlan.override, "plan");

  // Override must not win when the shield tightens after the fact.
  await a.setPermissionMode("s3", "bypassPermissions");
  a.accessModes.set("s3", "danger-full-access");
  assert.equal(a.getPermissionMode("s3", "danger-full-access"), "bypassPermissions");
  a.accessModes.set("s3", "read-only");
  assert.equal(a.getPermissionMode("s3", "read-only"), "plan");
}

// Live read-back: the info names the mode the running process is in, a switch the CLI took moves
// it, and Bypass on a process launched below bypass is stored for the next spawn, never sent (the
// CLI refuses it on any process not launched in bypass).
{
  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: (id) => fakeSession({ id }) } }),
    Config({}),
  );

  a.permissionPresets = { current: () => "danger-full-access" };
  const sent: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    spec: { ...emptySpec, mode: "default" },
    liveMode: "default",
    askedMode: "default",
    controlListener: undefined,
    write(line: string) {
      const req = JSON.parse(line);
      sent.push(req.request.mode);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {},
          },
        });
      }, 0);

      return true;
    },
  });

  a.accessModes.set("s5", "danger-full-access");
  assert.equal(a.permissionModeInfo("s5").liveMode, null, "no process, no live mode");
  a.processes.set(registryKey(a.providerId, "s5"), proc);
  assert.equal(a.permissionModeInfo("s5").liveMode, "default");

  const bypass = await a.setPermissionMode("s5", "bypassPermissions");
  assert.equal(bypass.live, false, "not sent: the CLI would refuse it");
  assert.deepEqual(sent, []);
  assert.equal(bypass.mode, "bypassPermissions", "stored for the next spawn");
  assert.equal(bypass.liveMode, "default", "the process is still where it was");

  const plan = await a.setPermissionMode("s5", "plan");
  assert.deepEqual(sent, ["plan"]);
  assert.equal(plan.live, true);
  assert.equal(plan.liveMode, "plan", "read back from the accepted switch");
  assert.equal(proc.liveMode, "plan");

  // Launched in bypass: a live switch to bypass goes out and lands.
  proc.spec.mode = "bypassPermissions";
  const back = await a.setPermissionMode("s5", "bypassPermissions");
  assert.deepEqual(sent, ["plan", "bypassPermissions"]);
  assert.equal(back.live, true);
  assert.equal(back.liveMode, "bypassPermissions");

  // A restored transcript's mode is stored unchecked and clamped by the shield at read time.
  await a.restorePermissionMode("s6", "bypassPermissions");
  assert.equal(a.getPermissionMode("s6", "danger-full-access"), "bypassPermissions");
  assert.equal(a.getPermissionMode("s6", "workspace-write"), "acceptEdits");
  await a.restorePermissionMode("s7", "nonsense");
  assert.equal(a.permissionModes.has("s7"), false);
  // The process registry is shared by every adapter in this file; a fake left here trips evict().
  a.processes.delete(registryKey(a.providerId, "s5"));
}

// Thinking budget: unknown until set, and set refuses without a live process to carry it
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  assert.equal(a.thinkingInfo("s").tokens, undefined);
  const r = await a.setThinkingBudget("s", 10_000);
  assert.equal(r.ok, false);
  assert.equal(r.live, false);
  assert.match(r.error!, /no live Claude process/);
  // A rejected set must not record a phantom budget.
  assert.equal(a.thinkingInfo("s").tokens, undefined);
}

// reload_plugins is best-effort: with no live process it is not an error, it just did not apply live
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const r = await a.reloadPlugins("s");
  assert.equal(r.ok, true);
  assert.equal(r.live, false);
  assert.equal(r.error, undefined);
}

// CLI flag probe: missing flags are left out; missing --input-format switches to positional prompt
assert.equal(supports(null, "--anything"), true);

const oldCli = new Set(["--print", "--output-format", "--model", "--permission-mode"]);

assert.equal(usesStdin(oldCli), false);

const legacy = buildArgs({
  model: "m",
  config,
  flags: oldCli,
  promptText: "hello there",
  session: { id: "u", resuming: true },
});

assert.deepEqual(legacy.slice(0, 2), ["-p", "hello there"]);

assert.ok(
  !legacy.includes("--include-partial-messages") &&
    !legacy.includes("--resume") &&
    !legacy.includes("--effort"),
);

assert.ok(legacy.includes("--permission-mode"));

const probed = await probeCli((cmd, args, opts, cb) =>
  cb(
    null,
    args[0] === "--help"
      ? "Usage: claude [options]\n  --effort <level>\n  --input-format <f>\n"
      : "9.9.9 (Claude Code)\n",
  ),
);

assert.equal(probed.version, "9.9.9 (Claude Code)");

assert(probed.flags);

assert.ok(probed.flags.has("--effort") && probed.flags.has("--input-format"));

// Which binary a turn is measured against. `sshHost` defaults to "" for a local provider, and an
// empty string is an answer to `??` but not to `||`: reading it as an answer sent the probe to the
// local claude while the spawn ran on the box, and the box was handed a flag its older CLI exits 1
// on. A remote-workspace cwd names its box whether or not this instance has one of its own.
assert.equal(boxFor("", "devbox"), "devbox");

assert.equal(boxFor(undefined, "devbox"), "devbox");

assert.equal(boxFor("nova", "devbox"), "nova", "this instance's own box wins");

assert.equal(boxFor("", undefined), undefined, "a local turn in a local workspace stays local");

// The other half of the same choice: which path the turn runs in. A remote workspace's dsh cwd is
// an empty local placeholder, so a spawn that kept it would land the far claude in a directory with
// nothing in it. The redirect is by host and path together, so two boxes may hold placeholders for
// the same path without one answering for the other.
{
  setRemoteWorkspaces([
    {
      name: "app",
      host: "devbox",
      remoteCwd: "/home/devbox/projects/app",
      path: "/state/remote-workspaces/devbox__app",
      workspaceId: "w-1",
    },
  ]);
  assert.equal(
    remoteCwdFor("devbox", "/state/remote-workspaces/devbox__app"),
    "/home/devbox/projects/app",
    "the placeholder becomes the real remote path",
  );
  assert.equal(
    remoteCwdFor("nova", "/state/remote-workspaces/devbox__app"),
    "/state/remote-workspaces/devbox__app",
    "another box does not inherit this box's redirect",
  );
  assert.equal(remoteCwdFor("devbox", "/home/me/work"), "/home/me/work", "an ordinary cwd is kept");
  assert.equal(
    remoteWorkspaceFor("/state/remote-workspaces/devbox__app")?.host,
    "devbox",
    "a local provider still sends this cwd's turn to the box",
  );
  assert.equal(remoteWorkspaceFor("/home/me/work"), undefined);

  // A stand-in whose row is gone is an orphan: its workspace was removed, dsh kept the session.
  const standIns = joinPath(STATE_DIR, "remote-workspaces");
  const kept = joinPath(standIns, "devbox__kept");
  setRemoteWorkspaces([
    {
      name: "kept",
      host: "devbox",
      remoteCwd: "/srv/kept",
      path: kept,
      workspaceId: "w-2",
    },
  ]);
  assert.equal(
    isOrphanedStandIn(kept),
    false,
    "a stand-in with its row is a live remote workspace",
  );
  assert.equal(
    isOrphanedStandIn(joinPath(standIns, "devbox__gone")),
    true,
    "a stand-in with no row is a removed one",
  );
  assert.equal(isOrphanedStandIn("/home/me/work"), false, "an ordinary cwd never is");
  assert.equal(isOrphanedStandIn(standIns), false, "nor is the stand-ins' own parent");
  setRemoteWorkspaces([]);
}

// A remote target probes the box's own claude over ssh, so an older remote binary is handed only the
// flags it actually has and never a flag it would exit 1 on (e.g. --forward-subagent-text).
const remoteProbe = await probeCli(
  (cmd, args, _opts, cb) => {
    assert.equal(cmd, "ssh");
    // The host and the script are the last two words, whatever `-o` options precede them.
    assert.equal(args.at(-2), "nova");
    cb(
      null,
      (args.at(-1) ?? "").includes("--help")
        ? "Usage: claude [options]\n  --input-format <f>\n"
        : "1.0.0 (Claude Code)\n",
    );
  },
  "claude",
  "nova",
);

assert.equal(remoteProbe.version, "1.0.0 (Claude Code)");

assert(remoteProbe.flags);

assert.ok(remoteProbe.flags.has("--input-format"));

assert.ok(!remoteProbe.flags.has("--forward-subagent-text"));

// A probe can be wrong — a box updates its CLI, or `--help` comes back empty over a stalled ssh and
// every flag reads as supported. What the binary printed when it refused a flag outranks the probe.
{
  assert.equal(
    unknownFlagIn("error: unknown option '--forward-subagent-text'"),
    "--forward-subagent-text",
  );
  assert.equal(unknownFlagIn("claude exited 1: no output"), undefined);

  let helps = 0;

  const helpful =
    (help: string): ExecLike =>
    (_cmd, args, _opts, cb) => {
      const line = args.at(-1) ?? "";

      if (line.includes("--help")) {
        helps++;
      }

      cb(null, line.includes("--help") ? help : "1.0.0 (Claude Code)\n");
    };

  // A binary that refuses a flag never sees it again, even though `--help` still lists it.
  const listed = "Usage\n --input-format <f>\n --forward-subagent-text\n";
  assert.ok(
    (await probeCli(helpful(listed), "claude", "vega")).flags?.has("--forward-subagent-text"),
  );
  assert.equal(denyCliFlag("claude", "vega", "--forward-subagent-text"), true);
  // A second refusal of the same flag is not something to retry, so it answers false.
  assert.equal(denyCliFlag("claude", "vega", "--forward-subagent-text"), false);
  const after = (await probeCli(helpful(listed), "claude", "vega")).flags;
  assert.ok(!after?.has("--forward-subagent-text"));
  assert.ok(after?.has("--input-format"), "only the refused flag is dropped");

  // A probe that answered nothing is not cached: the next turn asks again rather than living with
  // one stalled ssh for the life of the process.
  helps = 0;
  assert.equal((await probeCli(helpful(""), "claude", "rigel")).flags, null);
  await probeCli(helpful(""), "claude", "rigel");
  assert.equal(helps, 2, "an empty --help is re-probed");

  // With no probe at all every flag reads as supported, so a denial has to subtract from the full
  // guarded list rather than from nothing.
  assert.equal(denyCliFlag("claude", "rigel", "--effort"), true);
  const blind = (await probeCli(helpful(""), "claude", "rigel")).flags;
  assert.ok(!blind?.has("--effort"));
  assert.ok(blind?.has("--input-format") && blind?.has("--resume"));

  // What an updated CLI stopped listing is named for the log; no answer from the probe names nothing.
  const all = missingFlags(new Set());
  assert.ok(all.includes("--effort") && !all.includes("--thinking-display"));
  assert.deepEqual(missingFlags(new Set(all.filter((f) => f !== "--effort"))), ["--effort"]);
  assert.deepEqual(missingFlags(null), []);
}

// A turn whose CLI died on a flag it does not have: the adapter takes the flag out of every later
// spawn for that binary and asks for one retry, and refuses to ask twice for the same flag.
{
  const a = new ClaudeCodeAdapter(
    bareCtx(),
    new Config({
      providerId: "claude-code-flagtest",
      command: "claude-flagtest",
    }),
  );

  const died = fakeProc({
    stderr: "error: unknown option '--forward-subagent-text'\n",
    stray: "",
  });

  assert.equal(a.dropRejectedFlag(died, turnOptions("s1")), true);
  assert.equal(a.dropRejectedFlag(died, turnOptions("s1")), false, "no retry loop");

  // The denial reaches the flag set the next spawn is built from.
  const probe = await probeCli(
    (_cmd, args, _opts, cb) =>
      cb(
        null,
        (args.at(-1) ?? "").includes("--help")
          ? "Usage\n --input-format <f>\n --forward-subagent-text\n"
          : "2.0.0 (Claude Code)\n",
      ),
    "claude-flagtest",
  );

  assert.ok(!probe.flags?.has("--forward-subagent-text"));
  assert.ok(probe.flags?.has("--input-format"));
  // A turn that died for any other reason is not a flag problem and must not ask for a retry.
  assert.equal(
    a.dropRejectedFlag(fakeProc({ stderr: "Killed", stray: "" }), turnOptions("s1")),
    false,
  );
}

const soon = Math.floor(Date.now() / 1000) + 120;

{
  // A rejected limit does not end the turn: the CLI's own synthetic message follows and is
  // relayed, then the result frame carries the failure and its retry-after.
  const t = new Translator();
  assert.deepEqual(
    t.translate({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: soon },
    }),
    [],
  );
  assert.equal(t.finished, false);

  const said = t.translate({
    type: "assistant",
    message: {
      content: [{ type: "text", text: "You've reached your Fable limit." }],
    },
  });

  assert.equal(blockTextOf(said.at(-1)), "You've reached your Fable limit.", "the CLI's own words");
  const fin = t.translate({ type: "result", is_error: false }).at(-1);
  assert.equal(failureOf(finishOf(fin)).code, "RATE_LIMIT");
  assert.equal(
    failureOf(finishOf(fin)).message,
    `You've hit your usage limit · resets ${resetClock(soon * 1000)}`,
    "no rateLimitType: the CLI's generic wording",
  );
  const retryAfter = failureOf(finishOf(fin)).providerRetryAfterMs ?? 0;
  assert.ok(retryAfter > 100_000 && retryAfter <= 120_000);
}

{
  // The CLI names the limit from rateLimitType; the same table is used here.
  const t = new Translator();
  t.translate({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      resetsAt: soon,
      rateLimitType: "seven_day_overage_included",
    },
  });
  assert.equal(
    failureOf(finishOf(t.translate({ type: "result", is_error: false }).at(-1))).message,
    `You've hit your Fable limit · resets ${resetClock(soon * 1000)}`,
  );
}

{
  // The CLI's error reference prints a time today, a weekday inside the week, a date beyond it.
  const day = 24 * 60 * 60 * 1000;
  assert.match(
    resetClock(Date.now() + (40 * day) / 24, "America/New_York"),
    /^[A-Z][a-z]{2} \d{1,2}(:\d{2})?[ap]m \(America\/New_York\)$/,
    "inside the week: weekday and time",
  );
  assert.match(
    resetClock(Date.now() + 9 * day, "America/New_York"),
    // ICU joins date and time with ", " or " at " depending on its version (Bun 1.4.4: " at ").
    /^[A-Z][a-z]{2} \d{1,2}(,| at) \d{1,2}(:\d{2})?[ap]m \(America\/New_York\)$/,
    "beyond the week: date and time",
  );
  assert.equal(resetClock(1_757_199_600_000, "America/New_York"), "7pm (America/New_York)");
  assert.equal(resetClock(1_757_201_400_000, "America/New_York"), "7:30pm (America/New_York)");
}

{
  // With the wait armed the row says the task continues by itself, and the translator reports the
  // reset instant for the adapter to arm; a reset already past arms nothing.
  const t = new Translator({ continueAfterLimit: true });
  t.translate({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      resetsAt: soon,
      rateLimitType: "five_hour",
    },
  });
  assert.equal(
    failureOf(finishOf(t.translate({ type: "result", is_error: false }).at(-1))).message,
    `You've hit your 5-hour limit · resets ${resetClock(soon * 1000)} · continuing automatically when it resets`,
  );
  assert.equal(t.limitResetAt, soon * 1000);
  const past = new Translator({ continueAfterLimit: true });
  past.translate({
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", resetsAt: 1 },
  });
  assert.equal(past.limitResetAt, undefined);
  // The API throttling requests is a rejection with no reset and an error result: the turn
  // reports the CLI's sentence, not a plan limit.
  const throttled = new Translator();
  throttled.translate({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });

  const gaveUp = failureOf(
    finishOf(
      throttled
        .translate({
          type: "result",
          is_error: true,
          api_error_status: 429,
          result: "API Error: Server is temporarily limiting requests (not your usage limit)",
        })
        .at(-1),
    ),
  );

  assert.equal(gaveUp.code, "PROVIDER_ERROR");
  assert.match(gaveUp.message, /not your usage limit/);
  // Extra usage covering the overflow: the CLI shows no limit, neither does the turn.
  const covered = new Translator();
  assert.deepEqual(
    covered.translate({
      type: "rate_limit_event",
      rate_limit_info: {
        status: "rejected",
        resetsAt: soon,
        overageStatus: "allowed",
        isUsingOverage: true,
      },
    }),
    [],
  );
  assert.equal(covered.limitFailure, undefined);
  // Credits exhausted as well: the plan's window reopens first, and that is enough to go on.
  const drained = new Translator();
  drained.translate({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      resetsAt: soon,
      overageStatus: "rejected",
      overageResetsAt: soon + 3600,
    },
  });
  assert.ok(
    (failureOf(finishOf(drained.translate({ type: "result", is_error: false }).at(-1)))
      .providerRetryAfterMs ?? Infinity) <= 3_600_000,
  );
  // Retry banners take the browser's zone when dsh stamped one on a prompt.
  const tokyo = new Translator({ timeZone: "Asia/Tokyo" });

  const tz = tokyo.translate({
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 10,
    retry_delay_ms: 1000,
    error: { formatted: "x", rate_limits: { resets_at: soon } },
  });

  assert.match(blockTextOf(tz.at(-1)), /\(Asia\/Tokyo\)\)/);
  assert.equal(
    clientTimeZone([
      {
        role: "user",
        source: { kind: "user", clientTimeZone: "Europe/Lisbon" },
      },
      { role: "assistant" },
      {
        role: "user",
        source: { kind: "user", clientTimeZone: "America/New_York" },
      },
      { role: "user", source: { kind: "plugin", plugin: "x" } },
    ]),
    "America/New_York",
  );
  assert.equal(clientTimeZone([{ role: "user" }]), undefined);
  console.log("limit-wait ok");
}

// stale --resume detection
assert.equal(
  isStaleResume({
    type: "result",
    is_error: true,
    errors: ["No conversation found with session ID: x"],
  }),
  true,
);

assert.equal(isStaleResume({ type: "result", is_error: true, errors: ["boom"] }), false);

assert.equal(isStaleResume({ type: "result", is_error: false }), false);

// SAFETY: result with errors produces a finish chunk with error reason
const rl2 = new Translator().translate({
  type: "result",
  is_error: true,
  errors: ["a", "b"],
});

assert.ok(rl2[0] && "reason" in rl2[0] && finishOf(rl2[0]).kind === "error");

assert.equal(failureOf(finishOf(rl2[0])).message, "a; b");

// denied tool calls are counted and reported once at the end of the turn
const td = new Translator({ toolTextLimit: 100 });

td.translate({
  type: "user",
  message: {
    content: [
      {
        type: "tool_result",
        is_error: true,
        content: "This command requires approval",
      },
    ],
  },
});

td.translate({
  type: "user",
  message: {
    content: [{ type: "tool_result", is_error: true, content: "boom" }],
  },
});

// A program's own words, not a refusal.
td.translate({
  type: "user",
  message: {
    content: [
      {
        type: "tool_result",
        is_error: true,
        content: "Exit code 1\ncat: /root/x: Permission denied",
      },
    ],
  },
});

const ended = td.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
});

assert.equal(ended[0]?.type, "block-start");

// SAFETY: text-delta event exists for this transcript
const textDelta = ended.find((e: { type: string }) => e.type === "text-delta");

assert.ok(textDelta && "text" in textDelta);

assert.ok((textDelta as { text?: string }).text?.includes("denied 1 tool call "));

assert.equal(finishOf(ended.at(-1)).kind, "stop");

assert.equal(new Translator().translate({ type: "result", is_error: false })[0]?.type, "finish");

// result frame with usage fields records a turn summary via onResult
const recorded: Array<TurnRecord> = [];

const trWithResult = new Translator({
  onResult: (s: TurnRecord) => recorded.push(s),
});

trWithResult.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
  total_cost_usd: 0.42,
  duration_ms: 34_000,
  duration_api_ms: 12_000,
  num_turns: 3,
  usage: {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 900,
    cache_creation_input_tokens: 0,
  },
});

assert.equal(recorded.length, 1, "onResult fired once per result frame");

// SAFETY: recorded.length is exactly 1 above
assert.equal(recorded[0]!.costUsd, 0.42);

assert.equal(recorded[0]!.durationMs, 34_000);

assert.equal(recorded[0]!.apiMs, 12_000);

assert.equal(recorded[0]!.turns, 3);

assert.equal(recorded[0]!.input, 100);

assert.equal(recorded[0]!.output, 50);

assert.equal(recorded[0]!.cacheRead, 900);

assert.equal(recorded[0]!.cacheWrite, 0);

// How the turn ended rides beside the record: is_error reads as failed, and the reply goes through
// the redactor when masking is on. The record itself never carries the reply (it is written to disk).
{
  const ends: Array<[TurnRecord, TurnEnd]> = [];

  const tr = new Translator({
    onResult: (s: TurnRecord, end: TurnEnd) => ends.push([s, end]),
    redact: (s: string) => s.replaceAll("hunter2", "***"),
  });

  const frame = {
    type: "result" as const,
    stop_reason: "end_turn",
    total_cost_usd: 0,
    duration_ms: 1,
  };

  tr.translate({ ...frame, is_error: true, result: "Failed: token hunter2" });
  tr.translate({ ...frame, is_error: false, result: "Done." });
  new Translator({ onResult: (s: TurnRecord, end: TurnEnd) => ends.push([s, end]) }).translate({
    ...frame,
    result: "plain hunter2",
  });
  assert.deepEqual(
    ends.map(([, e]) => e),
    [
      { failed: true, reply: "Failed: token ***" },
      { failed: false, reply: "Done." },
      { failed: false, reply: "plain hunter2" },
    ],
    "is_error maps to failed; the reply is masked only when a redactor is set",
  );
  assert.ok(
    ends.every(([r]) => !JSON.stringify(r).includes("hunter2")),
    "the record kept on disk holds no reply text",
  );
}

// missing fields default to 0
const missing: Array<TurnRecord> = [];

const trMissing = new Translator({
  onResult: (s: TurnRecord) => missing.push(s),
});

trMissing.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
});

// no total_cost_usd or duration_ms → condition stays false, nothing recorded
assert.equal(missing.length, 0);

// A result with only one of the two figures, or one of an odd type, still records a finite
// number: the adapter takes the cost as the session's running total, and NaN would stick there.
{
  // Off the wire, as the CLI writes it: these frames carry the odd types on purpose.
  const record = (frame: Record<string, JsonValue>) => {
    const out: Array<TurnRecord> = [];
    new Translator({ onResult: (s: TurnRecord) => out.push(s) }).translate(
      wireEvent(
        JSON.stringify({ type: "result", is_error: false, stop_reason: "end_turn", ...frame }),
      ),
    );

    return out;
  };

  const durationOnly = record({ duration_ms: 1000 });
  assert.equal(durationOnly.length, 1, "a duration alone is recorded");
  assert.equal(durationOnly[0]?.costUsd, 0);
  assert.equal(record({ total_cost_usd: "0.25", duration_ms: 1 })[0]?.costUsd, 0.25);
  assert.equal(
    record({ total_cost_usd: null, duration_ms: 1 })[0]?.costUsd,
    0,
    "null is 0, not NaN",
  );

  const failed = record({
    is_error: true,
    subtype: "error_during_execution",
    total_cost_usd: 0.1,
    duration_ms: 5,
  });

  assert.equal(failed[0]?.costUsd, 0.1, "an error result still records the money spent");
  assert.doesNotThrow(() => record({ total_cost_usd: 0.1, permission_denials: [null, 3, {}] }));
  console.log("result cost ok");
}

// permission_denials converts tool calls to rule labels, deduped and in insertion order
const deniedTurns: Array<TurnRecord> = [];

const trDenied = new Translator({
  onResult: (s: TurnRecord) => deniedTurns.push(s),
});

trDenied.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
  total_cost_usd: 0,
  duration_ms: 0,
  permission_denials: [
    { tool_name: "Bash", tool_input: { command: "git status --short" } },
    { tool_name: "Read", tool_input: { file_path: "/home/user/.zshrc" } },
    { tool_name: "Bash", tool_input: { command: "git status --short" } }, // duplicate
  ],
});

assert.equal(deniedTurns.length, 1, "onResult fired once");

// SAFETY: deniedTurns.length is exactly 1 above
assert.deepEqual(deniedTurns[0]!.denials, ["Bash(git status:*)", "Read(/home/user/.zshrc)"]);

// no permission_denials → record has no denials field
const nodenialsRecords: Array<TurnRecord> = [];

const trNoDenials = new Translator({
  onResult: (s: TurnRecord) => nodenialsRecords.push(s),
});

trNoDenials.translate({
  type: "result",
  is_error: false,
  stop_reason: "end_turn",
  total_cost_usd: 0,
  duration_ms: 0,
});

assert.equal(nodenialsRecords.length, 1);

// SAFETY: nodenialsRecords.length is exactly 1 above
assert.equal(nodenialsRecords[0]!.denials, undefined);

// forwarded subagent text renders as reasoning even while partials are on
const ts2 = new Translator();

ts2.translate({ type: "stream_event", event: { type: "message_start" } });

const sub = ts2.translate({
  type: "assistant",
  parent_tool_use_id: "toolu_1",
  message: { content: [{ type: "text", text: "child says hi" }] },
});

// SAFETY: subagent message always produces a block-end chunk
const subLast = sub.at(-1);

assert.ok(subLast && "block" in subLast);

assert.equal(blockTextOf(subLast), "↳ subagent\nchild says hi");

// SAFETY: tool_result always produces a block-end chunk
const toolResultChunk = new Translator({ toolTextLimit: 5 })
  .translate({
    type: "user",
    message: { content: [{ type: "tool_result", content: "abcdefghij" }] },
  })
  .at(-1);

assert.ok(toolResultChunk && "block" in toolResultChunk);

assert.equal(blockTextOf(toolResultChunk), "◀ result\nabcde…");

assert.ok(buildArgs({ model: "m", config }).includes("--forward-subagent-text"));

assert.equal(new Config({}).idleTimeoutMs, 1_800_000);

// control channel helpers
const {
  parseQuestions,
  answersFor,
  userTurnLine,
  decodeCancelled,
  controlResponseLine,
  allowResult,
  denyResult,
  permissionReason,
} = await import("./process.js");

const qs = parseQuestions(
  {
    questions: [
      {
        question: "Tea or coffee?",
        header: "Drink",
        options: [{ label: "tea" }, { label: "coffee", description: "hot" }],
      },
    ],
  },
  "toolu_9",
);

assert.ok(qs);

assert.equal(qs.length, 1);

// SAFETY: qs[0] exists because we asserted length === 1
const firstQ = qs[0];

assert.ok(firstQ);

assert.equal(firstQ.id, "toolu_9:0");

// SAFETY: options[1] exists because we asserted options has 2 elements
const secondOpt = firstQ.options[1];

assert.ok(secondOpt);

assert.deepEqual(secondOpt, { label: "coffee", description: "hot" });

assert.equal(parseQuestions({ questions: [] }, "x"), undefined);

assert.equal(
  parseQuestions({ questions: [{ question: "q", options: [{ nope: 1 }] }] }, "x"),
  undefined,
);

assert.deepEqual(answersFor(qs, { answers: [{ id: "toolu_9:0", selected: ["tea"] }] }), {
  "Tea or coffee?": "tea",
});

assert.deepEqual(
  answersFor(qs, {
    answers: [{ id: "toolu_9:0", selected: [], custom: "water" }],
  }),
  { "Tea or coffee?": "water" },
);

const turn = JSON.parse(userTurnLine([{ type: "text", text: "hi" }]));

assert.equal(turn.type, "user");

assert.equal(turn.parent_tool_use_id, null);

assert.equal(turn.message.content[0].text, "hi");

// No uuid: byte-identical to the line before the steer card existed.
assert.equal(
  userTurnLine([{ type: "text", text: "hi" }]),
  '{"type":"user","session_id":"","message":{"role":"user","content":[{"type":"text","text":"hi"}]},"parent_tool_use_id":null}\n',
);

assert.equal(JSON.parse(userTurnLine([{ type: "text", text: "hi" }], "u-1")).uuid, "u-1");

assert.equal(decodeCancelled({ cancelled: true }), true);

assert.equal(decodeCancelled({ cancelled: false }), false);

assert.equal(decodeCancelled({}), false);

assert.equal(decodeCancelled(null), false);

assert.equal(decodeCancelled(undefined), false);

const cr = JSON.parse(controlResponseLine("r1", allowResult("t1", { a: 1 })));

assert.equal(cr.type, "control_response");

assert.equal(cr.response.request_id, "r1");

assert.equal(cr.response.response.behavior, "allow");

assert.deepEqual(cr.response.response.updatedInput, { a: 1 });

assert.equal(denyResult("t1", "no").decisionClassification, "user_reject");

assert.equal(
  permissionReason("Bash", { command: "ls -la" }, { title: "Run ls" }),
  "Run ls: ls -la",
);

assert.equal(
  permissionReason("PowerShell", { command: "Get-ChildItem" }, { title: "Run it" }),
  "Run it: Get-ChildItem",
  "the Windows shell tool shows its command, not its arguments as JSON",
);

assert.ok(buildArgs({ model: "m", config }).includes("--permission-prompt-tool"));

assert.ok(
  !buildArgs({ model: "m", config: new Config({ approvals: false }) }).includes(
    "--permission-prompt-tool",
  ),
);

assert.ok(
  !buildArgs({ model: "m", purpose: "session-title", config }).includes("--permission-prompt-tool"),
);

// idle-timer pause: a closed tool_use block sets toolPending until the tool result arrives
const tp = new Translator();

tp.translate({ type: "stream_event", event: { type: "message_start" } });

tp.translate({
  type: "stream_event",
  event: {
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", name: "Bash" },
  },
});

assert.equal(tp.toolPending, false);

tp.translate({
  type: "stream_event",
  event: { type: "content_block_stop", index: 0 },
});

assert.equal(tp.toolPending, true);

tp.translate({
  type: "user",
  message: { content: [{ type: "tool_result", content: "done" }] },
});

assert.equal(tp.toolPending, false);

const tq = new Translator({ toolActivity: false });

tq.translate({ type: "stream_event", event: { type: "message_start" } });

assert.deepEqual(
  tq.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", name: "Bash" },
    },
  }),
  [],
);

assert.deepEqual(
  tq.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  }),
  [],
);

assert.equal(tq.toolPending, true);

console.log("ok");

// --- a tool called with no arguments still fires its call, so its result is not an orphan ---
{
  const calls: Array<{ id: string; name: string; input: string }> = [];

  const tr = new Translator({
    onToolCall: (id: string, name: string, input: string) => calls.push({ id, name, input }),
  });

  tr.translate({ type: "stream_event", event: { type: "message_start" } });
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "tu0", name: "ExitPlanMode" },
    },
  });
  // The CLI streams one delta carrying the empty string for a `{}` input.
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 0,
      delta: { partial_json: "" },
    },
  });
  tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });
  assert.equal(calls.length, 1, "the call fires on the id, not on having arguments");
  assert.equal(calls[0]!.input, "{}");
}

// --- the whole-message echo is dropped, a message the CLI sends on its own is not ---
{
  const tr = new Translator();
  tr.translate({
    type: "stream_event",
    event: { type: "message_start", message: { id: "m1" } },
  });
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text" },
    },
  });
  tr.translate({
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { text: "hi" } },
  });
  tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });
  assert.deepEqual(
    tr.translate({
      type: "assistant",
      message: { id: "m1", content: [{ type: "text", text: "hi" }] },
    }),
    [],
    "the echo of what just streamed is a duplicate",
  );

  // What the CLI sends after refusing a turn on a rate limit: its own message, never streamed.
  const limit = tr.translate({
    type: "assistant",
    message: {
      id: "m2",
      content: [{ type: "text", text: "5-hour limit reached" }],
    },
  });

  assert.ok(
    JSON.stringify(limit).includes("5-hour limit reached"),
    "a message that never streamed is shown",
  );
}

// --- native relay: Claude's view of a relayed dsh tool call stays hidden, dsh renders it ---
{
  const tr = new Translator({ relay: true });

  const start = tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: {
        type: "tool_use",
        id: "tu1",
        name: "mcp__dsh__subagent_local",
      },
    },
  });

  assert.deepEqual(start, [], "relayed dsh tool_use opens no visible block");

  const stop = tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });

  assert.deepEqual(stop, []);
  assert.equal(tr.toolPending, true, "still counts as a running tool for the idle timer");
  tr.relayed.add("tu1"); // dsh ran it natively

  const res = tr.translate({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "tu1", content: "done" }],
    },
  });

  assert.deepEqual(res, [], "its result row is dsh's to render, not ours");
  const plain = new Translator({ relay: false });
  plain.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: {
        type: "tool_use",
        id: "tu2",
        name: "mcp__dsh__subagent_local",
      },
    },
  });
  // SAFETY: open has entry for index 0
  const plainBlock = plain.open.get(0);
  assert.ok(plainBlock);
  assert.equal(plainBlock.blockType, "hidden", "without relay the call still draws no text block");
}

{
  const tr = new Translator();
  tr.index = 3;

  const chunks = [
    ...relayBlocks(tr, { ...pendingRelay("c1"), name: "subagent_local", args: { prompt: "hi" } }),
  ];

  assert.deepEqual(
    chunks.map((c) => c.type),
    ["block-start", "tool-call-delta", "block-end"],
  );
  // relayBlocks yields at least one chunk, and the first carries the reserved block index.
  assert.equal(indexOf(chunks[0]), 3);
  assert.equal(tr.index, 4, "reserves one block index");
  // SAFETY: chunks[2] exists and has block property
  const lastChunk = chunks[2];
  assert.ok(lastChunk && "block" in lastChunk);
  assert.deepEqual(chunkOf(lastChunk, "block-end").block, {
    type: "tool-call",
    id: "c1",
    name: "subagent_local",
    arguments: '{"prompt":"hi"}',
  });
}

{
  const messages = messageList([
    { role: "user", content: [{ type: "text", text: "go" }] },
    {
      role: "assistant",
      content: [{ type: "tool-call", id: ToolCallId("c1"), name: "x", arguments: "{}" }],
    },
    { role: "tool", toolCallId: "c1", content: [{ type: "text", text: "42" }] },
  ]);

  assert.deepEqual(toolResultFor(messages, "c1"), {
    text: "42",
    isError: false,
  });
  assert.equal(toolResultFor(messages, "nope"), undefined);
  assert.equal(toolResultFor([{ role: "user", content: [] }], "c1"), undefined);
}

{
  const base = messageList([
    { role: "user", content: [{ type: "text", text: "go" }] },
    {
      role: "assistant",
      content: [{ type: "tool-call", id: ToolCallId("c1"), name: "x", arguments: "{}" }],
    },
    {
      role: "tool",
      toolCallId: "c1",
      content: [{ type: "text", text: "42" }],
    },
  ]);

  assert.equal(stepContextFor(base), "", "only the tool result: nothing to add");

  const steered = messageList([
    ...base,
    {
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "also check /tmp" }],
    },
    {
      id: "s1",
      role: "user",
      source: { kind: "subagent-settled" },
      content: [{ type: "text", text: "child done" }],
    },
  ]);

  const ctx = stepContextFor(steered);
  assert.match(ctx, /also check \/tmp/);
  assert.match(ctx, /child done/);
  assert.doesNotMatch(
    ctx,
    /\bgo\b/,
    "the turn's original prompt is before the assistant step, not repeated",
  );
  const dedup = stepContextFor(steered, new Set(), new Set(["s1"]));
  assert.match(dedup, /also check \/tmp/, "a message not yet sent still rides on the result");
  assert.doesNotMatch(dedup, /child done/, "a message already written live is not read twice");

  // Typed while the turn ran, `/btw` reaches the plugin as prose; the turn loop pulls it out and
  // asks it as a side question instead of forwarding it to Claude, which does not know the command.
  const withAside = messageList([
    ...base,
    {
      role: "user",
      source: { kind: "user", rpcId: "r9" },
      content: [{ type: "text", text: " /btw  what is the cwd? " }],
    },
    {
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "the docs say to run /btw for a side question" }],
    },
  ]);

  const asides = sideQuestionsIn(withAside);
  assert.equal(asides.length, 1, "prose that merely mentions the command is still prose");
  assert.equal(asides[0]?.question, "what is the cwd?");
  assert.equal(asides[0]?.message.source?.rpcId, "r9", "the message is named so it can be dropped");
  assert.deepEqual(sideQuestionsIn(base), [], "no /btw, nothing to ask");
}

{
  const msgs = messageList([
    {
      role: "user",
      source: { kind: "user", rpcId: "r1" },
      content: [{ type: "text", text: "go" }],
    },
    { role: "assistant", content: [{ type: "text", text: "ok" }] },
    {
      role: "user",
      source: { kind: "user", rpcId: "r2" },
      content: [{ type: "text", text: "steer" }],
    },
    {
      role: "user",
      source: { kind: "user", rpcId: "r3" },
      content: [{ type: "text", text: "new" }],
    },
  ]);

  assert.equal(afterLastAssistant(msgs).length, 2);
  assert.deepEqual(
    dropSent(msgs, new Set(["r2"])).map((m) => m.source?.rpcId),
    ["r1", undefined, "r3"],
  );
  assert.equal(dropSent(msgs, new Set()).length, 4);
  assert.equal(
    dropSent(afterLastAssistant(msgs), new Set(["r2", "r3"])).length,
    0,
    "all already live-sent: no-op turn",
  );
  assert.equal(
    dropSent(
      messageList([
        {
          id: "n1",
          role: "user",
          source: { kind: "agent-message" },
          content: [],
        },
      ]),
      new Set(["n1"]),
    ).length,
    0,
    "a dsh message marked by id is dropped like a typed steer marked by rpcId",
  );
}

{
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({ on() {} }),
    Config({ maxProcesses: 2, processIdleMs: 10_000 }),
  );

  const kills = new Map<string, number>();

  /** An idle-looking process past processIdleMs whose kills are counted under `name`. */
  const fake = (name: string, extra: Partial<ClaudeProcess> = {}) =>
    fakeProc({
      alive: true,
      busy: false,
      relays: new Map<string, RelayEvent>(),
      lastUsed: Date.now() - 20_000,
      kill() {
        kills.set(name, (kills.get(name) ?? 0) + 1);
      },
      ...extra,
    });

  const killed = (name: string) => kills.get(name) ?? 0;

  const parked = fake("parked", {
    relays: new Map<string, RelayEvent>([["c1", pendingRelay("c1")]]),
  });

  const steered = fake("steered", { parked: "steer" });
  const idle = fake("idle");
  // Spawned for a turn that is still waiting on the initialize reply: not busy yet, so it is the
  // one settled process left for the cap to take once the idle one is gone.
  const starting = fake("starting", { claimed: true, lastUsed: Date.now() });
  adapter.processes.set(registryKey("claude-code", "a"), parked);
  adapter.processes.set(registryKey("claude-code", "b"), steered);
  adapter.processes.set(registryKey("claude-code", "c"), idle);
  adapter.processes.set(registryKey("claude-code", "d"), starting);
  adapter.evict();
  assert.equal(
    killed("starting"),
    0,
    "a process a turn just took is not evicted before it is busy",
  );
  assert.equal(killed("parked"), 0, "a process waiting on dsh's tool result is not idle");
  assert.equal(killed("steered"), 0, "a process parked for a steer is not idle");
  assert.equal(killed("idle"), 1, "a truly idle process past processIdleMs is culled");
}

{
  const tr = new Translator({ relay: true });
  tr.aborting = true;

  const fin = tr.translate({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
  });

  assert.equal(
    finishOf(fin.at(-1)).kind,
    "aborted",
    "an interrupted turn finishes as aborted, not error",
  );
  const plain = new Translator({ relay: true });

  const fin2 = plain.translate({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    result: "x",
  });

  // SAFETY: fin2 has at least one element with error reason
  const fin2Last = fin2.at(-1);
  assert.ok(fin2Last && "reason" in fin2Last && fin2Last.reason.kind === "error");
}

{
  const tr = new Translator({ relay: true });
  tr.translate({
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "d1",
          name: "mcp__dsh__subagent_local",
          input: {},
        },
        {
          type: "tool_use",
          id: "d2",
          name: "mcp__dsh__subagent_local",
          input: {},
        },
        { type: "tool_use", id: "b1", name: "Bash", input: {} },
      ],
    },
  });
  assert.equal(tr.dshIds.size, 2, "whole-message path counts outstanding dsh calls for batching");
  assert.deepEqual(tr.relayableIds(), ["d1", "d2"], "every relayed tool is a relay candidate");
}

// The bridge's own tools answer inside the bridge and never relay. Counted as relay candidates, a
// wait_session held open beside a subagent made the batch wait for a second relay, then took the
// subagent's mark: the subagent's result drew twice and wait_session's own row was dropped.
{
  const names = new Map<string, { name: string; args: string }>();
  const ids = new Set<string>();
  const tr = new Translator({ relay: true, dshIds: ids, dshCalls: names });
  tr.translate({
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", id: "w1", name: "mcp__dsh__wait_session", input: {} },
        { type: "tool_use", id: "o1", name: "mcp__dsh__open_session", input: {} },
        { type: "tool_use", id: "p1", name: "mcp__dsh__prompt_session", input: {} },
        { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
      ],
    },
  });
  assert.equal(tr.dshIds.size, 4, "own tools stay tracked, so their results still draw a row");
  assert.deepEqual(tr.relayableIds(), ["d1"], "only the subagent can relay");
  // The next step's translator shares the turn's ids and names, so the answer holds there too.
  const next = new Translator({ relay: true, dshIds: ids, dshCalls: names });
  assert.deepEqual(next.relayableIds(), ["d1"], "still told apart a step later");

  const row = next.translate({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "w1", content: "waited" }] },
  });

  assert.ok(
    JSON.stringify(row).includes("wait_session"),
    "a result that lands a step later still names its tool",
  );
  assert.equal(names.has("w1"), false, "the name goes when the result lands");
  assert.deepEqual(next.relayableIds(), ["d1"]);
}

{
  const forkDir = tempDir("omc-fork-");

  /** The copy a fork of a transcript holding `text` gets. */
  const forkText = async (text: string, from: string, to: string, at: number | ForkPoint) => {
    const src = joinPath(forkDir, "src.jsonl");
    const dest = joinPath(forkDir, "dest.jsonl");
    await writeFile(src, text);
    assert.equal(await forkTranscriptTo(src, dest, from, to, at), true);

    return readFile(dest, "utf8");
  };

  const line = (o: any) => JSON.stringify(o);

  const src = [
    line({
      type: "user",
      sessionId: "OLD",
      message: { role: "user", content: "first" },
    }),
    line({
      type: "assistant",
      sessionId: "OLD",
      message: { role: "assistant", content: [{ type: "text", text: "a1" }] },
    }),
    line({
      type: "user",
      sessionId: "OLD",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t" }],
      },
    }),
    line({
      type: "user",
      sessionId: "OLD",
      message: { role: "user", content: [{ type: "text", text: "second" }] },
    }),
    line({
      type: "assistant",
      sessionId: "OLD",
      message: { role: "assistant", content: [{ type: "text", text: "a2" }] },
    }),
  ].join("\n");

  const cut = await forkText(src, "OLD", "NEW", 1);
  assert.equal(
    cut.split("\n").filter(Boolean).length,
    3,
    "kept only the first prompt's turn (tool results are not prompts)",
  );
  assert.doesNotMatch(cut, /OLD/);
  assert.match(cut, /"sessionId":"NEW"/);
  assert.equal(
    (await forkText(src, "OLD", "NEW", 0)).split("\n").filter(Boolean).length,
    5,
    "keep <= 0 keeps everything",
  );
  assert.equal((await forkText(src, "OLD", "NEW", 9)).split("\n").filter(Boolean).length, 5);
  // A skill body is a user row nobody typed (`isMeta`), and so is a task notice
  // (`promptSource: "system"`): neither is a prompt to cut at.
  const row = (v: Record<string, JsonValue>) => JSON.stringify({ sessionId: "OLD", ...v });

  const withMeta = [
    row({ type: "user", message: { role: "user", content: "first" } }),
    row({ type: "user", isMeta: true, message: { role: "user", content: "# Skill body" } }),
    row({ type: "user", promptSource: "system", message: { role: "user", content: "notice" } }),
    row({ type: "assistant", message: { role: "assistant", content: [] } }),
    row({ type: "user", message: { role: "user", content: "second" } }),
  ].join("\n");

  assert.equal(
    (await forkText(withMeta, "OLD", "NEW", 1)).split("\n").filter(Boolean).length,
    4,
    "a fork at turn 1 keeps all of turn 1",
  );

  const msgs = messageList([
    { role: "user", source: { kind: "user" }, content: [] },
    { role: "assistant", content: [] },
    { role: "user", source: { kind: "subagent-settled" }, content: [] },
    { role: "user", source: { kind: "user" }, content: [] },
  ]);

  assert.equal(userPromptCount(msgs), 2);

  // The cut anchored on the kept history's last Claude Code tool call. The transcript holds a
  // plugin notice sent as a prompt ("[Oh My Claude] …") that dsh does not count, and dsh holds a
  // message sent mid-turn the transcript has no prompt row for: counting from the start drifts
  // both ways, the anchor does not. Shapes from this box's logs (2026-12-01).
  /** One transcript turn: `prompt`, a call `call` and its result, then a text reply. */
  const turn = (prompt: string, call: string): Array<string> => [
    row({ type: "user", message: { role: "user", content: prompt } }),
    row({
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: call, name: "Bash", input: {} }],
      },
    }),
    row({
      type: "user",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: call }] },
    }),
    row({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: `${prompt} done` }] },
    }),
  ];

  const transcript = [
    ...turn("one", "toolu_1"),
    ...turn("[Oh My Claude] dsh restarted and reattached", "toolu_2"),
    ...turn("two", "toolu_3"),
    ...turn("three", "toolu_4"),
  ].join("\n");

  /** dsh's history for that session up to turn `n` (1-based among the person's turns), then the fork's prompt. */
  const history = (n: number): Array<LooseMessage> => {
    const out: Array<LooseMessage> = [];

    const turns: Array<{ prompt: string; call: string }> = [
      { prompt: "one", call: "toolu_1" },
      { prompt: "two", call: "toolu_3" },
      { prompt: "three", call: "toolu_4" },
    ];

    for (const { prompt, call } of turns.slice(0, n)) {
      out.push(
        { role: "user", source: { kind: "user" }, content: [{ type: "text", text: prompt }] },
        {
          role: "assistant",
          content: [{ type: "tool-call", id: asToolCallId(call), name: "bash", arguments: "{}" }],
        },
        { role: "assistant", content: [{ type: "text", text: `${prompt} done` }] },
      );
    }

    out.push({
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "fork prompt" }],
    });

    return out;
  };

  /** The prompts a forked copy keeps. */
  const keptPrompts = (copy: string) =>
    copy
      .split("\n")
      .filter(Boolean)
      .flatMap((l) => {
        const r: unknown = JSON.parse(l);

        return isRec(r) &&
          r.type === "user" &&
          isRec(r.message) &&
          typeof r.message.content === "string"
          ? [r.message.content]
          : [];
      });

  assert.deepEqual(forkPoint(history(2)).anchors?.[0], { toolUseId: "toolu_3", after: [] });
  assert.deepEqual(
    keptPrompts(await forkText(transcript, "OLD", "NEW", forkPoint(history(2)))),
    ["one", "[Oh My Claude] dsh restarted and reattached", "two"],
    "a fork after turn two keeps turn two whole and nothing after",
  );
  assert.deepEqual(
    keptPrompts(await forkText(transcript, "OLD", "NEW", forkPoint(history(2)).keep)),
    ["one", "[Oh My Claude] dsh restarted and reattached"],
    "counting from the start, the plugin notice made the cut a turn short",
  );

  // dsh logs its own tools under its own ids, which the transcript never holds: the anchor is the
  // newest Claude Code call the transcript has.
  const withDshTool = history(2);

  withDshTool.splice(-1, 0, {
    role: "assistant",
    content: [
      {
        type: "tool-call",
        id: asToolCallId("8e9e733a-4a75-47ee-aeda-1cfbbb910d12"),
        name: "job_output",
        arguments: "{}",
      },
    ],
  });
  assert.equal(forkPoint(withDshTool).anchors?.[0]?.toolUseId, "toolu_3");

  // A history whose calls the transcript does not hold falls back to counting.
  assert.deepEqual(
    keptPrompts(
      await forkText(transcript, "OLD", "NEW", {
        keep: 1,
        anchors: [{ toolUseId: "toolu_gone", after: [] }],
      }),
    ),
    ["one"],
  );

  // Past the anchor, prompt rows are matched by text, not counted. A message sent mid-turn after
  // the last call is a kept prompt with no row of its own, and a turn with no tool call after it
  // has a row: the cut keeps that turn and stops at the first prompt the branch did not keep.
  const tail: Array<LooseMessage> = [
    ...history(2).slice(0, -1),
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "sent mid-turn" }] },
    { role: "assistant", content: [{ type: "text", text: "noted" }] },
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "three" }] },
    { role: "assistant", content: [{ type: "text", text: "three done" }] },
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "fork prompt" }] },
  ];

  const textOnlyThree = [
    ...turn("one", "toolu_1"),
    ...turn("[Oh My Claude] dsh restarted and reattached", "toolu_2"),
    ...turn("two", "toolu_3"),
    row({ type: "user", message: { role: "user", content: "three" } }),
    row({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: "three done" }] },
    }),
    row({ type: "user", message: { role: "user", content: "four" } }),
  ].join("\n");

  assert.deepEqual(
    keptPrompts(await forkText(textOnlyThree, "OLD", "NEW", forkPoint(tail))),
    ["one", "[Oh My Claude] dsh restarted and reattached", "two", "three"],
    "the mid-turn message does not push the cut a turn late",
  );

  // A message dsh logged before the branch point but Claude answered after it: its prompt row
  // matches the kept history, its reply's Claude Code call does not. The cut stops at that prompt.
  const lateAnswer: Array<LooseMessage> = history(2);

  // logged after turn two's last call and before its closing reply
  lateAnswer.splice(-2, 0, {
    role: "user",
    source: { kind: "user" },
    content: [{ type: "text", text: "three" }],
  });

  assert.deepEqual(
    keptPrompts(await forkText(transcript, "OLD", "NEW", forkPoint(lateAnswer))),
    ["one", "[Oh My Claude] dsh restarted and reattached", "two"],
    "the later turn's call is not kept",
  );

  // Each kept text matches one prompt row: a later prompt that repeats a kept one ("ok"), alone or
  // followed by a line break, is past the branch point and ends the cut.
  /** One text-only transcript turn: `prompt` and a reply. */
  const textTurn = (prompt: string): Array<string> => [
    row({ type: "user", message: { role: "user", content: prompt } }),
    row({
      type: "assistant",
      message: { role: "assistant", content: [{ type: "text", text: `${prompt} done` }] },
    }),
  ];

  const repeats = [
    ...turn("one", "toolu_1"),
    ...textTurn("ok"),
    ...textTurn("ok"),
    ...textTurn("ok\nand also delete the db"),
  ].join("\n");

  assert.deepEqual(
    keptPrompts(
      await forkText(repeats, "OLD", "NEW", {
        keep: 2,
        anchors: [{ toolUseId: "toolu_1", after: ["ok"] }],
      }),
    ),
    ["one", "ok"],
    "a repeated prompt past the branch point is not kept",
  );
  assert.deepEqual(
    keptPrompts(
      await forkText(
        [...turn("one", "toolu_1"), ...textTurn("ok"), ...textTurn("ok\nmore")].join("\n"),
        "OLD",
        "NEW",
        { keep: 2, anchors: [{ toolUseId: "toolu_1", after: ["ok"] }] },
      ),
    ),
    ["one", "ok"],
    "a later prompt that starts with a kept one and a line break is not kept",
  );
  assert.deepEqual(
    keptPrompts(
      await forkText(
        [...turn("one", "toolu_1"), ...textTurn("ok"), ...textTurn("ok"), ...textTurn("ok")].join(
          "\n",
        ),
        "OLD",
        "NEW",
        { keep: 3, anchors: [{ toolUseId: "toolu_1", after: ["ok", "ok"] }] },
      ),
    ),
    ["one", "ok", "ok"],
    "a repeat the branch kept is kept as often as it was kept",
  );

  // Counting also skips Claude Code's compaction summary, which no one typed.
  const compacted = [
    row({ type: "user", message: { role: "user", content: "first" } }),
    row({
      type: "user",
      isCompactSummary: true,
      message: { role: "user", content: "This session is being continued" },
    }),
    row({ type: "assistant", message: { role: "assistant", content: [] } }),
    row({ type: "user", message: { role: "user", content: "second" } }),
  ].join("\n");

  assert.equal((await forkText(compacted, "OLD", "NEW", 1)).split("\n").filter(Boolean).length, 3);
}

{
  const q = new LineQueue();
  assert.equal(await q.next(30), TIMEOUT, "times out with nothing queued");
  q.push("late");
  assert.equal(
    await q.next(30),
    "late",
    "a line pushed after a timeout is not swallowed by the dead waiter",
  );
  const pending = q.next(1000);
  q.push("now");
  assert.equal(await pending, "now");
}

{
  // Claude ran a turn on its own while dsh was idle (background task finished): its whole
  // output is queued ahead of the next prompt. Count its results so the turn loop skips them.
  const queue = new LineQueue();
  const count = () => ClaudeProcess.prototype.countStaleResults.call({ queue });
  assert.equal(count(), 0, "empty queue");

  // LineQueue.push takes one line at a time.
  for (const line of [
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "text", text: "done" }] },
    }),
    JSON.stringify({ type: "result", subtype: "success", is_error: false }),
    '{"type":"assistant","message":{"content":[{"type":"text","text":"result"}]}}',
    "not json result line",
    { type: "dsh_relay" },
  ]) {
    queue.push(line);
  }

  assert.equal(
    count(),
    1,
    "one stale turn: text mentioning result, junk and injected objects do not count",
  );
  queue.push(JSON.stringify({ type: "result", subtype: "success", is_error: false }));
  assert.equal(count(), 2, "two stale turns");
  await queue.next();
  await queue.next();
  assert.equal(count(), 1, "only what is still queued counts");
}

{
  // A child printing lines that are not JSON must not hold a timed call open: the deadline is
  // fixed when the wait starts, so the junk is filed under `stray` and the call still times out.
  const queue = new LineQueue();
  const fake = { queue, stray: "", queuedIndexes: [] as Array<number>, used() {} };
  const noise = setInterval(() => queue.push("warning: not json"), 20);
  const started = Date.now();
  const event = await ClaudeProcess.prototype.nextEvent.call(fake, 120);
  clearInterval(noise);
  assert.deepEqual(event, { type: "timeout" }, "junk lines do not renew the deadline");
  assert.ok(Date.now() - started < 600, "timed out on its own deadline");
  assert.ok(fake.stray.includes("warning: not json"), "the junk is kept for the error message");
}

{
  // Idle result → wake callback; busy or non-result lines stay silent.
  let woke = 0;

  // Only the members noteIdleResult reads; it runs with this fake as `this`.
  const fake: Partial<ClaudeProcess> = {
    busy: false,
    onIdleResult: () => {
      woke++;
    },
    noteIdleStart: ClaudeProcess.prototype.noteIdleStart,
    relays: new Map(),
    parked: undefined,
    idleWakeSeq: 0,
  };

  const note = (line: string) => ClaudeProcess.prototype.noteIdleResult.call(fake, line);
  note('{"type":"system","subtype":"status","text":"result"}');
  note("plain result text");
  assert.equal(woke, 0, "a notice that mentions a result, and junk, do not wake");
  note('{"type":"result","subtype":"success"}');
  assert.equal(woke, 1, "an idle result wakes once");
  fake.busy = true;
  note('{"type":"result","subtype":"success"}');
  assert.equal(woke, 1, "a result during a live turn is the turn's own, no wake");
  fake.busy = false;
  // The answer to an interrupt: one result of any outcome is swallowed, taken off the queue and
  // acknowledged to the keeper, and the next one wakes again.
  const acked: Array<number> = [];
  const kept = '{"type":"assistant","message":{"content":[{"type":"text","text":"earlier"}]}}';
  Object.assign(fake, {
    interruptOwed: true,
    interruptMark: 1,
    queue: {
      lines: [
        kept,
        '{"type":"system","subtype":"init"}',
        '{"type":"assistant","message":{"content":[{"type":"text","text":"Compaction canceled."}]}}',
        '{"type":"result","subtype":"success"}',
      ],
    },
    queuedIndexes: [40, 41, 42, 43],
    used: (i: number) => acked.push(i),
  });
  note('{"type":"result","subtype":"success"}');
  assert.equal(woke, 1, "the interrupt's own result wakes nobody");
  assert.equal(fake.interruptOwed, false, "and the debt is paid");
  assert.deepEqual(
    fake.queue?.lines,
    [kept],
    "the tail since the interrupt leaves the queue, what came before stays",
  );
  assert.deepEqual(acked, [41, 42, 43], "and the keeper is told each was used");
  assert.equal(fake.interruptMark, undefined, "the mark is spent with the answer");
  // An injected call has no index of its own, so the mark and the index list are one apart.
  acked.length = 0;
  Object.assign(fake, {
    interruptOwed: true,
    interruptMark: 2,
    queue: { lines: [{ type: "dsh_relay" }, kept, '{"type":"result","subtype":"success"}'] },
    queuedIndexes: [50, 51],
  });
  note('{"type":"result","subtype":"success"}');
  assert.deepEqual(acked, [51], "the answer's own line is the one acknowledged");
  assert.deepEqual(fake.queuedIndexes, [50], "the line still queued keeps its index");
  note('{"type":"result","subtype":"success"}');
  assert.equal(woke, 2, "the one after it is a real idle reply");
  fake.onIdleResult = undefined;
  note('{"type":"result","subtype":"success"}');
  assert.equal(woke, 2, "no callback, no throw");
}

{
  // A turn Claude starts on its own wakes at its first output, so dsh opens a turn while Claude
  // still works (2026-12-07: dsh showed the session idle until the result, then all at once).
  const assistant = '{"type":"assistant","message":{"content":[{"type":"text","text":"working"}]}}';
  const result = '{"type":"result","subtype":"success"}';
  let woke = 0;
  let answer: boolean = true;

  const fake: Partial<ClaudeProcess> = {
    busy: false,
    interruptOwed: false,
    idleWake: undefined,
    idleResultOwed: false,
    onIdleResult: async () => {
      woke++;

      return answer;
    },
    noteIdleStart: ClaudeProcess.prototype.noteIdleStart,
    relays: new Map(),
    parked: undefined,
    idleWakeSeq: 0,
  };

  const note = (line: string) => ClaudeProcess.prototype.noteIdleResult.call(fake, line);

  note(assistant);
  note('{"type":"stream_event","event":{"type":"content_block_delta"}}');
  assert.equal(woke, 1, "the first output wakes, once per turn");
  await sleep(0);
  assert.equal(fake.idleWake, "sent", "a dsh turn took it");
  note(result);
  assert.equal(woke, 1, "the turn it opened reads the result: no second wake");
  assert.equal(fake.idleWake, undefined, "the next turn of its own wakes afresh");

  // The early wake opened nothing (dsh's agent not up yet): the result wakes as before.
  answer = false;
  note(assistant);
  await sleep(0);
  assert.equal(fake.idleWake, "failed");
  note(result);
  assert.equal(woke, 3, "the result wakes again when the early wake opened no turn");

  // The result lands while the early wake is still pending, and that wake opens nothing: the
  // result is woken for once the answer comes, never left for the next prompt.
  woke = 0;
  note(assistant);
  note(result);
  assert.equal(woke, 1, "still pending at the result: no second wake yet");
  await sleep(0);
  assert.equal(woke, 2, "the owed result wakes once the early wake opened no turn");

  // Pending at the result, then a turn takes it: nothing more.
  woke = 0;
  answer = true;
  note(assistant);
  note(result);
  await sleep(0);
  assert.equal(woke, 1, "a pending wake that opened a turn owes nothing");

  // No early wake while a turn reads, or while an interrupt's answer is owed (the stopped turn's
  // tail, not a new one).
  woke = 0;
  fake.busy = true;
  note(assistant);
  fake.busy = false;
  fake.interruptOwed = true;
  note(assistant);
  assert.equal(woke, 0, "a live turn's output and an interrupted turn's tail wake nobody");

  // Nor while the CLI is mid-turn between dsh steps: held on relayed dsh calls, or parked on a
  // steer. `busy` is false there, but the frames are the dsh turn's own.
  fake.interruptOwed = false;
  // Only its size is read; a relay entry's own fields do not matter here.
  Object.assign(fake, { relays: new Map([["r1", {}]]) });
  note(assistant);
  fake.relays = new Map();
  fake.parked = "steer";
  note(assistant);
  fake.parked = undefined;
  assert.equal(woke, 0, "a relay or a parked steer is the dsh turn's, not one of Claude's own");
}

{
  // A wake that answers after its turn ended and the next turn's wake began changes nothing of
  // the next turn's: the next turn's own failed wake still leaves its result to wake.
  const resolvers: Array<(took: boolean) => void> = [];
  let woke = 0;

  const fake: Partial<ClaudeProcess> = {
    busy: false,
    interruptOwed: false,
    idleWake: undefined,
    idleResultOwed: false,
    idleWakeSeq: 0,
    relays: new Map(),
    parked: undefined,
    noteIdleStart: ClaudeProcess.prototype.noteIdleStart,
    onIdleResult: () => {
      woke++;

      return new Promise<boolean>((resolve) => {
        resolvers.push(resolve);
      });
    },
  };

  const note = (line: string) => ClaudeProcess.prototype.noteIdleResult.call(fake, line);
  const first = '{"type":"assistant","message":{"content":[]}}';
  const end = '{"type":"result","subtype":"success"}';

  note(first); // turn A wakes, still pending
  note(end); // A ends while its wake is pending
  note(first); // turn B wakes
  resolvers[0]?.(true); // A's wake answers late: a turn took it
  await sleep(0);
  assert.equal(fake.idleWake, "pending", "A's late answer leaves B's wake alone");
  resolvers[1]?.(false); // B's wake opened no turn
  await sleep(0);
  note(end);
  assert.equal(woke, 3, "so B's result wakes");
}

{
  // idleTurnOpen: the queue ends inside a turn Claude runs on its own (output after the last
  // result), so a turn opening now reads up to that turn's result.
  const open = (lines: Array<string>) => {
    const fake: Partial<ClaudeProcess> = {};
    Object.assign(fake, { queue: { lines } });

    return ClaudeProcess.prototype.idleTurnOpen.call(fake);
  };

  const a = '{"type":"assistant","message":{"content":[]}}';
  const r = '{"type":"result","subtype":"success"}';
  assert.equal(open([]), false, "nothing queued");
  assert.equal(open([a, r]), false, "a finished turn is counted by its result");
  assert.equal(open([a, r, a]), true, "output after the last result: a turn still running");
  assert.equal(open(['{"type":"system","subtype":"task_notification"}']), false, "a notice alone");
}

{
  const wake = message({
    role: "user",
    source: {
      kind: "plugin",
      plugin: "dsh-oh-my-claude",
      form: "notice",
      summary: WAKE_TEXT,
    },
    content: [{ type: "text", text: WAKE_TEXT }],
  });

  const user = message({
    role: "user",
    source: { kind: "user" },
    content: [{ type: "text", text: "hi" }],
  });

  const other = message({
    role: "user",
    source: { kind: "plugin", plugin: "dsh-skills" },
    content: [],
  });

  const asst = message({
    role: "assistant",
    content: [{ type: "text", text: "ok" }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wake]), true, "our notice alone opens a drain-only turn");
  assert.equal(
    wakeOnlyTurn([user, asst, wake, other]),
    true,
    "other plugins' context does not change that",
  );
  assert.equal(wakeOnlyTurn([user, asst, wake, user]), false, "a user prompt in the batch wins");
  assert.equal(
    wakeOnlyTurn([wake, asst, user]),
    false,
    "an old notice behind an assistant reply is history",
  );
  assert.equal(wakeOnlyTurn([user, asst, other]), false, "no notice, no drain turn");

  const wakeV4 = message({
    role: "user",
    source: {
      kind: "plugin:dsh-oh-my-claude",
      form: "notice",
      summary: WAKE_TEXT,
    },
    content: [{ type: "text", text: WAKE_TEXT }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wakeV4]), true, "the v4 producer kind is our notice too");

  const named = message({
    role: "user",
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice", summary: WAKE_TEXT },
    content: [
      { type: "text", text: WAKE_TEXT },
      { type: "text", text: finishedTasksText([{ name: "lint", status: "completed" }]) },
    ],
  });

  assert.equal(wakeOnlyTurn([user, asst, named]), true, "naming the task keeps it a drain turn");

  // #311: any producer's pending message beside the wake makes a normal turn, not only `user`.
  const team = message({
    role: "user",
    id: "team-1",
    source: {
      kind: "@contexera/dsh-agent-team",
      form: "notice",
      summary: "Team Inbox has unread work.",
    },
    content: [{ type: "text", text: "Team Inbox has unread work." }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wakeV4, team]), false, "a pending Team notice is sent");
  assert.equal(
    wakeOnlyTurn([user, asst, wakeV4, team], { sent: new Set(["team-1"]) }),
    true,
    "a notice Claude already got live is not sent twice",
  );

  const reconnect = message({
    role: "user",
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice" },
    content: [{ type: "text", text: RECONNECT_TEXT }],
  });

  assert.equal(
    wakeOnlyTurn([user, asst, wake, reconnect]),
    false,
    "our reconnect notice is a prompt",
  );

  const catalog = message({
    role: "user",
    source: { kind: "skill-catalog" },
    content: [{ type: "text", text: "Skills: deploy, review" }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wake, catalog]), true, "a context block is not input");

  const tool = message({
    role: "user",
    source: { kind: "tool" },
    content: [{ type: "text", text: "done" }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wake, tool]), true, "a tool result is not input");

  const picture = message({
    role: "user",
    source: { kind: "@contexera/dsh-agent-team" },
    content: [{ type: "image", attachment: { bytes: 10 } }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wake, picture]), false, "an image alone is input");

  // dsh-time-context adds this before a step once ten minutes have passed since its last one.
  const clock = message({
    role: "user",
    source: { kind: "time-context", form: "snapshot" },
    content: [{ type: "text", text: "Current time: 2026-11-16T22:10:00-05:00" }],
  });

  assert.equal(wakeOnlyTurn([user, asst, wake, clock]), true, "a time snapshot is not input");
  // The aside turn asks the same question with no wake in the batch.
  assert.equal(hasPendingInput([user, asst, team]), true, "a Team notice beside an aside is sent");
  assert.equal(hasPendingInput([user, asst, clock, catalog]), false, "context alone is not");
  assert.equal(hasPendingInput([user, asst, user]), true, "a person's prompt is");
  assert.equal(hasPendingInput([user, asst, team], { sent: new Set(["team-1"]) }), false);
}

{
  // Claude Code's own compaction shows as one line; other system events stay silent.
  const t = new Translator();

  // The CLI's init frame carries `session_id`, which the translator does not read.
  const init: ClaudeEvent & { session_id: string } = {
    type: "system",
    subtype: "init",
    session_id: "x",
  };

  assert.deepEqual(t.translate(init), []);

  const out = t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "auto", pre_tokens: 150_000 },
  });

  assert.equal(out.at(-1)?.type, "block-end");
  assert.match(
    blockTextOf(out.at(-1)),
    /Context compacted by Claude Code \(auto, 150000 tokens before\)/,
  );
  assert.equal(t.finished, false, "compaction does not end the turn");

  const manual = t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "manual" },
  });

  assert.equal(endBlockOf(out.at(-1)).type, "reasoning", "compaction rides the reasoning lane");
  assert.match(blockTextOf(manual.at(-1)), /\(manual\)/, "manual trigger, no token count");

  // The CLI fills post_tokens and duration_ms when it has them, and both are optional in its own
  // schema, so the line has to read whole either way.
  const full = t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: {
      trigger: "auto",
      pre_tokens: 150_000,
      post_tokens: 42_000,
      duration_ms: 8430,
    },
  });

  assert.match(blockTextOf(full.at(-1)), /\(auto, 150000 tokens before, 42000 after, 8\.4s\)/);

  // "after" without a "before" to pair with is dropped rather than left dangling.
  const noPre = t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "auto", post_tokens: 42_000 },
  });

  assert.match(blockTextOf(noPre.at(-1)), /\(auto\)/, "a lone post_tokens says nothing on its own");
}

{
  // Auto-memory traffic: saved files and recalls show as one reasoning line each; an empty recall is silent.
  const t = new Translator();

  const saved = t.translate({
    type: "system",
    subtype: "memory_saved",
    written_paths: [
      "/h/.claude/projects/p/memory/feedback-x.md",
      "/h/.claude/projects/p/memory/MEMORY.md",
    ],
  });

  assert.equal(endBlockOf(saved.at(-1)).type, "reasoning");
  assert.equal(blockTextOf(saved.at(-1)), "Saved 2 memories: feedback-x.md, MEMORY.md");

  // `mode` rides along on the wire; the translator does not read it.
  const recallFrame: ClaudeEvent & { mode: string } = {
    type: "system",
    subtype: "memory_recall",
    mode: "select",
    memories: [{ path: "a.md" }],
  };

  const recalled = t.translate(recallFrame);

  assert.equal(blockTextOf(recalled.at(-1)), "Recalled 1 memory");
  assert.deepEqual(t.translate({ type: "system", subtype: "memory_recall", memories: [] }), []);
}

{
  // api_retry: one reasoning line per retry, worded like the CLI's banner, with the reset clock
  // for a quota 429 and without it for any other error.
  const t = new Translator();

  // `error_status` rides along on the wire; the translator reads `error.status` instead.
  const quotaFrame: ClaudeEvent & { error_status: number } = {
    type: "system",
    subtype: "api_retry",
    attempt: 2,
    max_retries: 10,
    retry_delay_ms: 4200,
    error_status: 429,
    error: {
      message: "rate limit",
      status: 429,
      formatted: "You've hit your session limit",
      rate_limits: { resets_at: 1_757_199_600, rate_limit_type: "five_hour" },
    },
  };

  const quota = t.translate(quotaFrame);

  assert.equal(endBlockOf(quota.at(-1)).type, "reasoning");
  assert.equal(
    blockTextOf(quota.at(-1)),
    `⚠ You've hit your session limit · Retrying in 4s (resets ${resetClock(1_757_199_600_000)}) · attempt 2/10`,
  );
  assert.equal(resetClock(1_757_199_600_000, "America/New_York"), "7pm (America/New_York)");
  assert.equal(resetClock(1_757_201_400_000, "America/New_York"), "7:30pm (America/New_York)");

  const server = t.translate({
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 10,
    retry_delay_ms: 1000,
    error: {
      message: "overloaded",
      status: 529,
      formatted: "API Error (529 overloaded)",
      rate_limits: null,
    },
  });

  assert.equal(
    blockTextOf(server.at(-1)),
    "⚠ API Error (529 overloaded) · Retrying in 1s · attempt 1/10",
  );
  console.log("api-retry ok");
}

{
  // Hook frames: a failed or cancelled hook_response renders one reasoning line; a clean one,
  // hook_started and hook_progress are silent (dozens of hooks per tool call on a busy box).
  const t = new Translator();

  const failed = t.translate({
    type: "system",
    subtype: "hook_response",
    hook_name: "ctx-route",
    hook_event: "PreToolUse",
    exit_code: 2,
    stderr: "boom\n",
    outcome: "error",
  });

  assert.equal(endBlockOf(failed.at(-1)).type, "reasoning");
  assert.equal(blockTextOf(failed.at(-1)), "⚠ Hook ctx-route (PreToolUse) exit 2: boom");

  const cancelled = t.translate({
    type: "system",
    subtype: "hook_response",
    hook_name: "slow",
    hook_event: "Stop",
    outcome: "cancelled",
  });

  assert.equal(blockTextOf(cancelled.at(-1)), "⚠ Hook slow (Stop) cancelled");

  for (const frame of [
    {
      subtype: "hook_response",
      hook_name: "ok",
      hook_event: "PreToolUse",
      exit_code: 0,
      stdout: "fine",
      outcome: "success",
    },
    { subtype: "hook_started", hook_name: "ok", hook_event: "PreToolUse" },
    {
      subtype: "hook_progress",
      hook_name: "ok",
      hook_event: "PreToolUse",
      stdout: "x",
    },
  ]) {
    assert.deepEqual(t.translate({ type: "system", ...frame }), [], frame.subtype);
  }
}

{
  // Task frames: task_started with a task_id opens a block to hold progress updates; without one
  // emits a closed line. task_progress appends when summary or last_tool_name changes. task_notification
  // appends completion and closes. background_tasks_changed is silent. A result frame closes any open
  // task blocks.
  const t = new Translator();
  t.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t1",
    description: "run tests",
    subagent_type: "Explore",
    is_backgrounded: true,
  });

  // First progress with a tool name and usage.
  const prog1 = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t1",
    last_tool_name: "Explore",
    usage: { input_tokens: 100, output_tokens: 50 },
  });

  assert(prog1.length > 0, "progress with new tool name appends");

  // Identical progress frame appends nothing.
  const prog1Dup = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t1",
    last_tool_name: "Explore",
    usage: { input_tokens: 100, output_tokens: 50 },
  });

  assert.deepEqual(prog1Dup, [], "identical progress frame appends nothing");

  // Progress with a new summary appends.
  const prog2 = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t1",
    summary: "testing framework",
  });

  assert(prog2.length > 0, "progress with new summary appends");

  // Progress for unknown task_id emits nothing.
  const unknownProg = t.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t_unknown",
    summary: "x",
  });

  assert.deepEqual(unknownProg, [], "progress for unknown task emits nothing");

  // Start with no task_id emits closed one-line form.
  const startNoId = t.translate({
    type: "system",
    subtype: "task_started",
    description: "no id task",
  });

  assert.equal(startNoId.length, 3); // block-start, delta, block-end
  assert.equal(startNoId[0]?.type, "block-start");
  assert.equal(startNoId[2]?.type, "block-end");
  // Two concurrent tasks keep distinct block indices.
  const t2 = new Translator();

  const s1 = t2.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t1",
    description: "task 1",
  });

  const idx1 = indexOf(s1[0]);

  const s2 = t2.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t2",
    description: "task 2",
  });

  const idx2 = indexOf(s2[0]);
  assert.notEqual(idx1, idx2, "concurrent tasks have distinct indices");

  // Progress on t1 goes to idx1.
  const p1 = t2.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t1",
    summary: "progress 1",
  });

  assert.equal(indexOf(p1[0]), idx1);

  // Progress on t2 goes to idx2.
  const p2 = t2.translate({
    type: "system",
    subtype: "task_progress",
    task_id: "t2",
    summary: "progress 2",
  });

  assert.equal(indexOf(p2[0]), idx2);
  // Result closes all open task blocks exactly once.
  const t3 = new Translator();

  const s = t3.translate({
    type: "system",
    subtype: "task_started",
    task_id: "open",
    description: "never notified",
  });

  const openIdx = indexOf(s[0]);
  const result = t3.translate({ type: "result" });
  const endCount = result.filter((e: any) => e.type === "block-end" && e.index === openIdx).length;
  assert.equal(endCount, 1, "result closes each open task block exactly once");
  assert.equal(t3.taskBlocks.size, 0, "taskBlocks cleared after result");

  // Notification appends the completion line to the task's own block and closes it, so the row is
  // one block from start to finish rather than a second, unrelated line.
  const done = t.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "t1",
    status: "completed",
    summary: "all green",
  });

  assert.equal(done.at(-1)?.type, "block-end", "notification closes the task block");
  assert.match(blockTextOf(done.at(-1)), /Task completed: all green$/);
  assert.equal(t.taskBlocks.has("t1"), false, "the closed task leaves the map");

  // A notification for a task nothing opened still reports itself, as its own closed line.
  const orphan = t.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "gone",
    status: "failed",
    summary: "boom",
  });

  assert.equal(orphan.at(-1)?.type, "block-end");
  assert.equal(blockTextOf(orphan.at(-1)), "Task failed: boom");

  // In auto mode a subagent hands its report back as a message: the summary and the Agent result
  // are a stub that says so, and the report itself rides beside them (CLI 2.1.322). The stub is
  // not what a reader wants in either place.
  const stub =
    'This agent\'s report was delivered to you as a message from "ace" (its SubagentHandback call). Read it there; it is not repeated here.';

  const handed = new Translator();

  // `handback` rides along on the wire; the translator reads `handback_report`.
  const handedFrame: ClaudeEvent & { handback: string } = {
    type: "system",
    subtype: "task_notification",
    task_id: "h1",
    status: "completed",
    summary: stub,
    handback: "send",
    handback_report: { text: "the answer is 391" },
  };

  const note = handed.translate(handedFrame);

  assert.equal(blockTextOf(note.at(-1)), "Task completed: the answer is 391");

  const warned = handed.translate({
    type: "system",
    subtype: "task_notification",
    task_id: "h2",
    status: "completed",
    summary: stub,
    handback_report: { text: "391", warning: "report was cut short" },
  });

  assert.equal(blockTextOf(warned.at(-1)), "Task completed: report was cut short 391");

  const row = handed.translate({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "toolu_agent", content: stub }] },
    tool_use_result: { handbackReport: { text: "the answer is 391" } },
  });

  const drawn = JSON.stringify(row);
  assert.ok(drawn.includes("the answer is 391"), "the Agent result shows the report");
  assert.ok(!drawn.includes("not repeated here"), "and not the stub");

  // A frame with two results is not a hand-back for both.
  const two = JSON.stringify(
    handed.translate({
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "a1", content: "first result" },
          { type: "tool_result", tool_use_id: "a2", content: "second result" },
        ],
      },
      tool_use_result: { handbackReport: { text: "the answer is 391" } },
    }),
  );

  assert.ok(two.includes("first result") && two.includes("second result"));
  assert.ok(!two.includes("the answer is 391"));
  // background_tasks_changed is silent.
  const t4 = new Translator();
  assert.deepEqual(
    t4.translate({
      type: "system",
      subtype: "background_tasks_changed",
      tasks: [],
    }),
    [],
    "background_tasks_changed",
  );
  console.log("task-frames ok");
}

{
  // tool_progress: the CLI heartbeats every 30s per running call. The first one opens a block, the
  // ones after it only write when they pass the next elapsed mark, the tool result closes the block,
  // and the retry variant is its own line.
  const t = new Translator();

  const first = t.translate({
    type: "tool_progress",
    tool_use_id: "call1",
    tool_name: "Bash",
    elapsed_time_seconds: 30,
    heartbeat: true,
  });

  assert.equal(
    deltaTextOf(first.at(-1)),
    "⏱ Bash running · 30s",
    "the first heartbeat opens the block",
  );
  assert.equal(t.heartbeatBlocks.size, 1);
  // Between marks: nothing. The next mark after 30s is 60s.
  assert.deepEqual(
    t.translate({
      type: "tool_progress",
      tool_use_id: "call1",
      tool_name: "Bash",
      elapsed_time_seconds: 45,
      heartbeat: true,
    }),
    [],
    "a heartbeat short of the next mark is silent",
  );

  const later = t.translate({
    type: "tool_progress",
    tool_use_id: "call1",
    tool_name: "Bash",
    elapsed_time_seconds: 270,
    heartbeat: true,
  });

  assert.equal(
    deltaTextOf(later.at(-1)),
    "\n⏱ 4m30s",
    "a heartbeat past the mark appends the elapsed time",
  );

  // The result closes the block, in the same batch as the result row.
  const done = t.translate({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "call1", content: "ok" }],
    },
  });

  assert.equal(done[0]?.type, "block-end", "the tool result closes the elapsed block first");
  assert.equal(t.heartbeatBlocks.size, 0, "the closed call leaves the map");

  // A call still running when the turn ends has its block closed by the result frame.
  const t2 = new Translator();
  t2.translate({
    type: "tool_progress",
    tool_use_id: "call2",
    tool_name: "WebFetch",
    elapsed_time_seconds: 30,
    heartbeat: true,
  });
  const end = t2.translate({ type: "result", subtype: "success", usage: {} });
  assert(
    end.some((e: any) => e.type === "block-end"),
    "the result frame closes an open elapsed block",
  );
  assert.equal(t2.heartbeatBlocks.size, 0);

  // CLI 2.1.345 numbers each beat (`<call>-heartbeat-<n>`) and names the call as its parent: the
  // beats still grow one row, unmarked as a subagent's, and the call's result closes it.
  const t4 = new Translator();

  /** One numbered beat of call4 at `s` seconds, in the CLI 2.1.345 shape. */
  const beat4 = (n: number, s: number) =>
    t4.translate({
      type: "tool_progress",
      tool_use_id: `call4-heartbeat-${n}`,
      parent_tool_use_id: "call4",
      tool_name: "mcp__dsh__job_output",
      elapsed_time_seconds: s,
      heartbeat: true,
    });

  assert.equal(deltaTextOf(beat4(0, 30).at(-1)), "⏱ mcp__dsh__job_output running · 30s");
  assert.equal(deltaTextOf(beat4(1, 60).at(-1)), "\n⏱ 1m", "the second beat extends the row");
  assert.deepEqual(beat4(2, 90), [], "a beat short of the next mark is silent");
  assert.equal(t4.heartbeatBlocks.size, 1, "one row for the call, not one per beat");

  const done4 = t4.translate({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: "call4", content: "ok" }] },
  });

  assert.equal(done4[0]?.type, "block-end", "the call's result closes its row");
  assert.equal(t4.heartbeatBlocks.size, 0);

  // A subagent's call names a different parent and keeps its mark.
  const t5 = new Translator();

  const sub = t5.translate({
    type: "tool_progress",
    tool_use_id: "inner-heartbeat-0",
    parent_tool_use_id: "task1",
    tool_name: "Bash",
    elapsed_time_seconds: 30,
    heartbeat: true,
  });

  assert.equal(deltaTextOf(sub.at(-1)), "↳ ⏱ Bash running · 30s");

  // Only the exact CLI shape folds back to the call: a suffix with no number keeps the id it has.
  const t6 = new Translator();

  t6.translate({
    type: "tool_progress",
    tool_use_id: "call6-heartbeat-x",
    parent_tool_use_id: "call6",
    tool_name: "Bash",
    elapsed_time_seconds: 30,
    heartbeat: true,
  });

  assert.deepEqual([...t6.heartbeatBlocks.keys()], ["call6-heartbeat-x"]);

  // The retry variant carries no heartbeat and gets one closed line of its own.
  const t3 = new Translator();

  const retry = t3.translate({
    type: "tool_progress",
    tool_use_id: "call3",
    tool_name: "Task",
    elapsed_time_seconds: 0,
    subagent_type: "Explore",
    subagent_retry: {
      attempt: 2,
      max_retries: 5,
      retry_delay_ms: 4000,
      error_category: "overloaded",
    },
  });

  assert.equal(
    blockTextOf(retry.at(-1)),
    "↻ Task [Explore] attempt 2/5 failed: overloaded, retrying in 4s",
  );
  assert.equal(t3.heartbeatBlocks.size, 0, "a retry opens no elapsed block");
  // toolActivity off means no heartbeat rows at all.
  const quiet = new Translator({ toolActivity: false });
  assert.deepEqual(
    quiet.translate({
      type: "tool_progress",
      tool_use_id: "call4",
      tool_name: "Bash",
      elapsed_time_seconds: 30,
      heartbeat: true,
    }),
    [],
    "toolActivity off",
  );
  // elapsedText: seconds, minutes with and without a remainder, then hours.
  assert.equal(elapsedText(0), "0s");
  assert.equal(elapsedText(59), "59s");
  assert.equal(elapsedText(60), "1m");
  assert.equal(elapsedText(3600), "1h");
  assert.equal(elapsedText(3720), "1h2m");
  console.log("tool-progress ok");
}

{
  // task_updated: a terminal status closes the task's block with the reason; a repeat of the same
  // status is silent; a pause writes one line and keeps the block open; a task nobody opened is
  // silent (a notification for one still reports itself, which is the other frame's job).
  const t = new Translator();
  t.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t1",
    description: "run tests",
  });
  assert.deepEqual(
    t.translate({
      type: "system",
      subtype: "task_updated",
      task_id: "t1",
      patch: { status: "running" },
    }),
    [],
    "running is a state it passes through",
  );

  const paused = t.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t1",
    patch: { status: "paused" },
  });

  assert.equal(deltaTextOf(paused.at(-1)), "\n… paused");
  assert.equal(t.taskBlocks.has("t1"), true, "a pause keeps the block open");

  const killed = t.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t1",
    patch: { status: "failed", error: "worker crashed" },
  });

  assert.equal(killed.at(-1)?.type, "block-end");
  assert.match(blockTextOf(killed.at(-1)), /Task failed: worker crashed$/);
  assert.equal(t.taskBlocks.has("t1"), false, "a terminal status leaves the map");
  // Same status twice, and a task nothing opened: both silent.
  const t2 = new Translator();
  t2.translate({
    type: "system",
    subtype: "task_started",
    task_id: "t2",
    description: "x",
  });
  t2.translate({
    type: "system",
    subtype: "task_updated",
    task_id: "t2",
    patch: { status: "paused" },
  });
  assert.deepEqual(
    t2.translate({
      type: "system",
      subtype: "task_updated",
      task_id: "t2",
      patch: { status: "paused" },
    }),
    [],
    "the same status twice",
  );
  assert.deepEqual(
    t2.translate({
      type: "system",
      subtype: "task_updated",
      task_id: "gone",
      patch: { status: "failed" },
    }),
    [],
    "a task nothing opened",
  );
  console.log("task-updated ok");
}

{
  // permission_denied: the reason at the moment of the denial. decision_reason wins over the
  // model-facing message, and a reason that is not a string is ignored rather than stringified.
  const t = new Translator();

  const denied = t.translate({
    type: "system",
    subtype: "permission_denied",
    tool_name: "Bash",
    decision_reason: "Bash(rm:*) is denied by a deny rule",
    message: "I need permission to run this",
  });

  assert.equal(blockTextOf(denied.at(-1)), "⚠ Denied Bash: Bash(rm:*) is denied by a deny rule");

  const fallback = t.translate({
    type: "system",
    subtype: "permission_denied",
    tool_name: "Write",
    decision_reason: { type: "rule" },
    message: "not allowed here",
  });

  assert.equal(blockTextOf(fallback.at(-1)), "⚠ Denied Write: not allowed here");
  const bare = t.translate({ type: "system", subtype: "permission_denied" });
  assert.equal(blockTextOf(bare.at(-1)), "⚠ Denied tool");
  console.log("permission-denied ok");
}

{
  // commands_changed re-sends the catalog alone: the bridge is refreshed, nothing is drawn, and an
  // empty list is ignored rather than clearing what init established.
  const t = new Translator();
  let seen: { names: Array<string>; tools: Array<string> } | undefined;
  t.onInit = (names: Array<string>, tools: Array<string>) => {
    seen = { names, tools };
  };

  assert.deepEqual(
    t.translate({
      type: "system",
      subtype: "commands_changed",
      commands: ["review", "ship"],
    }),
    [],
    "commands_changed draws nothing",
  );
  assert.deepEqual(seen?.names, ["review", "ship"]);
  assert.deepEqual(seen?.tools, [], "no tool list is sent with a catalog refresh");
  seen = undefined;
  t.translate({ type: "system", subtype: "commands_changed", commands: [] });
  assert.equal(seen, undefined, "an empty catalog is not forwarded");

  // model_fallback: the CLI's own wording when it sends one, the models and trigger otherwise.
  const t2 = new Translator();

  const said = t2.translate({
    type: "system",
    subtype: "model_fallback",
    content: "Claude Opus 5 is overloaded, falling back to Sonnet 5",
    trigger: "overloaded",
    original_model: "claude-opus-5",
    fallback_model: "claude-sonnet-5",
  });

  assert.equal(blockTextOf(said.at(-1)), "⚠ Claude Opus 5 is overloaded, falling back to Sonnet 5");

  const bare = t2.translate({
    type: "system",
    subtype: "model_fallback",
    trigger: "server_error",
    original_model: "claude-opus-5",
    fallback_model: "claude-sonnet-5",
  });

  assert.equal(
    blockTextOf(bare.at(-1)),
    "⚠ Model fallback: claude-opus-5 → claude-sonnet-5 (server_error)",
  );

  // informational: info is silent, suggestion and warning are drawn, and anything that stopped the
  // turn is drawn whatever its level.
  const t3 = new Translator();
  assert.deepEqual(
    t3.translate({
      type: "system",
      subtype: "informational",
      content: "hook ran",
      level: "info",
    }),
    [],
    "info is transcript-only",
  );

  const warn = t3.translate({
    type: "system",
    subtype: "informational",
    content: "Consider splitting this file",
    level: "suggestion",
  });

  assert.equal(blockTextOf(warn.at(-1)), "⚠ Consider splitting this file");

  const stopped = t3.translate({
    type: "system",
    subtype: "informational",
    content: "Stop hook denied continuation",
    level: "info",
    prevent_continuation: true,
  });

  assert.equal(blockTextOf(stopped.at(-1)), "⛔ Stop hook denied continuation");
  assert.deepEqual(
    t3.translate({
      type: "system",
      subtype: "informational",
      content: "",
      level: "warning",
    }),
    [],
    "an empty banner",
  );

  // api_error is the retry line without the retry framing, and it alone reports a dead connection.
  const t4 = new Translator();

  const netDown = t4.translate({
    type: "system",
    subtype: "api_error",
    error: { message: "fetch failed", is_network_down: true },
  });

  assert.equal(blockTextOf(netDown.at(-1)), "⚠ fetch failed · network is down");

  const retrying = t4.translate({
    type: "system",
    subtype: "api_error",
    error: { message: "overloaded" },
    retry_delay_ms: 2000,
    attempt: 1,
    max_retries: 5,
  });

  assert.equal(blockTextOf(retrying.at(-1)), "⚠ overloaded · Retrying in 2s · attempt 1/5");

  // keep_alive has no payload and the schema says to ignore it: no unknown-event warning.
  const t5 = new Translator();
  let warned = 0;
  t5.log = (level: string) => {
    if (level === "warn") {
      warned++;
    }
  };

  assert.deepEqual(t5.translate({ type: "keep_alive" }), []);
  assert.equal(warned, 0, "keep_alive is benign");
  console.log("frame-catchup ok");
}

{
  // The compaction start frame (status:"compacting") is announced at once, so the silent summarize
  // stretch has a visible anchor and does not arrive delayed as the boundary line alone. The status
  // row is told too: `compacting: true` on the start, false on the boundary.
  const progress: Array<boolean | undefined> = [];

  const t = new Translator({
    onProgress: (p: { compacting?: boolean }) => {
      if (p.compacting !== undefined) {
        progress.push(p.compacting);
      }
    },
  });

  const start = t.translate({
    type: "system",
    subtype: "status",
    status: "compacting",
  });

  assert.deepEqual(progress, [true], "the row learns the compaction started");
  assert.match(blockTextOf(start.at(-1)), /compacting its context…/);
  assert.equal(t.finished, false, "the start frame does not end the turn");
  // The success end frame is silent; the boundary line reports the result.
  assert.deepEqual(
    t.translate({
      type: "system",
      subtype: "status",
      status: null,
      compact_result: "success",
    }),
    [],
  );
  assert.deepEqual(progress, [true], "a silent success frame leaves the row as it was");

  const boundary = t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "manual", pre_tokens: 1000, post_tokens: 100 },
  });

  assert.match(blockTextOf(boundary.at(-1)), /Context compacted by Claude Code/);
  assert.deepEqual(progress, [true, false], "the boundary ends the row's compacting figure");
  // A failed run gets no boundary, so its error surfaces here.
  t.translate({ type: "system", subtype: "status", status: "compacting" });

  const failed = t.translate({
    type: "system",
    subtype: "status",
    status: null,
    compact_result: "failed",
    compact_error: "Not enough messages to compact.",
  });

  assert.match(blockTextOf(failed.at(-1)), /Compaction failed: Not enough messages to compact\./);
  assert.deepEqual(progress, [true, false, true, false], "a failure ends the figure too");
}

{
  // The CLI repeats status:"compacting" every 30 s until it is done, and a 141-second run was
  // measured. One announcement covers the whole stretch, but every repeat still has to tick the
  // stall clock: no other frame arrives in that window, so this is the turn's only proof of life.
  let frames = 0;

  const t = new Translator({
    onProgress: (p) => {
      if (p.frame) {
        frames++;
      }
    },
  });

  const beat: ClaudeEvent = { type: "system", subtype: "status", status: "compacting" };
  const first = t.translate({ ...beat });
  assert.match(blockTextOf(first.at(-1)), /compacting its context…/);
  assert.deepEqual(t.translate({ ...beat }), [], "the heartbeat repeats, the line does not");
  assert.deepEqual(t.translate({ ...beat }), []);
  assert.equal(frames, 3, "every heartbeat ticks the stall clock");
  // The boundary re-arms it, so a second compaction in the same turn is announced too.
  t.translate({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "auto" },
  });
  assert.match(blockTextOf(t.translate({ ...beat }).at(-1)), /compacting its context…/);
  // A failure re-arms it as well, since that run ends without a boundary.
  const t2 = new Translator();
  t2.translate({ ...beat });
  t2.translate({
    type: "system",
    subtype: "status",
    status: null,
    compact_result: "failed",
  });
  assert.match(blockTextOf(t2.translate({ ...beat }).at(-1)), /compacting its context…/);
}

{
  // sessionProvider reads the last model/selection from the session log: the limit wait must not
  // wake a session that was rerouted to another provider meanwhile.
  const events = [
    {
      type: "model/selection",
      data: { provider: "claude-code", model: "claude-opus-5" },
    },
    { type: "todo/write", data: { todos: [] } },
    {
      type: "model/selection",
      data: { provider: "llama-local", model: "kat" },
    },
  ];

  const sessionRoutes = ClaudeCodeAdapter.prototype["sessionRoutes"];

  const stub = {
    sessionRoutes,
    ctx: {
      sessions: { get: () => ({ snapshotEvents: () => events, requestHeader: () => undefined }) },
    },
  };

  assert.equal(ClaudeCodeAdapter.prototype.sessionProvider.call(stub, "s"), "llama-local");

  const none = {
    sessionRoutes,
    ctx: {
      sessions: { get: () => ({ snapshotEvents: () => [], requestHeader: () => undefined }) },
    },
  };

  assert.equal(ClaudeCodeAdapter.prototype.sessionProvider.call(none, "s"), undefined);
  const gone = { sessionRoutes, ctx: { sessions: { get: () => undefined } } };
  assert.equal(ClaudeCodeAdapter.prototype.sessionProvider.call(gone, "s"), undefined);
  // A read that throws (a dsh that dropped snapshotEvents) answers undefined, which routes every
  // remote session to the local mount; that is logged once, not per routed message.
  const warned: Array<string> = [];

  const broken = {
    sessionRoutes,
    warnedNoSessionRead: false,
    log: (level: string, message: string) => warned.push(`${level}: ${message}`),
    ctx: {
      sessions: {
        get: () => ({
          snapshotEvents: () => {
            throw new Error("snapshotEvents is not a function");
          },
        }),
      },
    },
  };

  assert.equal(ClaudeCodeAdapter.prototype.sessionProvider.call(broken, "s"), undefined);
  assert.equal(ClaudeCodeAdapter.prototype.sessionProvider.call(broken, "s"), undefined);
  assert.equal(warned.length, 1);
  assert.match(
    warned[0] ?? "",
    /^warn: session read unavailable.*snapshotEvents is not a function/,
  );
  console.log("session-provider ok");
}

{
  // continueAfterLimit: a rerouted session drops the notice, a window still at its cap re-arms,
  // also with extra usage on (going on would cost money), otherwise the continue notice goes through wake.
  const dir = tempDir("dsh-oh-my-claude-limit-");

  const run = async (
    provider: string | undefined,
    windows: Array<any>,
    extraUsage = false,
    lastEnd?: string,
    near?: { resetAt: number; percent: number },
  ) => {
    const calls: Array<string> = [];

    const stub = {
      stateDir: dir,
      providerId: "claude-code",
      config: { continueAfterLimit: true },
      claudeHome: "/nowhere",
      processes: new Map(),
      sessionProvider: () => provider,
      route: async () => ({ state: "direct" }),
      limitWaits: {
        arm: (id: string, at: number) => calls.push(`arm ${id} ${at}`),
        isThrottled: () => lastEnd !== undefined,
        near: () => near,
      },
      ctx: {
        sessions: {
          get: () => ({
            snapshotEvents: () => [
              { type: "turn/end", seq: 1, data: { reason: { kind: lastEnd } } },
            ],
          }),
        },
      },
      isArchived: () => false,
      limitModel: () => undefined,
      agentFor: async () => undefined,
      wake: async (id: string, _proc: unknown, text: string) => {
        calls.push(
          `wake ${id} ${text === LIMIT_TEXT ? "limit" : text === THROTTLE_TEXT ? "throttle" : "?"}`,
        );

        return true;
      },
    };

    const probe = async () => ({
      ok: true as const,
      fetchedAt: 0,
      windows,
      extraUsage,
    });

    await ClaudeCodeAdapter.prototype.continueAfterLimit.call(stub, "s", probe);

    return calls;
  };

  const later = Date.now() + 60_000;
  const full = [{ label: "w", usedPercent: 100, resetsAt: later }];
  assert.deepEqual(await run("llama-local", []), [], "rerouted: nothing");
  assert.deepEqual(await run("claude-code", full), [`arm s ${later}`]);
  assert.deepEqual(await run(undefined, [{ label: "w", usedPercent: 40, resetsAt: later }]), [
    "wake s limit",
  ]);
  const almost = [{ label: "w", usedPercent: 99, resetsAt: later }];
  assert.deepEqual(
    await run("claude-code", almost, false, undefined, { resetAt: later, percent: 90 }),
    [`arm s ${later}`],
  );
  assert.deepEqual(await run("claude-code", almost), ["wake s limit"]);
  const early = { resetAt: later, percent: 99 };
  assert.deepEqual(
    await run("claude-code", [], true, undefined, early),
    [`arm s ${later}`],
    "extra usage on before the reset: the person starts that",
  );
  assert.deepEqual(await run("claude-code", [], false, undefined, early), ["wake s limit"]);
  assert.deepEqual(
    await run(undefined, full, true),
    [`arm s ${later}`],
    "a window still full with extra usage on: the person starts that",
  );
  assert.deepEqual(await run(undefined, [], true), ["wake s limit"], "extra usage on, room again");
  assert.deepEqual(await run("claude-code", [], false, "error"), ["wake s throttle"]);
  assert.deepEqual(await run("claude-code", [], false, "completed"), [], "the turn was retried");
  console.log("continue-after-limit ok");
}

{
  // restoreTodos re-appends the last todo/write so the panel survives dsh's per-turn reset.
  // It reads persisted session events (survives restart) and is source-agnostic.
  const makeStub = (
    persistTodos: boolean,
    events: Array<{ type: string; data: Record<string, JsonValue> }>,
  ) => {
    const appended: Array<{ type: string; data: Record<string, JsonValue> }> = [];

    const session = {
      snapshotEvents: () => events,
      append: (type: string, data: Record<string, JsonValue>) => appended.push({ type, data }),
    };

    const stub = {
      config: { persistTodos },
      ctx: { sessions: { get: () => session } },
      log: () => {},
    };

    return { stub, appended };
  };

  const active: Array<{ type: string; data: Record<string, JsonValue> }> = [
    { type: "turn/start", data: {} },
    {
      type: "todo/write",
      data: { todos: [{ content: "a", status: "in_progress" }] },
    },
    { type: "turn/start", data: {} },
  ];

  // Live turn/start: last non-empty list is re-appended.
  const a = makeStub(true, active);
  ClaudeCodeAdapter.prototype.restoreTodos.call(a.stub, "s1");
  assert.deepEqual(
    a.appended,
    [
      {
        type: "todo/write",
        data: { todos: [{ content: "a", status: "in_progress" }] },
      },
    ],
    "last todo list re-appended after turn/start",
  );
  // Disabled: nothing is written.
  const b = makeStub(false, active);
  ClaudeCodeAdapter.prototype.restoreTodos.call(b.stub, "s1");
  assert.deepEqual(b.appended, [], "persistTodos off writes nothing");
  // Empty last list (todos cleared): nothing to restore.
  const c = makeStub(true, [{ type: "todo/write", data: { todos: [] } }]);
  ClaudeCodeAdapter.prototype.restoreTodos.call(c.stub, "s1");
  assert.deepEqual(c.appended, [], "an empty list is not re-appended");
}

{
  // wake(): a live agent gets the notice directly; an unloaded one is resumed through the
  // session controller first; a busy process never wakes.
  const sent: Array<LooseMessage> = [];
  const agent = fakeAgent({ followup: (m: Message) => sent.push(m) });

  const ctx = fakePluginContext({
    on() {},
    agents: { get: () => undefined },
    logger: { info() {}, warn() {} },
  });

  const a = new ClaudeCodeAdapter(ctx, Config({}));
  let resumed = 0;
  a.sessionController = fakeController(async () => (resumed++, { agent }));
  await a.wake("s1", fakeProc({ busy: false }));
  assert.equal(resumed, 1, "unloaded agent: resumed through the controller");
  assert.equal(sent.length, 1);

  const firstMsg = sent[0];

  assert.equal(firstMsg?.role, "user");
  assert.deepEqual(
    [firstMsg?.source?.kind, firstMsg?.source?.plugin, firstMsg?.source?.form],
    ["plugin:dsh-oh-my-claude", undefined, "notice"],
  );
  assert.equal(firstMsg && textOf(firstMsg), WAKE_TEXT);
  assert.equal(firstMsg?.content?.length, 1, "no queued notification, no task line");
  ctx.agents.get = () => agent;
  // A queued notification is named by the description the session's task list kept, else by the
  // CLI's summary, else by its id.
  a.noteTask("s1", "t1", { description: "Build the docs", status: "running" });
  await a.wake(
    "s1",
    fakeProc({
      busy: false,
      finishedTasks: () => [
        { taskId: "t1", status: "completed", summary: "done" },
        { taskId: "t2", status: "failed", summary: "Background command failed" },
        { taskId: "t3", status: "completed", summary: "" },
      ],
    }),
  );
  const named = sent.at(-1)?.content;
  assert.deepEqual(
    isBlocks(named) ? named.map((b) => (b.type === "text" ? b.text : undefined)) : named,
    [
      WAKE_TEXT,
      finishedTasksText([
        { name: "Build the docs", status: "completed" },
        { name: "Background command failed", status: "failed" },
        { name: "t3", status: "completed" },
      ]),
    ],
  );
  sent.length = 1;
  await a.wake("s1", fakeProc({ busy: false }));
  assert.equal(resumed, 1, "live agent: no resume");
  assert.equal(sent.length, 2);
  await a.wake("s1", fakeProc({ busy: true }));
  assert.equal(sent.length, 2, "busy process: the turn is dsh's own, no wake");
  ctx.agents.get = () => undefined;
  a.sessionController = fakeController(async () => {
    throw new Error("gone");
  });
  await a.wake("s1", fakeProc({ busy: false }));
  assert.equal(sent.length, 2, "resume failure is logged, not thrown");
  // dsh 0.1.6 answers the cold resume with its agent controller's own result, `{ agent }` or
  // `{ error }`, where 0.1.5 (the fake above) answered the Agent. Read as the Agent the wrapper has
  // no `followup`, and no unloaded session was woken from the 0.1.6 install on (resume.log,
  // 2026-09-15 to 09-17: "agent.followup is not a function" after every "agent resumed").
  a.sessionController = fakeController(async () => ({ agent }));
  assert.equal(await a.wake("s1", fakeProc({ busy: false })), true, "0.1.6 wrapper: woken");
  assert.equal(sent.length, 3, "0.1.6 wrapper: the notice reaches the agent inside it");
  a.sessionController = fakeController(async () => ({ error: new Error("owned") }));
  assert.equal(await a.wake("s1", fakeProc({ busy: false })), false, "0.1.6 error: not woken");
  assert.equal(sent.length, 3, "0.1.6 error: reported as a failed resume, nothing sent");
  assert.equal(resolvedAgent({ agent }), agent, "the Agent inside the wrapper");
  assert.throws(() => resolvedAgent({ error: "gone" }), /gone/, "a bare error value still throws");
  // A resume dsh refuses for a reason the plugin mends: the wake heals the log named in the
  // refusal and resumes once more; an unknown reason is logged and nothing is healed. The log and
  // the heal host come from the dsh stand-in.
  {
    const { fakeDsh } = await import("./test-dsh.js");
    const { STATE_DIR } = await import("./state.js");
    const { join } = await import("node:path");
    const f = fakeDsh(join(STATE_DIR, "wake-heal"));
    const cwd = join(f.root, "work");
    const id = f.sessionId("wake");

    const row = (
      seq: number,
      type: string,
      data: Record<string, JsonValue>,
      extra: Record<string, JsonValue> = {},
    ) => ({
      type,
      seq,
      time: seq,
      data,
      ...extra,
    });

    f.writeLog(id, cwd, [
      row(
        0,
        "system/message",
        {
          turn: 1,
          step: 1,
          message: {
            id: "sys",
            role: "system",
            content: [],
            source: { kind: "system-prompt" },
          },
        },
        { surfaceOp: "append" },
      ),
      row(1, "turn/start", { turn: 1 }),
      row(2, "step/start", { turn: 1, step: 1 }),
      row(
        3,
        "assistant/message",
        {
          turn: 1,
          step: 1,
          message: {
            role: "assistant",
            id: "m",
            source: { kind: "model", provider: "p", model: "m" },
            content: [{ type: "tool-call", id: "open", name: "bash" }],
          },
        },
        { surfaceOp: "append", sourceEventSeqs: [] },
      ),
      row(4, "tool/call", {
        turn: 1,
        step: 1,
        callId: "open",
        name: "bash",
        arguments: "{}",
      }),
      row(5, "step/end", { turn: 1, step: 1 }),
      row(6, "turn/end", { turn: 1, reason: "aborted" }),
    ]);
    const refusal = `step/end leaves unresolved tool call open (raw log: ${f.logPath(id, cwd)})`;
    let resumes = 0;
    a.sessionController = fakeController(async () => {
      resumes++;

      if (resumes === 1) {
        throw new Error(refusal);
      }

      return { agent };
    });
    a.heal = f.heal(f.root);
    const sentBefore = sent.length;
    const opensBefore = f.calls.filter((x) => x === "open:read").length;
    assert.equal(await a.wake(id, fakeProc({ busy: false })), true, "healed, then resumed");
    assert.equal(resumes, 2, "one refused resume, one after the heal");
    assert.equal(
      f.calls.filter((x) => x === "open:read").length,
      opensBefore + 1,
      "the heal proved the rewritten log through dsh once",
    );
    assert.equal(
      f.readLog(id, cwd).rows.some((e) => e.type === "tool/result"),
      true,
      "the open call was closed on disk",
    );
    assert.equal(sent.length, sentBefore + 1, "the notice went to the resumed agent");
    resumes = 0;
    a.sessionController = fakeController(async () => {
      resumes++;
      throw new Error("some refusal dsh grew (raw log: /nowhere)");
    });
    assert.equal(await a.wake(id, fakeProc({ busy: false })), false, "unknown: not woken");
    assert.equal(resumes, 1, "unknown: no second resume");
    sent.length = 2;
  }

  sent.length = 2; // the counts below predate these cases
  // The restart notice asks the model to carry on. A mirrored session's context is a conversation
  // someone is holding in a terminal, and nudging one made it read that conversation as its own
  // instructions: it wrote a feature being discussed there, committed it, and switched the branch of
  // a shared checkout. With the mirror on, a restart leaves the session alone.
  ctx.agents.get = () => agent;
  a.terminalSync = true;
  await a.wake("s1", fakeProc({ busy: false }), RESTART_TEXT);
  assert.equal(sent.length, 2, "terminal mirror on: a restart never nudges the session");
  await a.wake("s1", fakeProc({ busy: false }));
  assert.equal(
    sent.length,
    2,
    "nor does a background-task wake, which reaches the model the same way",
  );
  a.terminalSync = false;
  await a.wake("s1", fakeProc({ busy: false }), RESTART_TEXT);
  assert.equal(sent.length, 3, "mirror off: the restart notice still goes");
  await a.wake("s1", fakeProc({ busy: false }));
  assert.equal(sent.length, 4, "and so does the idle-reply wake");
}

{
  // A restart's wake and reconnect notice can land while a turn for some other waiting message is
  // starting. That turn draws everything the process queued, and dsh gives each notice a turn of
  // its own, so left in the inbox they open blank turns after it. The prompt turn takes back the
  // drain notices still pending; the one that opened a turn is gone from the inbox already, and a
  // restart notice (a prompt Claude must read) is never withdrawn.
  const pending = new Map<string, Message>();

  const agent = fakeAgent({
    followup: (m: Message) => pending.set(String(m.id), m),
    inbox: {
      nextStep: [],
      replace: () => true,
      remove: (id: string) => pending.delete(id),
    },
  });

  const ctx = fakePluginContext({
    on() {},
    agents: { get: () => agent },
    logger: { info() {}, warn() {} },
  });

  const a = new ClaudeCodeAdapter(ctx, Config({}));
  await a.wake("s1", fakeProc({ busy: false }));
  await a.wake("s1", fakeProc({ busy: false }), RECONNECT_TEXT);
  await a.wake("s1", fakeProc({ busy: false }), RESTART_TEXT);
  assert.equal(pending.size, 3, "all three queued");
  await a.withdrawDrainNotices("s1");
  assert.deepEqual(
    [...pending.values()].map((m) => {
      const first = m.content[0];

      return first?.type === "text" ? first.text : undefined;
    }),
    [RESTART_TEXT],
    "the drain notices are withdrawn, the restart notice stays",
  );
  // The wake turn itself: dsh claimed its notice, so only the later reconnect notice goes.
  pending.clear();
  await a.wake("s1", fakeProc({ busy: false }));
  const claimed = [...pending.keys()][0] ?? "";
  pending.delete(claimed);
  await a.wake("s1", fakeProc({ busy: false }), RECONNECT_TEXT);
  await a.withdrawDrainNotices("s1");
  assert.equal(pending.size, 0, "the reconnect notice queued behind the wake turn is taken back");
  await a.withdrawDrainNotices("s1");
  assert.equal(ClaudeCodeAdapter.drainNotices.has("s1"), false, "nothing left to withdraw");
}

{
  // dsh's instruction bundle: CLAUDE.md blocks go, Claude Code loads those files itself.
  const bundle = [
    "<system-reminder>",
    "The following workspace instructions may be relevant to your work.",
    "Instructions from: ~/.dsh/AGENTS.md",
    "",
    "# Global rules",
    "be lazy",
    "",
    "Instructions from: AGENTS.md",
    "",
    "see CLAUDE.md",
    "",
    "Instructions from: CLAUDE.md",
    "",
    "# CRITICAL DIRECTIVES",
    "no rm -rf",
    "",
    "</system-reminder>",
  ].join("\n");

  const out = withoutNativeInstructions(bundle);
  assert.ok(out.includes("Instructions from: ~/.dsh/AGENTS.md") && out.includes("be lazy"));
  assert.ok(out.includes("Instructions from: AGENTS.md"));
  assert.ok(!out.includes("Instructions from: CLAUDE.md") && !out.includes("no rm -rf"));
  assert.ok(out.endsWith("</system-reminder>"), "wrapper closed after dropping the last block");
  assert.equal(withoutNativeInstructions("plain text, no headers"), "plain text, no headers");

  const only =
    "<system-reminder>\nIntro\nInstructions from: sub/dir/CLAUDE.md\n\nx\n</system-reminder>";

  assert.equal(withoutNativeInstructions(only), "", "only native files: whole injection dropped");

  const nested =
    "Instructions from: ~/.claude/CLAUDE.md\n\ny\n\nInstructions from: docs/AGENTS.md\n\nz\n";

  const n = withoutNativeInstructions(nested);
  assert.ok(!n.includes("~/.claude/CLAUDE.md") && n.includes("docs/AGENTS.md") && n.includes("z"));

  // buildPrompt applies it only to agent-instructions messages
  const msgs = messageList([
    {
      role: "user",
      source: { kind: "user" },
      content: [{ type: "text", text: "hi" }],
    },
    {
      role: "user",
      source: { kind: "agent-instructions" },
      content: [{ type: "text", text: bundle }],
    },
    {
      role: "user",
      source: { kind: "user" },
      content: [
        {
          type: "text",
          text: "Instructions from: CLAUDE.md is a phrase I typed",
        },
      ],
    },
  ]);

  const p = buildPrompt(msgs);
  assert.ok(p.includes("be lazy") && !p.includes("no rm -rf"));
  assert.ok(p.includes("is a phrase I typed"), "user text is never filtered");
}

{
  // Hot reload: a surviving process must never throw into readline, and a new adapter
  // re-adopts the callbacks. Seen live 2026-09-04: `patchReload: live` disposed the old scope,
  // an idle result then threw "cannot get required service" from the stdout handler.
  const boom = () => {
    throw new Error('cannot get required service "agents" in inactive context');
  };

  const fake: Partial<ClaudeProcess> = { busy: false, onIdleResult: boom };
  ClaudeProcess.prototype.noteIdleResult.call(fake, '{"type":"result"}'); // must not throw
  fake.onIdleResult = () => Promise.reject(new Error("async boom"));
  ClaudeProcess.prototype.noteIdleResult.call(fake, '{"type":"result"}'); // no unhandled rejection

  // The early wake at a turn's first output runs in the same data handler: same rules.
  const early: Partial<ClaudeProcess> = {
    busy: false,
    onIdleResult: boom,
    noteIdleStart: ClaudeProcess.prototype.noteIdleStart,
    relays: new Map(),
    parked: undefined,
    idleWakeSeq: 0,
  };

  const first = '{"type":"assistant","message":{"content":[]}}';

  ClaudeProcess.prototype.noteIdleResult.call(early, first); // must not throw
  assert.equal(early.idleWake, "failed", "a wake that threw opened no turn");
  early.idleWake = undefined;
  early.onIdleResult = () => Promise.reject(new Error("async boom"));
  ClaudeProcess.prototype.noteIdleResult.call(early, first); // no unhandled rejection
  await sleep(0);
  assert.equal(early.idleWake, "failed", "nor did one that rejected");

  // A disposed scope: reading `agents` or `logger` throws, the way cordis does once it is gone.
  const deadCtx = Object.defineProperties(bareCtx(), {
    agents: { get: boom },
    logger: { get: boom },
  });

  const dead = new ClaudeCodeAdapter(deadCtx, Config({}));
  await dead.wake("s", fakeProc({ busy: false })); // scope gone: swallowed, logged if it can
  dead.log("warn", "x"); // logger on a dead scope: swallowed
  // a reloaded adapter re-points every adopted process at itself
  // Every adapter's `processes` is the one registry on globalThis, so this is the shared map.
  const reg = dead.processes;
  const stale = fakeProc({ busy: false, onIdleResult: boom, alive: true });
  reg.set(registryKey("claude-code", "adopted"), stale);
  let woke = 0;

  const liveCtx = {
    on() {},
    agents: {
      get: () =>
        fakeAgent({
          followup: () => {
            woke++;
          },
        }),
    },
    logger: { info() {}, warn() {} },
  };

  const fresh = new ClaudeCodeAdapter(fakePluginContext(liveCtx), Config({}));
  assert.notEqual(stale.onIdleResult, boom, "callback re-bound on construction");
  await stale.onIdleResult?.();
  assert.equal(woke, 1, "adopted process wakes through the new adapter");
  assert.equal(fresh.processes.get(registryKey("claude-code", "adopted")), stale);
  reg.delete(registryKey("claude-code", "adopted"));
}

{
  const tr = new Translator();

  const s1 = tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking" },
    },
  });

  assert.deepEqual(s1, [], "a thinking block is not announced before it has text");

  const e1 = tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });

  assert.deepEqual(e1, [], "an empty thinking block closes silently: no empty bubble");
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 1,
      content_block: { type: "thinking" },
    },
  });

  const d = tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 1,
      delta: { type: "thinking_delta", thinking: "hmm" },
    },
  });

  assert.deepEqual(
    d.map((c: StreamChunk) => c.type),
    ["block-start", "reasoning-delta"],
    "block-start rides ahead of the first text",
  );

  const e2 = tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 1 },
  });

  assert.equal(e2[0]?.type, "block-end");
  assert.equal(blockTextOf(e2[0]), "hmm");
}

{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const b = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.processes.set(registryKey("claude-code", "shared"), fakeProc({ alive: true }));
  assert.equal(
    b.processes.get(registryKey("claude-code", "shared"))?.alive,
    true,
    "a reloaded adapter adopts running processes",
  );
  a.processes.delete(registryKey("claude-code", "shared"));

  // `/btw` is registered once, on the main mount, so a session that runs on an SSH box (its own
  // provider id in the shared registry) must still be found from there.
  const box = new ClaudeCodeAdapter(bareCtx(), Config({ providerId: "claude-code-box" }));

  // Both persist asides, so neither may point at the real state dir.
  a.stateDir = tempDir("omc-aside-box-");
  box.stateDir = a.stateDir;
  const wrote: Array<string> = [];
  box.processes.set(
    registryKey("claude-code-box", "far"),
    fakeProc({
      alive: true,
      write: (line: string) => (wrote.push(line), true),
    }),
  );
  assert.equal(a.processFor("far")?.alive, true, "the main mount sees the box's process");
  assert.equal(a.processFor("nowhere"), undefined);
  a.askSideQuestion("far", "what box?");
  assert.equal(
    a.sideQuestions.get("far")?.[0]?.error,
    undefined,
    "asked over the box's process, not refused for want of a local one",
  );
  assert.match(wrote[0] ?? "", /side_question/, "the control request went to the box's process");
  // Answer it, so the ring settles and no 120 s control timer keeps the test process alive.
  const requestId = String(JSON.parse(wrote[0] ?? "{}").request_id);
  a.resolveControl({
    type: "control_response",
    request_id: requestId,
    response: {
      request_id: requestId,
      subtype: "success",
      response: { response: "a box" },
    },
  });
  await sleep(0);
  assert.equal(a.sideQuestions.get("far")?.[0]?.answer, "a box", "the answer lands in the ring");

  // An evicted session is respawned from its last turn's options before the side question goes out;
  // one never run since dsh started has nothing to respawn from and is refused.
  assert.equal(await a.revive("never-ran"), undefined, "no last turn: nothing to revive");
  const revived: Array<string> = [];

  const woke = fakeProc({
    alive: true,
    write: (line: string) => (revived.push(line), true),
  });

  // Only sessionId is read by the stubbed acquire below.
  a.lastTurnOptions.set("evicted", turnOptions("evicted"));
  a.acquire = async () => ({
    prep: { input: null, cwd: "", args: [], spec: emptySpec },
    proc: woke,
  });
  a.askSideQuestion("evicted", "still there?");
  await sleep(0);
  assert.match(revived[0] ?? "", /side_question/, "asked over the respawned process");
  const revivedId = String(JSON.parse(revived[0] ?? "{}").request_id);
  a.resolveControl({
    type: "control_response",
    request_id: revivedId,
    response: {
      request_id: revivedId,
      subtype: "success",
      response: { response: "yes" },
    },
  });
  await sleep(0);
  assert.equal(a.sideQuestions.get("evicted")?.[0]?.answer, "yes", "the revived answer lands");

  // The routes are registered once, by the main mount, but a session running on a box is read and
  // steered by that box's mount: its stream loop is the one that resolves a control reply, and its
  // state dir is the one holding the session's modes. Every session-scoped route dispatches through
  // `ownerFor`, which finds the mount whose registry key holds the live process.
  // SAFETY: the registry symbol is this plugin's own key on globalThis
  const g = globalThis as typeof globalThis & {
    [ADAPTER_CURRENT]?: Map<string, ClaudeCodeAdapter>;
  };

  const mounts = (g[ADAPTER_CURRENT] ??= new Map());
  const hadMain = mounts.get("claude-code");
  mounts.set("claude-code", a);
  mounts.set("claude-code-box", box);
  box.processes.set(registryKey("claude-code-box", "far"), fakeProc({ alive: true }));
  assert.equal(a.ownerFor("far"), box, "the box's mount owns a session running on the box");
  assert.equal(a.ownerFor("nowhere"), a, "a session nobody runs stays with the asking mount");
  box.processes.delete(registryKey("claude-code-box", "far"));
  assert.equal(
    a.ownerFor("far"),
    a,
    "with no live process left, the session falls back to the asking mount",
  );
  mounts.delete("claude-code-box");

  if (hadMain === undefined) {
    mounts.delete("claude-code");
  } else {
    mounts.set("claude-code", hadMain);
  }

  // Permission modes live in one shared map for the same reason: the panel writes through the main
  // mount's route while the box's mount reads it back at spawn. A per-instance map left the box
  // spawning under the config default while the shield reported the chosen mode.
  a.permissionModes.set("far", "plan");
  assert.equal(box.permissionModes.get("far"), "plan", "both mounts read one map");
  a.permissionModes.delete("far");
}

{
  // askSideQuestion accepts an optional `context` argument that is appended to the question sent to
  // the CLI but never stored in the persisted ring: the ring shows just the question, which is what
  // the bubble and the Asides tab display.
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.stateDir = tempDir("omc-aside-context-");
  const wrote: Array<string> = [];
  a.processes.set(
    registryKey("claude-code", "ctx"),
    fakeProc({
      alive: true,
      write: (line: string) => (wrote.push(line), true),
    }),
  );
  a.askSideQuestion("ctx", "what changed?", "--- a.ts\n@@ -1 +1 @@\n-old\n+new");
  assert.equal(a.sideQuestions.get("ctx")?.[0]?.error, undefined, "no error on the way out");
  const parsed = JSON.parse(wrote[0] ?? "{}");
  assert.equal(
    parsed.request.question,
    "what changed?\n\n--- a.ts\n@@ -1 +1 @@\n-old\n+new",
    "the CLI receives question plus context",
  );
  assert.equal(
    a.sideQuestions.get("ctx")?.[0]?.question,
    "what changed?",
    "the ring keeps only the question, not the context",
  );
  // Answer it so no 120 s control timer keeps the test process alive.
  const requestId = String(parsed.request_id);
  a.resolveControl({
    type: "control_response",
    request_id: requestId,
    response: {
      request_id: requestId,
      subtype: "success",
      response: { response: "a" },
    },
  });
  await sleep(0);
}

{
  const tr = new Translator({ relay: true });

  const open = (id: any) =>
    tr.translate({
      type: "stream_event",
      event: {
        type: "content_block_start",
        index: 0,
        content_block: {
          type: "tool_use",
          id,
          name: "mcp__dsh__subagent_local",
        },
      },
    });

  const result = (id: string) =>
    tr.translate({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: id, content: "out" }],
      },
    });

  open("r1");
  tr.relayed.add("r1");
  assert.deepEqual(result("r1"), [], "a relayed call's result is dsh's to draw");
  open("f1");
  const shown = result("f1");
  assert.equal(
    endBlockOf(shown.at(-1)).type,
    "reasoning",
    "a fallback result is never answer text",
  );
  assert.match(
    blockTextOf(shown.at(-1)),
    /subagent_local \(ran in bridge\)/,
    "a call that fell back is drawn as one collapsed row",
  );
}

// A dsh call that ran inside the bridge (Claude Code went on with no live dsh turn, or a sibling
// call came after the batch closed) used to land as answer text: "⤷ list_agents (ran in bridge)"
// and the whole result opened the visible reply. With session rows it gets the row a relayed
// call gets, the arguments it streamed included, and nothing in the reply.
{
  const calls: Array<[string, string, string]> = [];
  const results: Array<[string, string, boolean]> = [];

  const tr = new Translator({
    relay: true,
    onToolCall: (id: string, name: string, args: string) => (calls.push([id, name, args]), 7),
    onToolResult: (id: string, text: string, isError: boolean) => results.push([id, text, isError]),
  });

  const frame = (event: ClaudeStreamPartial) => tr.translate({ type: "stream_event", event });

  const drawn = [
    ...frame({ type: "message_start", message: { id: "m1" } }),
    ...frame({
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "tl1", name: "mcp__dsh__list_agents" },
    }),
    ...frame({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"scope":' },
    }),
    ...frame({
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '"children"}' },
    }),
    ...frame({ type: "content_block_stop", index: 0 }),
    ...frame({ type: "message_stop" }),
    ...tr.translate({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "tl1", content: "a1 [inactive]" }] },
    }),
  ];

  assert.deepEqual(
    drawn.filter((c: any) => c.blockType === "text" || c.block?.type === "text"),
    [],
    "no answer text for a bridge-run call",
  );
  assert.deepEqual(
    calls,
    [["tl1", "mcp__dsh__list_agents", '{"scope":"children"}']],
    "a call row, under its bridge name so the writer marks it as dsh's",
  );
  assert.deepEqual(results, [["tl1", "a1 [inactive]", false]], "and its result row");
  assert.equal(tr.dshCalls.size, 0, "the call is forgotten once drawn");
}

// The mark that says "dsh drew this call" goes to the block the relay answers. Positional matching
// gave it to an older call still waiting for its echo, and the call dsh had drawn drew a second
// time as a bridge row.
{
  const tr = new Translator({ relay: true });
  tr.translate({
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", id: "a", name: "mcp__dsh__bash", input: {} },
        { type: "tool_use", id: "b", name: "mcp__dsh__present", input: {} },
      ],
    },
  });
  tr.claimRelayed(["b"]);
  assert.deepEqual([...tr.relayed], ["b"], "the stamped id is marked, not the oldest");
  assert.deepEqual(tr.relayableIds(), ["a"]);
  tr.claimRelayed([undefined]);
  assert.deepEqual([...tr.relayed], ["b", "a"], "an unstamped call takes the oldest unmarked one");
  assert.deepEqual(tr.relayableIds(), [], "a marked call is no longer a candidate");
}

// A stamped id the translator never saw marks nothing, never the oldest candidate.
{
  const tr = new Translator({ relay: true });
  tr.translate({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "a", name: "mcp__dsh__bash", input: {} }] },
  });
  tr.claimRelayed(["zz"]);
  assert.deepEqual([...tr.relayed], [], "an unknown stamped id takes no other block's mark");
  assert.deepEqual(tr.relayableIds(), ["a"]);
}

console.log("relay ok");

// Unknown stream-json shapes warn once (schema-drift canary); knowingly-benign types stay silent.
{
  const warnings: Array<string> = [];

  const tr = new Translator({
    log: (level: any, msg: any) => level === "warn" && warnings.push(msg),
  });

  tr.translate({ type: "system", subtype: "init" }); // benign top-level: no warn
  tr.translate(wireEvent('{"type":"brand_new_event"}')); // unknown: warn
  tr.translate(wireEvent('{"type":"brand_new_event"}')); // same type again: deduped, no second warn
  tr.partial({ type: "message_delta" }); // benign partial: no warn
  tr.partial({ type: "mystery_partial" }); // unknown partial: warn
  tr.openBlock(9, { type: "redacted_thinking" }); // unknown content block: warn
  assert.equal(warnings.length, 3, "one warn per distinct unknown type, deduped");
  assert.match(warnings[0] ?? "", /brand_new_event/);
  assert.match(warnings[0] ?? "", /schema may have changed/);
  assert.match(warnings[1] ?? "", /mystery_partial/);
  assert.match(warnings[2] ?? "", /redacted_thinking/);
}

console.log("schema-guard ok");

// A logged-out CLI surfaces as a clear instruction, whichever way the CLI words it.
{
  const notIn = finishReason({
    is_error: true,
    result: "Not logged in · Please run /login",
  });

  assert.match(failureOf(notIn).message, /not logged in on .+Boxes/);
  // A remote turn names the box it ran on, not this local host, so the user logs in on the right one.
  const remoteOut = finishReason({ is_error: true, result: "Not logged in" }, "nova");
  assert.match(failureOf(remoteOut).message, /not logged in on nova\./);

  const expired = finishReason({
    is_error: true,
    api_error_status: 401,
    result: "Failed to authenticate. API Error: 401 OAuth access token is invalid.",
  });

  assert.match(failureOf(expired).message, /not logged in on/);
  assert.match(failureOf(expired).message, /OAuth access token is invalid/);
  const other = finishReason({ is_error: true, result: "rate limited" });
  assert.equal(failureOf(other).message, "rate limited");
  // A 5xx that gave up carries what the status page said, once the retries have read it.
  forgetStatus();

  const fetchMinor = async () =>
    new Response(
      JSON.stringify({
        status: { indicator: "minor", description: "Degraded performance" },
      }),
    );

  await anthropicStatus(fetchMinor);

  const gaveUp = finishReason({
    is_error: true,
    api_error_status: 529,
    result: "overloaded",
  });

  assert.equal(failureOf(gaveUp).message, "overloaded · Anthropic reports Degraded performance");
  forgetStatus();

  const unknown = finishReason({
    is_error: true,
    api_error_status: 529,
    result: "overloaded",
  });

  assert.equal(failureOf(unknown).message, "overloaded", "nothing cached, nothing appended");
  // The one predicate the error text and the composer's login card share.
  assert.equal(
    isLoginFailure({
      is_error: true,
      result: "Not logged in · Please run /login",
    }),
    true,
  );
  assert.equal(isLoginFailure({ is_error: true, api_error_status: 401, result: "x" }), true);
  assert.equal(isLoginFailure({ is_error: true, result: "rate limited" }), false);
  assert.equal(isLoginFailure({ is_error: false, result: "Not logged in" }), false, "not an error");
  // The text points at the card first: it is on the screen the person is already looking at.
  assert.match(failureOf(notIn).message, /Log in above the composer/);
}

// ClaudeProcess talks to one handle shape; a fake spawner proves write, line intake, exit, kill.
{
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let terminated = 0;
  let finish: (r: { exitCode: number | null; signal: string | null }) => void = () => {};

  const handle: SubprocessHandle = {
    stdin,
    stdout,
    stderr,
    done: new Promise((r) => {
      finish = r;
    }),
    terminate: () => {
      terminated++;
      finish({ exitCode: 143, signal: "SIGTERM" });
    },
  };

  const seen: Array<[string, Array<string>, string]> = [];

  const proc = new ClaudeProcess({
    args: ["-p"],
    cwd: "/",
    spec: emptySpec,
    spawner: (command, args, cwd) => {
      seen.push([command, args, cwd]);

      return handle;
    },
    command: "/opt/claude",
  });

  assert.deepEqual(seen, [["/opt/claude", ["-p"], "/"]]);
  let written = "";
  stdin.on("data", (d) => (written += d));
  assert.equal(proc.write("hello\n"), true);
  stdout.write('{"type":"system","subtype":"init"}\n');
  await until(() => written !== "" && proc.queue.lines.length > 0);
  assert.equal(written, "hello\n");
  assert.equal(proc.queue.lines.length, 1, "stdout line reached the queue");
  assert.equal(proc.alive, true);
  assert.equal(proc.steers.size, 0, "a fresh process starts with no pending steers");
  proc.kill();
  await until(() => !proc.alive);
  assert.equal(terminated, 1);
  assert.equal(proc.alive, false);
  assert.equal(proc.exitCode, 143);
  assert.equal(proc.write("late\n"), false);
}

// A keeper keeps each stdout line until it was used (automagik#62), so the process tells the child
// which lines it used: a queued line once a turn takes it from nextEvent, a frame consumed on arrival
// (the session title) at once, and never a line still waiting in the queue.
{
  const stdout = new PassThrough();
  const acked: Array<number> = [];

  const handle: SubprocessHandle = {
    stdin: new PassThrough(),
    stdout,
    stderr: new PassThrough(),
    done: new Promise(() => {}),
    terminate: () => {},
    ack: (index) => acked.push(index),
  };

  const proc = new ClaudeProcess({
    args: ["-p"],
    cwd: "/",
    spec: emptySpec,
    spawner: () => handle,
    command: "/opt/claude",
  });

  stdout.write('{"type":"system","subtype":"init"}\n');
  stdout.write('{"type":"system","subtype":"session_title_changed","title":"Fix the build"}\n');
  stdout.write('{"type":"assistant"}\n');
  stdout.write('{"type":"result","subtype":"success","result":"done"}\n');
  await until(() => proc.queue.lines.length === 3);
  assert.deepEqual(acked, [1], "the title frame is used on arrival; queued lines wait for a turn");
  assert.equal((await proc.nextEvent())?.type, "system");
  assert.equal((await proc.nextEvent())?.type, "assistant");
  assert.deepEqual(
    acked,
    [1, 0, 2],
    "each line a turn takes, by its stdout index; the result waits unacked",
  );
  proc.inject({ type: "assistant" });
  assert.equal((await proc.nextEvent())?.type, "result");
  assert.equal((await proc.nextEvent())?.type, "assistant");
  assert.deepEqual(acked, [1, 0, 2, 3], "an injected event is no stdout line, so it acks nothing");
}

// The background-task snapshot a re-sent `initialize` draws (probed on 2.1.310) is used on arrival
// and never queued; a tool result that only mentions the name is queued like any other line.
{
  const stdout = new PassThrough();
  const acked: Array<number> = [];

  const handle: SubprocessHandle = {
    stdin: new PassThrough(),
    stdout,
    stderr: new PassThrough(),
    done: new Promise(() => {}),
    terminate: () => {},
    ack: (index) => acked.push(index),
  };

  const proc = new ClaudeProcess({
    args: ["-p"],
    cwd: "/",
    spec: emptySpec,
    spawner: () => handle,
    command: "/opt/claude",
  });

  stdout.write(
    `${JSON.stringify({ type: "system", subtype: "background_tasks_changed", tasks: [] })}\n`,
  );
  stdout.write(
    `${JSON.stringify({ type: "user", message: { content: "grep background_tasks_changed" } })}\n`,
  );
  stdout.write(
    `${JSON.stringify({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "b1" }] })}\n`,
  );
  await until(() => acked.length === 2);
  assert.deepEqual(acked, [0, 2], "both snapshots are used on arrival");
  assert.equal(proc.queue.lines.length, 1, "only the tool result waits for a turn");
  assert.equal((await proc.nextEvent())?.type, "user");
}

// The seam spawner hands dsh a fully explicit spec: raw pipes, the binary first in argv, small env.
{
  let spec: SubprocessSpawnSpec | undefined;

  const idle: SeamHandle = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    done: new Promise(() => {}),
    terminate() {},
  };

  // An empty environment: since #241 dsh's own credential names pass through on purpose, which
  // spawn-mode.test.ts covers, and this block checks that nothing else rides along.
  const spawner = seamSpawner(
    {
      spawn: (s) => {
        spec = s;

        return idle;
      },
    },
    {},
  );

  spawner("claude", ["-p", "--verbose"], "/w");
  assert.ok(spec, "spawn was called");
  assert.deepEqual(spec.argv, ["claude", "-p", "--verbose"]);
  assert.equal(spec.cwd, "/w");
  assert.deepEqual(spec.stdio, {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  assert.deepEqual(
    Object.keys(spec.env ?? {}),
    Object.keys(CHILD_ENV),
    "child env only, no dsh env leak",
  );
  assert.ok(spec.graceMs > 0);
}

// Busy bookkeeping survives a restart: mark on turn start, clear on end, take once after boot.
{
  const dir = tempDir("dsh-oh-my-claude-busy-");
  const file = joinPath(dir, "busy.json");
  await markBusy("a", true, file);
  await markBusy("b", true, file);
  await markBusy("a", false, file);
  assert.deepEqual(await takeInterrupted(file), ["b"]);
  assert.deepEqual(await takeInterrupted(file), [], "taken once");
  assert.deepEqual(await takeInterrupted(joinPath(dir, "missing.json")), []);
}

// The restart nudge is a real prompt, not a drain-only wake: only the idle-reply text drains.
{
  const user = message({
    role: "user",
    content: [{ type: "text", text: "hi" }],
    source: { kind: "user" },
  });

  const asst = message({
    role: "assistant",
    content: [{ type: "text", text: "yo" }],
  });

  const restart = message({
    role: "user",
    content: [{ type: "text", text: RESTART_TEXT }],
    source: { kind: "plugin", plugin: "dsh-oh-my-claude", form: "notice" },
  });

  assert.equal(wakeOnlyTurn([user, asst, restart]), false, "restart notice is sent, not drained");
}

// resumeInterrupted(): nudges sessions the previous process left mid-turn with the restart text,
// skips ones whose process this instance adopted (a hot reload), and clears the file.
{
  const dir = tempDir("dsh-oh-my-claude-resume-");
  const file = joinPath(dir, "busy.json");
  await markBusy("dead", true, file);
  await markBusy("live", true, file);

  const ctx = {
    on() {},
    agents: { get: () => undefined },
    logger: { info() {}, warn() {} },
  };

  const a = new ClaudeCodeAdapter(fakePluginContext(ctx), Config({}));
  a.processes.set(registryKey("claude-code", "live"), fakeProc({ busy: true }));
  const woke: Array<[string, ClaudeProcess | undefined, string | undefined]> = [];
  a.wake = async (id, proc, text) => {
    woke.push([id, proc, text]);

    return true;
  };

  await a.resumeInterrupted(file);
  assert.deepEqual(woke, [["dead", undefined, RESTART_TEXT]]);
  assert.deepEqual(await takeInterrupted(file), ["live"], "live session stays tracked");
}

// acquire(): a second prompt arriving while a turn runs is refused, not served by killing the
// process the turn is running on. Mid-turn relays and steers never reach acquire.
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  let killed = 0;

  const running = fakeProc({
    alive: true,
    busy: true,
    key: "k",
    kill: () => {
      killed += 1;
    },
  });

  a.processes.set(registryKey("claude-code", "s1"), running);
  // acquire only reads what prepare returns; the spawn path is never reached here.
  a.prepare = async () => ({
    input: "{}",
    args: [],
    cwd: "/tmp",
    spec: emptySpec,
  });
  await assert.rejects(
    // Only sessionId is read before the refusal.
    async () => a.acquire(turnOptions("s1")),
    /already running/,
    "the second caller is refused",
  );
  assert.equal(killed, 0, "the running turn's process is left alone");
  assert.equal(a.processes.get(registryKey("claude-code", "s1")), running);
}

// acquire(): a wake turn exists to show what an adopted process wrote while dsh was away, so it
// keeps that process whatever differs between its stored spec and the new one (an edited
// instructions file after a restart is enough). A prompt turn still replaces it.
{
  const old = { ...emptySpec, system: "old" };

  const wake = message({
    role: "user",
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice", summary: WAKE_TEXT },
    content: [{ type: "text", text: WAKE_TEXT }],
  });

  const prompt = message({
    role: "user",
    source: { kind: "user" },
    content: [{ type: "text", text: "hi" }],
  });

  const setup = () => {
    const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
    let killed = 0;

    const held = fakeProc({
      alive: true,
      busy: false,
      key: JSON.stringify(old),
      spec: old,
      hasTurnOutput: () => true,
      kill: () => {
        killed += 1;
      },
    });

    a.processes.set(registryKey("claude-code", "s1"), held);
    // acquire only reads what prepare returns; the spawn path is never reached here.
    a.prepare = async () => ({
      input: "{}",
      args: [],
      cwd: "/tmp",
      spec: { ...emptySpec, system: "new" },
    });
    a.evict = () => {
      throw new Error("respawn");
    };

    // acquire reads sessionId and messages only.
    const options = (messages: Array<LooseMessage>) =>
      turnOptions("s1", { messages: wireMessages(messages) });

    return { a, held, options, killedCount: () => killed };
  };

  {
    const { a, held, options, killedCount } = setup();
    const got = await a.acquire(options([wake]));
    assert.equal(got.proc, held, "the wake turn keeps the process that holds the output");
    assert.equal(killedCount(), 0);
  }

  {
    const { a, options, killedCount } = setup();
    await assert.rejects(async () => a.acquire(options([prompt])), /respawn/);
    assert.equal(killedCount(), 1, "a prompt turn replaces a process whose spec changed");
  }
}

// --- native tool rows: onToolCall / onToolResult callbacks fire for Bash and Edit ---
{
  const calls: Array<{ callId: string; name: string; args: string }> = [];

  const results: Array<{
    callId: string;
    text: string;
    isError: boolean;
    meta?: object;
  }> = [];

  const tr = new Translator({
    onToolCall: (callId, name, args) => {
      calls.push({ callId, name, args });

      return 42; // fake seq
    },
    onToolResult: (callId, text, isError, meta) => {
      results.push({ callId, text, isError, meta });
    },
  });

  // stream-json partial path: content_block_start → input_json_delta → content_block_stop
  tr.translate({ type: "stream_event", event: { type: "message_start" } });
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "tu1", name: "Bash" },
    },
  });
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 0,
      delta: {
        type: "input_json_delta",
        partial_json: '{"command":"ls","description":"List files"}',
      },
    },
  });

  const stop = tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });

  // no reasoning chunk emitted for the native tool call
  assert.deepEqual(stop, [], "native tool_use block emits no chunk");
  assert.equal(calls.length, 1, "onToolCall fired once");
  assert.equal(calls[0]!.name, "bash", "Bash mapped to lowercase bash");
  assert.ok(calls[0]!.args.includes('"description":"List files"'), "arguments contain description");

  // tool_result path
  const res = tr.translate({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "tu1", content: "file1\nfile2" }],
    },
  });

  assert.deepEqual(res, [], "native tool_result emits no chunk");
  assert.equal(results.length, 1, "onToolResult fired once");
  assert.equal(results[0]!.callId, "tu1", "result references the same callId");
  assert.equal(results[0]!.text, "file1\nfile2", "result text preserved");
}

// --- a tool_use block reaching both the streaming and whole-message paths fires onToolCall once ---
// Regression: two `tool/call` appends for one callId gave the client "received more than one start",
// which threw in ConversationNodeAssembler and stalled the event feed (no history, stuck spinner).
{
  const calls: Array<string> = [];

  const tr = new Translator({
    onToolCall: (callId) => {
      calls.push(callId);

      return calls.length; // fake, distinct seq
    },
  });

  // streaming path: content_block_start → input_json_delta → content_block_stop fires once
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "dup1", name: "Bash" },
    },
  });
  tr.translate({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: '{"command":"ls"}' },
    },
  });
  tr.translate({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });
  assert.equal(calls.length, 1, "streaming path fired onToolCall once");
  // whole-message path replays the same tool_use (resume / non-partial); must not fire again
  tr.translate({
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "dup1",
          name: "Bash",
          input: { command: "ls" },
        },
      ],
    },
  });
  assert.equal(calls.length, 1, "same callId does not fire onToolCall a second time");
  // the result closes the call: both per-call maps drop the entry, so a long turn stays bounded
  tr.onToolResult = () => {};

  tr.translate({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "dup1", content: "ok" }],
    },
  });
  assert.equal(tr.firedCalls.size, 0, "firedCalls emptied after tool_result");
  assert.equal(tr.callInputs.size, 0, "callInputs emptied after tool_result");
}

{
  const results: Array<{ callId: string; meta?: ToolResultMeta | undefined }> = [];

  const tr = new Translator({
    onToolCall: (callId, _name, args) => {
      // pretend we stored the args so the result handler can build meta
      tr.callInputs.set(callId, args);

      return 99;
    },
    onToolResult: (_callId, _text, _isError, meta) => {
      results.push({ callId: "", meta });
    },
  });

  // feed a whole-assistant-message Edit (no partials)
  tr.translate({
    type: "assistant",
    message: {
      content: [
        {
          type: "tool_use",
          id: "e1",
          name: "Edit",
          input: { file_path: "/x/y.ts", old_string: "old", new_string: "new" },
        },
      ],
    },
  });
  assert.equal(results.length, 0, "onToolResult not called yet — no result arrived");
  tr.translate({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "e1", content: "edited" }],
    },
  });
  assert.equal(results.length, 1, "onToolResult fired after Edit result");
  assert.ok(
    results[0]!.meta?.diffs?.[0]?.path === "/x/y.ts",
    "Edit meta carries diffs[0].path from the call input",
  );
}

// configDir: default empty, resolveClaudeHome resolves correctly
assert.equal(new Config({}).configDir, "");

const savedEnv = process.env.CLAUDE_CONFIG_DIR;

delete process.env.CLAUDE_CONFIG_DIR; // SAFETY: test only — restores original at scope exit not needed in module

assert.equal(resolveClaudeHome(""), CLAUDE_HOME);

assert.ok(resolveClaudeHome("~/x").startsWith(homedir()));

assert.ok(resolveClaudeHome("~/x").endsWith("/x"));

assert.equal(resolveClaudeHome("/abs"), "/abs");

if (savedEnv !== undefined) {
  process.env.CLAUDE_CONFIG_DIR = savedEnv;
}

// noteBoot: first boot has no previous, a second boot reports the gap, and the file survives.
{
  const dir = tempDir("omc-boot-");
  const file = joinPath(dir, "boot.json");
  assert.equal(await noteBoot(file, 1000), undefined, "no previous boot");
  assert.equal(await noteBoot(file, 31_000), 30_000, "gap since the previous boot");
  assert.equal(
    await noteBoot(joinPath(dir, "nope", "boot.json"), 5),
    undefined,
    "missing dir tolerated",
  );
}

console.log("boot ok");

// hasPendingNotice: a plugin notice in the next-turn queue is pending; one a turn took or the
// plugin withdrew, a next-step splice, or another plugin's notice is not.
{
  const notice = (plugin: string, target = "next-turn") => ({
    type: "agent/inbox/spliced",
    data: {
      target,
      start: 0,
      removedCount: 0,
      inserted: [{ source: { kind: "plugin", plugin } }],
    },
  });

  const turn = { type: "turn/start", data: { turn: 1 } };

  /** dsh takes `removedCount` messages out from `start`: for a turn, or because they were withdrawn. */
  const out = (start: number, removedCount = 1) => ({
    type: "agent/inbox/spliced",
    data: { target: "next-turn", start, removedCount, inserted: [] },
  });

  assert.equal(hasPendingNotice([notice("dsh-oh-my-claude")], "dsh-oh-my-claude"), true);
  assert.equal(
    hasPendingNotice([notice("dsh-oh-my-claude"), out(0), turn], "dsh-oh-my-claude"),
    false,
  );
  assert.equal(
    hasPendingNotice([turn, notice("dsh-oh-my-claude"), out(0)], "dsh-oh-my-claude"),
    false,
    "withdrawn without a turn",
  );
  assert.equal(
    hasPendingNotice([notice("other"), notice("dsh-oh-my-claude"), out(1)], "dsh-oh-my-claude"),
    true,
    "the other one was taken, ours went in before it",
  );
  assert.equal(hasPendingNotice([turn, notice("dsh-oh-my-claude")], "dsh-oh-my-claude"), true);
  assert.equal(
    hasPendingNotice([notice("dsh-oh-my-claude", "next-step")], "dsh-oh-my-claude"),
    false,
  );
  assert.equal(hasPendingNotice([notice("other")], "dsh-oh-my-claude"), false);

  const v4 = {
    type: "agent/inbox/spliced",
    data: {
      target: "next-turn",
      start: 0,
      removedCount: 0,
      inserted: [{ source: { kind: "plugin:dsh-oh-my-claude", form: "notice" } }],
    },
  };

  assert.equal(hasPendingNotice([v4], "dsh-oh-my-claude"), true, "a v4 notice is pending too");
  assert.equal(hasPendingNotice([v4], "other"), false);
  assert.equal(
    hasPendingNotice([{ type: "agent/inbox/spliced", data: null }], "dsh-oh-my-claude"),
    false,
  );

  const userNotice = {
    type: "agent/inbox/spliced",
    data: {
      target: "next-turn",
      start: 0,
      removedCount: 0,
      inserted: [
        {
          source: { kind: "user" },
          content: [{ type: "text", text: "RESTART" }],
        },
      ],
    },
  };

  assert.equal(hasPendingNotice([userNotice], "dsh-oh-my-claude", ["RESTART"]), true);
  assert.equal(hasPendingNotice([userNotice], "dsh-oh-my-claude"), false);
}

console.log("pending-notice ok");

// buildRedactor masks secret-looking env values, longest first, and leaves short or unnamed ones.
{
  // A name with no underscore before the word is one too: libpq reads PGPASSWORD.
  assert.equal(
    buildRedactor({ PGPASSWORD: "hunter2hunter2", APIKEY: "abcdefgh12", SECRETARY: "Jane Doe Jr" })(
      "hunter2hunter2 abcdefgh12 Jane Doe Jr",
    ),
    "[redacted:PGPASSWORD] [redacted:APIKEY] Jane Doe Jr",
  );
  // The short form and a passphrase count, a word that only ends in it does not.
  assert.equal(
    buildRedactor({
      SMTP_PASS: "smtp-value-1",
      GPG_PASSPHRASE: "gpg-value-1",
      COMPASS: "north-east",
    })("smtp-value-1 gpg-value-1 north-east"),
    "[redacted:SMTP_PASS] [redacted:GPG_PASSPHRASE] north-east",
  );
  // An address keeps its host and user; only the password in it is masked, wherever it shows up.
  assert.equal(
    buildRedactor({
      DATABASE_URL: "postgres://app:db-value-1@db:5432/x",
      HOME_URL: "http://h:8080/a",
    })("postgres://app:db-value-1@db:5432/x PW=db-value-1 http://h:8080/a"),
    "postgres://app:[redacted:DATABASE_URL]@db:5432/x PW=[redacted:DATABASE_URL] http://h:8080/a",
  );

  // Letters alone do not make a word: a random password is masked wherever it shows up.
  for (const pw of ["qXvTzRbNmKpL", "kfjwqzxhbtrm", "XKCDabcd1234"]) {
    assert.equal(
      buildRedactor({ DATABASE_URL: `postgres://app:${pw}@db/x` })(`PGPASSWORD=${pw} psql`),
      "PGPASSWORD=[redacted:DATABASE_URL] psql",
      pw,
    );
  }

  // The database's own name and a stock password with a number behind it count as words.
  assert.equal(
    buildRedactor({
      A_URL: "postgres://app:storefront@db:5432/storefront?ssl=1",
      B_URL: "mysql://root:Changeme2024@db/x",
    })("storefront Changeme2024 :storefront@db :Changeme2024@db"),
    "storefront Changeme2024 :[redacted:A_URL]@db :[redacted:B_URL]@db",
  );
  // One that is an ordinary word is masked where it stands in an address and nowhere else, or every
  // "postgresql" and "password" in the output would be altered for good.
  assert.equal(
    buildRedactor({
      DATABASE_URL: "postgres://postgres:postgres@db/x",
      REDIS_URL: "redis://:password1@cache",
      AMQP_URL: "amqp://svc:q7!@mq",
    })(
      "postgresql password1 q7! postgres://postgres:postgres@db/x redis://:password1@cache amqp://svc:q7!@mq",
    ),
    "postgresql password1 q7! postgres://postgres:[redacted:DATABASE_URL]@db/x redis://:[redacted:REDIS_URL]@cache amqp://svc:[redacted:AMQP_URL]@mq",
  );

  const redact = buildRedactor({
    MY_API_KEY: "your-key-0001",
    LONGER_TOKEN: "your-key-0001-xyz",
    PATH: "/usr/bin:/bin",
    SHORT_KEY: "abc",
  });

  assert.equal(
    redact("k=your-key-0001-xyz and your-key-0001"),
    "k=[redacted:LONGER_TOKEN] and [redacted:MY_API_KEY]",
  );
  assert.equal(
    redact("PATH=/usr/bin:/bin abc"),
    "PATH=/usr/bin:/bin abc",
    "path and short values untouched",
  );
  assert.equal(Config({}).redactSecrets, true);
}

// Translator applies the injected redactor to tool results before the row is appended.
{
  const results: Array<string> = [];

  const tr = new Translator({
    onToolCall: () => 1,
    onToolResult: (_id, text) => {
      results.push(text);
    },
    redact: (s) => s.split("hunter22").join("[redacted:PW]"),
  });

  tr.translate({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", id: "t9", name: "Bash", input: { command: "env" } }],
    },
  });
  tr.translate({
    type: "user",
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "t9",
          content: "DB_PASSWORD=hunter22",
        },
      ],
    },
  });
  assert.deepEqual(results, ["DB_PASSWORD=[redacted:PW]"]);
}

console.log("redaction ok");

// decide(): ExitPlanMode goes through userQuestions.ask with the plan-review intent; Approve
// allows the tool, anything else denies with the typed feedback.
{
  const asked: Array<{
    questions: Array<{
      id: string;
      detail?: string;
      intent?: { kind: string };
    }>;
  }> = [];

  let answer: {
    answers: Array<{ id: string; selected?: Array<string>; custom?: string }>;
  } = {
    answers: [],
  };

  const ctx = fakePluginContext({
    on() {},
    userQuestions: {
      ask: async (req: {
        questions: Array<{
          id: string;
          detail?: string;
          intent?: { kind: string };
        }>;
      }) => {
        asked.push(req);

        return answer;
      },
    },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  const base = {
    toolName: "ExitPlanMode",
    input: { plan: "# Plan\n1. do it" },
    request: { subtype: "can_use_tool" },
    toolUseId: "tu-plan",
    agent: undefined,
    signal: new AbortController().signal,
    accessMode: "workspace-write",
  };

  answer = { answers: [{ id: "plan-review:tu-plan", selected: ["Approve"] }] };
  const ok = await adapter.decide(base);
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.questions[0]!.intent?.kind, "plan-review");
  assert.equal(asked[0]!.questions[0]!.detail, "# Plan\n1. do it");
  assert.equal(ok.behavior, "allow", "Approve allows ExitPlanMode");
  answer = {
    answers: [
      {
        id: "plan-review:tu-plan",
        selected: ["Keep planning"],
        custom: "add tests",
      },
    ],
  };
  const no = await adapter.decide(base);
  assert.equal(no.behavior, "deny");
  assert.ok(
    no.behavior === "deny" && no.message.includes("add tests"),
    "feedback goes back to Claude",
  );
}

console.log("plan-review ok");

// decide(): an approval that was not allowed tells Claude why. "unavailable" and "cancelled" say
// nobody refused (#170: the bare `approval unavailable` sent Claude into a 30-minute retry loop).
{
  let outcome: ApprovalOutcome = "unavailable";
  const asked: Array<ApprovalRequest> = [];
  const warned: Array<string> = [];

  const ctx = fakePluginContext({
    on() {},
    logger: { warn: (line: string) => warned.push(line) },
    approval: {
      request: async (req: ApprovalRequest) => (asked.push(req), outcome),
    },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  const base: Decision = {
    toolName: "Bash",
    input: { command: "ls" },
    request: { subtype: "can_use_tool" },
    toolUseId: "tu-ap",
    agent: fakeAgent({ session: fakeSession({ id: asSessionId("s-ap") }) }),
    signal: new AbortController().signal,
    accessMode: "workspace-write",
  };

  const un = await adapter.decide(base);
  assert.ok(un.behavior === "deny", "unavailable denies");
  assert.equal(un.message, OUTCOME_MESSAGE.unavailable);
  assert.ok(un.message.includes("nobody was asked"), "unavailable is not a refusal");
  // Nobody sees this happen: the log names the session, the tool and the call, once per session,
  // so a dsh with no one to answer approvals is found from the log (#202 took a day without it).
  assert.equal(warned.length, 1);
  assert.match(warned[0]!, /unavailable.*Bash.*s-ap.*tu-ap/);
  await adapter.decide(base);
  assert.equal(warned.length, 1, "one warning per session, not one per ask");
  outcome = "cancelled";
  const ca = await adapter.decide(base);
  assert.equal(ca.behavior === "deny" && ca.message, OUTCOME_MESSAGE.cancelled);
  outcome = "rejected";
  const re = await adapter.decide(base);
  assert.equal(re.behavior === "deny" && re.message, "The user denied this action in dsh.");
  outcome = "allowed-once";
  const ok = await adapter.decide(base);
  assert.equal(ok.behavior, "allow");
  // dsh's ACP bridge (DSH Desktop) skips a request without the tool call's id (#202).
  assert.ok(
    asked.length > 0 && asked.every((r) => r.callId === "tu-ap"),
    "every ask names its call",
  );
}

console.log("approval outcomes ok");

// decide() on full access: an ask from auto mode is one its safety check could not judge (2.1.337
// and later ask where they used to refuse), so it is refused and dsh's approval is never asked.
// Any other mode on full access is allowed as before.
{
  const asked: Array<ApprovalRequest> = [];

  const ctx = fakePluginContext({
    on() {},
    approval: { request: async (req: ApprovalRequest) => (asked.push(req), "allowed-once") },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  const base: Decision = {
    toolName: "Bash",
    input: { command: "curl https://example.com" },
    request: { subtype: "can_use_tool" },
    toolUseId: "tu-auto",
    agent: fakeAgent({ session: fakeSession({ id: asSessionId("s-auto") }) }),
    signal: new AbortController().signal,
    accessMode: "danger-full-access",
  };

  const auto = await adapter.decide({ ...base, liveMode: "auto" });
  assert.ok(auto.behavior === "deny", "auto on full access refuses");
  assert.equal(auto.message, AUTO_UNCHECKED_REFUSAL);

  for (const liveMode of ["bypassPermissions", "acceptEdits", undefined]) {
    const r = await adapter.decide({ ...base, liveMode });
    assert.equal(r.behavior, "allow", `${liveMode} on full access allows`);
  }

  assert.equal(asked.length, 0, "full access never asks");

  // Off full access, auto's ask goes to dsh's approval as any other ask does.
  const ws = await adapter.decide({ ...base, accessMode: "workspace-write", liveMode: "auto" });
  assert.equal(ws.behavior, "allow");
  assert.equal(asked.length, 1);
}

console.log("auto on full access ok");

// decide() after the person narrows the shield in the middle of a full access turn: the turn's own
// mode still says full access, dsh's live one does not, so the ask goes to dsh's approval. The
// other way round nothing opens up before the next turn.
{
  const asked: Array<ApprovalRequest> = [];
  const session = fakeSession({ id: asSessionId("s-narrow") });

  const ctx = fakePluginContext({
    on() {},
    sessions: { get: () => session },
    approval: { request: async (req: ApprovalRequest) => (asked.push(req), "rejected") },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({}));
  let live = "workspace-write";
  adapter.permissionPresets = { current: () => live };

  const base: Decision = {
    toolName: "Bash",
    input: { command: "ls" },
    request: { subtype: "can_use_tool" },
    toolUseId: "tu-narrow",
    agent: fakeAgent({ session }),
    signal: new AbortController().signal,
    accessMode: "danger-full-access",
  };

  assert.equal((await adapter.decide(base)).behavior, "deny", "a narrowed turn asks");
  assert.equal(asked.length, 1);

  live = "danger-full-access";
  assert.equal((await adapter.decide(base)).behavior, "allow", "still full access, no ask");
  assert.equal(asked.length, 1);

  await adapter.decide({ ...base, accessMode: "workspace-write" });
  assert.equal(asked.length, 2, "a turn that started narrower keeps asking");

  // Presets are configurable, and dsh reads "custom" when the policy matches none: a name this
  // plugin does not know is not full access. Auto runs on full access, so it is no narrowing.
  for (const name of ["custom", "my-careful-one"]) {
    live = name;
    assert.equal((await adapter.decide(base)).behavior, "deny", `${name} asks`);
  }

  assert.equal(asked.length, 4);
  live = "auto";
  assert.equal((await adapter.decide(base)).behavior, "allow", "auto does not ask");

  // Its two settings decide, not its name: one that is full access and never asks is no narrowing.
  let policy: "ask" | "never" = "never";
  adapter.sandboxPolicy = { resolve: () => ({ mode: "danger-full-access" }) };
  ctx.approval.overrideOf = () => policy;
  live = "my-open-one";
  assert.equal((await adapter.decide(base)).behavior, "allow");
  policy = "ask";
  assert.equal((await adapter.decide(base)).behavior, "deny", "a preset that wants to be asked");
}

console.log("narrowed mid-turn ok");

// commandNames keeps dsh-grammar names from the init frame; the Translator hands them to onInit.
{
  assert.deepEqual(commandNames(["afmdamc", "Bad Name", "ok-1", 5, "ok-1", "_x"]), [
    "afmdamc",
    "ok-1",
  ]);
  assert.deepEqual(commandNames("nope"), []);
  const seen: Array<Array<string>> = [];
  const tr = new Translator({ onInit: (names) => seen.push(names) });

  const out = tr.translate({
    type: "system",
    subtype: "init",
    slash_commands: ["compact", "verify"],
  });

  assert.deepEqual(out, [], "init frame emits no chunk");
  assert.deepEqual(seen, [["compact", "verify"]]);
}

{
  // bridgeCommands reads the optional service through ctx.get: cordis throws on `ctx.commands`
  // unless "commands" is in `inject`, which took every turn down once (0.23.x).
  const registered: Array<string> = [];

  const commands = {
    register: (d: { name: string }) => (registered.push(d.name), () => {}),
    find: () => undefined,
  };

  const base = fakePluginContext({
    on() {},
    logger: { info() {}, warn() {} },
    services: { commands },
  });

  const guarded = Object.defineProperty(base, "commands", {
    get() {
      throw new Error('cannot get property "commands" without inject');
    },
  });

  const a = new ClaudeCodeAdapter(guarded, Config({ commandBridge: true }));
  await a.bridgeCommands(["compact", "model"], undefined);
  assert.deepEqual(
    registered,
    ["temporary", "btw", "ultracode", "claude-model"],
    "Claude's own names, prefixed where dsh's client half owns one, plus the plugin's three; compact is the override's",
  );
  assert.equal(a.bridged.size, 4, "model, temporary, btw and ultracode");
  // A catalog that already carries the plugin's own names (every catalog saved before 2026-09-08
  // did) must not bridge them to Claude: the real handler would then find the name taken.
  const again = new ClaudeCodeAdapter(guarded, Config({ commandBridge: true }));
  registered.length = 0;
  await again.bridgeCommands(["btw", "temporary", "ultracode", "verify"], undefined);
  assert.deepEqual(
    registered,
    ["temporary", "btw", "ultracode", "verify"],
    "own names skipped by the bridge, registered by their own handlers",
  );
}

// A name another host already owns throws on the bare registration; the prefixed name is the
// fallback, so the command still reaches the menu instead of dropping out of the catalog. (dsh's
// own names never try the bare form: HOST_COMMANDS sends them prefixed first; `verify` stands in
// here for a name some other plugin took.)
{
  const registered: Array<string> = [];

  const commands = {
    register: (d: { name: string }) => {
      if (d.name === "verify") {
        throw new Error('command "verify" is already registered');
      }

      registered.push(d.name);

      return () => {};
    },
    find: () => undefined,
  };

  const base = {
    on() {},
    logger: { info() {}, warn() {} },
    services: { commands },
  };

  const a = new ClaudeCodeAdapter(fakePluginContext(base), Config({ commandBridge: true }));
  await a.bridgeCommands(["verify"], undefined);
  assert.ok(registered.includes("claude-verify"), "fell back to the prefixed name");
  assert.equal(a.bridged.has("verify"), true, "and the command is bridged either way");
}

// Each registration makes dsh emit `commands/change`, and a tab refetches every session's command
// list per event; a whole catalog at once made React refuse the nested updates (#185). So the
// bridge spaces its registrations, and two bridges running at once claim each name once.
{
  const registered: Array<string> = [];

  const commands = {
    register: (d: { name: string }) => (registered.push(d.name), () => {}),
    find: () => undefined,
  };

  const base = { on() {}, logger: { info() {}, warn() {} }, services: { commands } };
  const a = new ClaudeCodeAdapter(fakePluginContext(base), Config({ commandBridge: true }));
  const first = a.bridgeCommands(["mint", "llama", "wish"], undefined);
  assert.deepEqual(
    registered,
    ["temporary", "btw", "ultracode"],
    "the plugin's own three register at once; the catalog waits",
  );
  await until(() => registered.length > 3);
  assert.deepEqual(registered.slice(3), ["mint"], "then one catalog name per wait");
  const second = a.bridgeCommands(["mint", "llama", "wish"], undefined);
  await Promise.all([first, second]);

  for (const name of ["mint", "llama", "wish"]) {
    assert.equal(registered.filter((n) => n === name).length, 1, `${name} registered once`);
  }
}

// A reload or toggle that disposes the instance mid-bridge stops its loop: the rest would throw on
// the dead scope, and the instance mounted next bridges for itself.
{
  const registered: Array<string> = [];
  const fiber: { uid: number | null } = { uid: 1 };

  const commands = {
    register: (d: { name: string }) => (registered.push(d.name), () => {}),
    find: () => undefined,
  };

  const base = { on() {}, logger: { info() {}, warn() {} }, services: { commands }, fiber };
  const a = new ClaudeCodeAdapter(fakePluginContext(base), Config({ commandBridge: true }));
  const run = a.bridgeCommands(["mint", "llama", "wish"], undefined);
  await until(() => registered.length > 3);
  fiber.uid = null;
  await run;
  assert.deepEqual(registered.slice(3), ["mint"], "nothing registers after the scope is gone");
}

// mountCompactOverride: a child plugin under the agent's context registers an agent-scoped
// `compact`; on Claude the handler sends `/compact` to the session as a user message, with the
// instructions typed after it, and a second mount on the same agent is a no-op.
{
  type Handler = Parameters<OptionalServices["commands"]["register"]>[0]["handler"];

  const mounted: Array<{ name: string; inject?: Array<string> | undefined }> = [];
  const registered: Array<{ name: string; handler: Handler }> = [];
  const sent: Array<string> = [];

  const child = fakePluginContext({
    effect: (fn) => fn(),
    commands: {
      register: (d) => {
        registered.push(d);

        return () => {};
      },
      find: () => undefined,
    },
  });

  // The override reads only ctx.plugin and followup.
  const agent = fakeAgent({
    id: asSessionId("s1"),
    followup: (m) => {
      const first = m.content[0];

      sent.push(first?.type === "text" ? first.text : "");
    },
    ctx: fakePluginContext({
      plugin: (def) => {
        mounted.push({ name: def.name, inject: def.inject });
        def.apply(child);

        return {};
      },
    }),
  });

  const a = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, logger: { info() {}, warn() {} } }),
    Config({}),
  );

  a.mountCompactOverride(agent);
  a.mountCompactOverride(agent);
  assert.deepEqual(
    mounted,
    [{ name: "dsh-oh-my-claude-compact", inject: ["commands"] }],
    "one mount per agent",
  );
  assert.deepEqual(
    registered.map((r) => r.name),
    ["compact"],
    "the agent-scoped command carries dsh's own name",
  );
  const handler = registered[0]!.handler;

  const ok = await handler({
    agent,
    rawInput: "",
    attachments: [],
    signal: new AbortController().signal,
  });

  assert.deepEqual(sent, ["/compact"], "sent to Claude as the next user message");
  assert.equal(ok.kind, "success");
  assert.equal(ok.text, "/compact sent to Claude Code");

  // Typed while a turn runs it has only been queued, and the receipt says so.
  const midTurn = await handler({
    agent: { ...agent, status: "running" },
    rawInput: "",
    attachments: [],
    signal: new AbortController().signal,
  });

  assert.equal(midTurn.text, "/compact added to the queue, for when this turn ends");
  sent.pop();
  // On an idle session `followup` starts the turn at once: the receipt reads the status from
  // before it, so a line that is already running is not called queued.
  const waking = { ...agent, status: "idle" };
  waking.followup = () => {
    waking.status = "running";

    return 0;
  };

  const woke = await handler({
    agent: waking,
    rawInput: "",
    attachments: [],
    signal: new AbortController().signal,
  });

  assert.equal(woke.text, "/compact sent to Claude Code");

  const instructed = await handler({
    agent,
    rawInput: " now",
    attachments: [],
    signal: new AbortController().signal,
  });

  assert.equal(instructed.text, "/compact sent to Claude Code", "the receipt names the command");
  assert.deepEqual(sent, ["/compact", "/compact now"], "the instructions go with it");
  // An agent with no context (another runtime's agent) is left alone.
  a.mountCompactOverride(fakeAgent({ id: asSessionId("s2"), followup() {} }));
  assert.equal(mounted.length, 1);
}

// A later frame naming fewer commands does not shrink what is saved: the registrations already made
// are not removed, so the file follows them rather than the frame.
{
  const dir = tempDir("omc-catalog-shrink-");

  const commands = {
    register: () => () => {},
    find: () => undefined,
  };

  const base = {
    on() {},
    logger: { info() {}, warn() {} },
    services: { commands },
  };

  const a = new ClaudeCodeAdapter(fakePluginContext(base), Config({ commandBridge: true }));
  a.stateDir = dir;
  await a.bridgeCommands(["llama", "mint"], undefined);
  await a.bridgeCommands(["verify"], undefined);

  const bridged = ["llama", "mint", "verify"];

  /** True once the background catalog save holds every name both frames bridged. */
  const saved = async () =>
    loadCommandCatalog(dir).filter((n) => bridged.includes(n)).length === bridged.length;

  await until(saved);
  assert.deepEqual(
    loadCommandCatalog(dir).filter((n) => bridged.includes(n)),
    bridged,
    "every bridged name, not the last frame",
  );
  // And a second instance over the same state dir — dsh re-instantiates the plugin when settings
  // apply at boot — adds to the file rather than replacing it with its own short catalog.
  const b = new ClaudeCodeAdapter(fakePluginContext(base), Config({ commandBridge: true }));
  b.stateDir = dir;
  await b.bridgeCommands(["review", "btw"], undefined);
  await until(() => loadCommandCatalog(dir).includes("review"));
  const after = loadCommandCatalog(dir);
  assert.ok(
    after.includes("review") && after.includes("llama") && after.includes("mint"),
    `kept the earlier names: ${after.join(",")}`,
  );
  assert.ok(
    !after.includes("btw") && !after.includes("temporary"),
    `the plugin's own commands stay out of the catalog: ${after.join(",")}`,
  );
}

console.log("command-catalog-live ok");

// The saved catalog ages: a name no init frame has named for COMMAND_UNSEEN_MS drops out, a list
// saved before the stamps counts as seen now, and a restore re-bridges names without stamping them.
{
  const dir = tempDir("omc-catalog-age-");
  // The real clock: `loadCommandCatalog` ages the names against it.
  const now = Date.now();

  await writeFile(joinPath(dir, "commands.json"), JSON.stringify(["gone-repo-cmd", "llama"]));
  await saveCommandCatalog(dir, ["llama"], now);
  assert.deepEqual(loadCommandCatalog(dir), ["gone-repo-cmd", "llama"], "the old list kept");

  await saveCommandCatalog(dir, ["llama"], now + COMMAND_UNSEEN_MS - 1);
  assert.deepEqual(loadCommandCatalog(dir), ["gone-repo-cmd", "llama"], "not yet a month");

  await saveCommandCatalog(dir, ["llama"], now + COMMAND_UNSEEN_MS);
  assert.deepEqual(loadCommandCatalog(dir), ["llama"], "a month unseen, dropped");

  const restored = tempDir("omc-catalog-restore-");

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      services: { commands: { register: () => () => {}, find: () => undefined } },
    }),
    Config({ commandBridge: true }),
  );

  a.stateDir = restored;
  await a.bridgeCommands(["from-disk"], undefined, false);
  await a.bridgeCommands(["from-frame"], undefined);
  await until(() => loadCommandCatalog(restored).length > 0);
  assert.deepEqual(loadCommandCatalog(restored), ["from-frame"], "only a frame stamps");

  // A restart restores from the file without a frame, so the load itself leaves out a name no
  // frame has named for COMMAND_UNSEEN_MS.
  const stale = tempDir("omc-catalog-stale-");

  await writeFile(joinPath(stale, "commands.json"), JSON.stringify(["old", "fresh"]));
  await writeFile(
    joinPath(stale, "commands-seen.json"),
    JSON.stringify({ old: Date.now() - COMMAND_UNSEEN_MS - 1000, fresh: Date.now() }),
  );
  assert.deepEqual(loadCommandCatalog(stale), ["fresh"], "a restore skips a stale name");

  // commands.json stays the plain list of names, the shape every released version reads, so a
  // downgraded plugin still restores the menu at boot.
  const saved: unknown = JSON.parse(await readFile(joinPath(dir, "commands.json"), "utf8"));
  assert.deepEqual(saved, ["llama"], "commands.json holds the names as a list");

  // Two init frames saving at once both land: each save reads both files before writing them.
  const both = tempDir("omc-catalog-both-");

  await Promise.all([
    saveCommandCatalog(both, ["from-a"], now),
    saveCommandCatalog(both, ["from-b"], now),
  ]);
  assert.deepEqual(
    loadCommandCatalog(both, now).toSorted(),
    ["from-a", "from-b"],
    "neither concurrent save drops the other's name",
  );

  const seenBoth: unknown = JSON.parse(
    await readFile(joinPath(both, "commands-seen.json"), "utf8"),
  );

  assert.deepEqual(
    Object.keys(isRec(seenBoth) ? seenBoth : {}).toSorted(),
    ["from-a", "from-b"],
    "stamps agree",
  );
  console.log("command catalog ageing ok");
}

// /ultracode: flips or sets a session's ultracode, sends it to a live process, and `status` says
// what the CLI read back. The fake CLI answers the way 2.1.293 did when probed: `success` either
// way, and on a model without ultracode the setting stays off with `ultracodeAvailable: false`.
{
  type Handler = Parameters<OptionalServices["commands"]["register"]>[0]["handler"];

  let handler: Handler | undefined;

  const commands = {
    register: (d: { name: string; handler: Handler }) => {
      if (d.name === "ultracode") {
        handler = d.handler;
      }

      return () => {};
    },
    find: () => undefined,
  };

  const dir = tempDir("omc-ultracode-");

  const a = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, logger: { info() {}, warn() {} } }),
    Config({}),
  );

  a.stateDir = dir;
  // One map and one file for every mount: what an earlier block left would be saved with this one's.
  a.ultracode.clear();
  a.registerUltracodeCommand(commands);
  assert.ok(handler);
  const session = fakeAgent({ id: asSessionId("ultracode-session") });
  const signal = new AbortController().signal;

  /** One /ultracode line. The handler answers synchronously; a promise is a change worth failing on. */
  const run = (rawInput: string) => {
    const reply = handler!({ agent: session, rawInput, attachments: [], signal });

    if ("then" in reply) {
      throw new Error("the /ultracode handler went async");
    }

    return reply;
  };

  assert.equal(run("status").text, serverText("ultracodeStatusUnset"));
  assert.equal(run("maybe").kind, "error");
  // No process yet: remembered for the next one.
  assert.ok(run("").text?.includes(serverText("ultracodeStateOn")), "nothing after it flips to on");
  assert.deepEqual(a.ultracode.get("ultracode-session"), { wanted: true });

  /** Whether ultracode.json reads `want` within two seconds: the save is async, and a fixed 30 ms
   *  wait read a file not yet written on a loaded box (2026-12-11). */
  const saved = async (want: Record<string, boolean>): Promise<boolean> => {
    const path = joinPath(STATE_DIR, "ultracode.json");

    for (let waited = 0; waited < 2000; waited += 20) {
      const text = await readFile(path, "utf8").catch(() => "");

      if (text !== "" && isDeepStrictEqual(JSON.parse(text), want)) {
        return true;
      }

      await sleep(20);
    }

    return false;
  };

  assert.ok(await saved({ "ultracode-session": true }), "the session is saved as on");
  // A live process: the setting goes out and the read-back is recorded.
  let available = true;
  let cli = false;
  const sent: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    controlListener: undefined,
    write(line: string) {
      const req = JSON.parse(line);
      sent.push(req.request.subtype);

      if (req.request.subtype === "apply_flag_settings" && available) {
        cli = req.request.settings.ultracode;
      }

      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {
              applied: { ultracode: cli, ultracodeAvailable: available },
            },
          },
        });
      }, 0);

      return true;
    },
  });

  await a.applyUltracode(proc, "ultracode-session");
  assert.deepEqual(sent, ["apply_flag_settings", "get_settings"]);
  assert.equal(run("status").text, serverText("ultracodeStatusOn"));
  a.processFor = () => proc;
  assert.equal(run("off").text, serverText("ultracodeOff"));
  await until(() => run("status").text === serverText("ultracodeStatusOff"));
  assert.equal(run("status").text, serverText("ultracodeStatusOff"));
  assert.ok(await saved({ "ultracode-session": false }), "the session is saved as off");
  // A model that does not offer it: asked for, acknowledged, not in force.
  available = false;
  run("on");
  await until(() => run("status").text === serverText("ultracodeStatusUnavailable"));
  assert.equal(run("status").text, serverText("ultracodeStatusUnavailable"));
  // A session nobody set is never sent anything.
  sent.length = 0;
  await a.applyUltracode(proc, "never-set");
  assert.deepEqual(sent, []);
  console.log("ultracode ok");
}

console.log("command-bridge ok");

{
  // Raw tool rows only on a format-0 session: dsh 0.1.5's migration refuses unadvertised
  // tool/call rows, so on a versioned format the rows are refused and the turn renders inline.
  const rows = { toolActivity: true, toolsInline: false };
  assert.deepEqual(nativeToolRows(rows, 0), { rows: true, refused: false });
  assert.deepEqual(nativeToolRows(rows, 3), { rows: false, refused: true });
  // A dsh whose loader takes raw rows (the probe passed) lifts the refusal on a versioned format.
  assert.deepEqual(nativeToolRows(rows, 3, true), {
    rows: true,
    refused: false,
  });
  assert.deepEqual(nativeToolRows({ toolActivity: true, toolsInline: true }, 3), {
    rows: false,
    refused: false,
  });
  assert.deepEqual(nativeToolRows({ toolActivity: false, toolsInline: false }, 0), {
    rows: false,
    refused: false,
  });
}

console.log("native-rows ok");

// The catalog survives a restart. globalThis carries it across a hot reload, but a restart adopts
// the running Claude and never sees a second init frame, so the bridged commands used to leave the
// menu until the next cold start.
{
  const dir = tempDir("omc-commands-");
  assert.deepEqual(loadCommandCatalog(dir), [], "no file reads as no catalog");
  await saveCommandCatalog(dir, ["compact", "llama"]);
  assert.deepEqual(loadCommandCatalog(dir), ["compact", "llama"]);
  await writeFile(joinPath(dir, "commands.json"), "{ not json", "utf8");
  assert.deepEqual(loadCommandCatalog(dir), [], "a damaged file reads as no catalog");
}

console.log("command-catalog ok");

// fastMode: off by default; on, the process is launched with --settings {"fastMode":true} when the CLI lists --settings.
{
  assert.equal(Config({}).fastMode, false);
  const flags = new Set(["--settings", "--effort", "--output-format"]);

  const on = buildArgs({
    model: "opus",
    system: "",
    purpose: undefined,
    config: Config({ fastMode: true }),
    flags,
  });

  const i = on.indexOf("--settings");
  assert.ok(
    i >= 0 && on[i + 1] === JSON.stringify({ fastMode: true }),
    "fast mode launches with --settings",
  );

  const off = buildArgs({
    model: "opus",
    system: "",
    purpose: undefined,
    config: Config({}),
    flags,
  });

  assert.equal(off.indexOf("--settings"), -1, "no --settings without fastMode");
}

console.log("fast-mode ok");

// temporary: buildArgs adds --no-session-persistence only when asked and the CLI lists it.
{
  const flags = new Set(["--no-session-persistence", "--permission-mode"]);

  const base = {
    model: "opus",
    system: "",
    purpose: undefined,
    config: Config({}),
    flags,
  };

  assert.ok(buildArgs({ ...base, temporary: true }).includes("--no-session-persistence"));
  assert.ok(!buildArgs({ ...base }).includes("--no-session-persistence"));
}

console.log("temporary ok");

// hookRows: buildArgs adds --include-hook-events only when config.hookRows is true and the CLI lists it.
{
  const flags = new Set(["--include-hook-events"]);

  const base = {
    model: "opus",
    system: "",
    purpose: undefined,
    config: Config({}),
    flags,
  };

  assert.ok(buildArgs({ ...base }).includes("--include-hook-events"));
  assert.ok(
    !buildArgs({
      ...base,
      config: Config({ hookRows: false }),
    }).includes("--include-hook-events"),
  );
}

console.log("hook-rows ok");

// A short PATH (DSH Desktop started from the macOS Dock) still reaches the CLI, and Windows never
// takes the keeper, which needs a Unix socket and systemd-run.
{
  const dirs = ["/h/.local/bin", "/opt/homebrew/bin"];
  assert.equal(
    withClaudeDirs("/usr/bin:/bin", dirs),
    "/usr/bin:/bin:/h/.local/bin:/opt/homebrew/bin",
  );
  assert.equal(
    withClaudeDirs("/h/.local/bin:/bin", dirs),
    "/h/.local/bin:/bin:/opt/homebrew/bin",
    "no duplicates",
  );
  assert.equal(withClaudeDirs(undefined, dirs), "/h/.local/bin:/opt/homebrew/bin");

  const on =
    (...paths: Array<string>) =>
    (p: string) =>
      paths.includes(p);

  assert.equal(
    resolveCommand("claude", "/usr/bin:/bin", dirs, on("/h/.local/bin/claude"), "darwin"),
    "/h/.local/bin/claude",
    "found in an installer folder the PATH lacks",
  );
  assert.equal(
    resolveCommand(
      "claude",
      "/usr/bin",
      dirs,
      on("/usr/bin/claude", "/h/.local/bin/claude"),
      "darwin",
    ),
    "/usr/bin/claude",
    "the caller's PATH wins over the installer folders",
  );
  assert.equal(
    resolveCommand("claude", "/usr/bin", dirs, on(), "darwin"),
    "claude",
    "not found: left for spawn",
  );
  assert.equal(
    resolveCommand("/x/claude", "", dirs, on(), "darwin"),
    "/x/claude",
    "a path is trusted",
  );
  assert.equal(
    resolveCommand("~/bin/claude", "", dirs, on(), "linux", "/h"),
    "/h/bin/claude",
    "a home-relative path is expanded: no shell spawns it",
  );
  assert.equal(
    resolveCommand("", "/usr/bin", dirs, on("/usr/bin/"), "darwin"),
    "",
    "empty stays empty",
  );
  assert.ok(claudeDirs("/h").includes("/h/.local/bin"));
  // Windows: npm's global folder holds an extension-less sh shim and claude.cmd, never claude.exe;
  // the shim cannot run there, so the binary under its node_modules answers (#191).
  const npmExe = "/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe";
  assert.equal(
    resolveCommand("claude", "/npm", [], on("/npm/claude", "/npm/claude.cmd", npmExe), "win32"),
    npmExe,
    "the npm shim is skipped for the binary npm installed",
  );
  assert.equal(
    resolveCommand(
      "claude",
      "/npm:/h/.local/bin",
      [],
      on("/npm/claude", "/h/.local/bin/claude.exe"),
      "win32",
    ),
    "/h/.local/bin/claude.exe",
    "a shim with no binary beside it is passed over for a later claude.exe",
  );
  assert.equal(
    resolveCommand("claude.exe", "/x", [], on("/x/claude.exe"), "win32"),
    "/x/claude.exe",
    "a name with its extension is looked up as written",
  );

  const found = () => "/abs/claude";
  const base = { command: "claude", sshHost: "", spawn: "keeper" };
  assert.deepEqual(localConfig(base, "darwin", found), {
    ...base,
    command: "/abs/claude",
  });
  assert.equal(
    localConfig(base, "darwin", found) === base,
    false,
    "a copy, not the caller's object",
  );
  assert.equal(base.command, "claude");
  assert.equal(
    localConfig({ ...base, sshHost: "u@box" }, "darwin", found).command,
    "claude",
    "remote left alone",
  );
  assert.equal(localConfig(base, "win32", found).spawn, "node", "Windows drops the keeper");
  assert.equal(
    localConfig({ ...base, spawn: "dsh" }, "win32", found).spawn,
    "dsh",
    "only keeper is swapped",
  );
  assert.equal(localConfig(base, "linux", found).spawn, "keeper");
}

// A systemd-run that exists but cannot reach its bus exits 1 at once: fall back to a detached
// keeper. A scope that ends later, or cleanly, is the keeper's own life ending.
assert.equal(scopeFailed(1, false), true, "installed, no user bus");

assert.equal(scopeFailed(1, true), false, "the keeper ran and ended");

assert.equal(scopeFailed(0, false), false, "a clean exit is not a refusal");

assert.equal(scopeFailed(null, false), false, "killed by a signal");

// keeper mode: the default spawn, one keeper dir per provider id and dsh session, stable across calls.
{
  assert.equal(Config({}).spawn, undefined, "no default: the Settings switch decides");
  const a1 = defaultAdapter.keeperDir("s1");
  assert.equal(a1, defaultAdapter.keeperDir("s1"), "deterministic");
  assert.notEqual(a1, defaultAdapter.keeperDir("s2"));
  assert.notEqual(a1, workAdapter.keeperDir("s1"), "per provider id");
  assert.ok(a1.includes("/keepers/"));
  assert.equal(defaultAdapter.keeperEnv().MCP_TOOL_TIMEOUT, "4200000");
  // The plugin's own entrypoint, so a terminal `claude --resume` lists these sessions instead of
  // hiding them as sdk-cli.
  assert.equal(defaultAdapter.keeperEnv().CLAUDE_CODE_ENTRYPOINT, "dsh-oh-my-claude");

  // Both spawn paths compose the child env through one helper, and the plugin's own values beat an
  // inherited one: a shell that exports MCP_TOOL_TIMEOUT used to cut relayed dsh tools short under
  // `spawn: node` while keeper mode ignored it, so the same config behaved two ways.
  const composed = childEnv({
    MCP_TOOL_TIMEOUT: "5000",
    PATH: "/bin",
    EMPTY: undefined,
  });

  assert.equal(composed.MCP_TOOL_TIMEOUT, "4200000", "plugin value wins over the inherited one");
  assert.ok(composed.PATH?.startsWith("/bin:"), "the inherited PATH is carried through, first");
  assert.equal(composed.PATH, withClaudeDirs("/bin"), "the installer folders follow it");
  assert.equal("EMPTY" in composed, false, "unset variables are dropped, not passed as undefined");
  assert.equal(
    childEnv({}, { MCP_TOOL_TIMEOUT: "1" }).MCP_TOOL_TIMEOUT,
    "1",
    "an explicit override still wins",
  );
}

console.log("keeper-mode ok");

// Idle watchdog: the warning event is queued at half the timeout, the kill lands at the timeout,
// an extend pushes both out, and a tool in flight pauses the whole thing.
{
  const idleAdapter = new ClaudeCodeAdapter(bareCtx(), Config({ idleTimeoutMs: 1000 }));
  const injected: Array<string> = [];
  let killed = 0;

  const proc = {
    idleKilled: false,
    idleKilledAfterMs: undefined as number | undefined,
    kill: () => {
      killed += 1;
    },
    inject: (e: { type: string }) => {
      injected.push(e.type);
    },
  };

  /** Only for showing that nothing happens; anything awaited uses `until`. */
  const wait = (ms: number) => sleep(ms);

  // Thirty days is more than a timer holds, and a timer handed too much fires after 1 ms.
  idleAdapter.armIdle("s0", proc, true, 30 * 86_400_000);
  await wait(100);
  assert.equal(killed, 0, "a timeout past a timer's range does not kill at once");
  assert.deepEqual(injected, [], "nor warn at once");
  idleAdapter.clearIdle("s0");

  idleAdapter.armIdle("s1", proc);
  const first = idleAdapter.idleDeadlineMap.get("s1") ?? 0;
  assert.ok(first > Date.now() + 900, "deadline is one timeout out");
  await until(() => injected.length === 1);
  assert.deepEqual(injected, ["idle_warning"], "warning queued at half the timeout");
  assert.equal(killed, 0);
  assert.equal(idleAdapter.extendIdle("s1"), true);
  assert.ok(
    (idleAdapter.idleDeadlineMap.get("s1") ?? 0) > first + 400,
    "extend pushed the deadline",
  );
  await until(() => injected.length === 2);
  assert.equal(killed, 0, "extend postponed the kill");
  assert.equal(injected.length, 2, "a second warning after the extend");
  await until(() => killed === 1);
  assert.equal(killed, 1, "killed at the new deadline");
  assert.equal(proc.idleKilled, true);
  assert.equal(idleAdapter.idleDeadlineMap.get("s1"), null, "ended by the watchdog");
  assert.equal(idleAdapter.extendIdle("s1"), false, "nothing armed: extend is a no-op");

  // Aux streams never warn; clearIdle stops the kill.
  idleAdapter.armIdle("aux", proc, false, 200);
  idleAdapter.clearIdle("aux");
  await wait(300);
  assert.equal(killed, 1, "cleared watchdog does not kill");
  assert.equal(injected.length, 2, "aux stream queued no warning");

  // A tool call arms a longer deadline rather than none, an extend keeps that longer one, and the
  // kill records how long the silence was allowed so the error names the right number.
  idleAdapter.armIdle("s2", proc, false, 2000);
  const toolDeadline = idleAdapter.idleDeadlineMap.get("s2") ?? 0;
  assert.ok(toolDeadline > Date.now() + 1500, "tool deadline is the longer one");
  await wait(50);
  assert.equal(idleAdapter.extendIdle("s2"), true);
  assert.ok(
    (idleAdapter.idleDeadlineMap.get("s2") ?? 0) > toolDeadline,
    "extend kept the longer timeout, not the configured one",
  );
  idleAdapter.clearIdle("s2");
  idleAdapter.armIdle("s3", proc, false, 200);
  await until(() => killed === 2);
  assert.equal(killed, 2, "the longer deadline still kills");
  assert.equal(proc.idleKilledAfterMs, 200, "the kill records the deadline it used");
  // An approval, a question or a plan review left open: the silence is the person's, not the
  // CLI's. Stepping away past the deadline used to kill Claude with the dialog; it waits now, with
  // no countdown row, and the watchdog is back once the dialog is answered.
  idleAdapter.awaitingInput.set("s4", { kind: "approval", id: "r1", since: Date.now() });
  injected.length = 0;
  idleAdapter.armIdle("s4", proc, true, 200);
  await wait(500);
  assert.equal(killed, 2, "nothing is killed while a dialog waits for an answer");
  assert.deepEqual(injected, [], "and no idle warning is drawn over it");
  assert.ok((idleAdapter.idleDeadlineMap.get("s4") ?? 0) > Date.now(), "the watchdog stays armed");
  assert.equal(idleAdapter.idleReply("s4").deadline, null, "but the tab is shown no countdown");
  idleAdapter.awaitingInput.delete("s4");
  await until(() => killed === 3);
  assert.equal(killed, 3, "answered, a silent process is killed as before");
  console.log("idle-watchdog ok");
}

// control(): the request goes out as one stdin line, the reply comes back through the process's
// control listener (so it works between turns), and rewind() decodes the rewind_files answer.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);
      setTimeout(() => {
        const response =
          req.request.subtype === "rewind_files"
            ? {
                canRewind: true,
                filesChanged: ["a.ts", "b.ts"],
                insertions: 3,
                deletions: 1,
              }
            : {};

        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response,
          },
        });
      }, 0);

      return true;
    },
  });

  const ok = await adapter.control(proc, {
    subtype: "set_permission_mode",
    mode: "plan",
  });

  assert.equal(ok.ok, true);
  assert.equal(JSON.parse(written[0]!).request.mode, "plan");
  adapter.processes.set(registryKey(adapter.providerId, "s1"), proc);
  const dry = await adapter.rewind("s1", "u-1", true);
  assert.deepEqual(dry, {
    ok: true,
    dryRun: true,
    canRewind: true,
    filesChanged: ["a.ts", "b.ts"],
    insertions: 3,
    deletions: 1,
  });
  assert.equal(written.length, 2, "dry run sends rewind_files only");
  const real = await adapter.rewind("s1", "u-1", false);
  assert.equal(real.ok, true);
  assert.equal(JSON.parse(written.at(-1)!).request.subtype, "rewind_conversation");
  const none = await adapter.rewind("nope", "u-1", true);
  assert.equal(none.ok, false);
  assert.match(none.error ?? "", /no live Claude process/);
  console.log("control ok");
}

// The steer card's hold: Edit takes steers back from the CLI (cancel_async_message) and out of dsh's
// inbox, so nothing delivers them mid-edit; the hold then ends as one saved message, the originals
// restored, or nothing.
{
  /** A fake live process whose writes are recorded; a control request is answered with `cancelled`. */
  const makeProc = (cancelled: boolean, extra: Partial<ClaudeProcess> = {}) => {
    const written: Array<string> = [];

    const proc = fakeProc({
      alive: true,
      busy: true,
      relays: new Map<string, RelayEvent>(),
      controlListener: undefined,
      steerPending: true,
      forwarded: 1,
      sent: new Set(["r1"]),
      steers: new Map<string, WaitingSteer>([
        ["m1", { uuid: "old", key: "r1", text: "first", at: 5 }],
      ]),
      write(line: string) {
        written.push(line);
        const req = JSON.parse(line);

        if (req.type === "control_request") {
          setTimeout(() => {
            // The adapter installs this listener before writing a control request.
            proc.controlListener!({
              type: "control_response",
              request_id: req.request_id,
              response: {
                subtype: "success",
                request_id: req.request_id,
                response: { cancelled },
              },
            });
          }, 0);
        }

        return true;
      },
      ...extra,
    });

    return { proc, written };
  };

  /** A pending dsh message as the inbox holds it; its user source carries the typed steer's
   *  `rpcId`, which dsh's `MessageSource` type leaves out. */
  const pending = (id: string, rpcId: string, text: string): Message => {
    const source: MessageSource & { rpcId: string } = { kind: "user", rpcId };

    return { id: MessageId(id), role: "user", source, content: [{ type: "text", text }] };
  };

  /** A fake dsh agent: its inbox's next-step list, and every message steered back. */
  const makeAgent = (nextStep: Array<Message>) => {
    const removed: Array<string> = [];
    const steered: Array<{ id: string; text: string }> = [];

    const agent = fakeAgent({
      inbox: {
        nextStep,
        replace: () => true,
        remove(id: string) {
          removed.push(id);

          return true;
        },
      },
      steer(m: Message) {
        const first = m.content[0];

        steered.push({ id: m.id, text: first?.type === "text" ? first.text : "" });
      },
    });

    return { agent, removed, steered };
  };

  const adapterWith = (agent: Agent | undefined) =>
    new ClaudeCodeAdapter(fakePluginContext({ on() {}, agents: { get: () => agent } }), Config({}));

  // Edit one, then save: taken back, out of dsh's inbox, the park flag down, then one new message.
  {
    const { agent, removed, steered } = makeAgent([pending("m1", "r1", "first")]);
    const adapter = adapterWith(agent);
    const { proc, written } = makeProc(true);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
      ok: true,
      holdId: "m1",
      text: "first",
    });
    assert.equal(JSON.parse(written[0]!).request.subtype, "cancel_async_message");
    assert.equal(JSON.parse(written[0]!).request.message_uuid, "old");
    assert.deepEqual(removed, ["m1"], "out of dsh's inbox, so nothing delivers it mid-edit");
    assert.equal(proc.sent.has("r1"), false);
    assert.equal(proc.forwarded, 0);
    assert.equal(proc.steerPending, false, "nothing left in the CLI to park on");
    assert.deepEqual(adapter.steersFor("s1"), {
      waiting: [],
      held: [{ id: "m1", text: "first" }],
    });
    assert.deepEqual(await adapter.releaseHold("s1", "m1", { text: "second" }), { ok: true });
    assert.deepEqual(steered, [{ id: "m1", text: "second" }]);
    assert.deepEqual(adapter.steersFor("s1").held, []);
    assert.equal(written.length, 1, "the save goes through dsh's steer, not straight to stdin");
  }

  // Edit all: two held as one, joined one per line, and Cancel restores both as they were.
  {
    const { agent, steered } = makeAgent([
      pending("m0", "r0", "zero"),
      pending("m1", "r1", "first"),
    ]);

    const adapter = adapterWith(agent);
    const { proc } = makeProc(true, { forwarded: 2 });
    proc.steers.set("m0", {
      uuid: "u0",
      key: "r0",
      text: "zero",
      at: 1,
    });
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1", "m0"]), {
      ok: true,
      holdId: "m0",
      text: "zero\nfirst",
    });
    assert.deepEqual(await adapter.releaseHold("s1", "m0", "restore"), {
      ok: true,
    });
    assert.deepEqual(steered, [
      { id: "m0", text: "zero" },
      { id: "m1", text: "first" },
    ]);
  }

  // Remove: dropped, nothing goes back.
  {
    const { agent, steered } = makeAgent([pending("m1", "r1", "first")]);
    const adapter = adapterWith(agent);
    const { proc } = makeProc(true);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    assert.deepEqual(await adapter.releaseHold("s1", "m1", "drop"), {
      ok: true,
    });
    assert.deepEqual(steered, []);
    assert.deepEqual(await adapter.releaseHold("s1", "m1", "drop"), {
      ok: false,
      reason: "gone",
    });
  }

  // The CLI already took it: refused, nothing held, dsh untouched.
  {
    const { agent, removed } = makeAgent([pending("m1", "r1", "first")]);
    const adapter = adapterWith(agent);
    const { proc, written } = makeProc(false);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
      ok: false,
      reason: "sent",
    });
    assert.equal(written.length, 1, "only the cancel went out");
    assert.deepEqual(removed, []);
    assert.deepEqual(adapter.steersFor("s1"), { waiting: [], held: [] });
  }

  // dsh already drew it as sent (the park won the race): Claude gets its copy back, nothing held.
  {
    const { agent } = makeAgent([]);
    const adapter = adapterWith(agent);
    const { proc, written } = makeProc(true);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
      ok: false,
      reason: "sent",
    });
    assert.equal(JSON.parse(written[1]!).message.content[0].text, "first");
    assert.equal(proc.forwarded, 1);
    assert.equal(proc.steerPending, true);
  }

  // Something else still forwarded (a child's report): the park flag stays up.
  {
    const { agent } = makeAgent([pending("m1", "r1", "first")]);
    const adapter = adapterWith(agent);
    const { proc } = makeProc(true, { forwarded: 2 });
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    assert.equal(proc.steerPending, true);
  }

  // The session cannot be reached when the hold ends: the hold stays, for a retry.
  {
    const { agent } = makeAgent([pending("m1", "r1", "first")]);
    let reachable = true;

    const adapter = new ClaudeCodeAdapter(
      fakePluginContext({
        on() {},
        agents: { get: () => (reachable ? agent : undefined) },
      }),
      Config({}),
    );

    const { proc } = makeProc(true);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    reachable = false;
    const reply = await adapter.releaseHold("s1", "m1", { text: "second" });
    assert.equal(reply.ok, false);
    assert.deepEqual(adapter.steersFor("s1").held, [{ id: "m1", text: "first" }]);
    await adapter.releaseHold("s1", "m1", "drop"); // clear the timer before the suite moves on
  }

  // Unknown ids and no process.
  {
    const adapter = adapterWith(makeAgent([]).agent);
    const { proc, written } = makeProc(true);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["nope"]), {
      ok: false,
      reason: "sent",
    });
    assert.equal(written.length, 0);
    assert.deepEqual(await adapter.holdSteers("s9", ["m1"]), {
      ok: false,
      reason: "gone",
    });
  }

  console.log("steer edit ok");

  // A steer typed during a dsh tool: dsh holds it, the CLI never saw it, so a hold skips the cancel
  // and leaves the inbox directly; Send now is refused while the relay is pending.
  {
    const relayed = () =>
      makeProc(true, {
        busy: false,
        relays: new Map<string, RelayEvent>([["c1", pendingRelay("c1")]]),
        steerPending: false,
        forwarded: 0,
        sent: new Set(),
        steers: new Map([["m1", { key: "r1", text: "first", at: 5, relayed: true }]]),
      });

    // Relayed hold and save: nothing written to the CLI, out of dsh's inbox, back through steer.
    {
      const { agent, removed, steered } = makeAgent([pending("m1", "r1", "first")]);
      const adapter = adapterWith(agent);
      const { proc, written } = relayed();
      adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
      assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
        ok: true,
        holdId: "m1",
        text: "first",
      });
      assert.equal(written.length, 0, "no cancel: the CLI never had it");
      assert.deepEqual(removed, ["m1"]);
      assert.deepEqual(adapter.steersFor("s1"), {
        waiting: [],
        held: [{ id: "m1", text: "first" }],
        inTool: true,
      });
      assert.deepEqual(await adapter.releaseHold("s1", "m1", { text: "second" }), { ok: true });
      assert.deepEqual(steered, [{ id: "m1", text: "second" }]);
      assert.equal(written.length, 0);
    }

    // Relayed, already claimed for the tool's result: sent.
    {
      const adapter = adapterWith(makeAgent([]).agent);
      const { proc, written } = relayed();
      adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
      assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
        ok: false,
        reason: "sent",
      });
      assert.equal(written.length, 0);
      assert.deepEqual(adapter.steersFor("s1").waiting, []);
    }

    // The rows and the flag: present only while true, so a plain process's JSON is what it was.
    {
      const adapter = adapterWith(makeAgent([]).agent);
      const { proc } = relayed();
      adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
      assert.deepEqual(adapter.steersFor("s1"), {
        waiting: [{ id: "m1", text: "first", at: 5, relayed: true }],
        held: [],
        inTool: true,
      });
      const plain = makeProc(true);
      adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(plain.proc));
      assert.deepEqual(adapter.steersFor("s1"), {
        waiting: [{ id: "m1", text: "first", at: 5 }],
        held: [],
      });
    }

    // Send now during a relay: refused before anything is taken back.
    {
      const { agent, removed } = makeAgent([pending("m1", "r1", "first")]);
      const adapter = adapterWith(agent);
      const { proc, written } = relayed();
      adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
      assert.deepEqual(await adapter.sendSteerNow("s1", ["m1"]), {
        ok: false,
        reason: "relayed",
      });
      assert.equal(written.length, 0);
      assert.deepEqual(removed, []);
      assert.equal(adapter.steersFor("s1").waiting.length, 1);
    }

    console.log("steer-card relay hold ok");
  }
}

// retarget: a model-only spec change switches the live process with set_model and keeps it; any
// other change, or a refused request, leaves the process untouched so acquire() respawns.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

  const spec: ClaudeProcessSpec = {
    ...emptySpec,
    cwd: "/w",
    model: "sonnet",
    mode: "default",
  };

  const written: Array<string> = [];
  let answer: "success" | "error" = "success";
  // What the fake CLI says its effort is. A real one answers `success` to a level it does not
  // know and stays where it was, so the fake only moves while it is told to honour the request.
  let cliEffort: string | null = null;
  let honour = true;

  const proc = fakeProc({
    alive: true,
    busy: false,
    spec,
    key: JSON.stringify(spec),
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);

      if (req.request.subtype === "apply_flag_settings" && answer === "success" && honour) {
        cliEffort = req.request.settings.effortLevel;
      }

      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: answer,
            request_id: req.request_id,
            ...(answer === "error"
              ? { error: "nope" }
              : {
                  response:
                    req.request.subtype === "get_settings"
                      ? { applied: { effort: cliEffort } }
                      : {},
                }),
          },
        });
      }, 0);

      return true;
    },
  });

  const opus = { ...spec, model: "opus" };
  assert.equal(await adapter.retarget(proc, opus), true, "model-only change is live");
  assert.equal(JSON.parse(written[0]!).request.subtype, "set_model");
  assert.equal(JSON.parse(written[0]!).request.model, "opus");
  assert.equal(proc.key, JSON.stringify(opus), "key follows the new spec");
  assert.equal(proc.spec.model, "opus");
  const moved = { ...opus, cwd: "/elsewhere" };
  assert.equal(await adapter.retarget(proc, moved), false, "cwd change is not live");
  assert.equal(written.length, 1, "no request sent for a non-model change");
  // An effort-only change is live too, and is believed only once the CLI reads it back.
  const subtypes = () => written.splice(0).map((l) => pathIn(JSON.parse(l), "request", "subtype"));
  written.length = 0;
  const high = { ...opus, effort: "high" };
  assert.equal(await adapter.retarget(proc, high), true, "effort-only change is live");
  assert.deepEqual(subtypes(), ["apply_flag_settings", "get_settings"], "no set_model for it");
  assert.equal(proc.spec.effort, "high");
  const both = { ...high, model: "sonnet", effort: "low" };
  assert.equal(await adapter.retarget(proc, both), true, "model and effort together");
  assert.deepEqual(subtypes(), ["set_model", "apply_flag_settings", "get_settings"]);
  assert.equal(proc.key, JSON.stringify(both));
  honour = false;
  assert.equal(
    await adapter.retarget(proc, { ...both, effort: "bogus" }),
    false,
    "a level the CLI acknowledged but did not take is not live",
  );
  assert.equal(proc.spec.effort, "low", "spec unchanged when the read-back disagrees");
  honour = true;
  written.length = 0;
  assert.equal(
    await adapter.retarget(proc, { ...both, effort: null }),
    false,
    "back to the model's default cannot be checked, so it respawns",
  );
  assert.equal(written.length, 0, "and asks the CLI nothing");
  written.length = 0;
  Object.assign(proc, { spec: opus, key: JSON.stringify(opus) });
  answer = "error";
  assert.equal(
    await adapter.retarget(proc, high),
    false,
    "a CLI without the request reports false and is respawned",
  );
  const haiku = { ...opus, model: "haiku" };
  assert.equal(await adapter.retarget(proc, haiku), false, "refused request reports false");
  assert.equal(proc.key, JSON.stringify(opus), "key unchanged after a refusal");
  console.log("retarget ok");
}

// Wake notices: user-sourced only when a restart notice must rearm an active goal; otherwise the
// plugin notice form, which dsh draws as a collapsed context row.
assert.deepEqual(noticeSource(RESTART_TEXT, true), { kind: "user" });

assert.equal(noticeSource(RECONNECT_TEXT, true).kind, "user");

assert.equal(noticeSource(RECONNECT_TEXT, false).kind, "plugin:dsh-oh-my-claude");

const reconnectSource = noticeSource(RECONNECT_TEXT, false);

assert.equal("form" in reconnectSource ? reconnectSource.form : undefined, "notice");

assert.equal(noticeSource(LIMIT_TEXT, true).kind, "user", "a limit continue rearms a goal too");

assert.equal(noticeSource(LIMIT_TEXT, false).kind, "plugin:dsh-oh-my-claude");

assert.equal(
  noticeSource("wake", true).kind,
  "plugin:dsh-oh-my-claude",
  "a plain wake never claims the user",
);

// dsh 0.2.3 migrates every log to format v4 or later on open, and v4 refuses the old
// `{ kind: "plugin", plugin }` wrapper: every notice carries the producer-owned kind, with no
// `plugin` field, whatever log version the caller could or could not read.
{
  const notice = noticeSource(WAKE_TEXT, false) as {
    kind: string;
    form?: string;
    summary?: string;
  };

  assert.equal(notice.kind, "plugin:dsh-oh-my-claude");
  assert.equal(notice.form, "notice");
  assert.equal(typeof notice.summary, "string");
  assert.equal("plugin" in notice, false, "no v3 plugin field");
}

console.log("notice-source ok");

// An idle result wakes a turn only when it is a real reply, never an error or a rate-limit retry.
assert.equal(
  isIdleReply(JSON.stringify({ type: "result", subtype: "success", result: "hi" })),
  true,
);

assert.equal(
  isIdleReply(JSON.stringify({ type: "result", is_error: true, subtype: "error" })),
  false,
);

assert.equal(
  isIdleReply(JSON.stringify({ type: "result", subtype: "error_during_execution" })),
  false,
);

assert.equal(isIdleReply(JSON.stringify({ type: "assistant" })), false);

assert.equal(isIdleReply("not json"), false);

console.log("idle-reply ok");

// A dsh shutdown under a keeper leaves Claude's turn running; every other abort interrupts it.
assert.equal(interruptOnAbort("disposed", "keeper"), false);

assert.equal(interruptOnAbort("disposed", "node"), true);

assert.equal(interruptOnAbort("cancelled", "keeper"), true);

assert.equal(interruptOnAbort(undefined, "keeper"), true);

assert.equal(killAfterGrace("keeper"), false, "keeper: the idle watchdog owns hung processes");

assert.equal(killAfterGrace("node"), true);

// A Stop with a steer already forwarded: the CLI runs that steer as a turn of its own after the
// interrupt, so there is nothing to park on. Left set, the flag made the CLI's interrupt echo
// look like a tool-result boundary, the step parked, and the interrupted turn's error result was
// the first thing the next prompt read (owner, 2026-09-18 15:15 EDT: "[ede_diagnostic]
// result_type=user" on a re-send five seconds after Stop, fine a few seconds later).
{
  const proc = { steerPending: true };
  noteInterrupt(proc);
  assert.equal(proc.steerPending, false, "an interrupt clears the park flag");
  noteInterrupt(proc);
  assert.equal(proc.steerPending, false, "clearing twice is the same");
}

// The waiting steers go with the interrupt, and a process object without the map is tolerated.
{
  const proc = {
    steerPending: true,
    steers: new Map([["m1", { uuid: "u", key: "r1", text: "t", at: 1 }]]),
  };

  noteInterrupt(proc);
  assert.equal(proc.steers.size, 0, "an interrupt forgets the waiting steers");
  forgetSteers({});
}

// The next call after the Stop is a prompt, not a steer continuation: the flag is clear and
// `parked` was never set, so `continuationFor` drops the steer the CLI already has and keeps the
// new text. This is the incident's message set (one forwarded steer, one new message).
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

  const held = {
    alive: true,
    busy: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(["r1"]),
    steerPending: true,
    parked: undefined,
  };

  noteInterrupt(held);
  adapter.processes.set(registryKey("claude-code", "s"), fakeProc(held));

  const cont = adapter.continuationFor(
    // continuationFor reads only the session id and the messages.
    turnOptions("s", {
      messages: wireMessages([
        {
          role: "user",
          source: { kind: "user", rpcId: "p0" },
          content: [{ type: "text", text: "go" }],
        },
        { role: "assistant", content: [{ type: "text", text: "on it" }] },
        {
          role: "user",
          source: { kind: "user", rpcId: "r1" },
          content: [{ type: "text", text: "talking about mobile" }],
        },
        {
          role: "user",
          source: { kind: "user", rpcId: "r2" },
          content: [{ type: "text", text: "for mobile that is" }],
        },
      ]),
    }),
  );

  assert.equal(
    cont.mode,
    "prompt",
    "after a Stop the next call is a prompt, not a steer continuation",
  );
  assert.deepEqual(
    cont.options.messages?.map((m) => steerKey(m)),
    ["p0", undefined, "r2"],
    "the steer the CLI already has is dropped from the prompt, the new text stays",
  );
  assert.equal(held.parked, undefined, "nothing parked");
}

console.log("interrupt-on-abort ok");

// contextUsage: decodes the CLI's get_context_usage answer; no live process is a plain error.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      const req = JSON.parse(line);
      assert.equal(req.request.subtype, "get_context_usage");
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {
              categories: [
                { name: "System prompt", tokens: 1499, color: "x" },
                {
                  name: "MCP tools (deferred)",
                  tokens: 19_540,
                  isDeferred: true,
                },
                { name: "Messages", tokens: 3830 },
                { name: "bogus" },
              ],
              totalTokens: 19_753,
              maxTokens: 200_000,
              percentage: 10,
              autocompactSource: "auto",
              gridRows: [[]],
            },
          },
        });
      }, 0);

      return true;
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, "cu"), proc);
  const got = await adapter.contextUsage("cu");
  assert.equal(got.ok, true);

  if (got.ok) {
    assert.deepEqual(got.categories, [
      { name: "System prompt", tokens: 1499, deferred: false },
      { name: "MCP tools (deferred)", tokens: 19_540, deferred: true },
      { name: "Messages", tokens: 3830, deferred: false },
    ]);
    assert.equal(got.totalTokens, 19_753);
    assert.equal(got.maxTokens, 200_000);
    assert.equal(got.percentage, 10);
    assert.equal(got.autocompact, "auto");
  }

  const none = await adapter.contextUsage("nope");
  assert.equal(none.ok, false);
  console.log("context-usage ok");
}

// session title: a live process answers generate_session_title and stream() yields the title as
// one text block; no live process or a declined request returns undefined so one-shot runs.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];
  let decline = false;

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: decline
            ? {
                subtype: "error",
                request_id: req.request_id,
                error: "unsupported",
              }
            : {
                subtype: "success",
                request_id: req.request_id,
                response: { title: "  Fix login redirect  " },
              },
        });
      }, 0);

      return true;
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, "tt"), proc);
  const chunks: Array<StreamChunk> = [];

  for await (const c of adapter.stream({
    purpose: "session-title",
    provider: "claude-code",
    model: "haiku",
    sessionId: asSessionId("tt"),
    messages: [userTurn("<conversation>login broke</conversation>")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  const req = JSON.parse(written[0]!).request;
  assert.equal(req.subtype, "generate_session_title");
  assert.equal(req.persist, true);
  assert.match(req.description, /login broke/);

  const text = chunks.flatMap((c) => (c.type === "text-delta" ? [c.text] : [])).join("");

  assert.equal(
    chunkOf(
      chunks.find((c) => c.type === "block-start"),
      "block-start",
    ).blockType,
    "text",
  );
  assert.equal(text, "Fix login redirect");
  assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "stop" } });
  assert.equal(await adapter.titleFromCli("nope", "x"), undefined, "no process: undefined");
  assert.equal(await adapter.titleFromCli("tt", ""), undefined, "empty input: undefined");
  decline = true;
  assert.equal(await adapter.titleFromCli("tt", "x"), undefined, "declined: undefined");
  assert.equal(JSON.parse(written.at(-1)!).request.subtype, "generate_session_title");
  console.log("session-title ok");
}

// workspaceDiff: decodes the CLI's get_workspace_diff answer (shape probed on 2.1.261).
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      const req = JSON.parse(line);
      assert.equal(req.request.subtype, "get_workspace_diff");
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {
              diff: {
                stats: { filesCount: 2, linesAdded: 1, linesRemoved: 0 },
                perFileStats: [
                  {
                    path: "a.txt",
                    added: 1,
                    removed: 0,
                    isBinary: false,
                    isUntracked: false,
                  },
                  {
                    path: "b.txt",
                    added: 0,
                    removed: 0,
                    isBinary: false,
                    isUntracked: true,
                  },
                  { nope: true },
                ],
                hunks: [
                  {
                    path: "a.txt",
                    hunks: [
                      {
                        oldStart: 1,
                        oldLines: 1,
                        newStart: 1,
                        newLines: 2,
                        lines: [" x", "+y"],
                      },
                    ],
                  },
                ],
                skippedLarge: [],
                source: { kind: "working-tree" },
              },
            },
          },
        });
      }, 0);

      return true;
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, "wd"), proc);
  const got = await adapter.workspaceDiff("wd");
  assert.equal(got.ok, true);

  if (got.ok) {
    assert.equal(got.filesCount, 2);
    assert.equal(got.linesAdded, 1);
    assert.deepEqual(got.files, [
      {
        path: "a.txt",
        added: 1,
        removed: 0,
        binary: false,
        untracked: false,
        hunks: [{ oldStart: 1, newStart: 1, lines: [" x", "+y"] }],
      },
      {
        path: "b.txt",
        added: 0,
        removed: 0,
        binary: false,
        untracked: true,
        hunks: [],
      },
    ]);
  }

  assert.equal((await adapter.workspaceDiff("nope")).ok, false);
  console.log("workspace-diff ok");
}

// drainAdopted: an adopted process with a reply waiting keeps asking for a wake until one opens a
// turn; a busy process (a prompt arrived) ends the loop; an empty queue never wakes.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const calls: Array<string> = [];
  let answers = [false, false, true];
  adapter.wake = async (id) => {
    calls.push(id);

    return answers.shift() ?? true;
  };

  const proc = fakeProc({ alive: true, busy: false, queue: new LineQueue() });
  proc.hasTurnOutput = ClaudeProcess.prototype.hasTurnOutput;
  proc.queue.push(JSON.stringify({ type: "result", subtype: "success", is_error: false }));
  await adapter.drainAdopted(proc, "d", 1, 10);
  assert.equal(calls.length, 3, "retries until a wake opens a turn");
  calls.length = 0;
  answers = [false, false];
  proc.queue = new LineQueue();
  await adapter.drainAdopted(proc, "d", 1, 5);
  assert.equal(calls.length, 0, "nothing queued: no wake");

  // A CLI notice no turn asked for, plus stderr noise: neither is a reply to show.
  // One push per line: LineQueue.push takes a single line, unlike Array.push.
  for (const line of [
    JSON.stringify({ type: "system", subtype: "status", status: null }),
    "not json",
  ]) {
    proc.queue.push(line);
  }

  await adapter.drainAdopted(proc, "d", 1, 5);
  assert.equal(calls.length, 0, "only system frames and noise: no wake");
  // A background task that finished while dsh was away: its completion is work to show.
  proc.queue.push(
    JSON.stringify({ type: "system", subtype: "task_notification", status: "completed" }),
  );
  answers = [true];
  await adapter.drainAdopted(proc, "d", 1, 5);
  assert.equal(calls.length, 1, "a finished background task: wake");
  calls.length = 0;
  proc.queue = new LineQueue();
  proc.queue.push({ type: "dsh_relay" });
  answers = [true];
  await adapter.drainAdopted(proc, "d", 1, 5);
  assert.equal(calls.length, 1, "an injected relay waits on a turn: wake");
  calls.length = 0;
  proc.busy = true;
  await adapter.drainAdopted(proc, "d", 1, 5);
  assert.equal(calls.length, 0, "busy: a turn is already draining");
  // A turn that started and ended between two looks took the queue: the messages that wait behind
  // this answer must not wait for the rest of the looks.
  proc.busy = false;
  proc.queue = new LineQueue();
  const looks = adapter.drainAdopted(proc, "d", 20, 5);
  proc.turnsRead++;
  assert.equal(await looks, true, "a turn between two looks ends the drain");
  // After a restart the idle wake can be done before the first look.
  adapter.reattachWake(proc, "early", new Set(["early"]));
  assert.equal(await adapter.reattaching.get("early"), true, "a turn before the first look counts");
  assert.equal(calls.length, 0, "and neither wakes the session again");
  console.log("drain-adopted ok");
}

// reattachWake: after a restart only a session whose turn was running when dsh went down is woken
// with the reconnect notice. One whose last turn ended by a Stop or abort, or that was idle, is not
// told to continue: a finished background job Claude has yet to answer starts nothing. A reply it
// finished on its own while dsh was away is still shown, with the background-task notice.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const sent: Array<[string, string | undefined]> = [];
  adapter.wake = async (id, _proc, text) => {
    sent.push([id, text]);

    return true;
  };

  // The real two-second look, at 1 ms.
  const drain = adapter.drainAdopted.bind(adapter);
  adapter.drainAdopted = (proc, id, _everyMs, _tries, text, ready, turnsBefore) =>
    drain(proc, id, 1, 2000, text, ready, turnsBefore);

  const procs: Array<any> = [];

  const queued = (...lines: Array<object>) => {
    const proc = fakeProc({ alive: true, busy: false, queue: new LineQueue() });
    proc.hasTurnOutput = ClaudeProcess.prototype.hasTurnOutput;
    proc.hasIdleReply = ClaudeProcess.prototype.hasIdleReply;

    for (const line of lines) {
      proc.queue.push(JSON.stringify(line));
    }

    procs.push(proc);

    return proc;
  };

  const notice = { type: "system", subtype: "task_notification", status: "completed" };
  const reply = { type: "result", subtype: "success", is_error: false, result: "bg-done" };
  adapter.reattachWake(queued(notice), "stopped", new Set(["running"]));
  adapter.reattachWake(queued(notice), "running", new Set(["running"]));
  adapter.reattachWake(queued(notice, reply), "answered", new Set(["running"]));
  // "stopped" was handed over first, so it has been looked at by the time both others are woken.
  await until(() => sent.length >= 2);

  for (const proc of procs) {
    proc.alive = false;
  } // ends the drains still polling

  assert.deepEqual(
    sent.filter(([id]) => id === "stopped"),
    [],
    "a session whose turn had ended is not woken",
  );
  assert.ok(
    sent.some(([id, text]) => id === "running" && text === RECONNECT_TEXT),
    "a turn that was running at shutdown still gets the reconnect notice",
  );
  assert.deepEqual(
    sent.filter(([id]) => id === "answered"),
    [["answered", WAKE_TEXT]],
    "a reply Claude finished on its own is shown, without the reconnect notice",
  );
  console.log("reattach wake ok");
}

// resumeAfterRestart off: another plugin continues what a restart cut off. A
// reattached process is left alone, including the reply Claude finished while dsh was down (a cut
// turn whose tool call died with the old dsh): it opens no turn of its own, which would show the
// reply and leave the session looking like it moved on. The turn the resumer opens releases it.
// The boot nudge clears the busy file and sends nothing.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({ resumeAfterRestart: false }));

  const sent: Array<string> = [];
  adapter.wake = async (id) => {
    sent.push(id);

    return true;
  };

  const fake = fakeProc({ alive: true, busy: false });
  fake.heldForResume = true; // what adopting it does
  fake.onIdleResult = () => adapter.wake("cut", fake);

  adapter.reattachWake(fake, "cut", new Set(["cut"]));
  ClaudeProcess.prototype.noteIdleResult.call(fake, '{"type":"result","subtype":"success"}');
  const busy = joinPath(tmpdir(), `omc-resume-off-${process.pid}.json`);
  await writeFile(busy, JSON.stringify(["cut"]));
  assert.deepEqual(await adapter.resumeInterrupted(busy), []);
  assert.deepEqual(JSON.parse(await readFile(busy, "utf8")), [], "the busy file is cleared");
  await sleep(2500);
  assert.deepEqual(sent, [], "nothing is woken or nudged");
  fake.heldForResume = false; // what opening a turn does
  ClaudeProcess.prototype.noteIdleResult.call(fake, '{"type":"result","subtype":"success"}');
  await sleep(10);
  assert.deepEqual(sent, ["cut"], "after a turn, an idle result wakes as before");
  await rm(busy, { force: true });
  console.log("resume-after-restart off ok");
}

// resumeAfterRestart off: the reattached Claude already has the cut turn's prompt. dsh sends it
// again beside the resumer's notice, and only the notice goes to Claude. A session whose turn had
// ended keeps everything, and a second restart before the notice's turn still finds the cut mark.
{
  const sid = "cut-off";

  const events = [
    sessionEvent("turn/start", { turn: 1 }),
    sessionEvent("user/message", { id: "prompt-1", source: { kind: "user" } }),
    sessionEvent("turn/start", { turn: 2 }),
  ];

  const adapter = new ClaudeCodeAdapter(
    bareCtx({
      sessions: { get: (id) => fakeSession({ id, snapshotEvents: () => events }) },
    }),
    Config({ resumeAfterRestart: false }),
  );

  adapter.stateDir = await mkdtemp(joinPath(tmpdir(), "omc-resume-off-"));

  const prompt: LooseMessage = {
    id: "prompt-1",
    role: "user",
    source: { kind: "user" },
    content: [{ type: "text", text: "do it" }],
  };

  const notice: LooseMessage = {
    id: "notice-1",
    role: "user",
    content: [{ type: "text", text: "continue" }],
  };

  const sent = (interrupted: ReadonlySet<string>) => {
    const proc = fakeProc({ alive: true, busy: false, queue: new LineQueue(), relays: new Map() });
    proc.sent = new Set();
    proc.cutPromptHanded = true;
    adapter.processes.set(registryKey(adapter.providerId, sid), proc);
    adapter.reattachWake(proc, sid, interrupted);

    return () =>
      adapter
        .continuationFor(turnOptions(sid, { messages: wireMessages([prompt, notice]) }))
        .options.messages?.map((m) => m.id);
  };

  assert.deepEqual(sent(new Set())(), ["prompt-1", "notice-1"]);

  const busy = joinPath(adapter.stateDir, "busy.json");
  await writeFile(busy, JSON.stringify([sid]));
  const next = sent(new Set([sid]));
  await adapter.resumeInterrupted(busy);
  assert.deepEqual(JSON.parse(await readFile(busy, "utf8")), [sid], "the mark waits for the turn");
  assert.deepEqual(next(), ["notice-1"], "the prompt Claude has is not sent again");
  await rm(adapter.stateDir, { recursive: true, force: true });
  console.log("resume-after-restart off cut turn ok");
}

// reconnectBridge: with the bridge mounted, a reattached process is told mcp_reconnect for the
// `dsh` server; without a bridge nothing is sent.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {},
          },
        });
      }, 0);

      return true;
    },
  });

  assert.equal(await adapter.reconnectBridge(proc, "s"), false, "no bridge: nothing sent");
  assert.equal(written.length, 0);
  adapter.mcp = fakeBridge();
  assert.equal(await adapter.reconnectBridge(proc, "s"), true);
  const req = JSON.parse(written[0]!).request;
  assert.deepEqual(req, { subtype: "mcp_reconnect", serverName: "dsh" });
  // The bridge is not listening yet for the first two tries: keep asking, succeed on the third.
  let failures = 2;
  proc.write = (line: string) => {
    written.push(line);
    const r = JSON.parse(line);
    const fail = failures-- > 0;
    setTimeout(() => {
      proc.controlListener!({
        type: "control_response",
        request_id: r.request_id,
        response: fail
          ? {
              subtype: "error",
              request_id: r.request_id,
              error: "MCP endpoint not found",
            }
          : { subtype: "success", request_id: r.request_id, response: {} },
      });
    }, 0);

    return true;
  };

  written.length = 0;
  assert.equal(await adapter.reconnectBridge(proc, "s", 1, 5), true, "third try succeeds");
  assert.equal(written.length, 3);
  failures = 99;
  written.length = 0;
  assert.equal(await adapter.reconnectBridge(proc, "s", 1, 2), false, "gives up after attempts");
  assert.equal(written.length, 2);
  // Giving up marks the bridge stale; the next turn boundary asks once more, and once only.
  assert.equal(proc.bridgeStale, true, "a failed reconnect is remembered on the process");
  failures = 0;
  written.length = 0;
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 1, "one reconnect at the turn boundary");
  assert.equal(proc.bridgeStale, false, "and the mark is cleared");
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 1, "a bridge that is not stale is left alone");
  console.log("mcp-reconnect ok");
}

// reconnectBridge at boot: keepers are adopted before the bridge is mounted. The reconnect waits
// for the mount instead of giving up silently; a bridge that is still not up marks the process
// stale, so the resumed turn reconnects before it runs.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const r = JSON.parse(line);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: r.request_id,
          response: { subtype: "success", request_id: r.request_id, response: {} },
        });
      }, 0);

      return true;
    },
  });

  let mount!: () => void;
  adapter.mcpMounting = new Promise<void>((resolve) => {
    mount = () => {
      adapter.mcp = fakeBridge();
      resolve();
    };
  });
  const pending = adapter.reconnectBridge(proc, "s", 5, 20);
  await sleep(10);
  assert.equal(written.length, 0, "nothing sent before the bridge exists");
  mount();
  assert.equal(await pending, true, "reconnects once the bridge is mounted");
  assert.deepEqual(JSON.parse(written[0]!).request, {
    subtype: "mcp_reconnect",
    serverName: "dsh",
  });

  // The mount outlasts the retry window: the process is marked stale, and the turn boundary
  // reconnects it once the bridge is there.
  adapter.mcp = undefined;
  adapter.mcpMounting = new Promise(() => {});
  written.length = 0;
  proc.bridgeStale = false;
  assert.equal(await adapter.reconnectBridge(proc, "s", 1, 2), false);
  assert.equal(written.length, 0);
  assert.equal(proc.bridgeStale, true, "an unmounted bridge is left for the next turn");
  adapter.mcp = fakeBridge();
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 1, "the turn boundary reconnects");
  assert.equal(proc.bridgeStale, false);
  console.log("mcp-reconnect waits for the bridge ok");
}

// A turn that starts while the post-adoption reconnect is still retrying (dsh had no live agent for
// the session until this turn) reconnects before its prompt, and the background retries then stop.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  adapter.mcp = fakeBridge();
  let agentLive = false;
  let answered = false;
  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    bridgeStale: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const r = JSON.parse(line);
      const ok = agentLive;
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: r.request_id,
          response: ok
            ? { subtype: "success", request_id: r.request_id, response: {} }
            : { subtype: "error", request_id: r.request_id, error: "no live agent" },
        });
        answered = true;
      }, 0);

      return true;
    },
  });

  // Far apart, so a busy computer fits no background try in while the turn reconnects.
  const background = adapter.reconnectBridge(proc, "s", 1000, 100);
  await until(() => answered);
  assert.equal(written.length, 1, "the first background try failed");
  assert.equal(proc.bridgeStale, true, "a reconnect still retrying is owed");
  agentLive = true;
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 2, "the turn boundary reconnects at once");
  assert.equal(proc.bridgeStale, false);
  assert.equal(await background, true, "the background retries end with the turn's reconnect");
  assert.equal(written.length, 2, "no further tries after it landed");
  console.log("mcp-reconnect owed while retrying ok");
}

// After a restart the bridge holds the calls of a process dsh has no agent for, so a call of the
// cut turn is often still open when the agent comes back. A reconnect would close the connection
// and fail it, so while the bridge has a call of the session open the reconnect stays owed to the
// next prompt, which makes it (refreshing the tool list) once nothing is open.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  let open = 1;
  adapter.mcp = fakeBridge({ openCalls: () => open });
  const reconnects: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    bridgeStale: false,
    controlListener: undefined,
    write(line: string) {
      reconnects.push(line);
      const r = JSON.parse(line);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: r.request_id,
          response: { subtype: "success", request_id: r.request_id, response: {} },
        });
      }, 0);

      return true;
    },
  });

  assert.equal(await adapter.reconnectBridge(proc, "s", 1, 3), true);
  assert.equal(reconnects.length, 0, "an open call gets no mcp_reconnect under it");
  assert.equal(proc.bridgeStale, true, "the reconnect stays owed to the next prompt");
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(reconnects.length, 0, "still nothing while the call is open");
  open = 0;
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(reconnects.length, 1, "once nothing is open the owed reconnect is made");
  assert.equal(proc.bridgeStale, false);
  console.log("mcp-reconnect waits out open calls ok");
}

// A reconnect sent while dsh has no live agent for the session gets the bridge's 404, and Claude
// Code then marks a `dsh` server that was still connected as failed, for good. So nothing is sent
// until the agent exists; a process replaced meanwhile is let go without a reconnect.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  let agentLive = false;
  adapter.mcp = fakeBridge({ toolsFor: () => (agentLive ? [] : undefined) });
  const written: Array<string> = [];
  // A process replaced under the reconnect reads as dead; `alive` is a getter on the real one.
  let procAlive = true;

  const proc = fakeProc({
    get alive() {
      return procAlive;
    },
    busy: false,
    bridgeStale: false,
    controlListener: undefined,
    write(line: string) {
      written.push(line);
      const r = JSON.parse(line);
      const ok = agentLive;
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: r.request_id,
          response: ok
            ? { subtype: "success", request_id: r.request_id, response: {} }
            : { subtype: "error", request_id: r.request_id, error: "MCP endpoint not found" },
        });
      }, 0);

      return true;
    },
  });

  const background = adapter.reconnectBridge(proc, "s", 5, 40);
  await sleep(30);
  assert.equal(written.length, 0, "no reconnect while dsh has no agent for the session");
  assert.equal(proc.bridgeStale, true);
  agentLive = true;
  assert.equal(await background, true, "reconnects once the agent is live");
  assert.equal(written.length, 1);

  agentLive = false;
  written.length = 0;
  proc.bridgeStale = false;
  const replaced = adapter.reconnectBridge(proc, "s", 5, 40);
  await sleep(12);
  procAlive = false;
  assert.equal(await replaced, false);
  assert.equal(written.length, 0, "a replaced process is never asked");

  // The turn boundary asks once with no wait: no agent yet leaves it owed, an agent settles it.
  procAlive = true;
  proc.bridgeStale = true;
  agentLive = false;
  written.length = 0;
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 0, "turn boundary: nothing sent before the agent exists");
  assert.equal(proc.bridgeStale, true, "and the reconnect stays owed");
  agentLive = true;
  await adapter.reconnectIfStale(proc, "s");
  assert.equal(written.length, 1, "turn boundary with the agent: one reconnect");
  assert.equal(proc.bridgeStale, false);
  console.log("mcp-reconnect waits for a live agent ok");
}

// mcpStatus and mcpReconnect: decode the server list; reconnect names the server.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    mcpAsking: new Set<string>(),
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response:
              req.request.subtype === "mcp_status"
                ? {
                    mcpServers: [
                      {
                        name: "dsh",
                        status: "connected",
                        serverInfo: { name: "dsh", version: "0.9.0" },
                        config: { type: "http" },
                      },
                      {
                        name: "plugin:x",
                        status: "failed",
                        error: "Connection timeout",
                      },
                      {
                        name: "plugin:y",
                        status: "needs-auth",
                        message: "Please log in to your account",
                      },
                      { nope: 1 },
                    ],
                  }
                : {},
          },
        });
      }, 0);

      return true;
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, "ms"), proc);
  const st = await adapter.mcpStatus("ms");
  assert.deepEqual(st, {
    ok: true,
    servers: [
      { name: "dsh", status: "connected", version: "0.9.0", asking: false },
      {
        name: "plugin:x",
        status: "failed",
        error: "Connection timeout",
        asking: false,
      },
      {
        name: "plugin:y",
        status: "needs-auth",
        error: "Please log in to your account",
        asking: false,
      },
    ],
  });

  // The Always ask pin survives the tab that set it: the record is on the process, so the next read
  // of the status reports it whoever is asking. Clearing the pin takes it back off.
  assert.deepEqual(await adapter.setMcpAsk("ms", "dsh", true), { ok: true });
  assert.deepEqual(JSON.parse(written.at(-1)!).request, {
    subtype: "set_mcp_permission_mode_override",
    serverName: "dsh",
    mode: "default",
  });
  let after = await adapter.mcpStatus("ms");
  assert.deepEqual(
    after.ok ? after.servers.map((s) => [s.name, s.asking]) : [],
    [
      ["dsh", true],
      ["plugin:x", false],
      ["plugin:y", false],
    ],
    "only the pinned server reads as asking",
  );
  assert.deepEqual(await adapter.setMcpAsk("ms", "dsh", false), { ok: true });
  after = await adapter.mcpStatus("ms");
  assert.equal(after.ok ? after.servers[0]?.asking : undefined, false, "clearing the pin shows");

  assert.deepEqual(await adapter.mcpReconnect("ms", "dsh"), { ok: true });
  assert.deepEqual(JSON.parse(written.at(-1)!).request, {
    subtype: "mcp_reconnect",
    serverName: "dsh",
  });
  assert.equal((await adapter.mcpStatus("nope")).ok, false);
  console.log("mcp-status ok");
}

// mcpAuthenticate: a reply carrying a page reports that page; a success with nothing to do (a still
// good token) is an ok with no page; anything else is a refusal; a dead session is a refusal. The
// block above answers one fixed response per request subtype, so it cannot vary the authenticate
// reply — this block fakes its own process and dispatches that reply by server name.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const written: Array<string> = [];

  const responses: Record<string, any> = {
    dsh: {
      authUrl: "https://x/y",
      requiresUserAction: true,
      callbackExpected: true,
      state: "s",
      callbackPort: 52_389,
    },
    in: { requiresUserAction: false, callbackExpected: false },
    empty: {},
  };

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    mcpAsking: new Set<string>(),
    write(line: string) {
      written.push(line);
      const req = JSON.parse(line);
      // The reply is chosen per server, so a typo in the request's subtype leaves the decoded page
      // intact and fails only the assertion that reads the request that went out.
      const response = responses[req.request.serverName] ?? {};
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response,
          },
        });
      }, 0);

      return true;
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, "ms"), proc);

  // A reply carrying a page reports that page.
  assert.deepEqual(await adapter.mcpAuthenticate("ms", "dsh"), {
    ok: true,
    authUrl: "https://x/y",
  });
  // The request that went out, read the same way the mcp_reconnect assertion reads it: a subtype typo
  // ships green without this.
  assert.deepEqual(JSON.parse(written.at(-1)!).request, {
    subtype: "mcp_authenticate",
    serverName: "dsh",
  });
  // A success with nothing to do is an ok with no page and no error.
  assert.deepEqual(await adapter.mcpAuthenticate("ms", "in"), { ok: true });
  // A success carrying neither a page nor a "nothing to do" flag is a refusal.
  assert.deepEqual(await adapter.mcpAuthenticate("ms", "empty"), {
    ok: false,
    error: "Claude Code gave no sign-in page for this server",
  });
  // A session with no live process is a refusal.
  assert.deepEqual(await adapter.mcpAuthenticate("nope", "dsh"), {
    ok: false,
    error: "no live Claude process for this session",
  });

  // The decoders need no process.
  assert.equal(mcpAuthUrl({ authUrl: "https://x/y" }), "https://x/y", "keeps a non-empty page");
  assert.equal(mcpAuthUrl({ authUrl: "" }), undefined, "drops an empty page");
  assert.equal(mcpAuthUrl({}), undefined, "absent page is undefined");
  assert.equal(mcpAuthUrl(undefined), undefined, "absent reply is undefined");

  for (const authUrl of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd"]) {
    assert.equal(mcpAuthUrl({ authUrl }), null, `refuses ${authUrl}`);
  }

  assert.equal(
    mcpAuthNeedsNothing({ requiresUserAction: false }),
    true,
    "success with nothing to do",
  );
  assert.equal(mcpAuthNeedsNothing({ requiresUserAction: true }), false, "a page is still needed");
  assert.equal(mcpAuthNeedsNothing({}), false, "no flag is not 'nothing to do'");
}

// CLI model picker: list_models entries lead the catalog, a known model whose exact id a CLI row
// now carries drops out, the rest follow so ids stored in dsh sessions still resolve. A `[1m]`
// variant or the `default` alias keeps its own id, so the plain model it resolves to stays too.
{
  const cli = [
    {
      value: "default",
      resolvedModel: "claude-opus-5[1m]",
      displayName: "Default",
      efforts: ["low", "high"],
    },
    {
      value: "sonnet",
      resolvedModel: "claude-sonnet-5",
      displayName: "Sonnet",
      description: "Sonnet 5 · Efficient for routine tasks",
      efforts: [],
    },
    {
      value: "haiku",
      resolvedModel: "claude-haiku-4-5-20251001",
      displayName: "Haiku",
      efforts: [],
    },
    {
      value: "opus[1m]",
      resolvedModel: "claude-opus-5[1m]",
      displayName: "Opus (1M context)",
      efforts: [],
    },
    {
      value: "custom",
      resolvedModel: "claude-next-9",
      displayName: "Next",
      efforts: [],
    },
  ];

  const merged = mergeCatalog(cli, KNOWN_MODELS);
  assert.deepEqual(
    merged.slice(0, 5).map((m) => [m.id, m.name, m.contextWindow, m.efforts]),
    [
      ["default", "Default (Opus 5 1M)", 1_000_000, ["low", "high"]],
      ["claude-sonnet-5", "Claude Sonnet 5", 1_000_000, []],
      ["claude-haiku-4-5", "Claude Haiku 4.5", 200_000, []],
      ["opus[1m]", "Claude Opus 5 (1M context)", 1_000_000, []],
      ["custom", "Claude Next 9", 200_000, []],
    ],
    "an alias landing on a known model takes that model's id and name, so the lineup is one set " +
      "and one spelling whether or not the CLI has answered yet; Default names the model it " +
      "resolves to, and a model nothing names is named from its id",
  );
  assert.equal(
    mergeCatalog(
      [
        {
          value: "default",
          resolvedModel: "claude-opus-5-6",
          displayName: "Default (recommended)",
          efforts: [],
        },
      ],
      KNOWN_MODELS,
    )[0]?.name,
    "Default (Opus 5.6)",
    "Default (recommended) shows the resolved model instead of the generic recommended tag",
  );
  assert.equal(
    merged[1]?.description,
    "Sonnet 5 · Efficient for routine tasks",
    "the CLI's blurb rides along for dsh's picker to draw under the name",
  );
  assert.ok(!("description" in merged[2]!), "no blurb, no key: dsh validates the shape");
  const rest = new Set(merged.slice(5).map((m) => m.id));
  assert.ok(
    rest.has("claude-opus-5"),
    "default resolves to the 1M variant and keeps the id `default`, so the plain id stays for " +
      "sessions bound to it",
  );
  assert.ok(!rest.has("claude-sonnet-5"), "covered by sonnet");
  assert.ok(!rest.has("claude-haiku-4-5"), "covered by haiku (dated id)");
  assert.ok(!rest.has("claude-fable-5-1"), "a known model the CLI does not offer leaves");
  assert.deepEqual(mergeCatalog([], KNOWN_MODELS), KNOWN_MODELS, "no CLI list: unchanged");
  // A row someone adds is named after its own model, not after one whose id only starts the same.
  assert.equal(
    mergeCatalog([], KNOWN_MODELS, withCustomModels(undefined, [{ model: "claude-fable-5" }])).find(
      (m) => m.id === "claude-fable-5",
    )?.name,
    "Claude Fable 5",
  );
  assert.deepEqual(
    mergeCatalog(cli, KNOWN_MODELS, undefined),
    merged,
    "no settings: the merge alone",
  );

  // settings.json's availableModels is an allowlist over everything, but never over Default. The
  // CLI lineup here also offers three older ids, so the version-prefix cases have rows to keep.
  const older = ["claude-opus-4-5", "claude-opus-4-6", "claude-sonnet-4-5"].map((id) => ({
    value: id,
    resolvedModel: id,
    displayName: id,
    efforts: [],
  }));

  const ids = (picker: Parameters<typeof mergeCatalog>[2]) =>
    mergeCatalog([...cli, ...older], KNOWN_MODELS, picker).map((m) => m.id);

  const noRows = { options: [], replaceBuiltInOptions: false };
  assert.deepEqual(
    ids({ ...noRows, availableModels: ["haiku"] }),
    ["default", "claude-haiku-4-5"],
    "family alias keeps its versions and Default, drops the rest",
  );

  // The point of the stable id: a model allowlisted from one lineup is still offered by the other.
  for (const id of ["claude-haiku-4-5", "claude-sonnet-5"]) {
    assert.ok(
      mergeCatalog([], KNOWN_MODELS).some((m) => m.id === id) && merged.some((m) => m.id === id),
      `${id} is offered with and without the CLI list`,
    );
  }

  const oneVersion = ids({ ...noRows, availableModels: ["opus-4-5"] });
  assert.ok(oneVersion.includes("claude-opus-4-5"), "version prefix keeps that version");
  assert.ok(!oneVersion.includes("claude-opus-4-6"), "version prefix is not a family alias");
  assert.deepEqual(
    ids({ ...noRows, availableModels: ["claude-sonnet-4-5"] }),
    ["default", "claude-sonnet-4-5"],
    "a full id matches itself",
  );
  assert.deepEqual(
    ids({ ...noRows, availableModels: [] }),
    ["default"],
    "empty list: Default only",
  );

  // An API row newer than everything the CLI offers is one the installed CLI predates: its
  // description says so. An older leftover (a dated id the CLI dropped) says nothing, and
  // without a CLI list nothing is marked.
  {
    const base = [
      modelFromApi({
        id: "claude-haiku-4-5-20251001",
        created_at: "2025-10-01T00:00:00Z",
      }),
      modelFromApi({ id: "claude-next-9", created_at: "2027-01-01T00:00:00Z" }),
      modelFromApi({ id: "claude-old-1", created_at: "2024-01-01T00:00:00Z" }),
    ];

    const haikuOnly = cli.filter((c) => c.value === "haiku");
    const marked = mergeCatalog(haikuOnly, base);
    assert.match(marked.find((m) => m.id === "claude-next-9")?.description ?? "", /update/i);
    assert.equal(marked.find((m) => m.id === "claude-old-1")?.description, undefined);
    assert.equal(marked.find((m) => m.id === "claude-haiku-4-5")?.description, undefined);
    assert.equal(
      mergeCatalog([], base).find((m) => m.id === "claude-next-9")?.description,
      undefined,
    );
    assert.equal(base[1]?.createdAt, Date.parse("2027-01-01T00:00:00Z"), "created_at kept");
  }

  // modelPicker rows follow the built-in lineup, or replace it apart from Default.
  const rows = { options: [{ model: "opus-4-5", label: "Cheap Opus" }] };

  const appended = mergeCatalog(cli, KNOWN_MODELS, {
    ...rows,
    replaceBuiltInOptions: false,
  });

  assert.deepEqual(
    appended.at(-1),
    {
      provider: "claude-code",
      id: "opus-4-5",
      name: "Cheap Opus",
      contextWindow: 200_000,
      efforts: ["low", "medium", "high"],
    },
    "the row lands last, under its own label",
  );
  assert.ok(appended.length > 1, "the built-in lineup is still there");

  // maxEffortLevel does not touch the catalog listing: efforts reach the picker only through
  // resolveModelInfo, so mergeCatalog ignores the cap (the listing drops efforts via modelInfo).
  const capped = mergeCatalog(cli, KNOWN_MODELS, {
    ...rows,
    replaceBuiltInOptions: false,
    maxEffortLevel: "low",
  });

  assert.deepEqual(
    capped.at(-1),
    {
      provider: "claude-code",
      id: "opus-4-5",
      name: "Cheap Opus",
      contextWindow: 200_000,
      efforts: ["low", "medium", "high"],
    },
    "a cap in the picker leaves the listing's efforts untouched",
  );
  assert.deepEqual(
    mergeCatalog(cli, KNOWN_MODELS, {
      ...rows,
      replaceBuiltInOptions: true,
    }).map((m) => m.id),
    ["default", "opus-4-5"],
    "replaceBuiltInOptions: Default and the rows, nothing else",
  );
  assert.deepEqual(
    ids({
      options: [{ model: "opus-4-5" }, { model: "sonnet-4-5" }],
      replaceBuiltInOptions: true,
      availableModels: ["opus"],
    }),
    ["default", "opus-4-5"],
    "the allowlist prunes a picker row too",
  );

  // A config dir of its own: the picker's settings.json shapes the efforts (a `maxEffortLevel` on
  // the box would trim ["max"] away) and this block is about the seed, not the box's settings.
  const cliHome = tempDir("dsh-cli-models-home-");
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({ configDir: cliHome }));
  let asked = 0;

  const proc = fakeProc({
    alive: true,
    busy: false,
    controlListener: undefined,
    write(line: string) {
      const req = JSON.parse(line);
      assert.equal(req.request.subtype, "list_models");
      asked++;
      setTimeout(() => {
        proc.controlListener!({
          type: "control_response",
          request_id: req.request_id,
          response: {
            subtype: "success",
            request_id: req.request_id,
            response: {
              models: [
                {
                  value: "opus[1m]",
                  resolvedModel: "claude-opus-5[1m]",
                  displayName: "Opus (1M)",
                  supportedEffortLevels: ["max"],
                },
              ],
            },
          },
        });
      }, 0);

      return true;
    },
  });

  assert.equal(await adapter.refreshCliModels(proc), true);
  assert.equal(await adapter.refreshCliModels(proc), false, "once per TTL");
  assert.equal(asked, 1);
  const first = (await adapter.listModels("claude-code"))[0];
  assert.equal(first?.id, "opus[1m]");
  const prepared = await adapter.prepareCall("claude-code", "opus[1m]");
  assert.equal(prepared.model.context?.contextWindow, 1_000_000);

  // The answer is kept per box: a fresh adapter lists the same row before any process answers.
  // The write is fire-and-forget: poll for it rather than a fixed 20 ms, which a busy box can
  // outrun, and a late write sent `fresh` to probe a CLI instead of reading the seed.
  for (
    let i = 0;
    i < 100 &&
    !(
      await readFile(joinPath(adapter.stateDir, "cli-models.json"), "utf8").catch(() => "")
    ).includes("opus[1m]");
    i++
  ) {
    await sleep(20);
  }

  const fresh = new ClaudeCodeAdapter(bareCtx(), Config({ configDir: cliHome }));
  assert.equal(
    (await fresh.listModels("claude-code"))[0]?.id,
    "opus[1m]",
    "the CLI lineup seeds the next boot from disk",
  );
  assert.equal(fresh.cliModelsAt, 0, "a seed is not an answer: the first process is still asked");
  // The seed round-trips the CLI's effort levels: the persisted row is keyed `efforts`, the live
  // answer `supportedEffortLevels`, and a seeded row with neither made dsh refuse the effort a
  // session still carried after a restart (UNSUPPORTED_REASONING_EFFORT, 2026-09-18).
  const seeded = await fresh.prepareCall("claude-code", "opus[1m]");
  assert.deepEqual(
    seeded.model.reasoning?.efforts.map((e) => e.id),
    ["max"],
    "the seed keeps the CLI's effort levels",
  );
  console.log("cli-models ok");
}

// A box with no CLI lineup yet asks its CLI once, before any session: one short-lived process,
// control requests only (no prompt), ended after the answer, which seeds the next boot from disk.
// A CLI that cannot start leaves the floor and is not asked again; an ssh box is never probed.
{
  /** A fake `claude -p` that answers `list_models` with `lineup`, or exits at once when null. */
  const fakeCli = (lineup: Array<Record<string, string | Array<string>>> | null) => {
    const spawned: Array<[string, Array<string>, string]> = [];
    const written: Array<string> = [];
    let terminated = 0;

    const spawner = (command: string, args: Array<string>, cwd: string): SubprocessHandle => {
      spawned.push([command, args, cwd]);
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      let finish: (r: { exitCode: number | null; signal: string | null }) => void = () => {};

      const done = new Promise<{ exitCode: number | null; signal: string | null }>((r) => {
        finish = r;
      });

      if (lineup === null) {
        finish({ exitCode: 127, signal: null });
      }

      stdin.on("data", (d) => {
        for (const line of String(d).split("\n").filter(Boolean)) {
          written.push(line);
          const req = JSON.parse(line);

          if (req.request?.subtype !== "list_models") {
            continue;
          }

          stdout.write(
            `${JSON.stringify({
              type: "control_response",
              response: {
                subtype: "success",
                request_id: req.request_id,
                response: { models: lineup },
              },
            })}\n`,
          );
        }
      });

      return {
        stdin,
        stdout,
        stderr: new PassThrough(),
        done,
        terminate: () => {
          terminated++;
          finish({ exitCode: 143, signal: "SIGTERM" });
        },
      };
    };

    return { spawner, spawned, written, terminated: () => terminated };
  };

  const lineup = [
    { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)" },
    { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus" },
    { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet" },
  ];

  const cli = fakeCli(lineup);

  const probing = new ClaudeCodeAdapter(
    bareCtx(),
    Config({ providerId: "claude-code-probe", command: "/opt/claude" }),
  );

  probing.spawner = () => cli.spawner;
  const listed = await probing.listModels("claude-code-probe");
  assert.deepEqual(
    listed.slice(0, 3).map((m) => m.id),
    ["default", "opus", "sonnet"],
    "the CLI's lineup leads",
  );
  // Opus 5.5 is not a dated Opus 5: a prefix match gave its row Opus 5's id and name.
  assert.equal(
    listed[1]?.name,
    "Claude Opus 5.5",
    "a model newer than the table is named from its own id, not Opus 5's",
  );
  assert.ok(
    !listed.some((m) => m.id === "claude-opus-5"),
    "Opus 5, which this CLI does not offer, is not listed under the CLI's rows",
  );
  assert.equal(cli.spawned.length, 1, "one probe process");
  assert.deepEqual(cli.spawned[0]?.slice(0, 2), ["/opt/claude", LINEUP_PROBE_ARGS]);
  assert.deepEqual(
    cli.written.map((line) => pathIn(JSON.parse(line), "type")),
    ["control_request"],
    "control requests only: no prompt is ever written",
  );
  assert.equal(cli.terminated(), 1, "the probe process is ended after its answer");
  await probing.listModels("claude-code-probe");
  assert.equal(cli.spawned.length, 1, "a lineup in hand is not asked for again");

  // The answer went to disk like a session's: the next boot lists it without a probe. Polled for,
  // as above: the write is fire-and-forget.
  for (
    let i = 0;
    i < 100 &&
    !(
      await readFile(joinPath(probing.stateDir, "cli-models.json"), "utf8").catch(() => "")
    ).includes("Default (recommended)");
    i++
  ) {
    await sleep(20);
  }

  const nextBoot = fakeCli(lineup);

  const rebooted = new ClaudeCodeAdapter(bareCtx(), Config({ providerId: "claude-code-probe" }));

  rebooted.spawner = () => nextBoot.spawner;
  assert.equal((await rebooted.listModels("claude-code-probe"))[0]?.id, "default");
  assert.equal(nextBoot.spawned.length, 0, "the disk seed stands in for the probe");

  // Another default model in a later answer: an open picker is told, and only then.
  const told: Array<string> = [];
  const heard = { on() {}, emit: (...args: Array<unknown>) => told.push(String(args[0])) };

  const relisted = new ClaudeCodeAdapter(
    fakePluginContext(heard),
    Config({ providerId: "claude-code-relist" }),
  );

  relisted.cliModels = probing.cliModels;
  relisted.spawner = () => fakeCli(lineup).spawner;
  await relisted.relistCliModels();
  assert.equal(told.length, 0, "the same lineup again moves nothing");
  relisted.spawner = () =>
    fakeCli(lineup.map((row) => ({ ...row, resolvedModel: "claude-sonnet-5-5" }))).spawner;
  await relisted.relistCliModels();
  assert.ok(told.includes("llm/models-updated"), "a new lineup reloads the open picker");
  assert.equal((await relisted.listModels("claude-code-relist"))[0]?.name, "Default (Sonnet 5.5)");

  const missing = fakeCli(null);

  const bare = new ClaudeCodeAdapter(bareCtx(), Config({ providerId: "claude-code-missing" }));

  bare.spawner = () => missing.spawner;
  const started = Date.now();
  const floor = (await bare.listModels("claude-code-missing")).map((m) => m.id);
  assert.ok(Date.now() - started < 1000, "a CLI that cannot start does not hold the listing");
  assert.equal(floor[0], KNOWN_MODELS[0]?.id, "the floor answers as before");
  await bare.listModels("claude-code-missing");
  assert.equal(missing.spawned.length, 1, "one probe per boot, answered or not");
  assert.equal(bare.cliModelsAt, 0, "a probe with no lineup leaves the first session free to ask");

  const box = fakeCli(lineup);

  const remote = new ClaudeCodeAdapter(
    bareCtx(),
    Config({ providerId: "claude-code-box", sshHost: "box.example" }),
  );

  remote.spawner = () => box.spawner;
  await remote.probeCliModels();
  assert.equal(box.spawned.length, 0, "an ssh box is not probed");
  console.log("lineup probe ok");

  // The listing follows where the mount's traffic goes. The route is read from the mount's own
  // settings.json, which outranks whatever this test process has exported, so both cases below
  // hold on a box with a proxy in its environment.
  const home = tempDir("omc-route-home-");

  try {
    const settings = joinPath(home, "settings.json");

    const mount = (providerId: string) => {
      const cliForMount = fakeCli(lineup);

      const built = new ClaudeCodeAdapter(
        bareCtx(),
        Config({
          providerId,
          configDir: home,
          customModels: [{ model: "router-only", label: "Router Only", contextWindow: 64_000 }],
        }),
      );

      built.spawner = () => cliForMount.spawner;

      return { built, cli: cliForMount };
    };

    const ids = async (a: ClaudeCodeAdapter, provider: string) =>
      (await a.listModels(provider)).map((m) => m.id);

    // Straight to Anthropic: the added model is out of the picker and marked so in Settings,
    // and it still resolves and still counts as a model the mount can name.
    await writeFile(
      settings,
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com" } }),
    );
    const direct = mount("claude-code-route-direct").built;
    assert.deepEqual(await direct.route(), { state: "direct" });
    assert.equal(
      (await direct.prepare(promptRequest("hi"))).via,
      undefined,
      "a turn that reaches Anthropic is not tagged",
    );
    assert.equal((await ids(direct, "claude-code-route-direct")).includes("router-only"), false);
    const row = (await direct.pickerModels()).find((m) => m.id === "router-only");
    assert.deepEqual([row?.off, row?.hidden], [true, false], "out for the route, not switched off");
    assert.equal(
      (await direct.pickerModels()).some((m) => m.id !== "router-only" && m.off),
      false,
      "nothing of Claude's is set aside on a direct box",
    );
    assert.equal(
      (await direct.resolveModel("claude-code-route-direct", "router-only")).context?.contextWindow,
      64_000,
      "a session already on it keeps its window",
    );
    assert.ok(
      (await direct.offeredModels("claude-code-route-direct")).some((m) => m.id === "router-only"),
      "a workspace that last ran it is not told the model is gone",
    );
    assert.equal(
      (await direct.getAdvisorModels()).some((m) => m.id === "router-only"),
      false,
      "the advisor list, which the remembered-model routes used to judge against, has no added model",
    );

    // Through a router that names an alias: once the endpoint has answered as not Anthropic and
    // the lineup carries the router's name, Claude's own rows are set aside.
    const routerUrl = "http://router.test:15721";
    await firstPartyOf(routerUrl, async () => false);
    await writeFile(
      settings,
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: routerUrl, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen" },
      }),
    );

    const routedLineup = lineup.map((r) =>
      r.value === "sonnet" ? { ...r, displayName: "Local Qwen" } : r,
    );

    const routedCli = fakeCli(routedLineup);

    const routed = new ClaudeCodeAdapter(
      bareCtx(),
      Config({
        providerId: "claude-code-route-routed",
        configDir: home,
        customModels: [{ model: "router-only", label: "Router Only" }],
      }),
    );

    routed.spawner = () => routedCli.spawner;
    assert.deepEqual(await routed.route(), { state: "routed", host: "router.test:15721" });
    const listed = await routed.listModels("claude-code-route-routed");
    assert.deepEqual(
      listed.map((m) => m.name),
      ["Default (recommended)", "Local Qwen", "Router Only"],
      "the router's alias and the added model; Opus is set aside",
    );
    assert.ok(
      (await routed.pickerModels()).some((m) => m.off && m.name.includes("Opus")),
      "Settings still shows what is set aside",
    );
    assert.deepEqual(
      (await routed.getAdvisorModels()).map((m) => m.name).filter((n) => /Default|Qwen/.test(n)),
      ["Default (recommended)", "Local Qwen"],
      "the advisor list names no Claude model on Default either",
    );
    // The switch that keeps Claude's own rows listed names this mount in the one hints file.
    await writeFile(
      joinPath(STATE_DIR, "hints.json"),
      JSON.stringify({ "routedClaude:claude-code-route-routed": true }),
    );
    assert.ok(
      (await routed.listModels("claude-code-route-routed")).some((m) => m.name.includes("Opus")),
      "with the switch on Claude's rows are listed too",
    );
    await rm(joinPath(STATE_DIR, "hints.json"), { force: true });

    // A process reads its environment once, so the base URL a settings file sets joins the spec
    // that keys it: a session started before the router was switched is replaced on its next
    // turn. An export dsh was started with never moves under a running dsh and stays out, so no
    // spec written before the field existed keys differently.
    const turn = promptRequest("hi");
    assert.equal((await routed.prepare(turn)).spec.route, routerUrl);

    // A session on one of the router's rows is started with that row's window, since the CLI
    // would run it against Claude's (measured: 1,000,000 for `sonnet` behind a router). The
    // default until a size is set in Settings, then that size; a row of Claude's own is left to
    // the CLI. Both variables are set: one sizes a model the CLI has never heard of, the other
    // caps one it knows.
    const on = (model: string) => promptRequest("hi", model);

    const routedId =
      (await routed.listModels("claude-code-route-routed")).find((m) => m.name === "Local Qwen")
        ?.id ?? "";

    assert.equal((await routed.prepare(on(routedId))).spec.window, 200_000);
    // The turn is tagged with the router that will answer it, which is what keeps its record
    // out of the money: the CLI prices it at Claude's rates whoever answers.
    assert.equal((await routed.prepare(on(routedId))).via, "router.test:15721");
    // And the process spec says so, which is what keeps the panel login out of its environment.
    assert.equal((await routed.prepare(on(routedId))).spec.routed, true);
    const hintsFile = joinPath(STATE_DIR, "hints.json");
    await writeFile(
      hintsFile,
      JSON.stringify({ "routerWindow:claude-code-route-routed:sonnet": 262_144 }),
    );
    const sizedSpec = (await routed.prepare(on(routedId))).spec;
    assert.equal(sizedSpec.window, 262_144, "the size set in Settings");
    assert.equal(
      (await routed.resolveModel("claude-code-route-routed", routedId)).context?.contextWindow,
      262_144,
      "and dsh's ring is told the same number",
    );
    assert.deepEqual(
      [
        routed.localEnvOverride(false, sizedSpec.window)?.CLAUDE_CODE_MAX_CONTEXT_TOKENS,
        routed.localEnvOverride(false, sizedSpec.window)?.CLAUDE_CODE_AUTO_COMPACT_WINDOW,
      ],
      ["262144", "262144"],
    );
    assert.equal(
      routed.localEnvOverride(false, sizedSpec.window)?.CLAUDE_CODE_DISABLE_1M_CONTEXT,
      undefined,
      "a window past 200K leaves the CLI's 1M guess alone",
    );
    assert.equal(
      routed.localEnvOverride(false, 200_000)?.CLAUDE_CODE_DISABLE_1M_CONTEXT,
      "1",
      "a 200K window keeps an unknown id off the 1M guess",
    );
    assert.equal(
      routed.localEnvOverride(false)?.CLAUDE_CODE_AUTO_COMPACT_WINDOW,
      undefined,
      "no window in the spec, nothing set",
    );
    assert.equal((await routed.prepare(on("claude-opus-5-5"))).spec.window, undefined);
    assert.equal(
      (await routed.prepare(on("router-only"))).spec.window,
      undefined,
      "no size stated",
    );
    // A window someone chose in a settings file outranks the row's: the CLI lets the variable
    // beat that key, so setting it would overrule them.
    await writeFile(
      settings,
      JSON.stringify({
        autoCompactWindow: 150_000,
        env: { ANTHROPIC_BASE_URL: routerUrl, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen" },
      }),
    );
    assert.equal((await routed.prepare(on(routedId))).spec.window, undefined);
    await writeFile(
      settings,
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: routerUrl, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen" },
      }),
    );
    await rm(hintsFile, { force: true });

    // The key a routed turn sends is the router's, set in a settings file, not the Claude login.
    // The turn knows it, and a 401 on it leaves the box logged in: flagged logged out, the box
    // lost its model menu and its owner was told to log in again, which could not help.
    await writeFile(
      settings,
      JSON.stringify({
        env: {
          ANTHROPIC_BASE_URL: routerUrl,
          ANTHROPIC_AUTH_TOKEN: "PROXY_MANAGED",
          ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen",
        },
      }),
    );
    assert.equal((await routed.prepare(turn)).settingsKey?.host, "router.test:15721");
    const refusedKey = { is_error: true, api_error_status: 401, result: "Invalid bearer token" };
    // Logged out shows as the "(not logged in)" suffix on the provider's name.
    const loggedOut = (a: ClaudeCodeAdapter) => a.providerInfo(a.providerId).name !== a.displayName;
    routed.processes.set(
      registryKey(routed.providerId, "keyed"),
      fakeProc({
        alive: true,
        prep: {
          cwd: "",
          args: [],
          spec: emptySpec,
          input: null,
          settingsKey: { host: "router.test:15721" },
        },
      }),
    );
    routed.noteTurnLogin("keyed", refusedKey);
    assert.equal(loggedOut(routed), false, "a refused settings key is not a logout");
    routed.processes.set(registryKey(routed.providerId, "plain"), fakeProc({ alive: true }));
    routed.noteTurnLogin("plain", refusedKey);
    assert.equal(loggedOut(routed), true, "a refused login still is");
    routed.setLoggedIn(true);
    routed.processes.clear();
    await writeFile(
      settings,
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: routerUrl, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen" },
      }),
    );
    // Told after the adapter is (listeners run in the order they were added), once per burst of
    // writes: past it, the adapter has seen every write so far.
    let bursts = 0;
    watchSettingsIn(home, "test", () => bursts++);
    await until(() => bursts > 0);

    // A router switched while Settings is open: the file changes, and the CLI is asked for its
    // lineup again, since the one in hand was answered under the old file.
    const before = routedCli.spawned.length;
    await writeFile(settings, JSON.stringify({ env: {} }));

    for (let i = 0; i < 40 && routedCli.spawned.length === before; i++) {
      await sleep(50);
    }

    assert.equal(routedCli.spawned.length, before + 1, "a routing change re-asks the lineup");
    // A write that leaves the routing variables alone asks nothing.
    await sleep(100);
    const settled = routedCli.spawned.length;
    const seen = bursts;
    await writeFile(settings, JSON.stringify({ env: {}, theme: "dark" }));
    await until(() => bursts > seen);
    await sleep(100);
    assert.equal(routedCli.spawned.length, settled, "an unrelated settings write asks nothing");
    assert.equal(
      (await routed.prepare(turn)).spec.route,
      undefined,
      "with the router off the spec has no route, so it differs from the routed one",
    );

    // A router switched while dsh was down. The lineup on disk was answered under the old
    // variables, and the signature kept beside it says so: the next boot asks the CLI again,
    // once, and the boot after that, with nothing changed, asks nothing.
    await writeFile(
      settings,
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: routerUrl, ANTHROPIC_DEFAULT_SONNET_MODEL_NAME: "Local Qwen" },
      }),
    );

    const boot = async () => {
      const cliAtBoot = fakeCli(routedLineup);

      const booted = new ClaudeCodeAdapter(
        bareCtx(),
        Config({ providerId: "claude-code-route-routed", configDir: home }),
      );

      booted.spawner = () => cliAtBoot.spawner;
      await booted.listModels("claude-code-route-routed");

      for (let i = 0; i < 10 && cliAtBoot.spawned.length === 0; i++) {
        await sleep(50);
      }

      await sleep(50);

      return cliAtBoot.spawned.length;
    };

    assert.equal(await boot(), 1, "a boot that finds other routing variables re-asks the lineup");
    assert.equal(await boot(), 0, "a boot that finds the same ones does not");
    console.log("route listing ok");
  } finally {
    forgetFirstParty();
    unwatchSettings();
    await rm(home, { recursive: true, force: true });
  }
}

// The live steer path: a text-only message goes to stdin at once; a message carrying a file or an
// image is not written and not marked sent, and only parks the step so dsh delivers it whole at
// the CLI's next tool result (2026-09-16: a zip on a mid-turn message arrived as its text alone).
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  const adapter = new ClaudeCodeAdapter(
    withoutAttachments(
      fakePluginContext({
        on(name: string, fn: (session: unknown, event: unknown) => void) {
          handlers[name] = fn;
        },
      }),
    ),
    Config({}),
  );

  const writes: Array<string> = [];

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "s"), fakeProc(proc));

  const steer = (content: Array<object>) => {
    writes.length = 0;
    proc.sent.clear();
    proc.steerPending = false;
    handlers["session/event"]?.(
      { id: "s" },
      {
        type: "agent/inbox/spliced",
        data: {
          target: "next-step",
          inserted: [{ role: "user", source: { kind: "user", rpcId: "r1" }, content }],
        },
      },
    );
  };

  const text = { type: "text", text: "also check /tmp" };

  const file = {
    type: "file",
    attachment: { attachmentId: "sha256:abc", name: "a.zip", bytes: 3 },
  };

  const image = {
    type: "image",
    attachment: { attachmentId: "sha256:def", mediaType: "image/png" },
  };

  steer([text]);
  assert.equal(writes.length, 1, "text only: written at once");
  assert.ok(writes[0]?.includes("also check /tmp"));
  assert.ok(proc.sent.has("r1"), "text only: marked sent");
  assert.equal(proc.steerPending, true, "text only: the step parks at the next tool result");

  steer([file, text]);
  assert.equal(writes.length, 0, "file and text: nothing goes over stdin");
  assert.equal(proc.sent.size, 0, "file and text: not marked sent, so the boundary delivers it");
  assert.equal(proc.steerPending, true, "file and text: the step still parks");

  steer([image, text]);
  assert.equal(writes.length, 0, "image and text: nothing goes over stdin");
  assert.equal(proc.sent.size, 0, "image and text: not marked sent");
  assert.equal(proc.steerPending, true, "image and text: the step still parks");

  steer([file]);
  assert.equal(writes.length, 0, "file alone: nothing to write");
  assert.equal(proc.sent.size, 0, "file alone: not marked sent");
  assert.equal(
    proc.steerPending,
    true,
    "file alone: parks like a file with text (it used to wait for the turn's end)",
  );
  console.log("live-steer ok");
}

// The steer card's side of the listener: a typed steer is recorded with the uuid its line carries,
// what dsh sends on its own behalf is forwarded but not offered for editing, and the re-insert a
// card edit causes (dsh's inbox.replace) is not written a second time.
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers[name] = fn;
      },
    }),
    Config({}),
  );

  const writes: Array<string> = [];

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    steers: new Map<string, { uuid: string; key: string; text: string; at: number }>(),
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "k"), fakeProc(proc));

  const splice = (inserted: Array<object>) =>
    handlers["session/event"]?.(
      { id: "k" },
      { type: "agent/inbox/spliced", data: { target: "next-step", inserted } },
    );

  const typed = {
    id: "m1",
    role: "user",
    source: { kind: "user", rpcId: "r1" },
    content: [{ type: "text", text: "check the README too" }],
  };

  splice([typed]);
  assert.equal(writes.length, 1);
  assert.equal(proc.steers.get("m1")?.text, "check the README too");
  assert.equal(proc.steers.get("m1")?.key, "r1");
  assert.equal(
    proc.steers.get("m1")?.uuid,
    JSON.parse(writes[0]!).uuid,
    "the line carries the uuid",
  );

  splice([
    {
      ...typed,
      content: [{ type: "text", text: "check the CHANGELOG instead" }],
    },
  ]);
  assert.equal(writes.length, 1, "a replace of a message already forwarded is not written again");

  splice([
    {
      id: "m2",
      role: "user",
      source: { kind: "agent-message", form: "relay", senderSessionId: "c1" },
      content: [{ type: "text", text: "chunk done" }],
    },
  ]);
  assert.equal(writes.length, 2, "a child's report is still forwarded");
  assert.equal(proc.steers.has("m2"), false, "but it is not the person's to edit");
  // Claude Code 2.1.333 hands an unmarked mid-turn line to Claude as the person's own words.
  assert.equal(JSON.parse(writes[0]!).isSynthetic, undefined, "a typed steer stays the person's");
  assert.equal(JSON.parse(writes[1]!).isSynthetic, true, "a child's report goes out synthetic");

  splice([{ id: "m3", role: "user", content: [{ type: "text", text: "no source" }] }]);
  assert.equal(writes.length, 3);
  assert.equal(JSON.parse(writes[2]!).isSynthetic, undefined, "no source: left as it always was");
  console.log("steer-card listener ok");
}

/** A busy session "n" on a fresh adapter, with helpers that feed its session/event listener: a
 *  splice into the next step, a logged notice about one message, and a typed steer. `writes` holds
 *  what reached stdin; nothing else is faked, so the adapter starts with no notice seen. */
const noticeHarness = () => {
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers[name] = fn;
      },
    }),
    Config({}),
  );

  const writes: Array<string> = [];

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "n"), fakeProc(proc));

  const event = (
    type: string,
    data: LooseMessage | { target: string; inserted: Array<LooseMessage> },
  ) => handlers["session/event"]?.({ id: "n" }, { type, data });

  const splice = (inserted: Array<LooseMessage>) =>
    event("agent/inbox/spliced", { target: "next-step", inserted });

  const steer = (id: string, text: string, source: LooseMessage["source"] = {}): LooseMessage => ({
    id,
    role: "user",
    source: { kind: "user", rpcId: `r-${id}`, ...source },
    content: [{ type: "text", text }],
  });

  const telegram = { principal: { kind: "telegram", id: "7" } };

  // A notice about one message, logged as dsh logs it when the step that carries it opens.
  const notice = (id: string, about: string, text: string) =>
    event("user/message", {
      id,
      role: "user",
      source: { kind: "message-context", form: "notice", messageId: about },
      content: [{ type: "text", text }],
    });

  return { proc, writes, event, splice, steer, telegram, notice };
};

// A mid-step message waits in dsh's inbox for the park at the next tool result, so its notices go
// out on its line: one with a sender always, and every message once a notice has named a plain one
// that went out at once (recall cues). Until then the owner's own steers go to stdin at once.
{
  const { proc, writes, event, splice, steer, telegram, notice } = noticeHarness();

  splice([steer("a1", "plain steer")]);
  assert.equal(writes.length, 1, "no notice seen and no sender: straight to stdin, as on main");

  splice([steer("a2", "from Telegram", telegram)]);
  assert.equal(writes.length, 1, "a message with a sender waits for its notices");
  assert.equal(proc.sent.has("r-a2"), false, "nothing marks it sent");
  assert.equal(proc.forwarded, 2, "the park counts it with the one already written");
  assert.equal(proc.steers.get("a2")?.boundary, true, "listed on the card as waiting in dsh");

  splice([steer("a3", "stamped by a channel", { envelope: { sentAt: "2026-12-02T10:00:00Z" } })]);
  assert.equal(writes.length, 1, "so does one a channel stamped");

  // A logged notice that names no message (a job's line) teaches nothing, and neither does one
  // about a message that waited for it (a sender line about a2) or one about an unknown id.
  event("user/message", {
    id: "j1",
    role: "user",
    source: { kind: "plugin", form: "notice", summary: "job done" },
    content: [{ type: "text", text: "background job bash-2 finished" }],
  });
  notice("n2", "a2", '[Telegram message from Ana (user id 7) in "Home"]');
  notice("x0", "zz", "[Message sent 10:00]");
  splice([steer("a4", "typed by the owner")]);
  assert.equal(writes.length, 2, "the owner's own steer still goes at once");

  // A recall plugin's cues about a plain message that went out at once: every message waits.
  notice("n4", "a4", "<recall>number 2 is the title</recall>");
  splice([steer("a5", "plain again")]);
  assert.equal(writes.length, 2, "every message waits once a plain one drew a notice");
  assert.equal(proc.steers.get("a5")?.boundary, true);
  console.log("notice hold ok");
}

// The words a turn opens with teach it too: dsh logs them and their recall cues with the turn's
// first step, before any mid-step message, so after a restart the first steer already waits. Cues
// about a message with a sender teach nothing, since a sender-line plugin writes those.
{
  const { proc, writes, event, splice, steer, telegram, notice } = noticeHarness();

  event("user/message", steer("t1", "from Telegram", telegram));
  notice("c1", "t1", "<recall>the invoice is in mail #4</recall>");
  splice([steer("b1", "owner steer")]);
  assert.equal(
    writes.length,
    1,
    "cues about a message with a sender: the owner's steer still goes at once",
  );

  event("user/message", steer("t2", "what was the invoice number?"));
  notice("c2", "t2", "<recall>the invoice is in mail #4</recall>");
  splice([steer("b2", "and the date?")]);
  assert.equal(writes.length, 1, "cues about the turn's own words: the next steer waits");
  assert.equal(proc.steers.get("b2")?.boundary, true);
  console.log("notice hold at turn start ok");
}

// Inside a dsh tool (a relay pending, busy already false) a typed steer is recorded as relayed and
// nothing goes to stdin; dsh keeps it and staples it to the tool's result. A splice that removes
// drops the records dsh no longer holds.
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};
  let nextStep: Array<Message> = [];

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers[name] = fn;
      },
      agents: {
        get: () =>
          fakeAgent({
            inbox: { nextStep, replace: () => true, remove: () => true },
          }),
      },
    }),
    Config({}),
  );

  const typed = {
    id: "m1",
    role: "user",
    source: { kind: "user", rpcId: "r1" },
    content: [{ type: "text", text: "check the README too" }],
  };

  const relayWrites: Array<string> = [];

  const relayProc = {
    alive: true,
    busy: false,
    relays: new Map<string, RelayEvent>([["c1", pendingRelay("c1")]]),
    sent: new Set<string>(),
    steerPending: false,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
    write(line: string) {
      relayWrites.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "r"), fakeProc(relayProc));

  const relaySplice = (inserted: Array<object>) =>
    handlers["session/event"]?.(
      { id: "r" },
      { type: "agent/inbox/spliced", data: { target: "next-step", inserted } },
    );

  relaySplice([typed]);
  assert.equal(relayWrites.length, 0, "relayed: nothing written to stdin");
  assert.deepEqual(relayProc.steers.get("m1"), {
    key: "r1",
    text: "check the README too",
    at: relayProc.steers.get("m1")!.at,
    relayed: true,
  });
  assert.equal(relayProc.sent.size, 0, "relayed: not marked sent");
  assert.equal(relayProc.steerPending, false, "relayed: nothing to park on");
  assert.equal(relayProc.forwarded, 0);
  relaySplice([
    {
      id: "m3",
      role: "user",
      source: { kind: "agent-message", form: "relay", senderSessionId: "c1" },
      content: [{ type: "text", text: "chunk done" }],
    },
  ]);
  assert.equal(relayProc.steers.has("m3"), false, "relayed: a child's line is not the person's");
  assert.equal(relayWrites.length, 0);
  // A removal splice with m1 gone from dsh's inbox (a Stop's clear, a claim): the record goes.
  nextStep = [];
  handlers["session/event"]?.(
    { id: "r" },
    {
      type: "agent/inbox/spliced",
      data: { target: "next-step", inserted: [], removedCount: 1 },
    },
  );
  assert.equal(relayProc.steers.has("m1"), false, "relayed: follows dsh's inbox");
  console.log("steer-card relay listener ok");
}

// What dsh sends on its own behalf goes live the same way a typed steer does, marked by its id. On
// 2026-09-16 three child reports (a send_message relay, two settlement notices) were spliced a few
// seconds after a typed steer, claimed into a step the plugin ran in steer mode, and never written.
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers[name] = fn;
      },
    }),
    Config({}),
  );

  const writes: Array<string> = [];

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "n"), fakeProc(proc));

  const splice = (inserted: Array<object>) =>
    handlers["session/event"]?.(
      { id: "n" },
      { type: "agent/inbox/spliced", data: { target: "next-step", inserted } },
    );

  const relay = {
    id: "m1",
    role: "user",
    source: { kind: "agent-message", form: "relay", senderSessionId: "c1" },
    content: [
      { type: "text", text: "Agent c1 sent a message: " },
      { type: "text", text: "chunk 4 done, gates green" },
    ],
  };

  const settled = {
    id: "m2",
    role: "user",
    source: { kind: "subagent-settled", form: "notice", senderSessionId: "c1" },
    content: [
      {
        type: "text",
        text: "Background subagent c1 finished and will do no further work unless you send it more.",
      },
      { type: "text", text: "It left no closing message." },
    ],
  };

  const job = {
    id: "m3",
    role: "user",
    source: { kind: "plugin", plugin: "dsh-jobs", form: "notice" },
    content: [{ type: "text", text: "background job bash-4 finished" }],
  };

  splice([relay, settled, job]);
  assert.equal(writes.length, 3, "three dsh messages: three writes");
  assert.ok(writes[0]?.includes("chunk 4 done, gates green"), "the relay's body goes over stdin");
  assert.ok(
    writes[1]?.includes("finished and will do no further work"),
    "the settlement notice goes over stdin",
  );
  assert.ok(writes[2]?.includes("background job bash-4 finished"), "the job line goes over stdin");
  assert.deepEqual([...proc.sent], ["m1", "m2", "m3"], "each marked sent by its id");
  assert.equal(proc.steerPending, true, "the step parks at the next tool result");

  const tool = {
    id: "m4",
    role: "user",
    source: { kind: "tool", callId: "c9" },
    content: [{ type: "tool-result", toolCallId: "c9", content: [] }],
  };

  writes.length = 0;
  splice([tool, { role: "assistant", content: [{ type: "text", text: "x" }] }]);
  assert.equal(writes.length, 0, "a tool result or an assistant message never goes over stdin");

  assert.equal(
    steerKey({ role: "user", source: { kind: "user", rpcId: "r1" }, id: "m5" }),
    "r1",
    "a typed steer keeps its rpcId as the key",
  );
  assert.equal(
    steerKey({ role: "user", source: { kind: "subagent-settled" }, id: "m6" }),
    "m6",
    "a dsh message is keyed by its id",
  );
  assert.equal(
    steerKey({ role: "user", source: { kind: "tool" }, id: "m7" }),
    undefined,
    "a tool result has no key",
  );
  assert.equal(
    steerKey({ role: "assistant", id: "m8" }),
    undefined,
    "an assistant message has no key",
  );
  assert.equal(
    steerKey({ role: "user", source: { kind: "user" } }),
    undefined,
    "no rpcId and no id: nothing to mark, not forwarded",
  );
  console.log("live-dsh-message ok");
}

// The boundary steer path and the fresh-turn reset. At a step boundary dsh has already turned a
// file block into its `[File …]` handle text, so it goes through as text; an image is loaded and
// noted the way a prompt's is; and a fresh turn clears a steer flag left by the last turn, unless
// the process is still busy with a turn of its own.
{
  const writes: Array<string> = [];

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      attachments: {
        readImage: async (ref) => ({ data: new Uint8Array([0, 1, 2]), ref }),
      },
    }),
    Config({}),
  );

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    parked: "steer" as "steer" | undefined,
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  // openTurn reads only input and drops off the prep; the rest is the spawn path's.
  const prep: TurnPrep = {
    input: "{}",
    args: [],
    cwd: "/tmp",
    spec: emptySpec,
  };

  // continuationFor and openTurn read only the session id and the messages.
  const opts = (sessionId: string, messages: Array<LooseMessage>) =>
    turnOptions(sessionId, { messages: wireMessages(messages) });

  const line = () => stdinLine(writes[0]).blocks;

  const run = async (content: Array<ContentBlock>, rpcId: string) => {
    writes.length = 0;
    proc.parked = "steer";
    await adapter.openTurn(
      {
        mode: "steer",
        proc: fakeProc(proc),
        options: opts(
          "s",
          messageList([
            {
              role: "user",
              source: { kind: "user", rpcId: "p0" },
              content: [{ type: "text", text: "go" }],
            },
            { role: "assistant", content: [{ type: "text", text: "on it" }] },
            { role: "user", source: { kind: "user", rpcId }, content },
          ]),
        ),
      },
      fakeProc(proc),
      prep,
    );
  };

  const handle =
    '[File "a.zip" (3 bytes, sha256:abc): verbatim read-only copy saved at "/x/a.zip"]';

  await run([{ type: "text", text: handle }], "r1");
  assert.equal(writes.length, 1, "handle text: one write");
  assert.deepEqual(
    line(),
    [{ type: "text", text: handle }],
    "handle text: the one text block, as is",
  );
  assert.ok(proc.sent.has("r1"), "handle text: marked sent");
  assert.equal(proc.parked, undefined, "steer mode clears parked");

  const image: ImageBlock = {
    type: "image",
    attachment: { attachmentId: "sha256:def", mediaType: "image/png" },
  };

  await run([image, { type: "text", text: "look" }], "r2");
  assert.equal(writes.length, 1, "image and text: one write");
  const blocks = line();
  assert.equal(blocks.length, 2, "image and text: a text block and an image block");
  assert.ok(blocks[0]?.text?.startsWith("look"), "image and text: the steer's text first");
  assert.ok(blocks[0]?.text?.includes('saved at "'), "image and text: the saved-copy note follows");
  assert.ok(blocks[0]?.text?.includes(".png"), "image and text: the copy carries the extension");
  assert.equal(blocks[1]?.type, "image");
  assert.equal(blocks[1]?.source?.media_type, "image/png");
  assert.equal(blocks[1]?.source?.data, "AAEC", "image and text: the bytes inline, base64");
  assert.ok(proc.sent.has("r2"), "image and text: marked sent");

  const noStore = new ClaudeCodeAdapter(withoutAttachments(bareCtx()), Config({}));
  writes.length = 0;
  proc.parked = "steer";
  await noStore.openTurn(
    {
      mode: "steer",
      proc: fakeProc(proc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [{ type: "text", text: "on it" }] },
          {
            role: "user",
            source: { kind: "user", rpcId: "r3" },
            content: [image, { type: "text", text: "look" }],
          },
        ]),
      ),
    },
    fakeProc(proc),
    prep,
  );
  assert.equal(writes.length, 1, "no attachment store: still one write");
  assert.equal(line().length, 1, "no attachment store: the text alone");
  assert.match(
    line()[0]?.text ?? "",
    /^look\n\n\[Image \(sha256:def\): not in this message/,
    "no attachment store: and that its image is missing",
  );
  assert.ok(proc.sent.has("r3"), "no attachment store: marked sent");

  // A dsh message left unsent at the boundary (it arrived while the process was not busy) goes
  // over stdin here, keyed by its id; one already written live is skipped.
  writes.length = 0;
  proc.parked = "steer";
  proc.sent.add("m1");
  await adapter.openTurn(
    {
      mode: "steer",
      proc: fakeProc(proc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [{ type: "text", text: "on it" }] },
          {
            id: "m1",
            role: "user",
            source: { kind: "agent-message", form: "relay" },
            content: [
              { type: "text", text: "Agent c1 sent a message: " },
              { type: "text", text: "already live" },
            ],
          },
          {
            id: "m2",
            role: "user",
            source: { kind: "subagent-settled", form: "notice" },
            content: [{ type: "text", text: "Background subagent c1 finished." }],
          },
        ]),
      ),
    },
    fakeProc(proc),
    prep,
  );
  assert.equal(writes.length, 1, "boundary: the unsent notice alone is written");
  assert.deepEqual(
    line(),
    [{ type: "text", text: "Background subagent c1 finished." }],
    "boundary: the notice's text",
  );
  assert.ok(proc.sent.has("m2"), "boundary: marked sent by id");

  // The fresh-turn reset, in continuationFor.
  const idle = {
    alive: true,
    busy: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: true,
    parked: undefined,
  };

  adapter.processes.set(registryKey("claude-code", "t"), fakeProc(idle));

  const hi = (rpcId: string) =>
    messageList([
      {
        role: "user",
        source: { kind: "user", rpcId },
        content: [{ type: "text", text: "hi" }],
      },
    ]);

  const fresh = adapter.continuationFor(opts("t", hi("q1")));
  assert.equal(fresh.mode, "prompt");
  assert.equal(idle.steerPending, false, "a fresh turn clears the last turn's stale steer flag");

  const busy = {
    ...idle,
    busy: true,
    sent: new Set<string>(),
    steerPending: true,
  };

  adapter.processes.set(registryKey("claude-code", "u"), fakeProc(busy));
  adapter.continuationFor(opts("u", hi("q2")));
  assert.equal(busy.steerPending, true, "a busy process keeps its flag: its own turn parks on it");

  // busy false, as a process resumed after a park is (the turn's finally cleared it): with busy
  // true the guard alone would keep the flag, and the assertion would prove nothing about order.
  const parkedProc = {
    ...idle,
    busy: false,
    sent: new Set<string>(),
    steerPending: true,
    parked: "steer" as const,
  };

  adapter.processes.set(registryKey("claude-code", "v"), fakeProc(parkedProc));
  const cont = adapter.continuationFor(opts("v", hi("q3")));
  assert.equal(cont.mode, "steer", "a parked process continues its turn");
  assert.equal(parkedProc.steerPending, true, "and steer mode leaves the flag alone");

  // Every step dsh opens has already drawn what was spliced before it (dsh claims the whole
  // next-step inbox first), so openTurn clears the park flag in relay and steer mode alike. Left
  // set across a relay boundary it parked the step into an empty inbox: dsh closed the turn and
  // Claude worked on unseen (2026-09-16, 17:39 and 21:56).
  const resolved: Array<string> = [];

  const relayed = {
    ...idle,
    busy: true,
    sent: new Set<string>(),
    steerPending: true,
    relays: new Map<string, RelayEvent>([
      [
        "r1",
        {
          type: "dsh_relay",
          id: "r1",
          name: "bash",
          args: {},
          resolve: (v: RelayResult) => resolved.push(v.text),
          reject: () => {},
        },
      ],
    ]),
  };

  await adapter.openTurn(
    {
      mode: "relay",
      proc: fakeProc(relayed),
      options: opts("w", []),
      results: [{ text: "started background job bash-1" }],
    },
    fakeProc(relayed),
    prep,
  );
  assert.equal(relayed.steerPending, false, "a relay boundary clears the park flag");
  assert.deepEqual(
    resolved,
    ["started background job bash-1"],
    "and the relay still gets its result",
  );
  assert.equal(relayed.relays.size, 0, "and the relay map is emptied");

  const resumed = {
    ...idle,
    busy: true,
    sent: new Set<string>(),
    steerPending: true,
  };

  await adapter.openTurn(
    { mode: "steer", proc: fakeProc(resumed), options: opts("x", []) },
    fakeProc(resumed),
    prep,
  );
  assert.equal(resumed.steerPending, false, "a steer-mode step clears it too");

  // A message reaches Claude with what dsh's pre-step listeners wrote about it: the sender line
  // before it and recall cues after it, each a notice naming it in `source.messageId`, go out as one
  // line that stays the person's (not synthetic, the typed mark on its uuid). Written apart, the
  // sender line came a tool call after the words, as a notice of its own. From soffits' #375.
  writes.length = 0;
  proc.sent.clear();
  proc.parked = "steer";
  await adapter.openTurn(
    {
      mode: "steer",
      proc: fakeProc(proc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [{ type: "text", text: "on it" }] },
          {
            id: "n1",
            role: "user",
            source: { kind: "message-context", form: "notice", messageId: "p1" },
            content: [{ type: "text", text: '[Telegram message from Ana (user id 7) in "Home"]' }],
          },
          {
            id: "p1",
            role: "user",
            source: { kind: "user", rpcId: "rp1" },
            content: [{ type: "text", text: "only change number 2" }],
          },
          {
            id: "n2",
            role: "user",
            source: { kind: "rummage-recall", form: "notice", messageId: "p1" },
            content: [{ type: "text", text: "<recall>number 2 is the title</recall>" }],
          },
          {
            id: "j1",
            role: "user",
            source: { kind: "plugin", form: "notice" },
            content: [{ type: "text", text: "background job bash-2 finished" }],
          },
        ]),
      ),
    },
    fakeProc(proc),
    prep,
  );
  assert.equal(writes.length, 2, "the message with its notices, then the unrelated notice");
  const whole = JSON.parse(writes[0] ?? "{}");
  assert.equal(
    stdinLine(writes[0])
      .blocks.map((b) => b.text)
      .join("\n"),
    '[Telegram message from Ana (user id 7) in "Home"]\nonly change number 2\n<recall>number 2 is the title</recall>',
    "sender line, words, cues, in log order",
  );
  assert.equal(whole.isSynthetic, undefined, "the person's line is not marked synthetic");
  assert.ok(isTypedSteerUuid(whole.uuid), "and carries the typed mark");
  assert.equal(JSON.parse(writes[1] ?? "{}").isSynthetic, true, "the job line stays synthetic");
  assert.deepEqual([...proc.sent].toSorted(), ["j1", "n1", "n2", "rp1"], "every key delivered");

  // A notice about a message Claude already has (written before any notice was seen) has nothing
  // to fold into: it goes out on its own line, as it always did.
  writes.length = 0;
  proc.sent.clear();
  proc.sent.add("rp2");
  proc.parked = "steer";
  await adapter.openTurn(
    {
      mode: "steer",
      proc: fakeProc(proc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [{ type: "text", text: "on it" }] },
          {
            id: "n3",
            role: "user",
            source: { kind: "message-context", form: "notice", messageId: "p2" },
            content: [{ type: "text", text: "[Message sent 10:00]" }],
          },
          {
            id: "p2",
            role: "user",
            source: { kind: "user", rpcId: "rp2" },
            content: [{ type: "text", text: "already written" }],
          },
        ]),
      ),
    },
    fakeProc(proc),
    prep,
  );
  assert.equal(writes.length, 1, "only the notice goes out");
  assert.equal(stdinLine(writes[0]).blocks[0]?.text, "[Message sent 10:00]");

  // A notice about another notice has no line to join (the notice it names is folded into its
  // message's line), so it goes out on its own line rather than being skipped and lost.
  writes.length = 0;
  proc.sent.clear();
  proc.parked = "steer";
  await adapter.openTurn(
    {
      mode: "steer",
      proc: fakeProc(proc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [{ type: "text", text: "on it" }] },
          {
            id: "p3",
            role: "user",
            source: { kind: "user", rpcId: "rp3" },
            content: [{ type: "text", text: "the words" }],
          },
          {
            id: "n5",
            role: "user",
            source: { kind: "rummage-recall", form: "notice", messageId: "p3" },
            content: [{ type: "text", text: "<recall>a lead</recall>" }],
          },
          {
            id: "n6",
            role: "user",
            source: { kind: "lead-check", form: "notice", messageId: "n5" },
            content: [{ type: "text", text: "lead checked" }],
          },
        ]),
      ),
    },
    fakeProc(proc),
    prep,
  );
  assert.equal(writes.length, 2, "the message with its notice, then the notice about that notice");
  assert.equal(stdinLine(writes[1]).blocks[0]?.text, "lead checked");
  assert.deepEqual([...proc.sent].toSorted(), ["n5", "n6", "rp3"], "every key delivered");

  // A message spliced after dsh claimed the inbox (while its pre-step listeners ran, the process
  // not busy, so nothing wrote it) waits for the next park instead of the turn's end.
  const late = {
    ...idle,
    busy: true,
    sent: new Set<string>(),
    steerPending: true,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
  };

  const lateAdapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      agents: {
        get: () =>
          fakeAgent({
            inbox: {
              nextStep: [
                {
                  id: MessageId("q9"),
                  role: "user",
                  source: { kind: "user" },
                  content: [{ type: "text", text: "and the README" }],
                },
              ],
              replace: () => true,
              remove: () => true,
            },
          }),
      },
    }),
    Config({}),
  );

  await lateAdapter.openTurn(
    { mode: "steer", proc: fakeProc(late), options: opts("y", []) },
    fakeProc(late),
    prep,
  );
  assert.equal(late.steerPending, true, "a message still in the inbox re-arms the park");
  assert.equal(late.forwarded, 1);
  assert.equal(late.steers.get("q9")?.boundary, true, "and is on the card");
  console.log("boundary-steer ok");

  // A relay that comes back takes its name off the status row: the entry stays (the turn is still
  // running), only `relay` goes. And a step's end keeps the entry only when it parked the CLI.
  relayed.relays.set("r2", {
    type: "dsh_relay",
    id: "r2",
    name: "job_output",
    args: {},
    resolve: (v: RelayResult) => resolved.push(v.text),
    reject: () => {},
  });
  adapter.liveTurn.set("w", {
    at: 1,
    tool: true,
    relay: { name: "job_output", at: 1 },
  });
  await adapter.openTurn(
    {
      mode: "relay",
      proc: fakeProc(relayed),
      options: opts("w", []),
      results: [{ text: "done" }],
    },
    fakeProc(relayed),
    prep,
  );
  assert.equal(
    adapter.liveTurn.get("w")?.relay,
    undefined,
    "a relay that came back leaves the row",
  );
  assert.equal(adapter.liveTurn.get("w")?.tool, true, "and the turn's other figures stay");
  assert.equal(
    keepsLiveTurn("relayed"),
    true,
    "a step parked on a dsh tool keeps the row's figures",
  );
  assert.equal(keepsLiveTurn("parked"), true, "so does a step parked on a steer");
  assert.equal(keepsLiveTurn("finished"), false, "a finished turn drops them");
  assert.equal(keepsLiveTurn("ended"), false, "and so does a process that died under it");
}

// The steer card and a message carrying a file or image. The listener records it (`boundary` during
// a native tool, `relayed` during a dsh tool) with chips for the card; a hold takes it out of dsh's
// inbox without a CLI cancel and gives back its count; a save keeps every file and image and swaps
// only the words; and the turn writers never lose an image to the text-only paths.
{
  const file: FileBlock = {
    type: "file",
    attachment: { attachmentId: "sha256:abc", name: "a.zip", bytes: 3 },
  };

  const image: ImageBlock = {
    type: "image",
    attachment: { attachmentId: "sha256:def", mediaType: "image/png" },
  };

  const words = (text: string): TextBlock => ({ type: "text", text });
  const fileChip: SteerAttachment = { kind: "file", name: "a.zip", bytes: 3 };
  const imageChip: SteerAttachment = { kind: "image", bytes: 0 };

  assert.deepEqual(attachmentsOf("plain"), [], "a string content has none");
  assert.deepEqual(attachmentsOf([words("hi")]), [], "text alone has none");
  // An image block with no attachment, which dsh's type rules out, as it could come off the wire.
  const [bare] = wireMessages([{ role: "user", content: [{ type: "image" }] }]);
  assert.deepEqual(attachmentsOf(bare?.content), [], "a block without a reference");
  assert.deepEqual(
    attachmentsOf([file, image, words("x")]),
    [fileChip, imageChip],
    "named in block order; an image without a size reads 0",
  );

  // The listener.
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};
  let nextStep: Array<Message> = [];

  const listener = new ClaudeCodeAdapter(
    withoutAttachments(
      fakePluginContext({
        on(name: string, fn: (session: unknown, event: unknown) => void) {
          handlers[name] = fn;
        },
        agents: {
          get: () =>
            fakeAgent({
              inbox: { nextStep, replace: () => true, remove: () => true },
            }),
        },
      }),
    ),
    Config({}),
  );

  const writes: Array<string> = [];

  const native = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  listener.processes.set(registryKey("claude-code", "n"), fakeProc(native));

  const splice = (session: string, inserted: Array<object>, removedCount = 0) =>
    handlers["session/event"]?.(
      { id: session },
      {
        type: "agent/inbox/spliced",
        data: { target: "next-step", inserted, removedCount },
      },
    );

  /** A typed steer as dsh splices it; its user source carries the `rpcId`, which dsh's
   *  `MessageSource` type leaves out. */
  const typed = (id: string, blocks: Array<ContentBlock>): Message => {
    const source: MessageSource & { rpcId: string } = { kind: "user", rpcId: `r-${id}` };

    return { id: MessageId(id), role: "user", source, content: blocks };
  };

  splice("n", [typed("m1", [file, words("see")])]);
  assert.equal(writes.length, 0, "native, file and text: nothing over stdin");
  assert.deepEqual(native.steers.get("m1"), {
    key: "r-m1",
    text: "see",
    at: native.steers.get("m1")?.at,
    boundary: true,
    attachments: [fileChip],
  });
  assert.equal(native.forwarded, 1);
  assert.equal(native.steerPending, true, "native: the step parks at the next tool result");
  assert.deepEqual(listener.steersFor("n").waiting, [
    {
      id: "m1",
      text: "see",
      at: native.steers.get("m1")?.at,
      attachments: [fileChip],
    },
  ]);

  splice("n", [typed("m2", [image])]);
  assert.equal(native.steers.get("m2")?.text, "", "native, image alone: recorded with no words");
  assert.deepEqual(native.steers.get("m2")?.attachments, [imageChip]);
  assert.equal(native.forwarded, 2, "native, image alone: it parks too");

  splice("n", [
    {
      id: "m3",
      role: "user",
      source: { kind: "agent-message", form: "relay" },
      content: [file, words("report")],
    },
  ]);
  assert.equal(native.forwarded, 3, "a child's file parks the step");
  assert.equal(native.steers.has("m3"), false, "but is not the person's to edit");

  // An image block with no attachment, which dsh's own type rules out, so it is wire data here.
  splice("n", [
    {
      id: "m4",
      role: "user",
      source: { kind: "user", rpcId: "r-m4" },
      content: [{ type: "image" }, words("x")],
    },
  ]);
  assert.equal(writes.length, 0, "a block without a reference still cannot go over stdin");
  assert.equal(native.forwarded, 4, "so it parks");
  assert.equal("attachments" in (native.steers.get("m4") ?? {}), false, "and shows no chip");

  // dsh drops m2 some other way than a claim: the record goes and its count with it.
  nextStep = [inboxMessage("m1"), inboxMessage("m4")];
  splice("n", [], 1);
  assert.equal(native.steers.has("m2"), false, "the sweep follows dsh's inbox");
  assert.equal(native.forwarded, 3, "and gives back the dropped row's count");
  nextStep = [];
  splice("n", [], 2);
  assert.equal(native.steers.size, 0);
  assert.equal(native.forwarded, 1, "the child's message still counts");
  assert.equal(native.steerPending, true);
  native.forwarded = 1;
  native.steers.set("m6", { key: "r-m6", text: "", at: 6, boundary: true });
  splice("n", [], 1);
  assert.equal(native.forwarded, 0, "the last dropped row's count goes");
  assert.equal(native.steerPending, false, "and the park with it");
  // A save comes back through dsh's steer: the listener records it again, counted, as boundary.
  native.steers.clear();
  splice("n", [typed("m1", [file, words("new words")])]);
  assert.equal(native.steers.get("m1")?.boundary, true, "a saved message is listed again");
  assert.equal(native.forwarded, 1, "and parks again");
  assert.equal(native.steerPending, true);

  const relayed = {
    alive: true,
    busy: false,
    relays: new Map<string, RelayEvent>([["c1", pendingRelay("c1")]]),
    sent: new Set<string>(),
    steerPending: false,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  listener.processes.set(registryKey("claude-code", "d"), fakeProc(relayed));
  splice("d", [typed("m5", [image, words("look")])]);
  assert.deepEqual(relayed.steers.get("m5"), {
    key: "r-m5",
    text: "look",
    at: relayed.steers.get("m5")?.at,
    relayed: true,
    attachments: [imageChip],
  });
  assert.equal(relayed.forwarded, 0, "dsh tool: nothing counted, dsh staples it to the result");
  assert.equal(writes.length, 0);

  // The hold and the save.
  /** A fake dsh agent: its inbox's next-step list, what left it, and every message steered back. */
  const makeAgent = (pending: Array<Message>, onGet?: () => void) => {
    const removed: Array<string> = [];
    const steered: Array<{ id: string; content: ReadonlyArray<ContentBlock> }> = [];

    const agent = fakeAgent({
      inbox: {
        nextStep: pending,
        replace: () => true,
        remove(id: string) {
          removed.push(id);

          return true;
        },
      },
      steer(m: Message) {
        steered.push({ id: m.id, content: m.content });
      },
    });

    const adapter = new ClaudeCodeAdapter(
      fakePluginContext({
        on() {},
        agents: {
          get: () => {
            onGet?.();

            return agent;
          },
        },
      }),
      Config({}),
    );

    return { adapter, removed, steered };
  };

  /** A live process holding one `boundary` row, m1, carrying `blocks`. */
  const boundaryProc = (text: string, attachments: Array<SteerAttachment>) => {
    const written: Array<string> = [];

    const proc = {
      alive: true,
      busy: true,
      relays: new Map<string, RelayEvent>(),
      sent: new Set<string>(),
      steerPending: true,
      forwarded: 1,
      steers: new Map<string, WaitingSteer>([
        ["m1", { key: "r-m1", text, at: 1, boundary: true, attachments }],
      ]),
      write(line: string) {
        written.push(line);

        return true;
      },
    };

    return { proc, written };
  };

  {
    const { adapter, removed, steered } = makeAgent([typed("m1", [file, words("see")])]);
    const { proc, written } = boundaryProc("see", [fileChip]);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1"]), {
      ok: true,
      holdId: "m1",
      text: "see",
    });
    assert.equal(written.length, 0, "no cancel: the CLI never had it");
    assert.deepEqual(removed, ["m1"], "out of dsh's inbox");
    assert.equal(proc.forwarded, 0, "its count given back");
    assert.equal(proc.steerPending, false, "nothing left to park on");
    assert.deepEqual(adapter.steersFor("s1").held, [
      { id: "m1", text: "see", attachments: [fileChip] },
    ]);
    assert.deepEqual(await adapter.releaseHold("s1", "m1", { text: "new words" }), { ok: true });
    assert.deepEqual(steered, [{ id: "m1", content: [file, words("new words")] }], "file kept");
  }

  {
    const { adapter, steered } = makeAgent([typed("m1", [file, words("see")])]);
    const { proc } = boundaryProc("see", [fileChip]);
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    assert.deepEqual(await adapter.releaseHold("s1", "m1", { text: "  " }), {
      ok: true,
    });
    assert.deepEqual(steered, [{ id: "m1", content: [file] }], "blank words: the file alone");
  }

  {
    const { adapter, steered } = makeAgent([typed("m1", [words("first")])]);
    const { proc } = boundaryProc("first", []);
    proc.steers.set("m1", { key: "r-m1", text: "first", at: 1, relayed: true });
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    assert.deepEqual(await adapter.releaseHold("s1", "m1", { text: " " }), {
      ok: false,
      reason: "error",
      error: "There is nothing left to send.",
    });
    assert.equal(adapter.steersFor("s1").held.length, 1, "a refused blank save keeps the hold");
    assert.deepEqual(steered, []);
  }

  // Edit all over an image alone and a text: the editor opens on the words, the save keeps it.
  {
    const { adapter, steered } = makeAgent([typed("m1", [image]), typed("m2", [words("fix it")])]);
    const { proc } = boundaryProc("", [imageChip]);
    proc.forwarded = 2;
    proc.steers.set("m2", {
      key: "r-m2",
      text: "fix it",
      at: 2,
      relayed: true,
    });
    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    assert.deepEqual(await adapter.holdSteers("s1", ["m1", "m2"]), {
      ok: true,
      holdId: "m1",
      text: "fix it",
    });
    assert.equal(proc.forwarded, 1, "only the boundary row gave back a count");
    await adapter.releaseHold("s1", "m1", { text: "fixed" });
    assert.deepEqual(steered, [{ id: "m1", content: [image, words("fixed")] }]);
  }

  // A park during the hold's await clears the map and a new boundary steer counts itself: the stale
  // row must not spend that count.
  {
    const { proc } = boundaryProc("see", [fileChip]);

    const { adapter } = makeAgent([typed("m1", [file, words("see")])], () => {
      proc.steers.clear();
      proc.forwarded = 1;
      proc.steerPending = true;
      proc.steers.set("m9", {
        key: "r-m9",
        text: "late",
        at: 9,
        boundary: true,
      });
    });

    adapter.processes.set(registryKey(adapter.providerId, "s1"), fakeProc(proc));
    await adapter.holdSteers("s1", ["m1"]);
    assert.equal(proc.forwarded, 1, "the newer steer keeps its count");
    assert.equal(proc.steerPending, true, "and its park");
  }

  // The turn writers.
  const turnWrites: Array<string> = [];

  const withStore = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      attachments: {
        readImage: async (ref) => ({ data: new Uint8Array([0, 1, 2]), ref }),
      },
    }),
    Config({}),
  );

  const noStore = new ClaudeCodeAdapter(withoutAttachments(bareCtx()), Config({}));

  const turnProc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    parked: "steer" as "steer" | undefined,
    write(line: string) {
      turnWrites.push(line);

      return true;
    },
  };

  // openTurn reads only input and drops off the prep; the rest is the spawn path's.
  const prep: TurnPrep = {
    input: "{}",
    args: [],
    cwd: "/tmp",
    spec: emptySpec,
  };

  // continuationFor and openTurn read only the session id and the messages.
  const opts = (sessionId: string, messages: Array<LooseMessage>) =>
    turnOptions(sessionId, { messages: wireMessages(messages) });

  /** The content blocks of the nth stdin line. */
  const blocksOf = (n: number) => stdinLine(turnWrites[n]).blocks;

  await noStore.openTurn(
    {
      mode: "steer",
      proc: fakeProc(turnProc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [words("on it")] },
          {
            role: "user",
            source: { kind: "user", rpcId: "r-img" },
            content: [image],
          },
        ]),
      ),
    },
    fakeProc(turnProc),
    prep,
  );
  assert.equal(turnWrites.length, 1, "steer mode, image alone: written, not skipped");
  assert.equal(blocksOf(0).length, 1);
  assert.match(
    stdinLine(turnWrites[0]).blocks[0]?.text ?? "",
    /^\[Image .*: not in this message/,
    "never an empty text block",
  );
  assert.ok(turnProc.sent.has("r-img"));

  turnWrites.length = 0;
  const resolved: Array<string> = [];
  const waited: Array<number> = [];

  turnProc.relays = new Map([
    [
      "c1",
      {
        type: "dsh_relay",
        id: "c1",
        name: "job_output",
        args: {},
        resolve: (v: RelayResult) => resolved.push(v.text),
        reject: () => {},
      },
    ],
  ]);
  await withStore.openTurn(
    {
      mode: "relay",
      proc: fakeProc(turnProc),
      options: opts(
        "s",
        messageList([
          { role: "assistant", content: [words("waiting")] },
          {
            role: "user",
            source: { kind: "user", rpcId: "r-look" },
            content: [image, words("look")],
          },
          {
            role: "user",
            source: { kind: "user", rpcId: "r-also" },
            content: [words("also this")],
          },
          {
            role: "user",
            id: "m-lead",
            source: { kind: "agent-message", form: "relay" },
            content: [words("lead says pause")],
          },
          {
            role: "user",
            source: { kind: "user", rpcId: "r-path" },
            content: [words("/tmp/abc is the folder")],
          },
          {
            role: "user",
            id: "m-job",
            source: { kind: "job", form: "notice" },
            content: [words("job j2 finished")],
          },
        ]),
      ),
      results: [{ text: "job done" }],
    },
    fakeProc({
      ...turnProc,
      taken: async () => {
        waited.push(resolved.length);
      },
    }),
    prep,
  );
  assert.equal(turnWrites.length, 3, "relay mode: what a person or an agent says goes over stdin");
  assert.deepEqual(waited, [0, 0, 0], "and Claude has each one before the tool's result goes back");
  assert.match(String(blocksOf(1)[0]?.text), /also this/);
  assert.match(String(blocksOf(2)[0]?.text), /lead says pause/);
  const relayBlocks = blocksOf(0);
  assert.ok(String(relayBlocks[0]?.text).startsWith("look"), "its words with it");
  assert.equal(relayBlocks[1]?.type, "image", "and its image inline");
  assert.ok(turnProc.sent.has("r-look"));
  assert.equal(resolved.length, 1);
  assert.ok(resolved[0]?.includes("job j2 finished"), "dsh's own notice rides the result");
  assert.ok(resolved[0]?.includes("/tmp/abc is the folder"), "the CLI would hold a slash back");
  assert.doesNotMatch(resolved[0] ?? "", /also this|lead says pause/, "read once, not twice");
  assert.equal(
    resolved[0]?.includes("look"),
    false,
    "the image steer's words are not repeated there",
  );
  console.log("steer-card attachments ok");
}

// A file or image steer during a native tool goes over stdin at once when dsh can name the file
// and load the image: the CLI takes it with the tool's result, like a text steer, and the card
// lists it as a stdin row (its uuid, so Edit cancels it in the CLI). Without that, it waits for
// the boundary as before.
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  // The handle text says "handle" only when the adapter calls `fileRequestText` as a method of
  // `ctx.llm`, the way dsh's own service runs with its `this`.
  const ctx: PluginContext = fakePluginContext({
    on(name: string, fn: (session: unknown, event: unknown) => void) {
      handlers[name] = fn;
    },
    llm: {
      fileRequestText(ref) {
        return `[File "${ref.name}" ${this === ctx.llm ? "handle" : "unbound"}]`;
      },
    },
    attachments: {
      readImage: async (ref) => ({ data: new Uint8Array([0, 1, 2]), ref }),
    },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  const writes: Array<string> = [];

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    forwarded: 0,
    steers: new Map<string, WaitingSteer>(),
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  adapter.processes.set(registryKey("claude-code", "n"), fakeProc(proc));

  const splice = (id: string, content: Array<object>) =>
    handlers["session/event"]?.(
      { id: "n" },
      {
        type: "agent/inbox/spliced",
        data: {
          target: "next-step",
          inserted: [
            {
              id,
              role: "user",
              source: { kind: "user", rpcId: `r-${id}` },
              content,
            },
          ],
        },
      },
    );

  /** The content blocks of the nth stdin line, and its uuid. */
  const lineOf = (n: number) => stdinLine(writes[n]);

  /** Waits up to two seconds for the nth stdin line: an image steer saves a copy to disk first,
   *  which a loaded machine (the gate runs eight test files at once) can take past a fixed 10 ms. */
  const written = async (n: number) => {
    for (let i = 0; i < 400 && writes.length < n; i++) {
      await sleep(5);
    }
  };

  splice("m1", [
    {
      type: "file",
      attachment: { attachmentId: "sha256:abc", name: "a.zip", bytes: 3 },
    },
    { type: "text", text: "see" },
  ]);
  assert.ok(proc.sent.has("r-m1"), "marked sent at once, so a park during the load skips it");
  assert.equal(proc.steerPending, true, "the step still parks, so dsh draws it in the chat");
  assert.equal(proc.forwarded, 1);
  await written(1);
  assert.equal(writes.length, 1, "file and text: written live");
  const fileLine = lineOf(0);
  assert.equal(
    fileLine.blocks[0]?.text,
    '[File "a.zip" handle]\nsee',
    "the file as dsh's own handle text, called on the runtime, then the words",
  );
  assert.deepEqual(proc.steers.get("m1"), {
    uuid: fileLine.uuid,
    key: "r-m1",
    text: "see",
    at: proc.steers.get("m1")?.at,
    attachments: [{ kind: "file", name: "a.zip", bytes: 3 }],
  });

  splice("m2", [
    {
      type: "image",
      attachment: { attachmentId: "sha256:def", mediaType: "image/png" },
    },
  ]);
  await written(2);
  const imageLine = lineOf(1).blocks;
  assert.equal(imageLine[1]?.type, "image", "an image alone: written live with its bytes");
  assert.ok(String(imageLine[0]?.text).includes('saved at "'), "and its saved-copy note");
  assert.equal(proc.steers.get("m2")?.uuid, lineOf(1).uuid, "listed as a stdin row");

  // A park while the image loads: the CLI's queue is taken, so no row is left behind.
  proc.steerPending = false;
  splice("m3", [
    {
      type: "image",
      attachment: { attachmentId: "sha256:fed", mediaType: "image/png" },
    },
  ]);
  proc.steerPending = false;
  await written(3);
  assert.equal(writes.length, 3, "still written");
  assert.equal(proc.steers.has("m3"), false, "but not listed once a park has passed");

  // A dsh that cannot name the file: it waits for the boundary, as before.
  const old = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers.old = fn;
      },
    }),
    Config({}),
  );

  const oldProc = {
    ...proc,
    sent: new Set<string>(),
    steers: new Map(),
    forwarded: 0,
  };

  old.processes.set(registryKey("claude-code", "o"), fakeProc(oldProc));
  handlers.old?.(
    { id: "o" },
    {
      type: "agent/inbox/spliced",
      data: {
        target: "next-step",
        inserted: [
          {
            id: "m4",
            role: "user",
            source: { kind: "user", rpcId: "r-m4" },
            content: [
              {
                type: "file",
                attachment: {
                  attachmentId: "sha256:abc",
                  name: "a.zip",
                  bytes: 3,
                },
              },
            ],
          },
        ],
      },
    },
  );
  await until(() => oldProc.steers.size > 0);
  assert.equal(oldProc.sent.size, 0, "no fileRequestText: not marked sent");
  assert.equal(oldProc.steers.get("m4")?.boundary, true, "listed as waiting for the boundary");

  // A load that throws leaves it to the boundary rather than marked sent and lost.
  const throwing = new ClaudeCodeAdapter(
    fakePluginContext({
      on(name: string, fn: (session: unknown, event: unknown) => void) {
        handlers.throwing = fn;
      },
      attachments: {
        readImage: async (ref) => ({ data: new Uint8Array([0]), ref }),
      },
    }),
    Config({}),
  );

  throwing.loadImages = async () => {
    throw new Error("store gone");
  };

  const throwProc = {
    ...proc,
    sent: new Set<string>(),
    steers: new Map(),
    forwarded: 0,
  };

  throwing.processes.set(registryKey("claude-code", "t"), fakeProc(throwProc));
  handlers.throwing?.(
    { id: "t" },
    {
      type: "agent/inbox/spliced",
      data: {
        target: "next-step",
        inserted: [
          {
            id: "m5",
            role: "user",
            source: { kind: "user", rpcId: "r-m5" },
            content: [
              {
                type: "image",
                attachment: {
                  attachmentId: "sha256:x",
                  mediaType: "image/png",
                },
              },
            ],
          },
        ],
      },
    },
  );
  await until(() => throwProc.steerPending && !throwProc.sent.has("r-m5"));
  assert.equal(throwProc.sent.has("r-m5"), false, "a failed load is not left marked sent");
  assert.equal(throwProc.steerPending, true, "and the park still delivers it");
  console.log("live attachment steers ok");
}

// An attachment follows its turn to the box. dsh saves a file on this PC and names that path in
// the handle; a claude on another box cannot read it, so the file is copied over and the handle
// takes the far path. The handle text is dsh-llm's `fileHandleText`, byte for byte.
{
  const tail =
    " Read that path with your file tools when its contents are needed; copy it to a writable location before modifying it.]";

  const handle = (name: string, sha: string, path: string) =>
    `[File ${JSON.stringify(name)} (34 bytes, sha256:${sha}): verbatim read-only copy saved at ${JSON.stringify(path)}.${tail}`;

  const blind =
    '[File "c.bin" (9 bytes, sha256:0badf00d) was uploaded, but the current execution environment cannot access a readable path.]';

  const odd = String.raw`/store/we"ird\dir/b.pdf`;
  const text = `see these\n${handle("a.zip", "abc12345", "/store/aa")}\nand ${handle("sub/b.pdf", "def67890", odd)}\n${blind}\n${handle("a.zip", "abc12345", "/store/aa")}`;

  const copies: Array<Array<string>> = [];

  const copy = async (local: string, name: string) => {
    copies.push([local, name]);

    return `/far/att/${name}`;
  };

  const moved = await relayFileHandles(text, copy);
  assert.deepEqual(
    copies,
    [
      ["/store/aa", "abc12345-a.zip"],
      [odd, "def67890-b.pdf"],
    ],
    "each file is copied once, under its sha and the last segment of its name",
  );
  assert.equal(
    moved,
    `see these\n${handle("a.zip", "abc12345", "/far/att/abc12345-a.zip")}\nand ${handle("sub/b.pdf", "def67890", "/far/att/def67890-b.pdf")}\n${blind}\n${handle("a.zip", "abc12345", "/far/att/abc12345-a.zip")}`,
    "every handle names the far path, and nothing else in the text moved",
  );

  // One file that will not copy keeps its handle; the others still move.
  const warned: Array<string> = [];

  const partly = await relayFileHandles(
    text,
    async (local, name) => {
      if (local === odd) {
        throw new Error("far: Permission denied");
      }

      return `/far/att/${name}`;
    },
    (_level, message) => warned.push(message),
  );

  assert.ok(partly.includes(JSON.stringify(odd)), "a failed copy leaves its handle as it was");
  assert.ok(partly.includes('"/far/att/abc12345-a.zip"'), "and the other handle still moves");
  assert.equal(warned.length, 1, "the failure is logged once");
  assert.match(warned[0] ?? "", /Permission denied/);

  // No handle, no copy, and the very same string back.
  copies.length = 0;
  const plain = `nothing attached\n${blind}`;
  assert.equal(await relayFileHandles(plain, copy), plain);
  assert.equal(copies.length, 0, "the no-path form of the handle is not a file to copy");

  // Through the adapter, at a step boundary on an ssh box: the file's handle and the image's saved
  // copy both reach the box, under the short cap, and a second steer copies nothing again.
  const writes: Array<string> = [];

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      attachments: {
        readImage: async (ref) => ({ data: new Uint8Array([0, 1, 2]), ref }),
      },
    }),
    Config({ sshHost: "far" }),
  );

  const sent: Array<{ host: string; local: string; name: string; capMs: number }> = [];
  adapter.copyToBox = async (host, local, name, capMs) => {
    sent.push({ host, local, name, capMs });

    return `/home/far/att/${name}`;
  };

  const proc = {
    alive: true,
    busy: true,
    relays: new Map<string, RelayEvent>(),
    sent: new Set<string>(),
    steerPending: false,
    parked: "steer" as "steer" | undefined,
    write(line: string) {
      writes.push(line);

      return true;
    },
  };

  // openTurn reads only input and drops off the prep; the rest is the spawn path's.
  const prep: TurnPrep = {
    input: "{}",
    args: [],
    cwd: "/tmp",
    spec: emptySpec,
  };

  // continuationFor and openTurn read only the session id and the messages.
  const opts = (sessionId: string, messages: Array<LooseMessage>) =>
    turnOptions(sessionId, { messages: wireMessages(messages) });

  const steer = (rpcId: string) =>
    adapter.openTurn(
      {
        mode: "steer",
        proc: fakeProc(proc),
        options: opts(
          "box-steer",
          messageList([
            { role: "assistant", content: [{ type: "text", text: "on it" }] },
            {
              role: "user",
              source: { kind: "user", rpcId },
              content: [
                {
                  type: "text",
                  text: handle("a.zip", "abc12345", "/store/aa"),
                },
                {
                  type: "image",
                  attachment: {
                    attachmentId: "sha256:feed01",
                    mediaType: "image/png",
                  },
                },
              ],
            },
          ]),
        ),
      },
      fakeProc(proc),
      prep,
    );

  await steer("b1");
  assert.equal(writes.length, 1, "on a box: one write");
  assert.ok(
    writes[0]?.includes(String.raw`\"/home/far/att/abc12345-a.zip\"`),
    "on a box: the file handle names the far path",
  );
  assert.ok(
    writes[0]?.includes(String.raw`saved at \"/home/far/att/feed01.png\"`),
    "on a box: the image note names the far copy",
  );
  assert.ok(!writes[0]?.includes("/store/aa"), "on a box: this PC's path is gone from the line");
  assert.deepEqual(
    sent.map((s) => [s.host, s.name, s.capMs]),
    [
      ["far", "abc12345-a.zip", 30_000],
      ["far", "feed01.png", 30_000],
    ],
    "both go to the turn's box under the step-boundary cap",
  );
  await steer("b2");
  assert.equal(sent.length, 2, "what is already on the box is not copied again");
  assert.ok(
    writes[1]?.includes("/home/far/att/abc12345-a.zip"),
    "and is still named by its far path",
  );
  console.log("attachments-to-box ok");
}

// Capacity on both reads: prepareCall feeds the context ring and resolveModel feeds
// dsh-compaction-basic, whose model-switch check (dsh 0.2.2-alpha.2) fails the request, message
// and all, when the target reports no capacity. Identity and reasoning agree on both.
{
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));
  const prepared = await adapter.prepareCall("claude-code", "claude-opus-5");
  const resolved = await adapter.resolveModel("claude-code", "claude-opus-5");
  assert.ok((prepared.model.context?.contextWindow ?? 0) > 0, "prepareCall reports capacity");
  assert.deepEqual(
    resolved.context,
    prepared.model.context,
    "resolveModel reports the same capacity, so a model switch can be priced",
  );
  assert.equal(resolved.id, prepared.model.id);
  assert.deepEqual(resolved.reasoning, prepared.model.reasoning);
  assert.equal(typeof prepared.stream, "function");
  console.log("capacity-split ok");
}

// elicitation: schema properties become dsh questions; answers become the accept content.
{
  const request = {
    mcp_server_name: "srv",
    display_name: "Server",
    message: "Tell me about it",
    mode: "form",
    requested_schema: {
      type: "object",
      properties: {
        name: { type: "string", title: "Your name" },
        size: { type: "string", enum: ["s", "m", "l"] },
        ok: { type: "boolean", description: "Proceed?" },
        count: { type: "integer" },
      },
    },
  };

  const qs = elicitationQuestions(request, "r1")!;
  assert.equal(qs.length, 4);
  assert.deepEqual(qs[0], {
    id: "r1:name",
    header: "Server",
    question: "Your name",
    options: [],
    multiSelect: false,
    detail: "Tell me about it",
  });
  assert.deepEqual(qs[1]!.options, [{ label: "s" }, { label: "m" }, { label: "l" }]);
  assert.deepEqual(qs[2]!.options, [{ label: "Yes" }, { label: "No" }]);
  assert.equal(qs[3]!.question, "count");

  const result = elicitationResult(
    request,
    {
      answers: [
        { id: "r1:name", custom: "Ada" },
        { id: "r1:size", selected: ["m"] },
        { id: "r1:ok", selected: ["No"] },
        { id: "r1:count", custom: "3" },
      ],
    },
    "r1",
  );

  assert.deepEqual(result, {
    action: "accept",
    content: { name: "Ada", size: "m", ok: false, count: 3 },
  });
  assert.deepEqual(elicitationResult(request, { answers: [] }, "r1"), {
    action: "cancel",
  });
  assert.equal(
    elicitationQuestions({ ...request, mode: "url", url: "https://x" }, "r2"),
    undefined,
  );
  assert.equal(elicitationQuestions({ mcp_server_name: "srv" }, "r3"), undefined, "no schema");

  // Choices with titles, several choices at once, and a typed answer to a yes or no: the server gets
  // the values and the types its schema names, not the words on the buttons.
  const choices: Parameters<typeof elicitationQuestions>[0] = {
    requested_schema: {
      type: "object",
      properties: {
        color: {
          type: "string",
          oneOf: [
            { const: "r", title: "Red" },
            { const: "g", title: "Green" },
          ],
        },
        tags: { type: "array", items: { type: "string", enum: ["a", "b", "c"] } },
        sizes: {
          type: "array",
          items: { anyOf: [{ const: "x", title: "Extra" }, { const: "y" }] },
        },
        old: { type: "string", enum: ["1", "2"], enumNames: ["One", "Two"] },
        ok: { type: "boolean" },
        sure: { type: "boolean" },
      },
    },
  };

  const asked = elicitationQuestions(choices, "r4") ?? [];
  assert.deepEqual(
    asked.map((q) => [q.multiSelect, ...q.options.map((o) => o.label)]),
    [
      [false, "Red", "Green"],
      [true, "a", "b", "c"],
      [true, "Extra", "y"],
      [false, "One", "Two"],
      [false, "Yes", "No"],
      [false, "Yes", "No"],
    ],
  );
  assert.deepEqual(
    elicitationResult(
      choices,
      {
        answers: [
          { id: "r4:color", selected: ["Green"] },
          { id: "r4:tags", selected: ["a", "c"] },
          { id: "r4:sizes", selected: ["Extra"], custom: "y" },
          { id: "r4:old", selected: ["Two"] },
          { id: "r4:ok", selected: [], custom: "yes" },
          { id: "r4:sure", selected: [], custom: "what is this?" },
        ],
      },
      "r4",
    ),
    {
      action: "accept",
      content: { color: "g", tags: ["a", "c"], sizes: ["x", "y"], old: "2", ok: true },
    },
    "words that are neither yes nor no are not sent as a no",
  );

  // Numbers go back as numbers in a list too, and in a field that may be left empty, in both ways a
  // schema says so. A word that is no number is left out, for the server to refuse.
  const numbers: ElicitationRequest = {
    requested_schema: {
      type: "object",
      properties: {
        ports: { type: "array", items: { type: "integer" } },
        picks: { type: "array", items: { type: "integer", enum: [1, 2] } },
        maybe: { type: ["integer", "null"] },
        optional: { anyOf: [{ type: "number" }, { type: "null" }], title: "Ratio" },
        list: { anyOf: [{ type: "array", items: { type: "integer" } }, { type: "null" }] },
        flag: { type: ["boolean", "null"] },
        either: { type: ["string", "integer"] },
        none: { type: "array", items: { type: "integer" } },
      },
    },
  };

  const numeric = elicitationQuestions(numbers, "r6") ?? [];
  assert.equal(numeric[3]?.question, "Ratio");
  assert.equal(numeric[4]?.multiSelect, true);
  assert.deepEqual(
    numeric[5]?.options.map((o) => o.label),
    ["Yes", "No"],
  );
  assert.deepEqual(
    elicitationResult(
      numbers,
      {
        answers: [
          { id: "r6:ports", custom: "80, 443, web" },
          { id: "r6:picks", selected: ["2"] },
          { id: "r6:maybe", custom: "5" },
          { id: "r6:optional", custom: "2.5" },
          { id: "r6:list", custom: "7" },
          { id: "r6:flag", selected: ["No"] },
          { id: "r6:either", custom: "5" },
          { id: "r6:none", custom: "web" },
        ],
      },
      "r6",
    ),
    {
      action: "accept",
      content: {
        ports: [80, 443],
        picks: [2],
        maybe: 5,
        optional: 2.5,
        list: [7],
        flag: false,
        either: "5",
      },
    },
  );

  // A choice whose value is null is an answer too, also when it is the only one.
  const nulls: ElicitationRequest = {
    message: "Pick",
    requested_schema: {
      type: "object",
      properties: {
        plain: { type: ["integer", "null"], enum: [1, 2, null] },
        titled: {
          type: ["string", "null"],
          oneOf: [{ const: "a" }, { const: null, title: "None" }],
        },
        list: { type: "array", items: { type: ["integer", "null"], enum: [1, null] } },
      },
    },
  };

  assert.deepEqual(
    elicitationResult(nulls, { answers: [{ id: "r7:plain", selected: ["null"] }] }, "r7"),
    { action: "accept", content: { plain: null } },
  );
  assert.deepEqual(
    elicitationResult(
      nulls,
      {
        answers: [
          { id: "r7:titled", selected: ["None"] },
          { id: "r7:list", selected: ["1", "null"] },
        ],
      },
      "r7",
    ),
    { action: "accept", content: { titled: null, list: [1, null] } },
  );

  // A form with no fields asks only for a yes; it used to be declined with nobody asked.
  const confirm = { message: "Delete it?", requested_schema: { type: "object", properties: {} } };
  const [only] = elicitationQuestions(confirm, "r5") ?? [];
  assert.equal(only?.question, "Delete it?");

  const say = (selected: Array<string>) =>
    elicitationResult(confirm, { answers: [{ id: only?.id ?? "", selected }] }, "r5");

  assert.deepEqual(say(["Yes"]), { action: "accept", content: {} });
  assert.deepEqual(say(["No"]), { action: "decline" });
  assert.deepEqual(say([]), { action: "cancel" });
  console.log("elicitation ok");
}

// The bridged rename decides dsh's title without a session: the handler builds `/${cmd}${rawInput}`,
// so rawInput normally carries the leading space.
{
  assert.equal(renameTitle("rename", " Ada"), "Ada");
  assert.equal(renameTitle("name", " Ada Lovelace "), "Ada Lovelace");
  assert.equal(renameTitle("rename", ""), undefined, "empty goes to Claude unchanged");
  assert.equal(renameTitle("rename", "   "), undefined, "whitespace only is not a title");
  assert.equal(renameTitle("compact", " Ada"), undefined, "only rename sets dsh's title");
  console.log("renameTitle ok");
}

// mcpToolsByServer: the init frame's tool ids are split back onto the servers that contribute
// them, matching a normalized form so a name the CLI could not put in an id still lands.
{
  const byServer = mcpToolsByServer(
    ["dsh", "my server.v2", "svc:api", "gh", "gh_api", "İstanbul"],
    [
      "Bash",
      "mcp__dsh__job_output",
      "mcp__dsh__bash",
      "mcp__my_server_v2__search",
      "mcp__svc_api__list",
      "mcp__gh__issue",
      "mcp__gh_api__request",
      "mcp__nobody__ghost",
      "mcp___stanbul__weather",
    ],
  );

  assert.deepEqual(byServer.get("dsh"), ["bash", "job_output"], "sorted, prefix stripped");
  assert.deepEqual(byServer.get("my server.v2"), ["search"], "space and dot normalized");
  assert.deepEqual(byServer.get("svc:api"), ["list"], "colon normalized");
  assert.deepEqual(byServer.get("gh"), ["issue"], "shorter name keeps only its own tool");
  assert.deepEqual(byServer.get("gh_api"), ["request"], "longest matching name wins");
  assert.equal(byServer.has("nobody"), false, "an unknown server is dropped, not invented");
  assert.deepEqual(
    byServer.get("İstanbul"),
    ["weather"],
    "a name whose case fold changes length keeps the bare tool intact",
  );
  assert.deepEqual([...mcpToolsByServer([], []).keys()], [], "no servers, no entries");
  assert.deepEqual(mcpToolsByServer(["dsh"], []).get("dsh"), [], "a server with no tools is empty");
  console.log("mcp-tools-by-server ok");
}

// A finished list is not restored onto a new message; anything still open, or of a shape the log
// did not promise, is.
{
  assert.equal(hasPendingTodo([{ status: "completed" }, { status: "completed" }]), false);
  assert.equal(hasPendingTodo([{ status: "completed" }, { status: "in_progress" }]), true);
  assert.equal(hasPendingTodo([{ status: "pending" }]), true);
  assert.equal(hasPendingTodo(["a string is not a todo we can read"]), true);
  assert.equal(hasPendingTodo([]), false, "an empty list has nothing outstanding");
}

// Auto mode's classifier refusal ends the turn with its own notice, reasons named and deduped,
// and does not count as a "needed approval" denial, whose advice (Full Access) would not help.
{
  const t = new Translator();

  const refusal = (why: string) =>
    `Permission for this action was denied by the Claude Code auto mode classifier. Reason: [${why}]. If you have other tasks, continue.`;

  t.toolResults(
    [
      {
        type: "tool_result",
        tool_use_id: "a",
        is_error: true,
        content: refusal("Exfil Scouting"),
      },
    ],
    null,
  );
  t.toolResults(
    [
      {
        type: "tool_result",
        tool_use_id: "b",
        is_error: true,
        content: refusal("Exfil Scouting"),
      },
    ],
    null,
  );
  t.toolResults(
    [
      {
        type: "tool_result",
        tool_use_id: "c",
        is_error: true,
        content: refusal("Code from External"),
      },
    ],
    null,
  );

  const out = t.translate({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "",
  });

  const text =
    out.flatMap((e) => (e.type === "text-delta" ? [e.text] : [])).join("") || JSON.stringify(out);

  assert.ok(
    text.includes("Auto mode blocked 3 tool calls (Exfil Scouting, Code from External)"),
    text,
  );
  assert.ok(!text.includes("needed approval"), "the manual-mode advice stays out");
}

// Images are named by path after the prompt: the note carries the copy the adapter kept (with an
// extension, so Read treats it as an image), its name and size, and an image without a copy says
// nothing rather than pointing nowhere.
{
  const turns: Array<LooseMessage> = [
    {
      role: "user",
      content: [
        { type: "text", text: "look" },
        {
          type: "image",
          attachment: {
            attachmentId: "sha256:abc",
            mediaType: "image/png",
            width: 4,
            height: 2,
            name: "logo.png",
          },
        },
        {
          type: "image",
          attachment: { attachmentId: "sha256:def", mediaType: "image/png" },
        },
      ],
    },
  ];

  const notes = attachmentNotes(turns, [
    {
      mediaType: "image/png",
      data: "",
      attachmentId: "sha256:abc",
      path: "/state/attachments/abc.png",
    },
    { mediaType: "image/png", data: "aa", attachmentId: "sha256:def" },
  ]);

  assert.ok(notes.includes('"/state/attachments/abc.png"'), "the note names the kept copy");
  assert.ok(notes.includes('"logo.png"') && notes.includes("4x2px"), "name and size ride along");
  assert.ok(!notes.includes("sha256:def"), "an image with no copy gets no note");
  assert.ok(notes.includes("shown above"), "a small image was inlined, the note says so");
  assert.equal(attachmentNotes([{ role: "user", content: "plain" }], []), "");

  // An image that did not load (deleted from dsh's store, or past the newest 20) is not in the
  // message at all; Claude used to read "(see attached)" with nothing attached and no word of it.
  const lost = attachmentNotes(turns, [
    { mediaType: "image/png", data: "aa", attachmentId: "sha256:abc" },
  ]);

  assert.match(lost, /^\[Image \(sha256:def\): not in this message/);

  // Over 2000px on a side the image rides by path only: the stdin line carries no image block
  // (the API refuses it once the conversation holds many images) and the note says to Read it.
  const wide: Array<LooseMessage> = [
    {
      role: "user",
      content: [
        { type: "text", text: "look" },
        {
          type: "image",
          attachment: {
            attachmentId: "sha256:wide",
            mediaType: "image/png",
            width: 2884,
            height: 156,
          },
        },
      ],
    },
  ];

  const wideNote = attachmentNotes(wide, [
    {
      mediaType: "image/png",
      data: "",
      attachmentId: "sha256:wide",
      path: "/state/wide.png",
    },
  ]);

  assert.ok(wideNote.includes("not shown inline") && wideNote.includes("2000px"), wideNote);
  assert.ok(wideNote.includes('"/state/wide.png"'), "the note still names the copy to Read");

  const byPath = pathIn(
    JSON.parse(buildInput("look", [{ mediaType: "image/png", data: "" }])),
    "message",
    "content",
  );

  assert.deepEqual(
    Array.isArray(byPath) ? byPath.map((b) => pathIn(b, "type")) : byPath,
    ["text"],
    "an image with no data adds no block to the stdin line",
  );
}

// MCP headers name the server: a plugin-mounted server drops the `plugin_` prefix and the doubled
// plugin/server word, a plain one keeps its name, and a native tool is untouched.
{
  const head = (name: string) => formatToolCall(name, "{}").split("\n")[0]!.replace("\u2060", "");
  assert.equal(
    head("mcp__plugin_context-mode_context-mode__ctx_search"),
    "◆ context-mode · ctx_search",
  );
  assert.equal(
    head("mcp__plugin_claude-mem_mcp-search__search"),
    "◆ claude-mem_mcp-search · search",
  );
  assert.equal(head("mcp__serena__find_symbol"), "◆ serena · find_symbol");
  assert.equal(head("bash").startsWith("❯ Bash"), true);
}

// The status row's figure climbs across the turn: each `message_delta` reports the message it
// closes, so the translator sums them, and the result frame's total closes the turn.
{
  const seen: Array<{ thinking?: number; thinkingOpen?: boolean; output?: number }> = [];
  const t = new Translator({ onProgress: (p) => seen.push(p) });
  t.partial({ type: "message_delta", usage: { output_tokens: 600 } });
  t.partial({ type: "message_delta", usage: { output_tokens: 250 } });
  t.partial({ type: "message_start", message: { id: "m3" } });
  t.partial({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking" },
  });
  t.translate({
    type: "system",
    subtype: "thinking_tokens",
    estimated_tokens: 1200,
  });
  t.partial({ type: "content_block_stop", index: 0 });
  t.partial({ type: "content_block_stop", index: 0 }); // a second stop for a closed block says nothing
  t.partial({ type: "message_delta", usage: { output_tokens: 1300 } });
  assert.deepEqual(
    seen,
    [
      { output: 600 },
      { output: 850 },
      { thinkingOpen: true, mode: "thinking" },
      { thinking: 1200 },
      { thinkingOpen: false },
      { output: 2150 },
    ],
    "output is the running sum for the turn; thinking is open from the block's start to its stop",
  );
}

// The token counter stands in for thinking that never shows a word. It opens at the first mark, adds a
// fresh line at each mark after it (no arrow chain — dsh's Think summary follows the end, so the latest
// line shows collapsed), stays quiet while thinking text is streaming, and closes with the block it
// stood in for.
{
  const think = (t: Translator, total: number) =>
    t.translate({
      type: "system",
      subtype: "thinking_tokens",
      estimated_tokens: total,
    });

  const t = new Translator();
  t.partial({ type: "message_start" });
  t.partial({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking" },
  });
  assert.deepEqual(think(t, 400), [], "below the first mark nothing draws");
  const open = think(t, 1200);
  assert.equal(open[0]?.type, "block-start");
  assert.equal(chunkOf(open[0], "block-start").blockType, "reasoning");
  assert.equal(deltaTextOf(open[1]), "~1.2k tokens");
  assert.deepEqual(think(t, 1900), [], "a frame short of the next mark is silent");
  assert.equal(deltaTextOf(think(t, 2100)[0]), "\n~2.1k tokens", "the mark adds a fresh line");
  assert.deepEqual(think(t, 4999), []);
  assert.equal(
    deltaTextOf(think(t, 26_000)[0]),
    "\n~26k tokens",
    "past the ladder it repeats every 20k",
  );
  const closed = t.partial({ type: "content_block_stop", index: 0 });
  assert.equal(
    closed.length,
    1,
    "the counter and the silent block it stood in for close once, not twice",
  );
  assert.equal(closed[0]?.type, "block-end", "the thinking block ending closes the counter");
  assert.equal(blockTextOf(closed[0]), "~1.2k tokens\n~2.1k tokens\n~26k tokens");
  assert.equal(t.thinking, undefined);

  // Thinking whose text is streaming needs no counter, and an open one closes.
  const t2 = new Translator();
  t2.partial({ type: "message_start" });
  t2.partial({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking" },
  });
  think(t2, 1200);
  t2.partial({
    type: "content_block_delta",
    index: 0,
    delta: { thinking: "words" },
  });
  const hushed = think(t2, 5000);
  assert.equal(hushed[0]?.type, "block-end", "visible thinking closes the counter");
  assert.deepEqual(think(t2, 9000), [], "and it does not reopen");

  // A counter still open when the turn ends is closed by the result frame.
  const t3 = new Translator();
  t3.partial({ type: "message_start" });
  t3.partial({
    type: "content_block_start",
    index: 0,
    content_block: { type: "thinking" },
  });
  think(t3, 3000);
  const ended = t3.translate({ type: "result", subtype: "success", usage: {} });
  assert(
    ended.some((e: any) => e.type === "block-end"),
    "the result frame closes an open counter",
  );
  assert.equal(t3.thinking, undefined);

  assert.equal(tokensText(0), "0k");
  assert.equal(tokensText(1049), "1k", "one decimal below 10k, and a trailing .0 is dropped");
  assert.equal(tokensText(4640), "4.6k");
  assert.equal(tokensText(23_400), "23k", "no decimal above 10k");
  console.log("thinking-tokens ok");
}

// side_question answer decoding: both shapes the CLI returns, and the blank/absent cases.
{
  assert.equal(
    asideAnswerText({ response: "  the answer  " }),
    "the answer",
    "wrapped shape, trimmed",
  );
  assert.equal(asideAnswerText("bare string"), "bare string", "bare string shape");
  assert.equal(asideAnswerText({ response: "   " }), undefined, "blank answer is none");
  assert.equal(asideAnswerText({ response: null }), undefined, "declined answer is none");
  assert.equal(asideAnswerText(undefined), undefined, "no response is none");
  assert.equal(asideAnswerText({ other: "x" }), undefined, "missing response field is none");
  console.log("aside-answer-text ok");
}

// diffContext caps output at DIFF_CONTEXT_CAP, appends a truncated marker when files are dropped,
// and names each file with no-hunks/binary/untracked when it has no diff to paste.
{
  const longLine = "x".repeat(4500);

  const makeDiff = (count: number): WorkspaceDiff => ({
    filesCount: count,
    linesAdded: count,
    linesRemoved: 0,
    files: Array.from({ length: count }, (_, i) => ({
      path: `file_${String(i).padStart(3, "0")}.ts`,
      added: 1,
      removed: 0,
      binary: false,
      untracked: false,
      hunks: [{ oldStart: 1, newStart: 1, lines: [longLine] }],
    })),
  });

  // 300 files each push past the cap; the reply stops before the 8th and appends a marker whose N
  // matches the number of `--- ` headers in the output.
  const diff300 = makeDiff(300);
  const out300 = diffContext(diff300, "");
  // Each file is one 4_500-byte line plus its header, so seven fit under 32_000 and the eighth is
  // what breaks the cap. The literal is the point: derived from the output, the assertion would hold
  // for any number the function happened to produce.
  assert.equal((out300.match(/--- /g) ?? []).length, 7, "seven files fit under the cap");
  assert.ok(out300.length <= 32_000 + 4500 + 30, "300-file output stays under cap plus one file");
  assert.match(out300, /… diff truncated \(7 of 300 files\)/, "marker names the seven it sent");
  // Two files fit comfortably: no truncation marker at all.
  const diff2 = makeDiff(2);
  const out2 = diffContext(diff2, "");
  assert.ok(!/… diff truncated/.test(out2), "a two-file diff has no truncation marker");
  // Path-filtered: only the matching file goes out, no marker because it is not truncated.
  const outOne = diffContext(diff300, "file_001.ts");
  assert.ok(!/… diff truncated/.test(outOne));
  assert.ok(outOne.startsWith("--- file_001.ts\n"));
  console.log("diff-context ok");
}

// --- terminal turns: the watcher starts at a turn's end, reads past its baseline, marks the live
// process stale and opens a mirror turn; a remote box is not watched ---
{
  const fsp = await import("node:fs/promises");
  const { join: j } = await import("node:path");
  const home = tempDir("omc-home-");
  const cwd = j(home, "ws");
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.claudeHome = home;
  const path = (await a.transcriptLocation(cwd, "c1"))!.path;
  assert.equal(path, j(home, "projects", projectDirName(cwd), "c1.jsonl"));
  assert.equal(await a.transcriptLocation(cwd, undefined), undefined, "no session id");
  const row = (o: Record<string, JsonValue>) => JSON.stringify(o);
  const T = "2026-09-10T22:00:00.000Z";

  const user = (uuid: string, ep: string, content: JsonValue) =>
    row({
      type: "user",
      uuid,
      timestamp: T,
      entrypoint: ep,
      message: { role: "user", content },
    });

  const asst = (uuid: string, ep: string, text: string) =>
    row({
      type: "assistant",
      uuid,
      timestamp: T,
      entrypoint: ep,
      message: {
        id: uuid,
        role: "assistant",
        content: [{ type: "text", text }],
      },
    });

  a.terminalSync = true; // the mirror ships off; these cases are about what it does when on
  await a.watchTranscript("s1", cwd, "c1");
  assert.equal(a.watchers.has("s1"), false, "no file yet: nothing to watch");
  await fsp.mkdir(j(path, ".."), { recursive: true });
  await fsp.writeFile(path, `${user("d1", "dsh-oh-my-claude", "ours")}\n`);
  await a.watchTranscript("s1", cwd, "c1");
  const w = a.watchers.get("s1")!;
  // A first watch starts back in the tail rather than at the end of the file, so exchanges already
  // written are still ahead of the baseline and get mirrored. This file is shorter than that window,
  // so it starts at nothing; the scan below finds only our own rows and moves the baseline up.
  assert.equal(w.seen, 0, "a first watch starts back in the tail, not at the end");
  // Starting back in the tail means the watch fires a catch-up scan of its own. Let it finish, or it
  // is still holding `scanning` when the next scan runs and that one defers instead of doing the work.
  // Polled to the file's end rather than a fixed 50 ms, as in the archived block further down.
  const size1 = (await fsp.stat(path)).size;

  for (let i = 0; i < 100 && w.seen < size1; i++) {
    await sleep(20);
  }

  assert.equal(w.seen, size1, "and the catch-up scan moves it to the end");

  const sent: Array<Message> = [];

  // The test's agent only records followups; agentFor reads nothing else off it.
  a.agentFor = async () => ({
    agent: fakeAgent({
      followup: (m) => {
        sent.push(m);
      },
    }),
    how: "live",
  });
  const proc = fakeProc({ alive: true, staleContext: false, kill() {} });
  a.processes.set(registryKey("claude-code", "s1"), proc);
  await a.scanTranscript("s1");
  assert.equal(sent.length, 0, "nothing new: no turn opened");
  assert.equal(proc.staleContext, false, "the process is not stale");
  await fsp.appendFile(
    path,
    `${user("t1", "cli", "typed in a terminal")}\n${asst("t2", "cli", "answered there")}\n`,
  );
  await a.scanTranscript("s1");
  assert.equal(sent.length, 1, "a terminal exchange opens a mirror turn");
  assert.equal(firstText(sent[0]), "typed in a terminal", "the prompt is the user message");
  assert.equal(sent[0]!.source.kind, "user", "shown as the user's own bubble");
  assert.equal(a.mirrors.get("s1")!.inFlight!.id, sent[0]!.id, "the turn is matched by message id");
  assert.equal(proc.staleContext, true, "the live process is stale");
  assert.equal(w.seen, (await fsp.stat(path)).size, "the baseline moved past the exchange");
  await a.scanTranscript("s1");
  assert.equal(sent.length, 1, "the same exchange is not reported twice");
  // A second exchange waits while one is in flight, and goes out once that turn has been shown.
  await fsp.appendFile(path, `${user("t3", "cli", "second")}\n${asst("t4", "cli", "two")}\n`);
  await a.scanTranscript("s1");
  assert.equal(sent.length, 1, "queued behind the one in flight");
  a.mirrors.get("s1")!.inFlight = undefined;
  await a.pumpMirror("s1");
  assert.equal(sent.length, 2, "pumped once the turn is free");
  assert.equal(firstText(sent[1]), "second");
  // A mirror whose turn never opened is put back and sent again after the timeout.
  a.mirrors.get("s1")!.inFlight!.at = 0;
  await a.pumpMirror("s1");
  assert.equal(sent.length, 3, "re-sent after the timeout");
  // A box that has spent its inotify budget answers ENOSPC from fs.watch, and a transcript on a
  // network filesystem may refuse to be watched at all. The watch carries on without an FSWatcher
  // rather than bailing, leaving the session on the sweep's poll — how an ssh box runs anyway.
  {
    const w1 = a.watchers.get("s1")!;
    w1.fw?.close();
    w1.fw = undefined;
    const before = sent.length;
    await fsp.appendFile(
      path,
      `${user("t7", "cli", "no inotify here")}\n${asst("t8", "cli", "still seen")}\n`,
    );
    await a.pollTranscript("s1");
    a.mirrors.get("s1")!.inFlight = undefined;
    await a.pumpMirror("s1");
    assert.ok(sent.length > before, "a watch with no FSWatcher still mirrors, from the poll");
    assert.equal(firstText(sent.at(-1)), "no inotify here", "and it is the exchange that landed");
  }

  assert.equal(firstText(sent[2]), "second");
  // A second turn ending on the same session keeps the watcher; the baseline moves by scans only.
  await fsp.appendFile(path, `${user("d2", "dsh-oh-my-claude", "ours again")}\n`);
  await a.watchTranscript("s1", cwd, "c1");
  assert.equal(a.watchers.get("s1"), w, "same watcher");
  // The scan the watch call started, polled to the file's end.
  const size2 = (await fsp.stat(path)).size;

  for (let i = 0; i < 100 && w.seen < size2; i++) {
    await sleep(20);
  }

  assert.equal(w.seen, size2);
  // A new adapter (dsh restarted) carries on from the persisted baseline rather than the end, and
  // a first watch on a file with a terminal prompt still being answered starts at that prompt.
  const c = new ClaudeCodeAdapter(bareCtx(), Config({}));
  c.claudeHome = home;
  c.terminalSync = true;
  await fsp.appendFile(
    path,
    `${user("t9", "cli", "landed during the restart")}\n${asst("t10", "cli", "yes")}\n`,
  );
  const sentC: Array<Message> = [];
  // A recording agent, as above.
  c.agentFor = async () => ({
    agent: fakeAgent({
      followup: (m) => {
        sentC.push(m);
      },
    }),
    how: "live",
  });
  await c.watchTranscript("s1", cwd, "c1");

  // The catch-up scan mirrors on its own time: poll for the turn rather than a fixed 50 ms.
  for (let i = 0; i < 100 && sentC.length === 0; i++) {
    await sleep(20);
  }

  assert.equal(firstText(sentC[0]), "landed during the restart", "the restart missed nothing");

  // The sweep watches a loaded session only from the record its own turn saved (another instance's
  // session, or one that never spoke here, is left to the instance that runs it).
  const b = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: {
        list: () => [
          fakeSession({ id: asSessionId("dsh-a"), header: { cwd } }),
          fakeSession({ id: asSessionId("dsh-b"), header: { cwd } }),
        ],
      },
    }),
    Config({}),
  );

  b.claudeHome = home;
  b.terminalSync = true;
  const hashed = (await a.transcriptLocation(cwd, claudeSessionId("dsh-a")))!.path;
  await fsp.writeFile(hashed, `${user("x1", "dsh-oh-my-claude", "ours")}\n`);
  await b.watchLoadedSessions();
  assert.deepEqual([...b.watchers.keys()], [], "no record yet: nothing watched by the sweep");
  const { saveWatch: save } = await import("./state.js");
  await save(b.stateDir, "dsh-a", {
    path: hashed,
    seen: 0,
    provider: "claude-code",
    claudeId: claudeSessionId("dsh-a"),
  });
  await save(b.stateDir, "dsh-b", {
    path: hashed,
    seen: 0,
    provider: "claude-code-other",
    claudeId: "zz",
  });
  await b.watchLoadedSessions();
  assert.deepEqual([...b.watchers.keys()], ["dsh-a"], "only the session this instance ran");
  assert.equal(b.watchers.get("dsh-a")!.path, hashed);
  // Terminal sync off: watchTranscript and the sweep do nothing, and turning it off clears watchers.
  {
    const off = new ClaudeCodeAdapter(bareCtx({ sessions: { list: () => [] } }), Config({}));

    off.claudeHome = home;
    off.terminalSync = false;
    await off.watchTranscript("s-off", cwd, "c-off");
    assert.equal(off.watchers.has("s-off"), false, "off: no watcher created");
    await off.watchLoadedSessions();
    assert.equal(off.watchers.size, 0, "off: the sweep watches nothing");
    assert.equal(off.terminalSyncInfo().enabled, false);
    // On, then a watcher, then off clears it.
    off.terminalSync = true;
    await off.watchTranscript("s-off", cwd, claudeSessionId("s-off"));
    // No transcript for that id, so no watcher; assert the setter still clears any that exist.
    off.watchers.set("x", {
      path: "/x",
      seen: 0,
      claudeId: "c",
      box: {},
    });
    await off.setTerminalSync(false);
    assert.equal(off.watchers.size, 0, "setTerminalSync(false) clears watchers");
    assert.equal(
      (await import("./state.js")).TERMINAL_SYNC_FILE(off.stateDir).endsWith("terminal-sync.json"),
      true,
    );
    await off.setTerminalSync(true); // restore the shared state file and registry mounts
  }

  // An archived session is left alone: the baseline stays and no turn opens, so nothing restores
  // it; once it is open again, the poll finds the file past the baseline and the exchange shows.
  let archived = true;

  // The registry's other methods throw until faked; the getter stays live, so flipping
  // `archived` reaches the adapter.
  const { workspaceRegistry } = fakePluginContext({
    workspaceRegistry: {
      get archivedSessionIds() {
        return archived ? [asSessionId("s9")] : [];
      },
    },
  });

  const d = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, services: { workspaceRegistry } }),
    Config({}),
  );

  d.claudeHome = home;
  d.terminalSync = true;
  const sentD: Array<Message> = [];
  // A recording agent, as above.
  d.agentFor = async () => ({
    agent: fakeAgent({
      followup: (m) => {
        sentD.push(m);
      },
    }),
    how: "live",
  });
  const nine = (await d.transcriptLocation(cwd, "c9"))!.path;
  await fsp.writeFile(nine, `${user("z1", "dsh-oh-my-claude", "ours")}\n`);
  await d.watchTranscript("s9", cwd, "c9");
  const w9 = d.watchers.get("s9")!;
  // The watch starts back in the tail and scans to catch up. Let that finish before reading the
  // baseline: while it runs, the scan below stands down and poll finds one already in flight.
  // Polled to the file's end rather than a fixed 50 ms, which a busy box outran (2026-12-01).
  const size9 = (await fsp.stat(nine)).size;

  for (let i = 0; i < 100 && w9.seen < size9; i++) {
    await sleep(20);
  }

  const before9 = w9.seen;
  await fsp.appendFile(
    nine,
    `${user("z2", "cli", "while archived")}\n${asst("z3", "cli", "ok")}\n`,
  );
  await d.scanTranscript("s9");
  assert.equal(sentD.length, 0, "archived: no turn opened");
  assert.equal(w9.seen, before9, "archived: baseline kept");
  archived = false;
  await d.pollTranscript("s9");
  assert.equal(firstText(sentD[0]), "while archived", "opened again: the exchange shows");
  assert.equal(w9.seen, (await fsp.stat(nine)).size, "and the baseline moves");
  // Catch-up dedup: when the dsh log already shows an exchange, re-reading it (as opening a session
  // does) does not mirror it again. The fake session reports one assistant message; a scan of a
  // transcript whose only foreign exchange matches it opens no mirror turn.
  {
    const shownText = "you asked me something\nhere is the whole answer";

    const e2 = new ClaudeCodeAdapter(
      fakePluginContext({
        on() {},
        sessions: {
          get: () =>
            fakeSession({
              snapshotEvents: () => [
                sessionEvent("assistant/message", {
                  message: { content: [{ type: "text", text: shownText }] },
                }),
              ],
            }),
        },
      }),
      Config({}),
    );

    e2.claudeHome = home;
    e2.terminalSync = true;
    const sentE: Array<Message> = [];
    e2.agentFor = async () => ({
      agent: fakeAgent({
        followup: (m) => {
          sentE.push(m);
        },
      }),
      how: "live",
    });
    const ep = (await e2.transcriptLocation(cwd, "ce"))!.path;
    await fsp.writeFile(
      ep,
      `${user("e1", "cli", "you asked me something")}\n${asst("e2", "cli", "here is the whole answer")}\n`,
    );
    await e2.watchTranscript("se", cwd, "ce");
    await e2.scanTranscript("se");
    assert.equal(sentE.length, 0, "an exchange the dsh log already shows is not mirrored again");
    // latestExchangeStart backs up to the newest prompt, so a re-read covers the latest exchange.
    const w = e2.watchers.get("se")!;
    const start = await e2.latestExchangeStart(w.box, w.path, (await fsp.stat(ep)).size);
    assert.equal(start, 0, "one exchange: the latest starts at the file's head");

    for (const w2 of e2.watchers.values()) {
      w2.fw?.close();
    } // e2 owns no processes, just this watcher

    e2.watchers.clear();
  }

  // Live streaming: a terminal turn still running past the threshold opens a streaming mirror (its
  // prompt goes out, the render fills as it grows), and once the turn ends the scan marks it done
  // and advances the baseline past it, so the completed path never doubles it.
  {
    const g = new ClaudeCodeAdapter(bareCtx(), Config({}));

    g.claudeHome = home;
    g.terminalSync = true;
    const sentG: Array<Message> = [];
    g.agentFor = async () => ({
      agent: fakeAgent({
        followup: (m) => {
          sentG.push(m);
        },
      }),
      how: "live",
    });
    const gp = (await g.transcriptLocation(cwd, "cg"))!.path;
    const oldT = new Date(Date.now() - 10_000).toISOString(); // older than the stream threshold

    const runRow = (uuid: string, blocks: Array<unknown>, reason: string) =>
      JSON.stringify({
        type: "assistant",
        uuid,
        timestamp: oldT,
        entrypoint: "cli",
        message: {
          id: uuid,
          role: "assistant",
          content: blocks,
          stop_reason: reason,
        },
      });

    const userRow = (uuid: string, content: unknown) =>
      JSON.stringify({
        type: "user",
        uuid,
        timestamp: oldT,
        entrypoint: "cli",
        message: { role: "user", content },
      });

    // A turn in flight: prompt, one finished tool step, and no terminal stop yet.
    const inflight =
      `${userRow("g1", "long job")}\n` +
      `${runRow("g2", [{ type: "tool_use", id: "k", name: "Bash", input: { command: "sleep" } }], "tool_use")}\n` +
      `${userRow("g3", [{ type: "tool_result", tool_use_id: "k", content: "tick" }])}\n`;

    await fsp.writeFile(gp, inflight);
    await g.watchTranscript("sg", cwd, "cg");
    await g.scanTranscript("sg");

    // watchTranscript's own scan opens the stream async; poll rather than sleep a fixed 60 ms,
    // which failed the gate when the box was busy with dozens of Claude processes (2026-12-01).
    for (let i = 0; i < 100 && !g.streaming.has("sg"); i++) {
      await sleep(20);
    }

    assert.equal(g.streaming.has("sg"), true, "a long-running turn opens a stream");
    assert.equal(firstText(sentG[0]), "long job", "the stream turn carries the prompt");
    const sg = g.streaming.get("sg")!;
    assert.equal(sg.done, false, "still running");
    // The render loop yields the finished step's block, then can be told to stop.
    const gen = g.streamMirror("sg", sg);
    const first = await gen.next();
    assert.equal(first.done, false, "the render yields something");
    sg.done = true;
    sg.wake?.();

    // Drain to completion. The bound is generous on purpose: a call and its output are separate
    // blocks, so the chunk count per rendered step is not something this test should pin.
    for (let i = 0; i < 50; i++) {
      if ((await gen.next()).done) {
        break;
      }
    }

    assert.equal(g.streaming.has("sg"), false, "the render clears its stream when it ends");

    /** Scans and waits until no scan is left. The file watcher starts scans of its own, and
     *  `scanTranscript` returns at once while one runs; settling a stream also schedules one more. */
    const scanned = async () => {
      await g.scanTranscript("sg");

      while (g.watchers.get("sg")!.scanning) {
        await sleep(10);
      }
    };

    // The turn finishes in the transcript; the scan marks the stream done and moves the baseline.
    g.streaming.set("sg", { ...sg, done: false, shown: 0 });
    const before = g.watchers.get("sg")!.seen;
    await fsp.appendFile(gp, `${runRow("g4", [{ type: "text", text: "all done" }], "end_turn")}\n`);
    await scanned();
    assert.equal(g.streaming.get("sg")!.done, true, "the scan marks the finished stream done");
    assert.ok(g.watchers.get("sg")!.seen > before, "the baseline advances past the finished turn");

    // Regression: the owner types again while the stream is open. The exchange the stream owns has
    // ended, so it settles on that rather than waiting for nothing to be running — the hang that
    // froze the baseline and left every later prompt unmirrored for STREAM_MAX_MS — and the baseline
    // stops at its end, leaving the newer exchange ahead of it for the completed path.
    g.watchers.get("sg")!.seen = before;
    g.streaming.set("sg", { ...sg, done: false, shown: 0 });
    await fsp.appendFile(gp, `${userRow("g5", "next question")}\n`);
    await scanned();
    assert.equal(g.streaming.get("sg")!.done, true, "a newer prompt still settles the stream");
    const after = g.watchers.get("sg")!.seen;
    assert.ok(after > before, "the baseline advances past the streamed exchange");
    assert.ok(
      after < (await fsp.stat(gp)).size,
      "and stops short of the newer exchange, which the completed path still mirrors",
    );

    for (const w2 of g.watchers.values()) {
      w2.fw?.close();
    }

    g.watchers.clear();
    g.streaming.clear();
  }

  // The registry is shared across adapters; fakes earlier tests left in it have no kill().
  for (const p of a.processes.values()) {
    if (typeof p.kill !== "function") {
      p.kill = () => {};
    }
  }

  b.disposeProcesses();
  c.disposeProcesses();
  d.disposeProcesses();
  a.disposeProcesses();
  assert.equal(a.watchers.size, 0, "dispose closes the watchers");
  console.log("terminal turns adapter ok");
}

{
  // The context switches. dsh injects three kinds of block into every prompt; two of them the
  // owner can withhold from Settings, and the third is the approval snapshot, which never goes.
  const instr = message({
    role: "user",
    source: { kind: "agent-instructions" },
    content: [{ type: "text", text: "Instructions from: AGENTS.md\n\nbe lazy" }],
  });

  const cat = message({
    role: "user",
    source: { kind: "skill-catalog" },
    content: [{ type: "text", text: "SKILL CATALOG: design-pass, unslop" }],
  });

  const snap = message({
    role: "user",
    source: {
      kind: "plugin",
      plugin: "@deepseek-ai/dsh-system-prompt",
      form: "snapshot",
    },
    content: [{ type: "text", text: "approval policy: ask" }],
  });

  const job = message({
    role: "user",
    source: { kind: "plugin", plugin: "tool-jobs" },
    content: [{ type: "text", text: "background job finished" }],
  });

  const typed = message({ role: "user", content: "do the thing" });

  assert.equal(contextSourceOf(instr), "instructions");
  assert.equal(contextSourceOf(cat), "skills");
  assert.equal(contextSourceOf(snap), "runtime");
  assert.equal(contextSourceOf(job), undefined, "a job notice is not context, it is the answer");
  assert.equal(contextSourceOf(typed), undefined, "what the owner typed is never withheld");

  const all = messageList([instr, cat, snap, typed]);
  const sent = buildPrompt(all);
  assert.ok(sent.includes("be lazy") && sent.includes("SKILL CATALOG"), "default sends everything");

  const noSkills = buildPrompt(all, new Set(["skills"]));
  assert.ok(!noSkills.includes("SKILL CATALOG"), "the withheld catalog is gone");
  assert.ok(noSkills.includes("be lazy"), "and nothing else went with it");
  assert.ok(noSkills.includes("approval policy: ask"), "the snapshot is not withholdable");
  assert.ok(noSkills.includes("do the thing"), "the typed turn survives");

  const neither = buildPrompt(all, new Set(["instructions", "skills"]));
  assert.ok(!neither.includes("be lazy") && !neither.includes("SKILL CATALOG"));
  assert.ok(neither.includes("do the thing"));

  // A turn whose only message is a withheld block would leave no prompt at all, and the CLI needs
  // one. Failing the turn is worse than sending the block, so that turn goes out unfiltered.
  const catOnly = messageList([cat]);
  assert.ok(
    buildPrompt(catOnly, new Set(["skills"])).includes("SKILL CATALOG"),
    "the last block standing is sent rather than losing the turn",
  );

  // The mid-turn path has no such fallback on purpose: a tool result already carries the turn.
  const midTurn = messageList([
    {
      role: "tool",
      toolCallId: "x",
      content: [],
    },
    cat,
    { role: "user", content: "and also this" },
  ]);

  assert.ok(stepContextFor(midTurn).includes("SKILL CATALOG"), "default sends it mid-turn too");
  const midDropped = stepContextFor(midTurn, new Set(["skills"]));
  assert.ok(!midDropped.includes("SKILL CATALOG"), "and the switch reaches the mid-turn path");
  assert.ok(midDropped.includes("and also this"), "a steer typed in the same batch survives");
}

{
  // The seam: `prepare` is what reads hints.json, and nothing above this block touches it. Without
  // this, an omitted argument in `prepare` leaks every block back into the prompt with a green suite.
  const hints = joinPath(STATE_DIR, "hints.json");
  // Master switch on, one block cleared: with the switch off (the default) both blocks drop and the
  // per-source key proves nothing about whether `prepare` read the file.
  await writeFile(hints, '{"dshContextOn":true,"dshContextSkillsOff":true}');
  const adapter = new ClaudeCodeAdapter(bareCtx(), Config({}));

  const prep = await adapter.prepare({
    provider: "claude-code",
    model: "",
    messages: wireMessages([
      {
        role: "user",
        source: { kind: "skill-catalog" },
        content: [{ type: "text", text: "CATALOG" }],
      },
      { role: "user", content: "do the thing" },
    ]),
  });

  await writeFile(hints, "{}");
  assert.deepEqual([...(prep.drops ?? [])], ["skills"], "prepare read the switch off disk");
  assert.ok(!(prep.input ?? "").includes("CATALOG"), "and the built input has no catalog in it");
  assert.ok((prep.input ?? "").includes("do the thing"), "the typed turn still reached the CLI");
  adapter.disposeProcesses();
}

{
  // contextSizes: what each dsh block cost this turn, measured before any switch removed it.
  const bundle = [
    "<system-reminder>",
    "The following workspace instructions may be relevant to your work.",
    "Instructions from: /w/AGENTS.md",
    "",
    "# Global rules",
    "be lazy",
    "",
    "Instructions from: /w/CLAUDE.md",
    "",
    "# CRITICAL DIRECTIVES",
    "no rm -rf",
    "",
    "</system-reminder>",
  ].join("\n");

  const instr = message({
    role: "user",
    source: { kind: "agent-instructions" },
    content: [{ type: "text", text: bundle }],
  });

  const sizes = contextSizes([instr]);
  assert.ok(sizes.instructions !== undefined && sizes.instructions > 0, "instructions is non-zero");
  assert.ok(sizes.claudemd !== undefined && sizes.claudemd > 0, "claudemd is non-zero");
  assert.equal(
    sizes.instructions + sizes.claudemd,
    bundle.length,
    "instructions + claudemd sum to the bundle's own length",
  );

  const cat = message({
    role: "user",
    source: { kind: "skill-catalog" },
    content: [{ type: "text", text: "SKILL CATALOG: design-pass, unslop" }],
  });

  const snap = message({
    role: "user",
    source: {
      kind: "plugin",
      plugin: "@deepseek-ai/dsh-system-prompt",
      form: "snapshot",
    },
    content: [{ type: "text", text: "approval policy: ask" }],
  });

  const typed = message({ role: "user", content: "do the thing" });

  const allSizes = contextSizes([instr, cat, snap, typed]);
  assert.equal(
    allSizes.skills,
    "SKILL CATALOG: design-pass, unslop".length,
    "skills reports raw length",
  );
  assert.equal(allSizes.runtime, "approval policy: ask".length, "runtime reports raw length");
  const keys = Object.keys(contextSizes([typed]));
  assert.equal(keys.length, 0, "a plain typed turn contributes no keys at all");
}

// Finding H, the wiring proof: the cap must reach the picker THROUGH fullModelInfo, not merely
// live in the reader. A unit test on resolveModelInfo alone passes even if fullModelInfo never
// reads the picker, so this drives the whole path with a real capped settings.json on disk.
// (getCatalog inside fullModelInfo may attempt one 5 s Anthropic fetch when the box has
// credentials; it is caught and falls back to KNOWN_MODELS, where fable carries all five levels,
// so the assertion holds either way. If the suite slows noticeably, report it.)
{
  const capDir = tempDir("dsh-effortcap-int-");
  await writeFile(joinPath(capDir, "settings.json"), JSON.stringify({ maxEffortLevel: "medium" }));
  const capAdapter = new ClaudeCodeAdapter(bareCtx(), Config({ configDir: capDir }));
  const capInfo = await capAdapter.resolveModel("claude-code", "claude-fable-5-1");
  assert.deepEqual(
    capInfo.reasoning?.efforts,
    [
      { id: "low", name: "low" },
      { id: "medium", name: "medium" },
    ],
    "a capped settings.json trims the efforts fullModelInfo returns",
  );

  const perModelDir = tempDir("dsh-effortcap-permodel-");
  await writeFile(
    joinPath(perModelDir, "settings.json"),
    JSON.stringify({
      maxEffortLevel: "high",
      modelSettings: { "claude-fable-5-1": { maxEffortLevel: "low" } },
    }),
  );

  const perModelAdapter = new ClaudeCodeAdapter(bareCtx(), Config({ configDir: perModelDir }));

  const perModelInfo = await perModelAdapter.resolveModel("claude-code", "claude-fable-5-1");

  assert.deepEqual(
    perModelInfo.reasoning?.efforts,
    [{ id: "low", name: "low" }],
    "a per-model cap overrides the top-level cap for that model",
  );
  console.log("effort-cap integration ok");
}

// skillDoctorReply maps the CLI's result frame to a reply: a clean report, a decline shown
// verbatim, a missing frame as a start failure, and a scratch-cwd run marked partial.
{
  assert.deepEqual(
    skillDoctorReply({ is_error: false, result: "Skills loaded this session\n  ..." }, false, "x"),
    { ok: true, report: "Skills loaded this session\n  ..." },
    "a clean result becomes an ok report",
  );
  assert.deepEqual(
    skillDoctorReply({ is_error: true, result: "No user skills to report." }, false, "x"),
    { ok: false, declined: true, error: "No user skills to report." },
    "a decline keeps its text and is marked declined",
  );
  assert.deepEqual(
    skillDoctorReply(null, false, "skill report failed to start: boom"),
    { ok: false, error: "skill report failed to start: boom" },
    "no result frame is a start failure",
  );
  assert.deepEqual(
    skillDoctorReply({ is_error: false, result: "t" }, true, "x"),
    { ok: true, report: "t", partial: true },
    "a scratch-cwd run is marked partial",
  );
}

console.log("skill-doctor ok");

// The awaiting map is what the /awaiting route serves, and the route is a one-line read of this
// snapshot, so pinning the snapshot pins the wire. A session waiting on a permission dialog keeps
// its stream open and still reads as running, which is why the browser cannot infer this itself.
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  assert.deepEqual(a.awaitingSnapshot(), {}, "nothing waiting on a fresh adapter");
  a.awaitingInput.set("s1", { kind: "approval", id: "r1", since: 111 });
  a.awaitingInput.set("s2", { kind: "plan", id: "r2", since: 222 });
  assert.deepEqual(
    a.awaitingSnapshot(),
    {
      s1: { kind: "approval", id: "r1", since: 111 },
      s2: { kind: "plan", id: "r2", since: 222 },
    },
    "every waiting session is in the snapshot, keyed by dsh session id",
  );
  a.awaitingInput.delete("s1");
  assert.deepEqual(
    Object.keys(a.awaitingSnapshot()),
    ["s2"],
    "an answered prompt leaves the snapshot",
  );
}

console.log("awaiting ok");

// Forgetting a session: every per-session map is dropped when its process goes. Each of these used
// to grow for the life of the process, so a box that opens a few hundred sessions a week carried
// all of them until dsh restarted. Nothing was ever read wrongly, since a dsh session id is not
// reused; the cost was memory, and the fix is one call beside each `processes.delete`.
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.sessionTools.set("s1", ["Bash"]);
  a.sessionPluginErrors.set("s1", []);
  a.sessionPluginWarnings.set("s1", []);
  a.permissionAsks.set("s1", ["Bash(ls:*)"]);
  a.awaitingInput.set("s1", { kind: "approval", id: "r1", since: 1 });
  a.sessionCommands.set("s1", ["compact"]);
  a.sessionConfigs.set("s1", a.config);
  a.sessionTools.set("s2", ["Read"]);
  a.forgetSession("s1");
  assert.deepEqual(
    [
      a.sessionCommands.has("s1"),
      a.sessionConfigs.has("s1"),
      a.sessionTools.has("s1"),
      a.sessionPluginErrors.has("s1"),
      a.sessionPluginWarnings.has("s1"),
      a.permissionAsks.has("s1"),
      a.awaitingInput.has("s1"),
    ],
    [false, false, false, false, false, false, false],
    "every per-session map drops the id",
  );
  assert.equal(a.sessionTools.has("s2"), true, "another session is untouched");
}

console.log("forget-session ok");

// Watch saves fired together, as scans and a turn's end do, all land. Each one used to read the
// file, change its entry and write it back, so two in flight at once lost the one that wrote first.
{
  const { saveWatch: save, loadWatches: load } = await import("./state.js");
  const dir = tempDir("omc-watch-race-");
  const saves = [];

  for (let i = 0; i < 20; i++) {
    saves.push(save(dir, `s${i}`, { path: "/t", seen: i }));
  }

  const kept = await load(dir); // not awaiting the saves: the load itself waits for them
  assert.equal(kept.size, 20, "no concurrent save is lost");
  assert.equal(kept.get("s19")?.seen, 19);
  await Promise.all(saves);
}

console.log("watch-save-race ok");

// Regression (2026-09-23, a session lost to this): a turn that ends with a native tool call still
// open must leave a placeholder tool/result behind. dsh refuses a log whose step ends over a
// tool/call with no tool/result ("step/end leaves unresolved tool call"), and the whole session
// then fails to load. The case is the process dying mid-step (a dsh-web restart, a crash): the CLI
// announces a Bash call, then goes silent before its result. The main turn loop must flush it, the
// way the relay boundary already does. Drives the real stream() loop with acquire stubbed so no
// process is spawned; the fake process announces one native call, then nextEvent returns null the
// way a killed process ends its stream.
{
  const appended: Array<{ type: string; data: Record<string, JsonValue> }> = [];

  const session = fakeSession({
    header: { version: 0 }, // format 0 takes native rows without the probe, so onToolCall fires
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => {
      const logged = loggedData(data);
      appended.push({ type, data: logged });

      return sessionEvent(type, logged, appended.length);
    },
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({
      resume: true,
      toolActivity: true,
      toolsInline: false,
      dshTools: false,
    }),
  );

  a.stateDir = tempDir("omc-flush-test-");

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "toolu_dead",
            name: "Bash",
            input: { command: "sleep 100" },
          },
        ],
      },
    },
    null, // process died before the result: the corruption trigger
  ];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    dshIds: new Set(),
    relayed: new Set(),
    sent: new Set(),
    // The interrupt notes where the queue stood when it went out.
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async () => queue.shift() ?? null,
    kill: () => {},
  });

  const prep: TurnPrep = {
    input: "go",
    spec: { ...emptySpec, model: "m" },
    cwd: "/tmp",
    args: [],
  };

  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  await drain(
    a.stream({
      sessionId: asSessionId("sdead"),
      model: "m",
      provider: "claude-code",
      messages: [userTurn("run it")],
      signal: new AbortController().signal,
    }),
  );

  const calls = appended.flatMap((e) => (e.type === "tool/call" ? [e.data.callId] : []));

  // dsh's createToolResultMessage carries the call id at message.source.callId (and inside the
  // tool-result content block), never at message.toolCallId, so link the result to its call there.
  const results = appended.flatMap((e) =>
    e.type === "tool/result" ? [pathIn(e.data, "message", "source", "callId")] : [],
  );

  assert.deepEqual(calls, ["toolu_dead"], "the native call was recorded as a tool/call");
  assert.ok(
    results.includes("toolu_dead"),
    "and its result placeholder was flushed when the process died, so no step ends unresolved",
  );
  // dsh's createToolResultMessage builds a `role: "tool"` message whose content is the text
  // block itself, so the note is message.content[0].text.
  const placeholder = appended.find((e) => e.type === "tool/result");
  const note = pathIn(placeholder?.data, "message", "content", "0", "text");
  assert.match(
    typeof note === "string" ? note : "",
    /next step/,
    "the placeholder carries the pending note",
  );
  console.log("flush-on-death ok");
}

// #311 through the real stream() loop: a wake with output queued only drains it, and a wake with
// an Agent Team notice beside it opens a turn so the notice reaches Claude. acquire and openTurn
// are stubbed, so no process is spawned and the test reads whether the prompt went out.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, dshTools: false }),
  );

  a.stateDir = tempDir("omc-wake-team-");
  const opened: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    dshIds: new Set(),
    relayed: new Set(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    // Claude replied on its own while dsh was idle: one turn's output waits to be drained.
    countStaleResults: () => 1,
    write: () => true,
    nextEvent: async () => null,
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  a.openTurn = async (_cont, _proc, p) => {
    opened.push(p.input ?? "");
  };

  const wake = {
    role: "user",
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice" },
    content: [{ type: "text", text: WAKE_TEXT }],
  };

  const team = {
    role: "user",
    id: "team-2",
    source: {
      kind: "@contexera/dsh-agent-team",
      form: "notice",
      summary: "Team Inbox has unread work.",
    },
    content: [{ type: "text", text: "Team Inbox has unread work." }],
  };

  const history = [
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "start" }] },
    { role: "assistant", content: [{ type: "text", text: "on it" }] },
  ];

  /** Runs one turn over `extra` after the history; a dead process ending the drain is expected. */
  const turn = async (extra: Array<object>) => {
    try {
      await drain(
        a.stream({
          sessionId: asSessionId("s311"),
          model: "m",
          provider: "claude-code",
          messages: wireMessages([...history, ...extra]),
          signal: new AbortController().signal,
        }),
      );
    } catch {
      // nextEvent answers null at once, which the loop reads as the process ending
    }
  };

  await turn([wake]);
  assert.deepEqual(opened, [], "a wake alone drains what Claude wrote, no prompt");
  await turn([wake, team]);
  assert.equal(opened.length, 1, "a wake with a pending Team notice opens a turn");
  console.log("wake-with-team-notice ok");
}

// Through the real stream() loop: a wake-only turn opened while Claude still runs a turn of its own
// (idleTurnOpen) reads up to that turn's result instead of closing empty, and a typed prompt does
// not count the open turn, since the CLI folds a prompt written mid-turn into it with one result.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, dshTools: false }),
  );

  a.stateDir = tempDir("omc-wake-open-");
  const opened: Array<string> = [];
  let read = 0;
  let open = true;
  let stale = -1;
  let frames: Array<ClaudeEvent | null> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    dshIds: new Set(),
    relayed: new Set(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    // Nothing finished is queued yet: the turn Claude runs on its own is still going.
    countStaleResults: () => 0,
    idleTurnOpen: () => open,
    write: () => true,
    nextEvent: async () => {
      read++;

      if (read === 1) {
        stale = proc.staleResults;
      }

      return frames.shift() ?? null;
    },
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  a.openTurn = async (_cont, _proc, p) => {
    opened.push(p.input ?? "");
  };

  const wake = {
    role: "user",
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice" },
    content: [{ type: "text", text: WAKE_TEXT }],
  };

  const typed = { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "hi" }] };

  const history = [
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "start" }] },
    { role: "assistant", content: [{ type: "text", text: "on it" }] },
  ];

  /** Runs one turn over `extra`; the process ending after the queued frames is expected. */
  const turn = async (extra: Array<object>) => {
    read = 0;
    stale = -1;

    try {
      await drain(
        a.stream({
          sessionId: asSessionId("s-open"),
          model: "m",
          provider: "claude-code",
          messages: wireMessages([...history, ...extra]),
          signal: new AbortController().signal,
        }),
      );
    } catch {
      // the frames run out with null, which the loop reads as the process ending
    }
  };

  const frame = (text: string): ClaudeEvent => ({
    type: "assistant",
    message: { content: [{ type: "text", text }] },
  });

  frames = [frame("still working"), { type: "result", subtype: "success" }];
  await turn([wake]);
  assert.deepEqual(opened, [], "the wake writes nothing to the CLI");
  assert.equal(stale, 1, "the running turn counts, so the wake turn reads up to its result");
  assert.equal(read, 2, "it read the output and the result, then ended");

  open = false;
  frames = [frame("unrelated")];
  await turn([wake]);
  assert.equal(read, 0, "with no turn running and nothing queued, the wake turn ends at once");

  open = true;
  frames = [];
  await turn([typed]);
  assert.equal(opened.length, 1, "a typed prompt goes out");
  assert.equal(stale, 0, "and does not count the running turn: the CLI folds it in, one result");
  console.log("wake-open-turn ok");
}

// Regression: Claude calls wait_session and a subagent in one message. wait_session answers inside
// the bridge, up to four minutes later, and never relays; the subagent relays at once. The batch
// used to count both as relays to come, wait out its window for the second, then give the oldest
// id, wait_session's, the mark that says "dsh drew this one": the subagent's result then drew a
// second time as a bridge row and wait_session's own row was dropped. Same stubbed stream() as
// above; a timed read on the empty queue answers the timeout a real process would.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  // A mounted bridge is what turns relaying on.
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "w1", name: "mcp__dsh__wait_session", input: {} },
          { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
        ],
      },
    },
    { type: "dsh_relay", id: "r1", name: "subagent", args: {}, resolve() {}, reject() {} },
  ];

  const timedReads: Array<number> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async (ms?: number) => {
      if (queue.length) {
        return queue.shift() ?? null;
      }

      if (ms === undefined) {
        return null;
      }

      timedReads.push(ms);

      return { type: "timeout" };
    },
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("sbatch"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  assert.equal(finishOf(chunks.at(-1)).kind, "tool-calls", "the step ends on the relayed call");
  assert.deepEqual([...proc.relays.keys()], ["r1"], "the subagent relay is parked for dsh");
  assert.deepEqual(
    [...(proc.relayed ?? [])],
    ["d1"],
    "the mark goes to the subagent, not wait_session",
  );
  assert.deepEqual(timedReads, [], "no window spent waiting on a relay wait_session never sends");
  assert.deepEqual(
    [...(proc.dshIds ?? [])],
    ["w1", "d1"],
    "wait_session stays tracked for its own row",
  );
  console.log("relay beside own tool ok");
}

// Regression: Claude Code starts a dsh call as soon as its block stops, while the model is still
// writing the next block of the same message. The batch counted only the blocks seen so far,
// closed on the first call and ended the step; the second call then found no live turn, ran inside
// the bridge, and its result landed in the reply as text. The gather now lasts while the message
// streams, so both calls relay in one batch, each marked by the tool_use id the CLI stamped on it.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };
  const frame = (event: ClaudeStreamPartial): ClaudeEvent => ({ type: "stream_event", event });

  const relay = (id: string, name: string, toolUseId: string): RelayEvent => ({
    type: "dsh_relay",
    id,
    name,
    args: {},
    toolUseId,
    resolve() {},
    reject() {},
  });

  const block = (index: number, id: string, name: string) =>
    frame({ type: "content_block_start", index, content_block: { type: "tool_use", id, name } });

  const queue: Array<ClaudeEvent | null> = [
    frame({ type: "message_start", message: { id: "m1" } }),
    block(0, "d1", "mcp__dsh__bash"),
    frame({ type: "content_block_stop", index: 0 }),
    relay("r1", "bash", "d1"),
    // A timed read while the message is still open must not close the batch.
    { type: "timeout" },
    block(1, "d2", "mcp__dsh__edit"),
    frame({ type: "content_block_stop", index: 1 }),
    frame({ type: "message_stop" }),
    relay("r2", "edit", "d2"),
  ];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async (ms?: number) => {
      if (queue.length) {
        return queue.shift() ?? null;
      }

      return ms === undefined ? null : { type: "timeout" };
    },
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("sstream"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  assert.equal(finishOf(chunks.at(-1)).kind, "tool-calls", "the step ends on the relayed calls");
  assert.deepEqual([...proc.relays.keys()], ["r1", "r2"], "both calls of the message relay");
  assert.deepEqual([...(proc.relayed ?? [])], ["d1", "d2"], "each marked by its own tool_use id");
  console.log("relay waits for the streaming message ok");
}

// The withdrawal is wired to the start of a prompt turn: a turn for a person's message (or a
// subagent's) takes back the drain notices a wake queued for the same session.
{
  const removed: Array<string> = [];
  ClaudeCodeAdapter.drainNotices.set("sdrain", new Set(["n1"]));

  const holder = fakeAgent({
    inbox: { nextStep: [], replace: () => true, remove: (id: string) => removed.push(id) > 0 },
  });

  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session }, agents: { get: () => holder } }),
    Config({ resume: true }),
  );

  a.stateDir = tempDir("omc-drain-test-");

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async () => null,
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  try {
    await drain(
      a.stream({
        sessionId: asSessionId("sdrain"),
        model: "m",
        provider: "claude-code",
        messages: [userTurn("go")],
        signal: new AbortController().signal,
      }),
    );
  } catch {
    // the fake process ends at once; only the turn's start matters here
  }

  await sleep(0);
  assert.deepEqual(removed, ["n1"], "a prompt turn takes back the queued drain notice");
  assert.equal(ClaudeCodeAdapter.drainNotices.has("sdrain"), false);
  console.log("prompt turn withdraws drain notices ok");
}

// Stop while a batch is still being gathered: dsh ends the step with `return()` at a yield inside
// the gather, before the calls are parked on the process. A call left there was never answered,
// so its MCP request stayed open. Same stubbed stream() as above.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };
  const rejected: Array<string> = [];
  let relayTaken = false;

  const queue: Array<ClaudeEvent> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
          { type: "tool_use", id: "d2", name: "mcp__dsh__subagent", input: {} },
        ],
      },
    },
    {
      type: "dsh_relay",
      id: "r1",
      name: "subagent",
      args: {},
      resolve() {},
      reject: (e: Error) => rejected.push(e.message),
    },
    // Text that streams while the second call is still awaited: the gather yields it.
    {
      type: "assistant",
      message: { id: "m2", role: "assistant", content: [{ type: "text", text: "one moment" }] },
    },
  ];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async (ms?: number) => {
      const next = queue.shift();

      if (next?.type === "dsh_relay") {
        relayTaken = true;
      }

      if (next) {
        return next;
      }

      return ms === undefined ? null : { type: "timeout" };
    },
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const run = a.stream({
    sessionId: asSessionId("sstop"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  });

  const it = run[Symbol.asyncIterator]();

  // Pull until a chunk arrives from inside the gather, then end the step the way a Stop does.
  for (let i = 0; i < 50; i++) {
    const step = await it.next();

    if (step.done || relayTaken) {
      break;
    }
  }

  assert.equal(relayTaken, true, "the first call was gathered");
  await it.return?.(undefined);
  assert.equal(proc.relays.size, 0, "the call never reached the process's parked relays");
  assert.equal(rejected.length, 1, "so it is answered with a refusal, not left open");
  console.log("relay stop mid-batch ok");
}

// Regression: in a permission mode that asks, Claude calls a tool that needs approval and a
// subagent in one message. The CLI asks for the approval, the subagent relays, and the step used
// to end on that relay at once: the exit aborts every open dialog, so the approval answered
// "cancelled before anyone answered" before a person could click, and the tool was refused. The
// relay now waits for the dialog. Same stubbed stream(); the approval is granted after the loop
// has read the empty queue twice, the way a click arrives while nothing else is happening. Run
// once for each answer a person can give: either way it is their answer that reaches Claude.
for (const [outcome, behavior, message] of [
  ["allowed-once", "allow", undefined],
  ["rejected", "deny", "The user denied this action in dsh."],
] as const) {
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  let grant: ((outcome: ApprovalOutcome) => void) | undefined;
  let asked = 0;

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => session },
      agents: {
        get: () =>
          fakeAgent({ id: asSessionId("ag"), session: fakeSession({ id: asSessionId("sask") }) }),
      },
      approval: {
        // dsh's approval settles "cancelled" when the request's signal aborts.
        request: ({ signal }) =>
          new Promise<ApprovalOutcome>((resolve) => {
            asked++;
            grant = resolve;
            signal?.addEventListener("abort", () => resolve("cancelled"), { once: true });
          }),
      },
    }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "w1", name: "mcp__dsh__wait_session", input: {} },
          { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
        ],
      },
    },
    {
      type: "control_request",
      request_id: "c1",
      request: {
        subtype: "can_use_tool",
        tool_name: "mcp__dsh__wait_session",
        input: { sessionId: "other" },
        tool_use_id: "w1",
      },
    },
    { type: "dsh_relay", id: "r1", name: "subagent", args: {}, resolve() {}, reject() {} },
  ];

  const written: Array<string> = [];
  let timedReads = 0;

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: (line: string) => (written.push(line), true),
    nextEvent: async (ms?: number) => {
      if (queue.length) {
        return queue.shift() ?? null;
      }

      if (ms === undefined) {
        return null;
      }

      if (++timedReads === 2) {
        grant?.(outcome);
      }

      return { type: "timeout" };
    },
    kill: () => {},
  });

  const prep: TurnPrep = {
    input: "go",
    spec: { ...emptySpec, model: "m" },
    cwd: "/tmp",
    args: [],
    accessMode: "workspace-write",
  };

  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("sask"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  // A decision that settled as the stream closed still has its answer to write.
  await until(() => controlAnswers(written).length > 0);

  // The prompt itself goes down the same pipe and is not always JSON.
  const answers = controlAnswers(written);

  assert.equal(asked, 1, "the approval was put to dsh");
  assert.deepEqual(
    answers.map((r) => [pathIn(r, "behavior"), pathIn(r, "toolUseID"), pathIn(r, "message")]),
    [[behavior, "w1", message]],
    "the person's answer reaches Claude: the dialog is not cancelled by the relay",
  );
  assert.equal(finishOf(chunks.at(-1)).kind, "tool-calls", "the step still ends on the relay");
  assert.deepEqual([...proc.relays.keys()], ["r1"], "and the subagent relay is parked for dsh");
}

console.log("approval beside relay ok");

// Regression, the same exit by another door: a message typed while two approvals were open. The
// plugin writes the steer to the CLI and parks the step at the next tool result, so dsh draws the
// message there. With one call approved and running, its result was that tool result: the step
// parked, the exit aborted the dialog still open for the other call, and that call was refused
// "cancelled before anyone answered". The park now waits for a tool result with no dialog open.
// Same stubbed stream(); a function in the queue runs when the loop reaches it, then the next
// event is read, the way a click lands between two frames.
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  const grants: Array<(outcome: ApprovalOutcome) => void> = [];

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => session },
      agents: {
        get: () =>
          fakeAgent({ id: asSessionId("ag"), session: fakeSession({ id: asSessionId("ssteer") }) }),
      },
      approval: {
        request: ({ signal }) =>
          new Promise<ApprovalOutcome>((resolve) => {
            grants.push(resolve);
            signal?.addEventListener("abort", () => resolve("cancelled"), { once: true });
          }),
      },
    }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };

  const ask = (requestId: string, toolUseId: string): ClaudeEvent => ({
    type: "control_request",
    request_id: requestId,
    request: {
      subtype: "can_use_tool",
      tool_name: "mcp__dsh__wait_session",
      input: { sessionId: "other" },
      tool_use_id: toolUseId,
    },
  });

  const result = (toolUseId: string): ClaudeEvent => ({
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: toolUseId, content: "waited" }] },
  });

  const queue: Array<ClaudeEvent | (() => void)> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "w1", name: "mcp__dsh__wait_session", input: {} },
          { type: "tool_use", id: "w2", name: "mcp__dsh__wait_session", input: {} },
        ],
      },
    },
    ask("c1", "w1"),
    ask("c2", "w2"),
    () => grants[0]?.("allowed-once"), // the person approves the first call
    result("w1"), // it runs and answers while the second dialog is still open
    () => grants[1]?.("allowed-once"),
    result("w2"),
  ];

  const written: Array<string> = [];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    // A steer typed a moment ago is already on the CLI's stdin.
    steerPending: true,
    forwarded: 1,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: (line: string) => (written.push(line), true),
    nextEvent: async () => {
      let item = queue.shift();

      while (typeof item === "function") {
        const before = controlAnswers(written).length;
        item();
        // The decision writes its answer before the next frame is read.
        await until(() => controlAnswers(written).length > before);
        item = queue.shift();
      }

      return item ?? null;
    },
    kill: () => {},
  });

  const prep: TurnPrep = {
    input: "go",
    spec: { ...emptySpec, model: "m" },
    cwd: "/tmp",
    args: [],
    accessMode: "workspace-write",
  };

  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("ssteer"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  await until(() => controlAnswers(written).length === 2);

  const answers = controlAnswers(written).map((r) => [
    pathIn(r, "behavior"),
    pathIn(r, "toolUseID"),
  ]);

  assert.deepEqual(
    answers,
    [
      ["allow", "w1"],
      ["allow", "w2"],
    ],
    "both answers are the person's: the park does not cancel the dialog still open",
  );
  assert.equal(proc.parked, "steer", "the step still parks for the steer");
  assert.equal(finishOf(chunks.at(-1)).kind, "stop");
  assert.deepEqual(queue, [], "and it parks at the second result, with no dialog open");
  console.log("approval beside steer park ok");
}

// The same hold covers a question: AskUserQuestion beside a relayed subagent. dsh's question
// dialog rejects when its signal aborts, which used to reach Claude as "question cancelled".
{
  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => sessionEvent(type, loggedData(data), 1),
  });

  let answer: ((response: AskUserQuestionAnswer) => void) | undefined;

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => session },
      agents: {
        get: () =>
          fakeAgent({ id: asSessionId("ag"), session: fakeSession({ id: asSessionId("sq") }) }),
      },
      userQuestions: {
        ask: ({ signal }) =>
          new Promise<AskUserQuestionAnswer>((resolve, reject) => {
            answer = resolve;
            signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          }),
      },
    }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };

  const input = {
    questions: [{ question: "Pick a colour?", options: [{ label: "Blue" }] }],
    afkTimeoutMs: 60_000,
  };

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "q1", name: "AskUserQuestion", input },
          { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
        ],
      },
    },
    {
      type: "control_request",
      request_id: "c1",
      request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input, tool_use_id: "q1" },
    },
    { type: "dsh_relay", id: "r1", name: "subagent", args: {}, resolve() {}, reject() {} },
  ];

  const written: Array<string> = [];
  let timedReads = 0;

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: (line: string) => (written.push(line), true),
    nextEvent: async (ms?: number) => {
      if (queue.length) {
        return queue.shift() ?? null;
      }

      if (ms === undefined) {
        return null;
      }

      if (++timedReads === 2) {
        answer?.({ answers: [{ id: "q1:0", selected: ["Blue"] }] });
      }

      return { type: "timeout" };
    },
    kill: () => {},
  });

  const prep: TurnPrep = {
    input: "go",
    spec: { ...emptySpec, model: "m" },
    cwd: "/tmp",
    args: [],
    accessMode: "workspace-write",
  };

  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("sq"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  await until(() => controlAnswers(written).length > 0);

  const answers = controlAnswers(written).map((r) => [
    pathIn(r, "behavior"),
    pathIn(r, "updatedInput", "answers"),
  ]);

  assert.deepEqual(
    answers,
    [["allow", { "Pick a colour?": "Blue" }]],
    "the person's pick reaches Claude: the question is not cancelled by the relay",
  );
  assert.equal(finishOf(chunks.at(-1)).kind, "tool-calls");
  assert.ok(
    written.some((line) => line.includes('"answers"')) &&
      !written.some((line) => line.includes("afkTimeoutMs")),
    "the answer does not echo afkTimeoutMs, which Claude Code 2.1.321 refuses from a host",
  );
  console.log("question beside relay ok");
}

// Regression: a steer already on the CLI's stdin when Claude calls a native tool and a subagent in
// one message. The subagent relays, and the step waits a moment for the native result so it can
// end with every call answered. That result is a tool result, and with a steer pending the step
// parked on it: the park left through the batch's "turn ended under us" exit, which rejected the
// subagent's call ("claude turn ended before dsh could run the tool") although nothing had ended.
// A step already ending on a relay does not park. dsh draws the steer when it opens the next step.
{
  const appended: Array<{ type: string; data: Record<string, JsonValue> }> = [];

  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => {
      const logged = loggedData(data);
      appended.push({ type, data: logged });

      return sessionEvent(type, logged, appended.length);
    },
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({ resume: true, toolActivity: true, toolsInline: false, dshTools: true }),
  );

  a.stateDir = tempDir("omc-flush-test-");
  a.mcp = {
    base: "http://127.0.0.1:1",
    key: "k",
    via: "webserver",
    toolsFor: () => [],
    openCalls: () => 0,
  };
  const rejected: Array<string> = [];

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          { type: "tool_use", id: "b1", name: "Bash", input: { command: "ls" } },
          { type: "tool_use", id: "d1", name: "mcp__dsh__subagent", input: {} },
        ],
      },
    },
    {
      type: "dsh_relay",
      id: "r1",
      name: "subagent",
      args: {},
      resolve() {},
      reject: (e: Error) => void rejected.push(e.message),
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "b1", content: "file.txt" }] },
    },
  ];

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: true,
    forwarded: 1,
    relays: new Map<string, RelayEvent>(),
    sent: new Set(),
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    nextEvent: async (ms?: number) =>
      queue.length ? (queue.shift() ?? null) : ms === undefined ? null : { type: "timeout" },
    kill: () => {},
  });

  const prep: TurnPrep = { input: "go", spec: { ...emptySpec, model: "m" }, cwd: "/tmp", args: [] };
  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  const chunks: Array<StreamChunk> = [];

  for await (const c of a.stream({
    sessionId: asSessionId("ssr"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("go")],
    signal: new AbortController().signal,
  })) {
    chunks.push(c);
  }

  assert.deepEqual(rejected, [], "the subagent's call is not rejected");
  assert.deepEqual([...proc.relays.keys()], ["r1"], "it is parked for dsh to run");
  assert.equal(finishOf(chunks.at(-1)).kind, "tool-calls", "and the step ends on the relay");
  assert.equal(proc.parked, undefined, "not on a park for the steer");
  assert.ok(
    appended.some((e) => e.type === "tool/result"),
    "the native result that arrived in the wait is still recorded",
  );
  console.log("steer beside relay ok");
}

// Regression (2026-09-23 13:01, a second session lost the same day #100 shipped): a user Stop
// while a native call is running. The adapter asks the CLI to interrupt, the CLI answers with a
// result frame, and dsh, seeing its abort, breaks out of the stream at the first chunk of that
// answer, which calls return() on the generator at that yield: nothing after the main loop runs,
// only a `finally` sees the exit. Same fake process as above, but alive: after announcing the
// call it aborts the signal (the user's Stop) and answers with the interrupt's result, and the
// consumer breaks at the first chunk after the abort, the way dsh's loop does. Rows mode yields
// no chunk for the call itself, so the break must wait for that result chunk or the loop would
// spin on timeouts with the consumer never regaining control.
{
  const appended: Array<{ type: string; data: Record<string, JsonValue> }> = [];

  const session = fakeSession({
    header: { version: 0 },
    snapshotEvents: () => [
      sessionEvent("turn/start", { turn: 1 }),
      sessionEvent("step/start", { step: 1 }),
    ],
    append: (type, data) => {
      const logged = loggedData(data);
      appended.push({ type, data: logged });

      return sessionEvent(type, logged, appended.length);
    },
  });

  const a = new ClaudeCodeAdapter(
    bareCtx({ sessions: { get: () => session } }),
    Config({
      resume: true,
      toolActivity: true,
      toolsInline: false,
      dshTools: false,
    }),
  );

  a.stateDir = tempDir("omc-flush-test-");

  const queue: Array<ClaudeEvent | null> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "toolu_stopped",
            name: "Bash",
            input: { command: "sleep 60" },
          },
        ],
      },
    },
  ];

  const stop = new AbortController();

  const proc = fakeProc({
    alive: true,
    busy: false,
    parked: undefined,
    steerPending: false,
    relays: new Map<string, RelayEvent>(),
    dshIds: new Set(),
    relayed: new Set(),
    sent: new Set(),
    // The interrupt notes where the queue stood when it went out.
    queue: new LineQueue(),
    queuedIndexes: [],
    idleKilled: false,
    exitCode: 0,
    stderr: "",
    stray: "",
    staleResults: 0,
    countStaleResults: () => 0,
    write: () => true,
    // After the call: the user presses Stop while the tool runs, and the CLI answers the
    // interrupt with a result frame.
    nextEvent: async () => {
      if (queue.length) {
        return queue.shift() ?? null;
      }

      stop.abort();

      return {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "",
        usage: {},
      };
    },
    kill: () => {},
  });

  const prep: TurnPrep = {
    input: "go",
    spec: { ...emptySpec, model: "m" },
    cwd: "/tmp",
    args: [],
  };

  a.acquire = async () => ({ prep, proc: fakeProc(proc) });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  for await (const _ of a.stream({
    sessionId: asSessionId("sstopped"),
    model: "m",
    provider: "claude-code",
    messages: [userTurn("run it")],
    signal: stop.signal,
  })) {
    // dsh's loop: break on abort, which calls return() on the generator at this yield.
    if (stop.signal.aborted) {
      break;
    }
  }

  assert.ok(
    appended.some((e) => e.type === "tool/call"),
    "the native call was recorded before the Stop",
  );
  assert.deepEqual(
    appended.flatMap((e) =>
      e.type === "tool/result" ? [pathIn(e.data, "message", "source", "callId")] : [],
    ),
    ["toolu_stopped"],
    "a Stop with a native call open still leaves its placeholder result behind",
  );
  console.log("flush-on-stop ok");
}

{
  // The selection popover's Ask: a blank question with a quote asks Claude to explain the passage,
  // the passage goes to the CLI as a Markdown quote, and the ring keeps the blank question and the
  // first 300 characters of the quote for the card.
  assert.equal(
    selectionContext("a\n\nb"),
    "The passage I selected in our conversation:\n\n> a\n>\n> b",
    "the context is a lead line and the passage quoted line by line",
  );
  const a = new ClaudeCodeAdapter(bareCtx(), Config({}));
  a.stateDir = tempDir("omc-aside-quote-");
  const wrote: Array<string> = [];
  a.processes.set(
    registryKey("claude-code", "sel"),
    fakeProc({
      alive: true,
      write: (line: string) => (wrote.push(line), true),
    }),
  );
  const quote = "q".repeat(400);
  a.askSideQuestion("sel", "", selectionContext(quote), quote);
  const parsed = JSON.parse(wrote[0] ?? "{}");
  assert.equal(
    parsed.request.question,
    `Explain the passage below from our conversation.\n\n${selectionContext(quote)}`,
    "a blank question is sent as the explain request plus the passage",
  );
  const entry = a.sideQuestions.get("sel")?.[0];
  assert.equal(entry?.question, "", "the ring keeps the blank question");
  assert.equal(
    entry?.quote,
    "q".repeat(300),
    "the ring keeps the first 300 characters of the quote",
  );
  // Answer it so no 120 s control timer keeps the test process alive.
  const requestId = String(parsed.request_id);
  a.resolveControl({
    type: "control_response",
    request_id: requestId,
    response: {
      request_id: requestId,
      subtype: "success",
      response: { response: "a" },
    },
  });
  await sleep(0);
  console.log("aside selection ok");
}

// Claude-only commands: the provider resolves like dsh (pick, then last request, then box default),
// and a command typed in a session on another provider refuses. Found by the Omni fork (@namastex888).
{
  const session = (events: Array<SessionEvent>, header?: string) =>
    fakeSession({
      snapshotEvents: () => events,
      requestHeader: () => (header ? { version: 1, config: { provider: header } } : undefined),
    });

  const live = new Map<string, Session>([
    ["picked", session([sessionEvent("model/selection", { provider: "deepseek" })], "claude-code")],
    [
      "forked",
      session(
        [
          sessionEvent("model/selection", { provider: "lutechi-llm" }),
          sessionEvent("request/header"),
        ],
        "claude-code",
      ),
    ],
    ["ran", session([], "claude-code-box")],
    ["fresh", session([])],
  ]);

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: (id: string) => live.get(id) },
      services: { agentDefaultModel: { currentSelection: () => ({ provider: "lutechi-llm" }) } },
    }),
    Config({}),
  );

  assert.equal(a.sessionProvider("picked"), "deepseek", "the pick wins over the last request");
  assert.equal(a.sessionProvider("ran"), "claude-code-box", "no pick: the last request's provider");
  assert.equal(
    a.sessionProvider("forked"),
    "claude-code",
    "a spent pick yields to the last request",
  );
  assert.equal(a.sessionProvider("fresh"), "lutechi-llm", "neither: the box default");
  assert.equal(a.sessionProvider("gone"), undefined, "an unknown session is not guessed");

  // notClaude reads only id and session.id.
  const agent = (id: string) =>
    fakeAgent({ id: asSessionId(id), session: fakeSession({ id: asSessionId(id) }) });

  assert.equal(a.notClaude(agent("ran"), "btw"), undefined, "an SSH box session keeps the command");
  assert.match(a.notClaude(agent("fresh"), "btw")?.text ?? "", /^\/btw .*lutechi-llm/);
  assert.equal(a.notClaude(agent("picked"), "review")?.kind, "error");
  assert.equal(a.notClaude(agent("gone"), "btw"), undefined, "unknown provider lets it through");
  const blind = new ClaudeCodeAdapter(bareCtx(), Config({}));
  assert.equal(blind.sessionProvider("x"), undefined, "no session service: undefined");
  console.log("claude-only commands ok");
}

// A bridged name dsh also serves as a skill runs on any model: on a session that is not on Claude,
// the line goes out as the user's turn so dsh expands the skill; a name dsh does not serve refuses.
{
  type Handler = Parameters<OptionalServices["commands"]["register"]>[0]["handler"];

  const handlers = new Map<string, Handler>();

  const commands = {
    register: (d: { name: string; handler: Handler }) => (
      handlers.set(d.name, d.handler),
      () => {}
    ),
    find: () => undefined,
  };

  const skills = {
    get: async (name: string) =>
      name === "mint" ? { invocation: { userInvocable: true } } : undefined,
  };

  const ctx = {
    on() {},
    logger: { info() {}, warn() {} },
    sessions: {
      get: () => fakeSession({ snapshotEvents: () => [], requestHeader: () => undefined }),
    },
    services: {
      commands,
      skills,
      agentDefaultModel: { currentSelection: () => ({ provider: "lutechi-llm" }) },
    },
  };

  const a = new ClaudeCodeAdapter(fakePluginContext(ctx), Config({ commandBridge: true }));
  await a.bridgeCommands(["mint", "verify"], undefined);
  const sent: Array<Message> = [];

  const target = fakeAgent({
    id: asSessionId("s"),
    session: fakeSession({ id: asSessionId("s") }),
    followup: (m: Message) => {
      sent.push(m);
    },
  });

  const signal = new AbortController().signal;

  const mint = await handlers.get("mint")!({
    agent: target,
    rawInput: " now",
    attachments: [],
    signal,
  });

  assert.equal(mint.kind, "success", "a skill dsh serves passes on a local-model session");
  assert.equal(sent.length, 1, "and goes out as the user's turn for dsh to expand");
  assert.ok(!/Claude Code/.test(mint.text ?? ""), "the notice does not say it went to Claude Code");

  const verify = await handlers.get("verify")!({
    agent: target,
    rawInput: "",
    attachments: [],
    signal,
  });

  assert.equal(verify.kind, "error", "a name without a file anywhere still refuses");
  assert.equal(sent.length, 1, "and sends nothing");
  assert.equal(await a.dshServesSkill(target, "verify"), false);
  const bare = new ClaudeCodeAdapter(bareCtx(), Config({}));
  assert.equal(
    await bare.dshServesSkill(target, "mint"),
    false,
    "no skill service: refuse as before",
  );

  // A skill or custom command only Claude Code has goes to the session's model with its
  // instructions, read from the file the CLI would expand; the hint switch turns that off, and an
  // ssh box never reads this box's files for it.
  const home = tempDir("omc-claude-home-");
  await mkdir(joinPath(home, "skills", "wish"), { recursive: true });
  await writeFile(
    joinPath(home, "skills", "wish", "SKILL.md"),
    "---\nname: wish\n---\nGrant: $ARGUMENTS\n",
  );
  await mkdir(joinPath(home, "commands"), { recursive: true });
  await writeFile(joinPath(home, "commands", "probe.md"), "Probe the box.\n");

  const own = new ClaudeCodeAdapter(
    fakePluginContext(ctx),
    Config({ commandBridge: true, configDir: home }),
  );

  await rm(joinPath(STATE_DIR, "hints.json"), { force: true });
  await own.bridgeCommands(["wish", "probe", "verify"], undefined);
  sent.length = 0;

  const wish = await handlers.get("wish")!({
    agent: target,
    rawInput: " a pony",
    attachments: [],
    signal,
  });

  assert.equal(wish.kind, "success", "a skill only Claude Code has runs on the session's model");
  assert.match(wish.text ?? "", /Claude Code's \/wish instructions/);
  assert.equal(sent.length, 2, "the line and the instructions");
  assert.equal(textOf(sent[0]!), "/wish a pony");
  assert.equal(sent[1]!.source?.kind, "skill-invocation", "in dsh's own skill shape");
  assert.match(textOf(sent[1]!), /<skill_content name="wish">/);
  assert.match(textOf(sent[1]!), /Base directory for this skill: .*skills\/wish\n/);
  assert.match(textOf(sent[1]!), /<skill_instructions>\nGrant: a pony\n<\/skill_instructions>/);
  assert.ok(!/^---/m.test(textOf(sent[1]!)), "frontmatter is left out");
  sent.length = 0;
  await handlers.get("wish")!({
    agent: target,
    rawInput: " $& and $' and $$",
    attachments: [],
    signal,
  });
  assert.match(
    textOf(sent[1]!),
    /Grant: \$& and \$' and \$\$\n/,
    "a dollar pattern typed as an argument is inserted as text",
  );
  sent.length = 0;

  const probe = await handlers.get("probe")!({
    agent: target,
    rawInput: "",
    attachments: [],
    signal,
  });

  assert.equal(probe.kind, "success", "a custom command too");
  assert.match(textOf(sent[1]!), /custom command; it has no resources/);
  sent.length = 0;

  const none = await handlers.get("verify")!({
    agent: target,
    rawInput: "",
    attachments: [],
    signal,
  });

  assert.equal(none.kind, "error", "no file: refused as before");
  assert.equal(sent.length, 0);
  await mkdir(own.stateDir, { recursive: true });
  await writeFile(
    joinPath(STATE_DIR, "hints.json"),
    JSON.stringify({ claudeSkillsAnywhereOff: true }),
  );
  const off = await handlers.get("wish")!({ agent: target, rawInput: "", attachments: [], signal });
  assert.equal(off.kind, "error", "the switch off refuses the name again");
  assert.equal(sent.length, 0);
  await rm(joinPath(STATE_DIR, "hints.json"), { force: true });

  const remote = new ClaudeCodeAdapter(
    fakePluginContext(ctx),
    Config({ commandBridge: true, configDir: home, sshHost: "far" }),
  );

  await remote.bridgeCommands(["wish"], undefined);
  const far = await handlers.get("wish")!({ agent: target, rawInput: "", attachments: [], signal });
  assert.equal(far.kind, "error", "an ssh box does not read this box's skill files");
  assert.equal(sent.length, 0);
  await rm(home, { recursive: true, force: true });
  console.log("bridged dsh skills ok");
}

// The picker's hide list: the plugin config's `hiddenModels` first, then the Settings switches from
// the box-wide hints file; a switch turned back on leaves no key, and other hints do not count.
{
  const a = new ClaudeCodeAdapter(bareCtx(), Config({ hiddenModels: ["claude-opus-5"] }));

  const hintsPath = joinPath(STATE_DIR, "hints.json");
  await mkdir(STATE_DIR, { recursive: true });
  await rm(hintsPath, { force: true });
  assert.deepEqual(await a.hiddenModelIds(), ["claude-opus-5"], "no hints file: the config alone");
  await writeFile(
    hintsPath,
    JSON.stringify({
      "hideModel:claude-code:claude-haiku-4-5": true,
      "hideModel:claude-code-far:claude-sonnet-5": true,
      starterOff: true,
    }),
  );
  assert.deepEqual(
    await a.hiddenModelIds(),
    ["claude-opus-5", "claude-haiku-4-5"],
    "this mount's switches, not another box's",
  );
  await rm(hintsPath, { force: true });
  console.log("hidden model ids ok");
}

// A hide switch announces the changed picker to dsh the way its own providers do, once per mount
// under this mount's provider id; a host context without `emit` is left alone.
{
  const emitted: Array<Array<unknown>> = [];

  const a = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, emit: (...args: Array<unknown>) => emitted.push(args) }),
    Config({}),
  );

  a.modelsUpdated();
  assert.ok(
    emitted.some((e) => e[0] === "llm/models-updated" && e[1] === "claude-code"),
    "dsh's models-updated event for this provider",
  );
  new ClaudeCodeAdapter(bareCtx(), Config({})).modelsUpdated();
  console.log("models updated ok");
}

// Fake processes above never answer `list_models`, and its 10 s timers would hold the run open.
process.exit(0);
