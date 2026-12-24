// MCP bridge: exposes the dsh tools visible to a session's agent (subagents, jobs, skills, ...) to
// the Claude Code process of that session over MCP Streamable HTTP, so a Claude parent can fan out
// to dsh subagents and they show up under the session like any other child. File tools are left out
// while Claude Code has its own (`builtinTools`). Guarded by a per-process key that only the adapter
// knows.
// This is an I/O boundary: JSON-RPC bodies are decoded here.
//
// On DSH Desktop the bridge listens on its own loopback port rather than only on dsh's web server:
// Desktop wraps every web server route in a browser-access gate (403 for anything without the
// Electron renderer's capability header), which the CLI's MCP client has no way to present, so a
// bridge served only there is unreachable and Claude sees zero dsh tools. Plain `dsh web` has no
// gate and keeps the web server route alone, whose port is the one dsh was started on. The web
// server route is registered either way, and is the fallback when the listener cannot start.
import { TYPED_META } from "./typed-steers.js";
import { setTimeout as sleep } from "node:timers/promises";
import { idOf, isImageRef, isRec } from "./decode.js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { dirname, join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readBody } from "./sessions.js";
import { KEY_HEADER } from "./mcp-config.js";

// The header name lives in mcp-config.ts, a leaf, so the CLI argument builder can read it without
// importing this module, whose route helpers lead back to the adapter.
export { KEY_HEADER } from "./mcp-config.js";

import { errorText } from "./process.js";
import type { RelayResult } from "./process.js";
import type {
  Agent,
  DshToolsRegistry,
  ImageAttachmentRef,
  JsonValue,
  PluginContext,
  ModelRoute,
  SessionId,
  ToolSchema,
  WebServer,
} from "./dsh.js";
import { asSessionId } from "./dsh.js";
import { loadRelayImages, resolvedAgent } from "./adapter/turn.js";
import { PLAN_REFUSAL, planRefuses } from "./plan-gate.js";

/** The MCP tool `_meta` key Claude Code reads to load a tool up front instead of deferring it. */
export const ALWAYS_LOAD = "anthropic/alwaysLoad";

/** HTTP endpoint path for the MCP bridge handler. */
export const MCP_PATH = "/dsh-oh-my-claude/mcp";
const PROTOCOL = "2025-06-18";
const BODY_LIMIT = 1024 * 1024;

/** dsh tools Claude Code already has natively; proxying them would only confuse the model.
 *  `str_replace_editor` is the file editor some presets offer in place of `edit`; `apply_patch`
 *  is registered beside `edit` by default since dsh 0.2.3-alpha.3. */
export const HIDDEN = new Set([
  "read",
  "write",
  "edit",
  "multi_edit",
  "str_replace_editor",
  "apply_patch",
  "glob",
  "grep",
  "ls",
  "run_code",
]);

/** Each hidden dsh file tool and the Claude Code built-ins that stand in for it. A dsh tool is
 *  left off the bridge only while one of its stand-ins is on, so a mount that switches Claude
 *  Code's file tools off (`builtinTools`) gets dsh's own instead of none. `ls` goes with Glob, the
 *  listing tool Claude Code still has. */
const NATIVE_TWINS = {
  read: ["Read"],
  write: ["Write"],
  edit: ["Edit", "MultiEdit"],
  multi_edit: ["Edit", "MultiEdit"],
  str_replace_editor: ["Edit", "MultiEdit"],
  apply_patch: ["Edit", "MultiEdit"],
  glob: ["Glob"],
  grep: ["Grep"],
  ls: ["LS", "Glob"],
} satisfies Record<string, ReadonlyArray<string>>;

/**
 * The dsh tools the bridge leaves out for a CLI started with these built-ins (the `--tools` list):
 * all of `HIDDEN` for `default`, and otherwise only the file tools whose Claude Code stand-in is on.
 * `run_code` stays out either way: it is dsh's executor transport, offered alone in code mode.
 */
export function hiddenFor(builtins: ReadonlyArray<string>): ReadonlySet<string> {
  if (builtins.includes("default")) {
    return HIDDEN;
  }

  const on = new Set(builtins.flatMap((b) => b.split(",")).map((b) => b.trim()));
  const hidden = new Set([RUN_CODE]);

  for (const [tool, twins] of Object.entries(NATIVE_TWINS)) {
    if (twins.some((t) => on.has(t))) {
      hidden.add(tool);
    }
  }

  return hidden;
}

/** dsh's file tools that change files. Bridged only when `builtinTools` leaves their Claude Code
 *  twin out, and then listed without the read-only hint, so Claude Code runs them one at a time. */
const FILE_WRITERS = new Set(["write", "edit", "multi_edit", "str_replace_editor", "apply_patch"]);

/** dsh's code-mode tool: under a PTC preset it is the only tool the model may call directly. */
export const RUN_CODE = "run_code";

/** `run_code` when dsh offers the agent only that tool (a code-mode preset), else undefined. dsh's
 *  registry lists every registered tool either way; the request header holds what the model sees. */
export const codeModeTool = (agent: Agent): ToolSchema | undefined => {
  const offered = agent.session?.requestHeader()?.tools;
  const only = offered?.length === 1 ? offered[0] : undefined;

  return only?.name === RUN_CODE ? only : undefined;
};

/** The dsh tools the bridge offers `agent`: in code mode only `run_code`; otherwise what dsh shows
 *  that agent, minus the ones Claude Code has natively (`hidden`, see `hiddenFor`). `open_session`
 *  and its two siblings are the bridge's own, not dsh tools, so code mode leaves them alone; the
 *  callers that offer them add them. */
const bridgedSchemas = (
  tools: DshToolsRegistry,
  agent: Agent,
  hidden: ReadonlySet<string> = HIDDEN,
): Array<ToolSchema> => {
  const runCode = codeModeTool(agent);

  return runCode
    ? [runCode]
    : tools
        .getAll(agent)
        .filter((t) => !hidden.has(t.name))
        .map(schemaOf);
};

/** The model-facing fields of a dsh tool definition, as dsh's own `projectToolSchema` keeps them:
 *  the definition also carries `execute` and its output renderer, which must not reach a digest
 *  or a tools/list reply. `parameters` is shared, not copied; nothing here mutates it. */
const schemaOf = ({ name, description, parameters, deferLoading }: ToolSchema): ToolSchema => {
  const schema: ToolSchema = { name, description, parameters };

  if (deferLoading) {
    schema.deferLoading = deferLoading;
  }

  return schema;
};

/** Bridge-only tool: a new top-level dsh session (sidebar row), not a child of the caller. */
const OPEN_SESSION: ToolSchema = {
  name: "open_session",
  description:
    "Start a new top-level dsh session in a workspace and send it a first prompt. It appears in the sidebar as its own session, not under this one, and runs independently. Its replies do not come back here on their own: read them with wait_session. Omit provider and model for the dsh default. Returns the new session id.",
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "The complete first message for the new session." },
      workspaceId: {
        type: "string",
        description: "Workspace id to open it in. Default: the workspace of this session.",
      },
      provider: { type: "string", description: "LLM provider id, e.g. claude-code." },
      model: { type: "string", description: "Model id for that provider." },
      reasoningEffort: {
        type: "string",
        description:
          "Thinking level for that model, e.g. low, medium, high. Applied only with provider and model. Default: the provider's default.",
      },
      agentPreset: { type: "string", description: "Agent preset id. Default: the dsh default." },
    },
    required: ["prompt"],
  },
};

/** Bridge-only tool: a follow-up into a session that already exists, so a correction or hint keeps
 *  that session's context instead of paying for a new one. dsh's `send_message` cannot do it: it
 *  reaches only the caller's own children and teammates, and an open_session row is neither. */
