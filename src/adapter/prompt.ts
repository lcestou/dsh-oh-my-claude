// How a dsh session's messages turn into the prompt text, its parts, its attachments and its images.
// Declarations here came out of src/adapter.ts unchanged, each with the comment above it.
import { isImageRef, isRec, numberValue, stringOf } from "../decode.js";
import { basename } from "node:path";
import { LlmError } from "@deepseek-ai/dsh-llm";
import type { ContentBlock } from "@deepseek-ai/dsh-llm";
import { sourceBlockOf } from "../context-sources.js";
import type { ContextSizeKey, ContextSizes, ContextSource } from "../context-sources.js";
import { COMMAND_CATALOG } from "../dsh.js";
import type { ImageAttachmentRef } from "../dsh.js";
import { errorText } from "../process.js";
import type { SteerAttachment } from "../process.js";

const MAX_IMAGES = 20;

// ---------------------------------------------------------------------------
// Request assembly

/** One source's state in a dsh 0.2.3 system-prompt message. An active source's instructions are
 *  the text block at `contentIndex`; a retired source has none. Blocks no section points at are
 *  dsh's notices ("The following replaces the earlier instructions from ...") for a model that
 *  reads the message in place. `state` is optional only because dsh uses the field name
 *  `sections` a second time, for a context snapshot's `{ name, text }` list on a developer
 *  message; those have no state and are never read as prompt sources. */
export type SystemSection = {
  name: string;
  state?: "active" | "retired";
  /** Ascending prompt order; dsh breaks a tie by name. */
  order?: number;
  contentIndex?: number;
};

/** The slice of a dsh message this adapter reads; dsh's own Message type is wider. */
/** The slice of a dsh message this adapter reads; exported for test fixtures. */
export type LooseMessage = {
  id?: string;
  role?: string;
  source?: {
    kind?: string;
    /** The route that wrote an assistant message (`{kind: "model", provider, model}`). */
    provider?: string;
    model?: string;
    /** The call a tool result answers, on the older user-message form of a result. */
    callId?: string;
    plugin?: string;
    rpcId?: string;
    clientTimeZone?: string;
    name?: string;
    /** dsh's shape for the block: `snapshot` for context injected before a step, `notice` for a
     *  notice a producer sends. */
    form?: string;
    /** dsh's one-line summary of a `notice` context block. */
    summary?: string;
    /** On a notice a pre-step listener wrote about one message (a sender line, recall cues): that
     *  message's id. */
    messageId?: string;
    /** dsh's caller behind a user message when it is not the box's owner (a channel user, another
     *  agent's session). Only its presence is read. */
    principal?: unknown;
    /** A channel's facts about one message (when it was sent, what it replies to). Only its
     *  presence is read. */
    envelope?: unknown;
    /** dsh 0.2.3, on a system-prompt message: which sources it sets or retires. Absent on a
     *  message that holds a whole prompt, which is every one dsh wrote up to 0.2.2. */
    sections?: ReadonlyArray<SystemSection>;
    /** dsh 0.2.3, beside `sections`: this message replaces every source admitted before it.
     *  Without it the message changes only the sources it names. */
    reset?: boolean;
  };
  content?: string | ReadonlyArray<ContentBlock>;
  /** dsh 0.1.7 answers a tool result as its own `role: "tool"` message and carries the call id on
   *  the message; up to 0.1.6 it was a user message holding a `tool-result` block. */
  toolCallId?: string;
  isError?: boolean;
};

/** The browser's IANA zone as dsh stamped it on the latest user prompt; undefined when no
 *  prompt carried one (an API caller, an old log), so clocks fall back to the box's zone. */
export function clientTimeZone(messages: ReadonlyArray<LooseMessage>): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const zone = messages[i]?.source?.clientTimeZone;

    if (zone) {
      return zone;
    }
  }

  return undefined;
}

/** Whether a message's content is a block list rather than a string. Array.isArray will not do
 *  here: on dsh's `string | ReadonlyArray<ContentBlock>` it narrows to any[], so every block read
 *  after it would go unchecked. */
export const isBlocks = (
  content: LooseMessage["content"],
): content is ReadonlyArray<ContentBlock> => Array.isArray(content);

/** Join a message's text blocks on newlines, or return a string content as-is; non-text blocks (images, tool calls) are dropped and undefined content becomes empty. */
export const textOf = (content: LooseMessage["content"]): string => {
  if (!isBlocks(content)) {
    return content ?? "";
  }

  return content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
};