const PROMPT_SESSION: ToolSchema = {
  name: "prompt_session",
  description:
    "Send a follow-up message into an existing dsh session, e.g. one open_session returned. A cold session resumes and keeps its own context. mode queue (default) runs it after the current turn; steer injects it into the running turn. provider, model and reasoningEffort are optional and switch that session's model before the message is sent, for that session only. The switch applies from the session's next step, so a turn it is already running continues on the new model, and the session stays on it until switched again. A model without a provider keeps the session's provider; reasoningEffort alone keeps its model; a different model without reasoningEffort runs at that model's default effort, while the same model keeps its effort. Switching to a provider or model dsh does not list, or to an effort the model does not take, is refused and nothing is sent; a session already on an unlisted model keeps it. Without the three the session keeps its own model. The message arrives under a line naming this session as its sender. Returns at once with a cursor, and the model when one was set: pass the cursor to wait_session as afterSeq to read only the replies that come after this message.",
  parameters: {
    type: "object",
    properties: {
      sessionId: { type: "string", description: "Target session id, as open_session returned it." },
      prompt: { type: "string", description: "The complete message to send." },
      mode: {
        type: "string",
        enum: ["queue", "steer"],
        description: "queue (default) waits for the running turn; steer injects into it.",
      },
      provider: {
        type: "string",
        description:
          "LLM provider id to switch the session to, e.g. claude-code. Needs model. Default: its own.",
      },
      model: {
        type: "string",
        description: "Model id to switch the session to. Default: its own.",
      },
      reasoningEffort: {
        type: "string",
        description:
          "Thinking level to switch the session to, e.g. low, medium, high. Default: the session's own, or the model's default when switching to a different model.",
      },
    },
    required: ["sessionId", "prompt"],
  },
};

/** Longest wait_session accepts. Claude's MCP client drops a call that stays silent for about
 *  300 s, so a longer wait would lose its answer; Claude calls again instead. */
const WAIT_MAX_S = 240;

/** Most assistant messages one wait_session asks dsh for. dsh's own default, pinned here because
 *  the tool description states it; WAIT_MAX_CHARS is what bounds the size. */
const WAIT_MAX_REPLIES = 50;

/** Most reply text one wait_session returns. Past its MCP output cap Claude Code moves a result
 *  out of the conversation into a file, and below the cap a long one still fills the caller's
 *  context; Chinese runs near a token a character, so the bound is set for that case. */
const WAIT_MAX_CHARS = 16_000;

/** Bridge-only tool: the other half of open_session and prompt_session, which return at once. */
const WAIT_SESSION: ToolSchema = {
  name: "wait_session",
  description: `Wait until a dsh session stops working (idle, or waiting on input such as an approval or a question) or the timeout passes, then return its assistant replies, oldest first. afterSeq, from prompt_session, limits them to the replies after that point; without it the session's latest replies come back. At most ${WAIT_MAX_REPLIES} replies and ${WAIT_MAX_CHARS} characters of reply text are returned, the newest kept. The first line ends with the next afterSeq: on timeout, call again with that one, and replies already returned are not repeated. Default timeout 30 s, longest ${WAIT_MAX_S} s.`,
  parameters: {
    type: "object",
    properties: {
      sessionId: { type: "string", description: "Session id, as open_session returned it." },
      afterSeq: {
        type: "integer",
        description:
          "Return only replies after this cursor, as prompt_session or the last wait_session gave it.",
      },
      timeoutSeconds: {
        type: "integer",
        description: `How long to wait, 1 to ${WAIT_MAX_S}. Default 30.`,
      },
    },
    required: ["sessionId"],
  },
};

/** The bridge's own tools in the order tools/list offers them. */
const OWN_TOOLS = [OPEN_SESSION, PROMPT_SESSION, WAIT_SESSION];

/** A call refused for its arguments. The caller made the mistake, so it gets the message alone:
 *  no stack in the answer, no line in the log. */
class BadCall extends Error {
  /** Marks the refusal; the name stays `Error`, which the text Claude reads starts with. */
  readonly refusedCall = true;
}

/** True for a BadCall, told by its marker: the one error class the bridge throws on purpose. */
const isBadCall = (error: unknown): boolean => isRec(error) && error.refusedCall === true;

/** The open_session arguments Claude sends, as far as the bridge reads them. */
interface OpenSessionArgs {
  prompt?: JsonValue;
  workspaceId?: JsonValue;
  provider?: JsonValue;
  model?: JsonValue;
  reasoningEffort?: JsonValue;
  agentPreset?: JsonValue;
}

/** True when the bridge key header equals the key, compared in constant time so the answer's
 *  timing says nothing about how much of a guess was right. A missing header, a repeated one (Node
 *  hands those over as an array) or one of another length is false without comparing. */
export function keyMatches(header: string | Array<string> | undefined, key: string): boolean {
  if (typeof header !== "string") {
    return false;
  }

  const a = Buffer.from(header);
  const b = Buffer.from(key);

  return a.length === b.length && timingSafeEqual(a, b);
}

/** The value when it is a string, else undefined; never a coerced value. */
const str = (v: JsonValue | undefined): string | undefined =>
  typeof v === "string" ? v : undefined;

/** The host services openSession needs; all are injected before the bridge mounts. */
type OpenHost = Required<
  Pick<PluginContext, "sessions" | "workspaceRegistry" | "sessionController">
>;

/** The host services promptSession needs: the controller, and dsh's model list to check a switch. */
type PromptHost = Pick<OpenHost, "sessionController"> & Pick<PluginContext, "llm">;

/**
 * Creates and initializes a new top-level dsh session with an initial prompt.
 * Used by the MCP bridge to fan out sessions from Claude Code to dsh. A provider is applied only
 * with a model; either alone is ignored and the session opens on dsh's default route. A reasoning
 * effort rides on that route and is ignored without it; dsh does not check it against the model,
 * so an effort the model lacks shows up in the new session's first turn, like an unknown model.
 * A missing or blank prompt throws BadCall before any session is created.
 */
export async function openSession(
  ctx: OpenHost,
  agent: Agent,
  args: OpenSessionArgs,
  signal: AbortSignal,
): Promise<string> {
  // Checked before anything is created: a call without a prompt (a model passing another tool's
  // arguments, say) would otherwise open a session whose first message reads "undefined".
  const prompt = str(args.prompt) ?? "";

  if (!prompt.trim()) {
    throw new BadCall("open_session needs a non-empty prompt");
  }

  const sessionOf = agent.session;

  const cwd =
    sessionOf?.header?.cwd ?? (sessionOf ? ctx.sessions.get(sessionOf.id)?.header?.cwd : undefined);

  // dsh answers which workspace a folder belongs to; a folder that is gone belongs to none.
  const here = async () =>
    cwd ? await ctx.workspaceRegistry.resolveByPath(cwd).catch(() => undefined) : undefined;

  const workspaceId = str(args.workspaceId) ?? (await here())?.id;

  const agentPreset = str(args.agentPreset);

  const create: Parameters<OpenHost["sessionController"]["create"]>[0] = workspaceId
    ? { workspaceId }
    : { cwd };

  if (agentPreset) {
    create.agentPreset = agentPreset;
  }

  const { sessionId } = await ctx.sessionController.create(create);
  const provider = str(args.provider);
  const model = str(args.model);
  // From huananhuxu-debug's patch in #250: without it every child ran at the provider's default.
  const reasoningEffort = str(args.reasoningEffort);

  // dsh 0.2 dropped `agents.selectForNextRequest`. The controller's `selectModel` is not the
  // replacement: it also saves the pick as the box's default for every new session, so a model
  // Claude named for one child would become everyone's. The child's own agent takes the route
  // instead, the step `selectModel` runs before that save. dsh leaves validation to the caller,
  // so an unknown model fails in the new session's first turn, where it shows.
  // A route that cannot be set archives the new, still empty session before the error goes back,
  // so a failed call leaves no blank row in the sidebar.
  if (provider && model) {
    try {
      const child = resolvedAgent(await ctx.sessionController.resolveAgent(sessionId));

      // An agent without a model route would leave the session on dsh's default without a word.
      if (!child.model) {
        throw new Error(`session ${sessionId} has no agent to select ${provider}/${model} on`);
      }

      child.model.select(
        reasoningEffort ? { provider, model, reasoningEffort } : { provider, model },
      );
    } catch (error) {
      await ctx.workspaceRegistry.archiveSession(sessionId).catch(() => {});
      throw error;
    }
  }

  await ctx.sessionController.prompt(
    {
      sessionId,
      requestId: randomUUID(),
      // Required from dsh 0.1.7: a prompt says whether it queues behind the running turn or
      // steers into it. A fresh child session has no turn to steer, so it queues.
      mode: "queue",
      content: [{ type: "text", text: `${senderLine(agent, "open_session")}\n\n${prompt}` }],
    },
    signal,
  );

  return `opened session ${sessionId}${workspaceId ? ` in workspace ${workspaceId}` : ` at ${cwd}`}`;
}

/** The target session id from a prompt_session or wait_session call. Throws when it is missing or
 *  names the calling session: a session prompting itself would queue behind its own turn, and one
 *  waiting on itself would only ever time out. */
function targetOf(agent: Agent, args: Record<string, JsonValue>, tool: string): SessionId {
  const id = str(args.sessionId);

  if (!id) {
    throw new BadCall(`${tool} needs a sessionId`);
  }

  if (agent.session?.id === id) {
    throw new BadCall(`${tool} cannot target the calling session`);
  }

  return asSessionId(id);
}

/** The line prompt_session and open_session put above a message. dsh records the message as a plain
 *  user message with nothing to say who sent it, so without this line the target session, and the
 *  owner reading its transcript, could not tell it from the owner's own typing. The model reads it,
 *  so it is not translated. */
const senderLine = (agent: Agent, tool: "prompt_session" | "open_session"): string =>
  `[Sent by the agent in dsh session ${agent.session?.id ?? "unknown"} through ${tool}, not typed by the user.]`;

/**
 * Switches the target session to the route prompt_session's optional `provider`, `model` and
 * `reasoningEffort` name, for that session alone (#278), and returns it; undefined, with nothing
 * resolved or changed, when the call names none of the three (an empty string counts as not named).
 * A missing provider or model comes from the session's current route. A missing effort is kept
 * while the provider and model stay the same, as dsh's own configured-route switch keeps it, and
 * dropped for a different model, which then runs at its own default. A different model has to be
 * one dsh lists (`modelAvailable`, the check dsh's picker runs); the current one is not checked
 * again, since a hidden or unlisted model a session already runs on keeps running. Then the effort
 * is checked against the model (`resolveCallConfig`). Either refusal fails this call instead of the
 * next step of a turn the session may already be running. Resolving the agent resumes a cold
 * session, so one whose route is then refused stays loaded, unchanged. A `prompt` that fails after
 * the select leaves the session on the new route with nothing sent. Like openSession, it selects on
 * the agent rather than calling `selectModel`, which would also make the pick the default for new
 * sessions.
 */
async function switchRoute(
  ctx: PromptHost,
  sessionId: SessionId,
  args: Record<string, JsonValue>,
  signal: AbortSignal,
): Promise<ModelRoute | undefined> {
  // A wrong type is refused rather than dropped: dropped, the message would go out on the old
  // route while the caller believes it switched. A JSON null reads as "not given", as elsewhere.
  for (const key of ["provider", "model", "reasoningEffort"] as const) {
    if (args[key] !== null && args[key] !== undefined && typeof args[key] !== "string") {
      throw new BadCall(`prompt_session ${key} must be a string`);
    }
  }

  const provider = str(args.provider) || undefined;
  const model = str(args.model) || undefined;
  const reasoningEffort = str(args.reasoningEffort) || undefined;

  if (!provider && !model && !reasoningEffort) {
    return undefined;
  }

  if (provider && !model) {
    throw new BadCall("prompt_session needs a model with a provider");
  }

  const target = resolvedAgent(await ctx.sessionController.resolveAgent(sessionId));

  if (!target.model) {
    throw new Error(`session ${sessionId} has no agent to select a model on`);
  }

  const current = target.model.current();

  const route: ModelRoute = {
    provider: provider ?? current?.provider ?? "",
    model: model ?? current?.model ?? "",
  };

  if (!route.provider || !route.model) {
    throw new BadCall(`session ${sessionId} has no model yet; name a provider and a model`);
  }

  const same = route.provider === current?.provider && route.model === current.model;
  const effort = reasoningEffort ?? (same ? current.reasoningEffort : undefined);

  if (effort) {
    route.reasoningEffort = effort;
  }

  const offered =
    same ||
    (ctx.llm.listProviders().some((p) => p.id === route.provider) &&
      (await ctx.llm.listModels(route.provider)).some((m) => m.id === route.model));

  if (!offered) {
    throw new BadCall(
      `${route.provider}/${route.model} is not a model dsh offers${provider ? "" : "; name its provider if it is another provider's model"}; nothing was sent`,
    );
  }

  try {
    await ctx.llm.resolveCallConfig(route, signal);
  } catch (error) {
    // Only the caller's mistake is a BadCall; an adapter or network failure is logged as itself.
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "UNSUPPORTED_REASONING_EFFORT"
    ) {
      throw new BadCall(`${error.message}; nothing was sent`);
    }

    throw error;
  }

  target.model.select(route);

  return route;
}

/**
 * Sends a follow-up into an existing session (#255, from huananhuxu-debug's patch), under a line
 * naming the calling session as its sender. The cursor is read before the prompt, so replies past
 * it are this message's, plus any the session's running turn finishes meanwhile; reading it does
 * not wake a cold session, and an unknown id fails there with dsh's own "not found". dsh's `prompt`
 * resolves the session itself, so a cold one resumes only for a message that is really sent, and
 * keeps its route unless the call names one, which `switchRoute` sets first.
 */
export async function promptSession(
  ctx: PromptHost,
  agent: Agent,
  args: Record<string, JsonValue>,
  signal: AbortSignal,
): Promise<string> {
  const sessionId = targetOf(agent, args, PROMPT_SESSION.name);
  const prompt = str(args.prompt) ?? "";

  if (!prompt.trim()) {
    throw new BadCall("prompt_session needs a non-empty prompt");
  }

  const mode = str(args.mode) === "steer" ? "steer" : "queue";
  const { cursor } = await ctx.sessionController.state({ sessionId }, signal);
  const route = await switchRoute(ctx, sessionId, args, signal);
  await ctx.sessionController.prompt(
    {
      sessionId,
      requestId: randomUUID(),
      mode,
      content: [{ type: "text", text: `${senderLine(agent, "prompt_session")}\n\n${prompt}` }],
    },
    signal,
  );

  const on = route
    ? ` on ${route.provider}/${route.model}${route.reasoningEffort ? ` at ${route.reasoningEffort} effort` : ""}`
    : "";

  return `sent to session ${sessionId} (${mode})${on}; afterSeq ${cursor}`;
}

/** The visible text of one dsh assistant message, its text blocks joined; empty when it has none.
 *  dsh's reasoning blocks carry a `text` field too, so the block type is what is checked: tool
 *  calls and thinking are the session's working, not its answer. */