/** The file and image blocks of a message as the steer card names them, in block order. A block
 *  without its attachment reference (wire data from an older dsh) is skipped, as dsh's own queue
 *  dock does. Empty for a string content or a text-only message. */
export const attachmentsOf = (content: LooseMessage["content"]): Array<SteerAttachment> =>
  isBlocks(content)
    ? content.flatMap((b): Array<SteerAttachment> => {
        if ((b.type !== "file" && b.type !== "image") || !b.attachment) {
          return [];
        }

        // Both attachment refs carry `bytes`; only the file one always carries `name`.
        const ref: unknown = b.attachment;

        const chip: SteerAttachment = {
          kind: b.type,
          bytes: (isRec(ref) ? numberValue(ref.bytes) : undefined) ?? 0,
        };

        const name = isRec(ref) ? stringOf(ref.name) : undefined;

        if (name) {
          chip.name = name;
        }

        return [chip];
      })
    : [];

/** The key a message dsh delivered mid-step is marked under once it went over stdin: the prompt's
 *  rpcId for a typed steer, the message id for anything dsh sends on its own behalf (a child's
 *  send_message, a settlement notice, a job's finish line). Undefined for what never goes over
 *  stdin on its own: an assistant turn, a tool result. */
export const steerKey = (m: LooseMessage): string | undefined =>
  m.role === "user" && m.source?.kind !== "tool" ? (m.source?.rpcId ?? m.id) : undefined;

/** A message the prompt builder treats as conversation: a user message that is not a tool result,
 * and every assistant message. With `developer` set, dsh's developer messages that carry text (a
 * system update the loop wrote mid-session) count too: the `dsh` system prompt mode forwards
 * everything dsh would show a native model, and these are part of it. */
const isTurn = (m: LooseMessage, developer = false) =>
  (m.role === "user" && m.source?.kind !== "tool") ||
  m.role === "assistant" ||
  (developer && m.role === "developer" && textOf(m.content).trim() !== "");

/**
 * Whether `text` is one slash line naming a command the CLI has, which has to reach it as a
 * command even under `verbatimPrompts` (a line marked as written is never dispatched). `known` is
 * the session's command list from the CLI's init frame; before one arrives, any `/name` in dsh's
 * command grammar counts, so a bridged command on a fresh process is not sent as plain text. A
 * path such as `/home/x` has a slash in its name and never matches.
 */
export function isCliCommandLine(text: string, known: ReadonlyArray<string> | undefined): boolean {
  const m = /^\/([a-z0-9_-]+)(?:\s|$)/.exec(text.trimStart());

  if (!m) {
    return false;
  }

  return known === undefined || known.includes(m[1] ?? "");
}

/**
 * The whole-prompt reading of system messages, which is how dsh wrote them up to 0.2.2: the text
 * of the latest run of system-role messages. A loop-built request leads with one system message,
 * and a prompt that changed during the session is a later system message holding the whole new
 * text, so the latest run is the prompt in force. Empty when no system message has text.
 */
function latestSystemRun(all: ReadonlyArray<LooseMessage>): Array<string> {
  let end = all.length - 1;

  // An emptied system message is skipped: dsh blanks the later ones when a session moves to a
  // route that is not in-history, and stopping there dropped the prompt for good.
  while (end >= 0 && !(all[end]?.role === "system" && textOf(all[end]?.content).trim() !== "")) {
    end--;
  }

  let start = end;

  while (start > 0 && all[start - 1]?.role === "system") {
    start--;
  }

  const parts: Array<string> = [];

  for (let i = start; i >= 0 && i <= end; i++) {
    parts.push(textOf(all[i]?.content));
  }

  return parts;
}

/**
 * The prompt in force when system messages name their sources (dsh 0.2.3): each message is folded
 * onto the ones before it, the way dsh's own projection does (dsh-system-prompt, `projection.ts`).
 * A `reset` message starts over, an active section sets its source's text, a retired one drops
 * it, and what is left is read in `order`, then by name. A later message holds only the sources
 * that changed plus a notice for a model reading it in place, so the notice blocks are left out:
 * Claude is started again with the whole prompt and has no earlier one to be told about.
 *
 * A message without `sections` in the same history is a whole prompt from before the upgrade. It
 * stands until the next `reset`, which is the first thing dsh 0.2.3 writes after one.
 */