function replyText(data: JsonValue): string {
  // An assistant message nests its blocks under `message`.
  const message = isRec(data) ? data.message : undefined;
  const content = isRec(message) ? message.content : undefined;

  return (Array.isArray(content) ? content : [])
    .flatMap((b: unknown) =>
      b &&
      typeof b === "object" &&
      "type" in b &&
      b.type === "text" &&
      "text" in b &&
      typeof b.text === "string"
        ? [b.text]
        : [],
    )
    .join("\n")
    .trim();
}

/**
 * Waits on a session through dsh's own `sessionController.wait` and renders its text replies,
 * oldest first, under a status line that ends with the cursor to pass next time. The output is
 * bounded twice: dsh is asked for WAIT_MAX_REPLIES messages at most, and the newest of those are
 * kept up to WAIT_MAX_CHARS, the oldest kept one cut short; a line says when older replies were
 * left out, and nothing here can fetch them afterwards. An afterSeq or timeoutSeconds of the wrong
 * type is refused, since a wait that quietly ran without its cursor returned old replies as if they
 * answered the last message. A timeout outside 1..WAIT_MAX_S seconds is clamped rather than refused.
 */
export async function waitSession(
  ctx: Pick<OpenHost, "sessionController">,
  agent: Agent,
  args: Record<string, JsonValue>,
  signal: AbortSignal,
): Promise<string> {
  const sessionId = targetOf(agent, args, WAIT_SESSION.name);
  // A JSON null reads as "not given", the way Claude sometimes fills an optional argument.
  const after = args.afterSeq ?? undefined;

  if (
    after !== undefined &&
    !(typeof after === "number" && Number.isSafeInteger(after) && after >= -1)
  ) {
    throw new BadCall(
      "wait_session afterSeq must be an integer, -1 or more, as prompt_session or the last wait_session gave it",
    );
  }

  const seconds = args.timeoutSeconds ?? 30;

  if (typeof seconds !== "number") {
    throw new BadCall(`wait_session timeoutSeconds must be a number, 1 to ${WAIT_MAX_S}`);
  }

  const timeoutMs = Math.round(Math.min(Math.max(seconds, 1), WAIT_MAX_S) * 1000);

  const { reason, state, output } = await ctx.sessionController.wait(
    after === undefined
      ? { sessionId, timeoutMs, maxMessages: WAIT_MAX_REPLIES }
      : // `+ 0` turns a -0 into 0: dsh refuses -0 as a cursor.
        { sessionId, timeoutMs, maxMessages: WAIT_MAX_REPLIES, afterSeq: after + 0 },
    signal,
  );

  const status = [
    `session ${sessionId}: ${reason}`,
    state.running ? "running" : "not running",
    `${state.queue?.length ?? 0} queued`,
    state.pendingInput.length > 0 ? `${state.pendingInput.length} waiting on input` : "",
    `afterSeq ${state.cursor}`,
  ].filter(Boolean);

  const replies: Array<string> = [];
  let room = WAIT_MAX_CHARS;
  let leftOut = output.truncated;

  // dsh hands the records newest first, so the budget goes to the latest replies.
  for (const { event } of output.records) {
    const text = replyText(event.data);

    if (!text) {
      continue;
    }

    if (room <= 0) {
      leftOut = true;
      break;
    }

    // A cut that lands inside an emoji would leave half of its surrogate pair behind.
    const kept =
      text.length > room
        ? `${text.slice(0, room).replace(/[\uD800-\uDBFF]$/, "")}… (reply cut short)`
        : text;

    room -= text.length;
    replies.unshift(`--- reply at seq ${event.seq} ---\n${kept}`);
  }

  if (leftOut) {
    replies.unshift("(older replies left out)");
  }

  return [status.join(", "), ...(replies.length ? replies : ["(no replies in range)"])].join("\n");
}

/** Text of a tool's rendered output: text blocks read as text, anything else as JSON. */
const textOf = (blocks: JsonValue): string =>
  (Array.isArray(blocks) ? blocks : [blocks])
    .map((b) =>
      b && typeof b === "object" && !Array.isArray(b) && typeof b.text === "string"
        ? b.text
        : JSON.stringify(b),
    )
    .join("\n");

/** The reply content for a tool's result: its text, then the images loaded for it. */
const contentOf = ({ text, images = [] }: RelayResult): CallResult["content"] => [
  { type: "text", text },
  ...images.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mediaType })),
];

/** One tool as tools/list offers it. */
interface ListedTool {
  name: string;
  description: string;
  inputSchema: Record<string, JsonValue>;
  annotations: { readOnlyHint: boolean };
  _meta?: Record<string, JsonValue>;
}

/** One JSON-RPC request as the CLI sends it; only `id`, `method` and `params` are read. */
export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonValue;
  method?: string;
  params?: Record<string, JsonValue>;
}

/** A tools/call result: text content, any images after it, flagged when the tool failed. */
interface CallResult {
  content: Array<
    { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
  >;
  isError?: boolean;
  /** MCP metadata Claude Code keeps on the transcript row and never shows the model. */
  _meta?: Record<string, JsonValue>;
}

/** A JSON-RPC reply: a result, or an error object. */
/** What the bridge answers a JSON-RPC request with: the handshake, an empty pong, the tool list,
 *  or a call's result. */
export type JsonRpcResult =
  | {
      protocolVersion: string;
      capabilities: { tools: Record<string, never> };
      serverInfo: { name: string; version: string };
    }
  | Record<string, never>
  | { tools: Array<ListedTool> }
  | CallResult;

export interface JsonRpcReply {
  jsonrpc: "2.0";
  id: JsonValue | undefined;
  result?: JsonRpcResult;
  error?: { code: number; message: string };
}

/** The JSON-RPC reply for a failed call: a result with `isError` set and the error's text, under
 *  the request's own id. */
const errorReply = (id: JsonValue | undefined, e: unknown): JsonRpcReply => ({
  jsonrpc: "2.0",
  id,
  result: { content: [{ type: "text", text: errorText(e) }], isError: true },
});

/** What handleRpc needs from the host for one request. */
export interface RpcEnv {
  tools: DshToolsRegistry;
  agent: Agent;
  signal: AbortSignal;
  version: string;
  open?: (args: OpenSessionArgs) => Promise<string>;
  /** prompt_session and wait_session; each is offered only when given, like `open`. */
  prompt?: (args: Record<string, JsonValue>) => Promise<string>;
  wait?: (args: Record<string, JsonValue>) => Promise<string>;
  relay?: (
    name: string,
    args: Record<string, JsonValue>,
    signal: AbortSignal,
    toolUseId: string | undefined,
  ) => Promise<RelayResult | undefined> | undefined;
  /** The session CLI's permission mode right now, read once per tools/call so a switch made after
   *  spawn counts; undefined when unknown, which gates nothing. */
  mode?: () => string | undefined;
  /** The dsh tools left off for this session (`hiddenFor`); `HIDDEN` when not given. */
  hidden?: ReadonlySet<string>;
  /** Mark every dsh tool dsh itself loads up front as one Claude Code must load up front too
   *  (`toolLoading: dsh`); otherwise Claude Code defers all of them behind its ToolSearch. */
  alwaysLoad?: boolean;
  log?: (level: string, msg: string) => void;
  /** dsh's image store, for the images of a tool that runs here rather than in a live turn. */
  attachments?: PluginContext["attachments"];
}

/** The tool_use id Claude Code stamps on a tools/call (`_meta["claudecode/toolUseId"]`), which
 *  ties the request to the exact block in the stream; undefined when the CLI sends none. */
const toolUseIdOf = (msg: JsonRpcRequest): string | undefined => {
  const meta = msg.params?.["_meta"];

  return meta && typeof meta === "object" && !Array.isArray(meta)
    ? str(meta["claudecode/toolUseId"])
    : undefined;
};

/** The answer to a request that asks nothing of the session: the connection's handshake, a ping, or
 *  null for a notification. Undefined for every other request. */
const greeting = (msg: JsonRpcRequest, version: string): JsonRpcReply | null | undefined => {
  if (msg.id === undefined) {
    return null;
  }

  if (msg.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: str(msg.params?.protocolVersion) ?? PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "dsh", version },
      },
    };
  }

  return msg.method === "ping" ? { jsonrpc: "2.0", id: msg.id, result: {} } : undefined;
};