function foldedSystemSections(all: ReadonlyArray<LooseMessage>): Array<string> {
  let whole: Array<string> = [];
  const live = new Map<string, { order: number; text: string }>();
  all.forEach((m, i) => {
    if (m.role !== "system") {
      return;
    }

    const sections = m.source?.sections;

    if (sections === undefined) {
      const text = textOf(m.content);

      if (text.trim() === "") {
        return;
      }

      const before = all[i - 1];
      const sameRun = before?.role === "system" && before.source?.sections === undefined;
      whole = sameRun ? [...whole, text] : [text];
      live.clear();

      return;
    }

    if (m.source?.reset) {
      whole = [];
      live.clear();
    }

    for (const section of sections) {
      if (section.state === "retired") {
        live.delete(section.name);
        continue;
      }

      if (section.state !== "active") {
        continue;
      }

      const block = isBlocks(m.content) ? m.content[section.contentIndex ?? -1] : undefined;
      live.set(section.name, {
        order: section.order ?? 0,
        text: block?.type === "text" ? block.text : "",
      });
    }
  });

  const ordered = [...live.entries()]
    .toSorted(([aName, a], [bName, b]) => a.order - b.order || (aName < bName ? -1 : 1))
    .map(([, section]) => section.text);

  return [...whole, ...ordered];
}

/**
 * dsh's system prompt for a loop-built request, after a one-shot caller's `system`. Undefined
 * when neither has text.
 *
 * Which reading applies is told by the messages themselves, not by a dsh version: one system
 * message that names its sources means every later one is a change to fold in, and none means
 * each holds a whole prompt. Reading a 0.2.3 change as a whole prompt gave Claude one changed
 * paragraph for its entire system prompt, from the first model switch on.
 */
export function dshSystemPrompt(
  messages: ReadonlyArray<LooseMessage> | undefined,
  system?: string,
): string | undefined {
  const all = messages ?? [];
  const sectioned = all.some((m) => m.role === "system" && m.source?.sections !== undefined);
  const parts = sectioned ? foldedSystemSections(all) : latestSystemRun(all);
  const text = [system ?? "", ...parts].filter((p) => p.trim() !== "").join("\n\n");

  return text === "" ? undefined : text;
}

/** A tool result, in either form dsh has written one (a `role: "tool"` message, or a user message
 *  from a tool), with the id of the call it answers. */
const resultCallId = (m: LooseMessage): string | undefined =>
  m.role === "tool"
    ? m.toolCallId
    : m.role === "user" && m.source?.kind === "tool"
      ? m.source.callId
      : undefined;

/** The tool calls an assistant message made, by id and name. */
const toolCallsOf = (m: LooseMessage): Array<{ id: string; name: string; input: string }> =>
  m.role === "assistant" && isBlocks(m.content)
    ? m.content.flatMap((b) =>
        b.type === "tool-call" ? [{ id: b.id, name: b.name, input: b.arguments }] : [],
      )
    : [];

/** Whether a message is the checkpoint a dsh compaction puts in place of what it summed up. */
const isCheckpoint = (m: LooseMessage): boolean => m.source?.kind === "compact-checkpoint";

/** Where dsh's own history ends: a reply, or the checkpoint, which may have no reply left behind it
 *  (dsh 0.4 folds every answered step). Whether Claude heard it is `heardIn`'s question. */
export const endsHistory = (m: LooseMessage | undefined): boolean =>
  m !== undefined && (m.role === "assistant" || isCheckpoint(m));

/**
 * Pick the messages that go into this call. Fresh: the whole transcript, since `claude -p` is
 * stateless. Resuming: what came after Claude's own last reply (`own` names this route's
 * provider), so the turns another model made while the session ran elsewhere reach Claude too;
 * without that its transcript skipped from its own last reply to the new prompt. A tool result
 * rides along only when the call it answers is in the same slice: another model's tool use is
 * transcript Claude never saw, while Claude's own results already sit in its session, except the
 * `unheard` calls, whose Claude died before it read them.
 * `developer` keeps dsh's developer messages with text (see `isTurn`).
 * `heard` says whether Claude has a reply or a checkpoint and all before it (`heardIn`); without
 * it, its own replies count and a checkpoint does not.
 */
export function selectTurns(
  messages: Array<LooseMessage> | undefined,
  resuming: boolean,
  own?: string,
  developer = false,
  unheard?: ReadonlySet<string>,
  heard: (m: LooseMessage) => boolean = (m) => m.source?.provider === own,
): Array<LooseMessage> {
  const all = messages ?? [];
  let start = 0;

  if (resuming) {
    const last = all.findLastIndex((m) => m.role === "assistant");

    // Only a checkpoint or another model's reply leaves anything Claude may have missed.
    const gaps =
      own !== undefined &&
      all.some((m) => isCheckpoint(m) || (m.role === "assistant" && m.source?.provider !== own));

    const lastHeard = gaps ? all.findLastIndex((m) => endsHistory(m) && heard(m)) : last;

    const checkpoint = own === undefined ? -1 : all.findIndex(isCheckpoint);

    // With nothing Claude is known to have, a checkpoint is where its gap begins.
    start = lastHeard >= 0 ? lastHeard + 1 : checkpoint >= 0 ? checkpoint : last + 1;
  }

  const slice = all.slice(start);
  const calls = new Set(slice.flatMap((m) => toolCallsOf(m).map((c) => c.id)));

  return slice.filter((m) => {
    const callId = resultCallId(m);

    return callId === undefined
      ? isTurn(m, developer)
      : calls.has(callId) || unheard?.has(callId) === true;
  });
}

/** The most of one tool's input or output another model's transcript carries into the prompt. */
export const TOOL_TEXT_CAP = 2000;

/** `text`, or its first `cap` characters and how many more there were; whole when `cap` is 0. */
const capped = (text: string, cap: number) =>
  cap > 0 && text.length > cap
    ? `${text.slice(0, cap)}… (${text.length - cap} more characters)`
    : text;

/** dsh's instruction bundle repeats files Claude Code already loads on its own (`CLAUDE.md` in the
 *  workspace, `~/.claude/CLAUDE.md`), so those blocks are dropped from what goes to Claude. The
 *  bundle is one `<system-reminder>` with `Instructions from: <path>` headers; a block runs to
 *  the next header or the closing tag. Empty when nothing but the wrapper would remain. */
export function withoutNativeInstructions(text: string): string {
  const header = /^Instructions from: (.+)$/m;

  if (!header.test(text)) {
    return text;
  }

  const close = /\s*<\/system-reminder>\s*$/.exec(text);
  const body = close ? text.slice(0, close.index) : text;
  const pieces = body.split(/^(?=Instructions from: )/m);

  const kept = pieces.filter((p) => {
    const m = header.exec(p);

    return !m || !/(^|\/)CLAUDE\.md\s*$/.test((m[1] ?? "").trim());
  });

  if (kept.length === pieces.length) {
    return text;
  }

  if (!kept.some((p) => header.test(p))) {
    return "";
  }

  return kept.join("").trimEnd() + (close ? close[0] : "");
}

/** What Claude Code adds of its own that dsh's turn may carry a copy of: the CLAUDE.md files it
 *  loads, and the body of a skill it expands from a `/name` line. Each `true` means the CLI adds it,
 *  so dsh's copy is left out; `isolate` turns CLAUDE.md loading off and `verbatimPrompts` turns
 *  slash expansion off, and then dsh's copy is the only one and stays. For `skills` a list names
 *  the ones this session's CLI has, and `true` goes by the box-wide list (`cliCommands`). */
export interface NativeCopies {
  claudeMd: boolean;
  skills: boolean | ReadonlyArray<string>;
}

/** Claude Code as it runs by default: it adds both. */
export const CLI_COPIES: NativeCopies = { claudeMd: true, skills: true };

/** Which withheld block a message is, if any. The chat row mask classifies the same sources from
 *  the client side, so the rule itself lives in `context-sources.ts` and both read it there. */
export const contextSourceOf = (m: LooseMessage): ContextSource | undefined =>
  sourceBlockOf(m.source);

/** What each dsh block cost this turn, in characters, measured before any switch removed it: a
 *  cleared checkbox still has to show its number or the owner cannot tell whether to put it back.
 *  `instructions` counts what survives the CLAUDE.md filter and `claudemd` counts what the filter
 *  took, so the two together are the bundle dsh handed over. A key is absent when this turn carried
 *  nothing of that kind, which is not the same as zero and must not be flattened into one. */