/** One JSON-RPC request against the tools visible to `agent`. Returns null for notifications. */
export async function handleRpc(
  msg: JsonRpcRequest,
  {
    tools,
    agent,
    signal,
    version,
    open,
    prompt,
    wait,
    relay,
    mode,
    hidden = HIDDEN,
    alwaysLoad = false,
    log,
    attachments,
  }: RpcEnv,
): Promise<JsonRpcReply | null> {
  // The bridge's own tools the host provided, by name; dsh never sees these.
  const own = new Map<string, (args: Record<string, JsonValue>) => Promise<string>>();

  if (open) {
    own.set(OPEN_SESSION.name, open);
  }

  if (prompt) {
    own.set(PROMPT_SESSION.name, prompt);
  }

  if (wait) {
    own.set(WAIT_SESSION.name, wait);
  }

  const reply = (result: JsonRpcResult): JsonRpcReply => ({ jsonrpc: "2.0", id: msg.id, result });

  /** Writes a failed call to the log with its stack, and returns that stack. */
  const logged = (e: unknown): string => {
    const stack = e instanceof Error ? (e.stack ?? e.message) : String(e);
    log?.("warn", `mcp bridge: ${str(msg.params?.name) ?? msg.method} failed: ${stack}`);

    return stack;
  };

  /** The reply for a failed dsh tool: logged, and answered with the stack, as it always was. */
  const failed = (e: unknown): JsonRpcReply => errorReply(msg.id, logged(e));

  const greeted = greeting(msg, version);

  if (greeted !== undefined) {
    return greeted;
  }

  switch (msg.method) {
    case "tools/list":
      return reply({
        tools: bridgedSchemas(tools, agent, hidden)
          // readOnlyHint is what Claude Code keys concurrency on: without it every MCP call runs
          // one after another, so parallel subagents would serialize. dsh's own permission
          // presets still govern what a child may do.
          .map((t) => {
            const listed: ListedTool = {
              name: t.name,
              description: t.description,
              inputSchema: t.parameters,
              // A dsh file writer served because its Claude Code twin is left out (`builtinTools`)
              // changes files: run in parallel with other calls, two writes could race.
              annotations: { readOnlyHint: !FILE_WRITERS.has(t.name) },
            };

            // Claude Code defers every MCP tool behind ToolSearch, however few there are (2.1.323
            // with five), so a model would start with no dsh tool in view. This key, which the
            // CLI reads per tool, keeps one loaded; a tool dsh defers itself stays deferred.
            // `_meta` is MCP's own name for the field.
            if (alwaysLoad && t.deferLoading !== true) {
              listed["_meta"] = { [ALWAYS_LOAD]: true };
            }

            return listed;
          })
          .concat(
            OWN_TOOLS.flatMap((t) =>
              !own.has(t.name)
                ? []
                : [
                    {
                      name: t.name,
                      description: t.description,
                      inputSchema: t.parameters,
                      // prompt_session changes another session, so the CLI runs it on its own: batched
                      // beside a wait_session, the wait could otherwise read the session before it lands.
                      annotations: { readOnlyHint: t !== PROMPT_SESSION },
                    },
                  ],
            ),
          ),
      });
    case "tools/call": {
      const name = str(msg.params?.name) ?? "";
      const rawArgs = msg.params?.arguments;

      const args: Record<string, JsonValue> =
        rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};

      // First, ahead of the bridge's own tools and code mode: plan mode runs hinted tools unasked.
      if (planRefuses(name, mode?.())) {
        return errorReply(msg.id, PLAN_REFUSAL);
      }

      const ownTool = own.get(name);

      if (ownTool) {
        try {
          return reply({ content: [{ type: "text", text: await ownTool(args) }] });
        } catch (error) {
          // The message alone goes back: a stack of plugin and dsh paths tells Claude nothing
          // about a mistyped session id. A refused argument is not logged either.
          if (!isBadCall(error)) {
            logged(error);
          }

          return errorReply(msg.id, error);
        }
      }

      const codeMode = codeModeTool(agent) !== undefined;

      if (codeMode && name !== RUN_CODE) {
        return errorReply(
          msg.id,
          `only ${RUN_CODE} is callable directly in code mode; call ${name} from a ${RUN_CODE} program`,
        );
      }

      // run_code is dsh's executor transport, not a registered tool: only a live turn's relay can run it.
      if (codeMode && !relay) {
        return errorReply(msg.id, `${RUN_CODE} needs a live dsh turn`);
      }

      const tool = codeMode || hidden.has(name) ? undefined : tools.get(name, agent);

      if (!tool && !codeMode) {
        return errorReply(msg.id, `unknown tool ${name}`);
      }

      try {
        // A live Claude turn takes the call first: dsh then runs the tool itself and renders it
        // natively (subagent cards, counts, notices). Otherwise execute it here.
        const relayed = relay ? await relay(name, args, signal, toolUseIdOf(msg)) : undefined;

        if (relayed) {
          const result: CallResult = { content: contentOf(relayed) };

          if (relayed.isError) {
            result.isError = true;
          }

          if (relayed.typed && relayed.typed.length > 0) {
            result["_meta"] = { [TYPED_META]: relayed.typed };
          }

          return reply(result);
        }

        if (!tool) {
          return errorReply(msg.id, `${RUN_CODE} needs a live dsh turn`);
        }

        // Its own root: dsh's `wait_agent` reads `rootCallId` to tell one model call's waits apart
        // and threw on a call without one ("reading 'ids'", dsh 0.2.3-alpha.4).
        const callId = randomUUID();
        const exec = { agent, signal, name, arguments: args, callId, rootCallId: callId };
        const returned = await tool.execute(args, exec);
        const rendered = tool.output?.render ? tool.output.render(args, returned) : returned;

        const blocks: Array<JsonValue> = Array.isArray(rendered) ? rendered : [rendered];
        const refs: Array<ImageAttachmentRef> = [];

        // dsh's loop is not there to load an image for the model, so its reference is loaded here.
        const rest = blocks.filter((b) => {
          const ref = isRec(b) && b.type === "image" ? b.attachment : undefined;

          return !(isImageRef(ref) && refs.push(ref));
        });

        const ran: RelayResult = { text: textOf(rest), refs };
        await loadRelayImages([ran], attachments, signal, (m) => log?.("warn", m));

        return reply({ content: contentOf(ran) });
      } catch (error) {
        return failed(error);
      }
    }

    default:
      return {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32_601, message: `unknown method ${msg.method}` },
      };
  }
}

/** Write a JSON response. An undefined value ends with an empty body rather than the text
 *  `null`. */
const send = (res: ServerResponse, status: number, value?: unknown) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(value === undefined ? "" : JSON.stringify(value));
};

/** The bridge key outlives a plugin hot reload: running Claude processes were spawned with it. */
const KEY_REGISTRY = Symbol.for("dsh-oh-my-claude.mcpKey");