export function contextSizes(
  turns: Array<LooseMessage>,
  copies: NativeCopies = CLI_COPIES,
): ContextSizes {
  const sizes: ContextSizes = {};

  const add = (key: ContextSizeKey, n: number) => {
    sizes[key] = (sizes[key] ?? 0) + n;
  };

  for (const m of turns) {
    const source = contextSourceOf(m);

    if (source === undefined) {
      continue;
    }

    const text = textOf(m.content);

    if (source !== "instructions") {
      add(source, text.length);
      continue;
    }

    const kept = copies.claudeMd ? withoutNativeInstructions(text) : text;
    add("instructions", kept.length);
    add("claudemd", text.length - kept.length);
  }

  return sizes;
}

/** The CLI's slash-command names, written by `bridgeCommands` into a `globalThis` slot. Both dsh and
 *  Claude Code can know one of these skills: dsh injects the skill body as a user message, and the
 *  CLI then matches its own `/name` in that prompt to inject the same body a second time. The CLI's
 *  copy cannot be stopped from here, so the plugin leaves dsh's behind for a listed skill (seen
 *  2026-09-18 in transcript 50525676: 4.3 KB from dsh, then 8.7 KB from the CLI, one row after the
 *  other); a skill the CLI does not list is dsh's only copy, so it stays. Undefined before the
 *  first init frame writes it. */
const cliCommands = (): Array<string> | undefined => {
  // A plain slot on globalThis, written only in bridgeCommands; the slot is optional, so no cast.
  const g: typeof globalThis & { [COMMAND_CATALOG]?: Array<string> } = globalThis;

  return g[COMMAND_CATALOG];
};

/** Prompt text of one dsh message: a withheld block answers empty, a skill-invocation the CLI also
 *  lists is dsh's duplicate of a body Claude Code injects itself (so it answers empty), and the
 *  instruction bundle keeps losing its CLAUDE.md sections whatever the switches say, since Claude
 *  Code loads those itself. */
export const promptTextOf = (
  m: LooseMessage,
  drops: ReadonlySet<ContextSource> = new Set(),
  copies: NativeCopies = CLI_COPIES,
): string => {
  const source = contextSourceOf(m);

  if (source !== undefined && drops.has(source)) {
    return "";
  }

  const expanded = copies.skills === true ? cliCommands() : copies.skills || undefined;

  if (m.source?.kind === "skill-invocation" && expanded?.includes(m.source?.name ?? "")) {
    return "";
  }

  return m.source?.kind === "agent-instructions" && copies.claudeMd
    ? withoutNativeInstructions(textOf(m.content))
    : textOf(m.content);
};

/** The turn's parts, with withheld blocks removed. An assistant message lists the tool calls it
 *  made and a tool result is labelled with the tool it came from, so a turn another model worked
 *  with tools reads as what happened, not as a bare reply. */
const partsOf = (
  turns: Array<LooseMessage>,
  drops: ReadonlySet<ContextSource>,
  cap: number,
  copies: NativeCopies,
) => {
  const names = new Map(turns.flatMap((m) => toolCallsOf(m).map((c) => [c.id, c.name] as const)));

  // A turn that comes out with no text is left out.
  return turns.flatMap((m) => {
    const callId = resultCallId(m);

    if (callId !== undefined) {
      return [
        {
          role: "tool",
          text: `${names.get(callId) ?? "tool"} returned:\n${capped(textOf(m.content), cap)}`,
        },
      ];
    }

    const text = promptTextOf(m, drops, copies);
    const calls = toolCallsOf(m).map((c) => `(called ${c.name} ${capped(c.input, cap)})`);
    // A native model reads a developer message as an in-history system message.
    const role = m.role === "developer" ? "system" : m.role;
    const joined = [text, ...calls].filter(Boolean).join("\n");

    return joined === "" ? [] : [{ role, text: joined }];
  });
};

/**
 * The turn's text as one stdin prompt. A turn with assistant text in it is labelled by role so the
 * history stays legible; a plain user turn is sent as it was typed, with no label. A turn that
 * carries only an image has no text to send, so it becomes `(see attached)` and the image rides
 * along in `imageRefs`.
 */
export function buildPrompt(
  turns: Array<LooseMessage>,
  drops: ReadonlySet<ContextSource> = new Set(),
  /** Characters of one tool input or output kept (`replayToolTextLimit`); 0 keeps them whole. */
  cap: number = TOOL_TEXT_CAP,
  copies: NativeCopies = CLI_COPIES,
): string {
  const filtered = partsOf(turns, drops, cap, copies);
  // A turn dsh opened with nothing but a withheld block would leave no prompt at all, and the CLI
  // needs one, so that turn goes out with an empty drop set: failing a turn is a worse answer than
  // sending the block it was about. The live case is the runtime snapshot, which re-sends itself
  // whenever the file or approval policy changes and can arrive as the only message of a turn.
  // `withoutNativeInstructions` still applies on this path wherever the CLI loads CLAUDE.md itself:
  // dropping dsh's duplicate is not one of the switches, it is what the adapter has always done,
  // and re-sending the copy here would double the file rather than rescue the turn. Under
  // `isolate` the CLI loads none, so `copies.claudeMd` keeps dsh's copy instead.
  const parts = filtered.length > 0 ? filtered : partsOf(turns, new Set(), cap, copies);

  if (!parts.some((t) => t.role === "user")) {
    // Attachment-only turn: the user sent an image (or other non-text block) with no typed
    // text. Images ride along separately via imageRefs, but Claude still needs a non-empty
    // prompt on stdin, so synthesize a minimal one rather than reject the whole turn.
    const hasUserAttachment = turns.some(
      (m) => m.role === "user" && isBlocks(m.content) && m.content.some((b) => b.type !== "text"),
    );

    if (hasUserAttachment) {
      return "(see attached)";
    }

    throw new LlmError("no user message", "INVALID_REQUEST");
  }

  const multi = parts.some((t) => t.role !== "user");

  return parts.map((t) => (multi ? `[${t.role}]\n${t.text}` : t.text)).join("\n\n");
}

// Lightweight image ref shape; full ImageAttachmentRef from dsh-attachment has attachmentId too.
/** An image loaded from dsh's attachment store, ready for the stdin line, plus the path of the
 *  copy kept for Claude's tools when one could be written. */
/** An image of the turn. `data` is its base64 for the stdin line, or empty when the image rides by
 *  path only (see `oversize`); `path` is the copy `keepImageCopy` wrote, on the box that runs Claude. */
export type LoadedImage = { mediaType: string; data: string; attachmentId?: string; path?: string };

/** The most pixels a side may have for an image sent inline. The API allows 8000 on a request with
 *  few images and 2000 once the conversation holds more than twenty, and a long design session
 *  gets there: the request then fails with "image dimensions exceed max allowed size for
 *  many-image requests" and the CLI drops the image (2026-09-18, a 2884x156 screenshot as the
 *  forty-second image). The CLI caps everything it ingests itself at 2000, so this matches it;
 *  Node has nothing to scale an image with, so an oversize one goes by path and the Read tool,
 *  which scales, shows it a tool call later. */
export const MAX_IMAGE_SIDE = 2000;

/** True when either side of an image exceeds `MAX_IMAGE_SIDE`, the most the API accepts inline
 *  once a conversation holds many images. Such an image is not sent inline at all. The prompt names
 *  its saved path instead, and Claude reads it with its file tool, which scales it down. */
export const oversize = (ref: { width?: number; height?: number }): boolean =>
  (ref.width ?? 0) > MAX_IMAGE_SIDE || (ref.height ?? 0) > MAX_IMAGE_SIDE;

/** The file extension Claude Code's Read tool needs to treat a copy as an image. */
export const IMAGE_EXT = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
]);

/**
 * Where each image of the turn lives on disk, told to the model after the prompt. The image rides
 * inline on the stdin line, which lets Claude see it and nothing more: no path, so no Read, no
 * edit, no handing it to a subagent. dsh's own store names an image by hash with no extension, so
 * the note points at the copy `keepImageCopy` wrote. Files need nothing here: dsh replaces a file
 * block with a line naming its stored path before any provider sees the turn. An image of the turn
 * that is not in `images` never loaded, and its note says it is missing: without one Claude read
 * "(see attached)" with nothing attached.
 */