/** What the adapter hands the bridge. */
export interface BridgeOptions {
  log: (level: string, msg: string) => void;
  version: string;
  relay?: (
    sessionId: string,
    name: string,
    args: Record<string, JsonValue>,
    signal: AbortSignal,
    toolUseId: string | undefined,
  ) => Promise<RelayResult | undefined> | undefined;
  /** The permission mode the session's CLI is in right now; feeds the plan-mode gate. */
  mode?: (sessionId: string) => string | undefined;
  /** The Claude Code built-ins a session's CLI is started with (`builtinTools`), which decide the
   *  dsh file tools the bridge leaves out (`hiddenFor`). Every one of them when not given. */
  builtins?: (sessionId: string) => ReadonlyArray<string>;
  /** Whether a session's tools follow dsh's own deferral (`toolLoading: dsh`). */
  dshLoading?: (sessionId: string) => boolean;
  /** Path of a file holding the bridge key; created once, reused across restarts. */
  keyFile?: string;
  /** Path of a file holding the loopback listener's port, so a restart rebinds the same port and
   *  keeper-mode Claude processes keep their URL. Defaults to `mcp-port` next to `keyFile`.
   *  Pass `null` to take a fresh ephemeral port on every mount. */
  portFile?: string | null;
  /** Whether dsh is expected to bring back an agent for a session it has none for: this plugin still
   *  runs a Claude process there (a keeper adopted after a restart, before its turn is
   *  continued). A call from such a session waits for the agent instead of failing. */
  awaitsAgent?: (sessionId: string) => boolean;
  /** How long such a call waits for the agent before it is refused after all. */
  agentWaitMs?: number;
}

/** A cut turn can be continued a minute or more after dsh is back (seen: 70 to 105 s from the
 *  keeper's adoption, with a restart resumer), so a call held for the agent waits well past that. */
const AGENT_WAIT_MS = 180_000;

/** How often a request held for dsh's services looks for them again. */
const MOUNT_POLL_MS = 100;

/** The dsh side of the bridge: what a request is answered with once dsh's services are up. */
interface Mounted {
  tools: DshToolsRegistry;
  openHost: OpenHost;
  promptHost: PromptHost;
  /** Whether the session has no agent now and a request of it would be held for one. */
  awaits: (sessionId: string) => boolean;
  /** The session's agent, waited for when dsh is expected to bring it back. */
  agentFor: (sessionId: string, signal: AbortSignal) => Promise<Agent | undefined>;
}

/** A JSON-RPC body is any JSON object; the bridge reads three fields off it. */
const asRpc = (body: Record<string, JsonValue>): JsonRpcRequest => ({
  jsonrpc: str(body.jsonrpc),
  id: body.id,
  method: str(body.method),
  params:
    body.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? body.params
      : undefined,
});

/**
 * The bridge key: the file's contents when they are a valid key, else a fresh key written to the
 * file, so the key survives a restart.
 */
function stableKey(file: string): string {
  // The key's folder is the plugin's state dir, which also holds saved boxes, login tokens and
  // keeper files. It is made wherever a store first writes, at whatever mode the umask gives, so
  // it is closed to other users here, on the one path every start takes.
  try {
    mkdirSync(dirname(file), { recursive: true });
    chmodSync(dirname(file), 0o700);
  } catch {
    // Best effort: the key file below is still written owner-only.
  }

  try {
    const k = readFileSync(file, "utf8").trim();

    if (/^[0-9a-f-]{36}$/.test(k)) {
      return k;
    }
  } catch {
    // No key yet: a new one is made below.
  }

  const k = randomUUID();

  try {
    writeFileSync(file, k, { mode: 0o600 });
  } catch {
    // Unwritable: the key still serves this mount, and the next one makes its own.
  }

  return k;
}

/** The mounted bridge, as the adapter holds it. */
export interface McpBridge {
  base: string;
  key: string;
  /** Where `base` points: the bridge's own loopback listener under DSH Desktop or once a probe finds
   *  the web server route gated, else the dsh web server route (also when the listener could not
   *  start). Both can change once after the mount, when the probe settles. The CLI's
   *  `--mcp-config` URL is built off `base` at each spawn. */
  via: "loopback" | "webserver";
  /** The tools `tools/list` will answer that session with, the bridge's own included, so the system
   *  prompt can name the ones that are really there. Undefined when the session has no live agent
   *  or dsh refuses the listing; the bridge has nothing for that session either. */
  toolsFor: (sessionId: string) => Array<ToolSchema> | undefined;
  /** How many requests from that session the bridge is answering or holding right now. A
   *  `mcp_reconnect` closes the connection they ride on and fails each of them. */
  openCalls: (sessionId: string) => number;
}

/** The loopback port remembered from the previous mount, else undefined. */
function readPortFile(file: string): number | undefined {
  try {
    const n = Number.parseInt(readFileSync(file, "utf8").trim(), 10);

    if (Number.isInteger(n) && n > 0 && n <= 65_535) {
      return n;
    }
  } catch {
    // No file yet: the mount takes any free port.
  }

  return undefined;
}

/** Remember the loopback port for the next mount; failures only lose the reuse, never the mount. */
function writePortFile(file: string, port: number): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${port}\n`);
  } catch {
    // Only the reuse is lost, never the mount.
  }
}

/**
 * Where a local Claude reaches the web server route. A server bound to every interface (no host, or
 * a wildcard) answers on 127.0.0.1; one bound to a single address (`dsh web --host 172.25.0.3`, as
 * in a container behind a reverse proxy) answers only there, so 127.0.0.1 would refuse the bridge.
 * Undefined while the server has no port: dsh sets it only once it listens, and a URL built
 * before that would read `:undefined`.
 */
export function webServerBase(webServer: Pick<WebServer, "port" | "host">): string | undefined {
  if (webServer.port === undefined) {
    return undefined;
  }

  const host = webServer.host?.trim() ?? "";
  const wildcard = host === "" || host === "0.0.0.0" || host === "::" || host === "[::]";

  const addr = wildcard
    ? "127.0.0.1"
    : host.includes(":") && !host.startsWith("[")
      ? `[${host}]`
      : host;

  return `http://${addr}:${webServer.port}`;
}

/** One listen attempt against 127.0.0.1. */
function listenOnce(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  port: number,
): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

/** How often, and how many times, the web server route is probed while nothing answers there. */
const PROBE_RETRY_MS = 1000;
const PROBE_ATTEMPTS = 120;

/**
 * Whether the bridge's own web server route answers the CLI. A keyed GET reaches `serve`, which
 * answers 405 to anything but POST; any other answer (dsh-remote's 403 `unauthorized`, a login
 * redirect, a proxy's error page) comes from something gating the route in front of the plugin.
 * Resolves "unreachable" when the request fails outright or answers 5xx (the server not ready yet).
 */
export async function probeRoute(
  base: string,
  key: string,
): Promise<"open" | "gated" | "unreachable"> {
  try {
    const res = await fetch(`${base}${MCP_PATH}/probe`, {
      headers: { [KEY_HEADER]: key },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });

    await res.body?.cancel();

    // A 5xx is a server not ready yet (dsh booting, a proxy before its upstream), not a gate.
    if (res.status >= 500) {
      return "unreachable";
    }

    return res.status === 405 ? "open" : "gated";
  } catch {
    return "unreachable";
  }
}

/**
 * The bridge's own listener on 127.0.0.1. The remembered port is tried first so a restart rebinds
 * the same port; when it is taken (a previous generation still holds it, or anything else does),
 * an ephemeral port is taken instead and remembered. Resolves undefined when nothing listens, in
 * which case the caller falls back to the dsh web server route.
 */
async function startLoopback(
  log: (level: string, msg: string) => void,
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  portFile: string | undefined,
): Promise<{ url: string; close: () => void } | undefined> {
  const wanted = portFile ? readPortFile(portFile) : undefined;
  const attempts = wanted === undefined ? [0] : [wanted, 0];

  for (const port of attempts) {
    try {
      const server = await listenOnce(handler, port);
      // SAFETY: a TCP listener bound to 127.0.0.1 reports AddressInfo; string is Unix sockets only
      const address = server.address();
      const actual = typeof address === "object" && address !== null ? address.port : undefined;

      if (actual === undefined) {
        server.close();
        continue;
      }

      if (portFile) {
        writePortFile(portFile, actual);
      }

      server.on("error", (e) => log("warn", `mcp bridge loopback: ${errorText(e)}`));

      return { url: `http://127.0.0.1:${actual}`, close: () => server.close() };
    } catch (error) {
      log(
        "warn",
        `mcp bridge: loopback listen on ${port === 0 ? "an ephemeral port" : `port ${port}`} failed: ${errorText(error)}`,
      );
    }
  }

  return undefined;
}