export function attachmentNotes(
  turns: Array<LooseMessage>,
  images: ReadonlyArray<LoadedImage>,
): string {
  const pathOf = new Map(
    images.flatMap((i) => (i.attachmentId && i.path ? [[i.attachmentId, i.path] as const] : [])),
  );

  const sent = new Set(images.map((i) => i.attachmentId));
  const notes: Array<string> = [];

  for (const m of turns) {
    if (m.role !== "user" || !isBlocks(m.content)) {
      continue;
    }

    for (const b of m.content) {
      if (b.type !== "image" || !isImageRef(b.attachment)) {
        continue;
      }

      const ref = b.attachment;
      const path = pathOf.get(ref.attachmentId);
      const label = `[Image ${ref.name ? `${JSON.stringify(ref.name)} ` : ""}(${ref.attachmentId})`;

      if (!sent.has(ref.attachmentId)) {
        notes.push(
          `${label}: not in this message, because dsh could not read its file or more than ${MAX_IMAGES} images were waiting. The person sees it in the chat and does not know you cannot; say so if you need it.]`,
        );
        continue;
      }

      if (!path) {
        continue;
      }

      const size = ref.width && ref.height ? `, ${ref.width}x${ref.height}px` : "";
      notes.push(
        oversize(ref)
          ? `${label}: not shown inline, it is over ${MAX_IMAGE_SIDE}px on a side, the most the API takes once a conversation holds many images. Read the copy at "${path}" (${ref.mediaType}${size}) with your file tool, which scales it down, and copy it to a writable location before modifying it.]`
          : `${label}: the copy shown above is saved at "${path}" (${ref.mediaType}${size}). Read that path with your file tools when it is needed again, and copy it to a writable location before modifying it.]`,
      );
    }
  }

  return notes.join("\n");
}

/** dsh's handle for an attached file, as `fileHandleText` writes it when the stored copy has a
 *  readable path (dsh-llm 0.1.6): the quoted name, the first eight hex of its sha256, the quoted
 *  path. The other form, "was uploaded, but … cannot access a readable path", has no path and
 *  does not match. */
const FILE_HANDLE =
  /(\[File ("(?:[^"\\]|\\.)*") \(\d+ bytes, sha256:([0-9a-f]{8})\): verbatim read-only copy saved at )("(?:[^"\\]|\\.)*")\./g;

/** How long one attachment may take to reach a box: before a prompt, and at a step boundary,
 *  where the CLI sits parked waiting for the line this holds up. */
export const COPY_CAP_MS = 300_000;
export const STEER_COPY_CAP_MS = 30_000;

/**
 * The text with every file handle pointed at the box's own copy. dsh saves an attachment on this
 * PC and names that path in the handle, which a `claude` running on another box cannot read, so
 * each file is handed to `copy` (local path and a far name in, far path out) and its handle takes
 * the path that comes back. A copy that fails leaves its handle as it was, and Claude then says
 * the path is unreadable, which is what happened to every handle before this.
 */
export async function relayFileHandles(
  text: string,
  copy: (localPath: string, farName: string) => Promise<string>,
  log: (level: string, message: string) => void = () => {},
): Promise<string> {
  const farOf = new Map<string, string>();

  for (const [, , quotedName, sha, quotedPath] of text.matchAll(FILE_HANDLE)) {
    if (!quotedName || !sha || !quotedPath || farOf.has(quotedPath)) {
      continue;
    }

    try {
      // The sha keeps two files that share a name apart on the box.
      const farName = `${sha}-${basename(String(JSON.parse(quotedName))) || "file"}`;
      farOf.set(quotedPath, await copy(String(JSON.parse(quotedPath)), farName));
    } catch (error: unknown) {
      log("warn", `attachment ${quotedName} not copied to the box: ${errorText(error)}`);
    }
  }

  if (farOf.size === 0) {
    return text;
  }

  // Rebuilt from the handle's own head, not searched for inside it: a file name may hold any text.
  return text.replaceAll(
    FILE_HANDLE,
    (whole: string, head: string, _name: string, _sha: string, quoted: string) => {
      const far = farOf.get(quoted);

      return far === undefined ? whole : `${head}${JSON.stringify(far)}.`;
    },
  );
}

/** The images of a turn, newest MAX_IMAGES kept, for the stdin line that carries them. */
export function imageRefs(turns: Array<LooseMessage>): Array<ImageAttachmentRef> {
  const refs: Array<ImageAttachmentRef> = [];

  for (const m of turns) {
    if (m.role !== "user" || !isBlocks(m.content)) {
      continue;
    }

    for (const b of m.content) {
      if (b.type === "image" && isImageRef(b.attachment)) {
        refs.push(b.attachment);
      }
    }
  }

  return refs.slice(-MAX_IMAGES);
}