/** Whether this is DSH Desktop, whose launcher provides a gate on the web server routes before any
 *  profile plugin loads. Read by name, so a host without it (every plain `dsh web`) answers
 *  undefined and runs exactly the path it always has. */
const desktopGate = (host: PluginContext): boolean =>
  host.get?.("desktopBrowserAccess") !== undefined;

/** Wires the MCP bridge up once the required services are injected, and keeps the bridge key
 *  stable across dsh restarts so a keeper-mode claude that outlived dsh still authenticates.
 *  Under DSH Desktop, new Claude processes are pointed at the bridge's own loopback listener,
 *  which answers on 127.0.0.1 regardless of the browser-access gate Desktop puts on web server
 *  routes. Everywhere else they get the web server route, and no listener is started while that
 *  route answers: a process that outlives a restart can only reconnect to the URL it was started
 *  with, and the web port is the one address that is fixed by configuration. From the mount on, the
 *  route is probed until something answers there, and when another plugin's gate answers it instead of the bridge
 *  (dsh-remote's login check, #338) the loopback listener starts and `base` moves to it. */
export function registerMcpBridge(
  ctx: PluginContext,
  {
    log,
    version,
    relay,
    mode,
    builtins,
    dshLoading,
    keyFile,
    portFile,
    awaitsAgent,
    agentWaitMs = AGENT_WAIT_MS,
  }: BridgeOptions,
): Promise<McpBridge> {
  // The key symbol is this plugin's own key on globalThis, typed here once
  const g: typeof globalThis & { [KEY_REGISTRY]?: string } = globalThis;
  // A key file keeps the bridge key stable across dsh restarts, so a Claude process that outlived
  // dsh (keeper mode) still authenticates against the new bridge.
  const key = (g[KEY_REGISTRY] ??= keyFile ? stableKey(keyFile) : randomUUID());

  const loopPortFile =
    portFile === null
      ? undefined
      : (portFile ?? (keyFile ? join(dirname(keyFile), "mcp-port") : undefined));

  // Requests being answered or held, by session, for `openCalls`.
  const open = new Map<string, number>();
  // `mounted` is what a request needs of dsh, while dsh has all of it; `gone` says the plugin is
  // unloading, when nothing held is worth holding any longer.
  const dsh: { mounted?: Mounted | undefined; gone: boolean } = { gone: false };

  /** `dsh.mounted` once dsh has the services, or undefined past the wait, when the client gives up or
   *  the plugin unloads. A connection's handshake is let go as soon as its session is known to be
   *  one dsh brings back. Polled: a boot holds a handful of requests for a minute at most. */
  const mountedFor = async (sessionId: string, greets: boolean, signal: AbortSignal) => {
    const until = Date.now() + agentWaitMs;

    while (!dsh.mounted && !dsh.gone && !signal.aborted && Date.now() < until) {
      if (greets && awaitsAgent?.(sessionId)) {
        break;
      }

      await sleep(MOUNT_POLL_MS, undefined, { ref: false });
    }

    return dsh.mounted;
  };

  /** Answers one request of a Claude process. Up from the moment dsh's web server is, which can be
   *  a minute before the services behind it: with no route there, dsh's own gate answered 401, and
   *  Claude Code took that for a sign-in, spent its reconnects on it and dropped every dsh tool. */
  const serve = async (req: IncomingMessage, res: ServerResponse) => {
    if (!keyMatches(req.headers[KEY_HEADER], key)) {
      return send(res, 403, { error: "forbidden" });
    }

    if (req.method !== "POST") {
      return send(res, 405, { error: "POST only" });
    }

    const sessionId = decodeURIComponent(
      (req.url ?? "").slice(MCP_PATH.length + 1).split("?")[0] ?? "",
    );

    const controller = new AbortController();
    // Node fires the request's own "close" once the body is consumed; the response's
    // fires when the client actually goes away.
    res.on("close", () => {
      if (!res.writableFinished) {
        controller.abort();
      }
    });
    open.set(sessionId, (open.get(sessionId) ?? 0) + 1);

    try {
      // The body is read before any wait, so the server's request timeout never cuts a call that
      // is only waiting.
      const msg = asRpc(await readBody(req, BODY_LIMIT));
      const greeted = greeting(msg, version);
      const host = await mountedFor(sessionId, greeted !== undefined, controller.signal);

      // Claude Code gives a connection 30 s, and dsh can need longer to bring the agent back. The
      // handshake says nothing about the session, so one dsh is bringing back gets it at once.
      const awaited = host ? host.awaits(sessionId) : awaitsAgent?.(sessionId) === true;

      if (greeted !== undefined && awaited) {
        return greeted === null ? send(res, 202) : send(res, 200, greeted);
      }

      if (!host) {
        return send(res, 503, { error: "dsh is still starting" });
      }

      // Right after a restart dsh has no agent for a session until its turn is continued,
      // while the Claude process that outlived dsh is still mid-turn.
      // Answering its calls 404 meanwhile made it give up its own turn for broken tools.
      const agent = await host.agentFor(sessionId, controller.signal);

      // A client that left during either wait gets nothing run for it.
      if (controller.signal.aborted) {
        return undefined;
      }

      if (!agent) {
        return send(res, 404, { error: `no live agent for session ${sessionId}` });
      }

      const out = await handleRpc(msg, {
        tools: host.tools,
        agent,
        signal: controller.signal,
        version,
        open: (args) => openSession(host.openHost, agent, args, controller.signal),
        prompt: (args) => promptSession(host.promptHost, agent, args, controller.signal),
        wait: (args) => waitSession(host.openHost, agent, args, controller.signal),
        relay: relay
          ? (name, args, signal, toolUseId) => relay(sessionId, name, args, signal, toolUseId)
          : undefined,
        mode: mode ? () => mode(sessionId) : undefined,
        hidden: builtins ? hiddenFor(builtins(sessionId)) : HIDDEN,
        alwaysLoad: dshLoading?.(sessionId) === true,
        log,
        attachments: ctx.attachments,
      });

      return out === null ? send(res, 202) : send(res, 200, out);
    } catch (error) {
      log("warn", `mcp bridge: ${errorText(error)}`);

      return send(res, 400, { error: errorText(error) });
    } finally {
      const left = (open.get(sessionId) ?? 1) - 1;

      if (left > 0) {
        open.set(sessionId, left);
      } else {
        open.delete(sessionId);
      }
    }
  };

  /** Starts the loopback listener serving the bridge; undefined when no port would bind. */
  const listen = () =>
    startLoopback(
      log,
      (req, res) => {
        serve(req, res).catch((error: unknown) =>
          log("warn", `mcp bridge loopback: ${errorText(error)}`),
        );
      },
      loopPortFile,
    );

  // DSH Desktop's listener, up with the route and as long as it: what Claude processes get there,
  // since it answers on 127.0.0.1 no matter what gate sits on the web server routes.
  let early: ReturnType<typeof listen> | undefined;
  // The same once it listens, so an unload frees its port at once for the mount that follows.
  let listener: Awaited<ReturnType<typeof listen>>;

  /** Starts Desktop's listener, or answers with the one already starting or started. */
  const desktopListener = () => {
    if (early) {
      return early;
    }

    const mine: ReturnType<typeof listen> = listen().then((l) => {
      // Unloaded while it started, and maybe mounted again since: nobody is left to close this one,
      // and whoever waited for it gets the one that took its place.
      if (early !== mine) {
        l?.close();

        return early ?? l;
      }

      listener = l;

      return l;
    });

    early = mine;

    return mine;
  };

  return new Promise((resolve, reject) => {
    // The route needs only the web server, so it does not wait for the services below.
    ctx.inject?.(["webServer"], (host) => {
      const { webServer } = host;

      if (!webServer) {
        return;
      }

      dsh.gone = false;

      try {
        host.effect?.(() => {
          // The CLI carries no login cookie; `serve` checks the bridge key instead.
          const off = webServer.register({
            kind: "prefix",
            path: MCP_PATH,
            auth: "anonymous",
            handler: serve,
          });

          return () => {
            dsh.gone = true;
            listener?.close();
            listener = undefined;
            early = undefined;

            if (typeof off === "function") {
              off();
            }
          };
        });
      } catch (error) {
        // Rejecting hands the caller its "bridge unavailable" path.
        reject(error instanceof Error ? error : new Error(errorText(error)));

        return;
      }

      if (desktopGate(host)) {
        void desktopListener();
      }
    });
    ctx.inject?.(
      ["webServer", "tools", "agents", "sessions", "sessionController", "workspaceRegistry"],
      // The body runs async (the loopback listen) but inject takes a sync callback.
      (host) =>
        void (async () => {
          const { webServer, tools, agents, sessions, sessionController, workspaceRegistry } = host;

          if (!webServer || !tools || !sessionController) {
            return undefined;
          }

          const openHost: OpenHost = { sessions, workspaceRegistry, sessionController };
          // The plugin's own context, as adapter.ts reads it: `llm` is in its inject list.
          const promptHost: PromptHost = { sessionController, llm: ctx.llm };
          // Calls waiting for their session's agent, woken when dsh creates one.
          const waiting = new Map<string, Set<() => void>>();
          // Sessions whose wait ran out with no agent: their later calls are refused at once, so a
          // Claude process dsh dropped for good (its session deleted under a keeper) pays one wait,
          // not one per call. An agent created for the session clears it.
          const gaveUp = new Set<string>();
          host.on?.(
            "agent/created",
            (payload) => {
              // dsh's agent/created carries { agent, source }; only the agent's id is read.
              const id = isRec(payload) ? idOf(payload.agent) : undefined;

              if (id !== undefined) {
                gaveUp.delete(id);
              }

              // Each wake removes itself from the set; a Set iterates safely past that.
              for (const wake of id === undefined ? [] : (waiting.get(id) ?? [])) {
                wake();
              }
            },
            { global: true },
          );

          /** The session's agent once dsh has it again, or undefined past the wait or when the
           *  client gives up. Only sessions dsh is expected to bring back wait at all. */
          const agentFor = async (sessionId: string, signal: AbortSignal) => {
            const id = asSessionId(sessionId);
            const now = agents.get(id);

            if (now || signal.aborted || gaveUp.has(sessionId) || !awaitsAgent?.(sessionId)) {
              return now;
            }

            const since = Date.now();
            let timedOut = false;

            const agent = await new Promise<ReturnType<typeof agents.get>>((settle) => {
              const set = waiting.get(sessionId) ?? new Set<() => void>();
              waiting.set(sessionId, set);

              const done = () => {
                clearTimeout(timer);
                signal.removeEventListener("abort", done);
                set.delete(done);

                if (set.size === 0) {
                  waiting.delete(sessionId);
                }

                settle(agents.get(id));
              };

              const timer = setTimeout(() => {
                timedOut = true;
                done();
              }, agentWaitMs);

              timer.unref?.();
              signal.addEventListener("abort", done, { once: true });
              set.add(done);
            });

            if (!agent && timedOut) {
              gaveUp.add(sessionId);
            }

            log(
              "info",
              `mcp bridge: a call for ${sessionId} waited ${Date.now() - since} ms for its agent: ${agent ? "served" : "none came"}`,
            );

            return agent;
          };

          const gated = desktopGate(host);

          // dsh's web server listens inside its own service start, so on the dsh lines this supports
          // it has a port by the time this runs; with none, the route has no URL yet and the
          // loopback listener serves instead.
          const webBase = webServerBase(webServer);

          let loopback = gated
            ? await desktopListener()
            : webBase === undefined
              ? await listen()
              : undefined;

          let disposed = false;

          // Where Claude reaches the bridge first: the loopback listener when one runs, else the
          // web server route. Neither means nothing to point Claude at, so the mount refuses and
          // the caller takes its "bridge unavailable" path.
          const firstBase = loopback?.url ?? webBase;

          if (firstBase === undefined) {
            reject(
              new Error(
                "mcp bridge: dsh's web server has no port and no loopback listener started",
              ),
            );

            return undefined;
          }

          if (loopback) {
            log("info", `mcp bridge: loopback listener on ${loopback.url}`);
          } else if (gated) {
            log("warn", "mcp bridge: no loopback listener, falling back to the web server route");
          }

          // The listen above is awaited, so the scope may be gone by now (a reload mid-mount). An
          // effect that cannot register would leave the listener holding the port with no owner.
          try {
            host.effect?.(() => {
              dsh.mounted = {
                tools,
                openHost,
                promptHost,
                awaits: (id) =>
                  !agents.get(asSessionId(id)) && !gaveUp.has(id) && awaitsAgent?.(id) === true,
                agentFor,
              };

              return () => {
                disposed = true;
                dsh.mounted = undefined;

                // Desktop's listener stays: it holds calls while a service behind it is replaced.
                if (!gated) {
                  loopback?.close();
                }
              };
            });
          } catch (error) {
            // Rejecting hands the caller its "bridge unavailable" path instead of a promise that
            // never settles.
            if (!gated) {
              loopback?.close();
            }

            reject(error instanceof Error ? error : new Error(errorText(error)));

            return undefined;
          }

          const bridge: McpBridge = {
            base: firstBase,
            via: loopback ? "loopback" : "webserver",
            key,
            toolsFor: (sessionId) => {
              try {
                const agent = agents.get(asSessionId(sessionId));
                const hidden = builtins ? hiddenFor(builtins(sessionId)) : HIDDEN;

                return agent ? [...bridgedSchemas(tools, agent, hidden), ...OWN_TOOLS] : undefined;
              } catch {
                return undefined;
              }
            },
            openCalls: (sessionId) => open.get(sessionId) ?? 0,
          };

          resolve(bridge);

          if (loopback) {
            return undefined;
          }

          // The mount runs before dsh's web server listens, so the probe retries until something
          // answers. Processes started before it settles keep the web server URL; at boot that is
          // only keepers, whose URL was fixed when they were spawned.
          for (let i = 0; i < PROBE_ATTEMPTS; i++) {
            if (i > 0) {
              await sleep(PROBE_RETRY_MS, undefined, { ref: false });
            }

            if (disposed) {
              return undefined;
            }

            const reach = await probeRoute(firstBase, key);

            if (reach === "unreachable") {
              continue;
            }

            if (reach === "open" || disposed) {
              return undefined;
            }

            const started = await listen();

            if (!started) {
              log(
                "warn",
                `mcp bridge: ${firstBase}${MCP_PATH} is gated and no loopback listener started`,
              );

              return undefined;
            }

            if (disposed) {
              return started.close();
            }

            loopback = started;
            bridge.base = started.url;
            bridge.via = "loopback";
            log(
              "info",
              `mcp bridge: ${firstBase}${MCP_PATH} is gated; loopback listener on ${started.url}`,
            );

            return undefined;
          }

          if (!disposed) {
            log("warn", `mcp bridge: ${firstBase}${MCP_PATH} never answered; staying on it`);
          }

          return undefined;
        })(),
    );
  });
}
