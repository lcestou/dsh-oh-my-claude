// The prompts the composer's Up arrow walks and Ctrl+R searches, read from dsh's own session log.
//
// The Claude transcript is the wrong source for these. A message typed while Claude is busy reaches
// the CLI as content blocks, and Claude Code then writes its text only into a `queued_command`
// attachment row (the `enqueue` row's content is null), where the turn fold never looks, so it
// could not be recalled at all. A prompt with a pasted image carries the plugin's own
// `[Image "…" (sha256:…): … saved at …]` note in the transcript, which recall put back into the
// box. dsh's log has neither problem: every message a person sent, mid-turn or not, is one
// `user/message` whose source kind is `user`, holding the text as it was typed. dsh's own recall
// (dsh-client-ui-conversation `loadedPrompts`) reads the same events, but only the page loaded in
// the browser; this reads the whole log. The transcript still adds the turns typed in a terminal on
// the same session, which reach the log only when the session is reopened from Restore.
import { isRec, numberValue, stringOf } from "./decode.js";
import { asSessionId } from "./dsh.js";
import type { SessionId } from "./dsh.js";
import { CLI_ECHO, assistantMessageText, typedPrompt } from "./transcript.js";
import type { FoldedTurn } from "./transcript.js";

/** The part of dsh's `SessionPersistence` a read-only look at one log needs; the real service fits
 *  it, and a test fakes it without a cast. */
export interface LogReader {
  open(
    id: SessionId,
    access: "read",
  ): Promise<{
    read(offset: number): Promise<{ events: ReadonlyArray<unknown> }>;
    close(): Promise<void>;
  }>;
}

/** One prompt as typed, with the time dsh logged it. */
export interface TypedPrompt {
  text: string;
  time: number;
}

/**
 * The text a person typed in each of their prompts, newest first: the text blocks of every
 * `user/message` from the `user` source, joined as dsh joins them. Attachments, notices, skill
 * bodies and the other sources dsh logs as user messages are not prompts and are left out. A
 * prompt with no text (an image sent alone) gives no entry. `time` is the event's own, or 0 when
 * the event has none.
 * @param events the log's events, oldest first, as `SessionHandle.read` returns them.
 */
export function promptsOfEvents(events: ReadonlyArray<unknown>): Array<TypedPrompt> {
  return readLog(events).prompts;
}

/** What one log holds: the person's prompts (see `promptsOfEvents`), and the id and `spaced` text of
 *  every user message under any source, which a transcript turn is matched against. */
interface LogContents {
  prompts: Array<TypedPrompt>;
  ids: Set<string>;
  texts: Set<string>;
  calls: Set<string>;
}

/**
 * The ids of every tool call a log's assistant messages hold. dsh stores each Claude Code call as
 * a `tool-call` block under the CLI's own `toolu_` id, and the plugin writes a folded turn the
 * same way, so a transcript turn with one of these ids is a turn the log already has. dsh's own
 * tools (`mcp__dsh__*`) are stored under dsh's ids instead and never match; every other call of a
 * turn does.
 * @param events the log's events, in any order.
 */
export function storedCallIds(events: ReadonlyArray<unknown>): Set<string> {
  const out = new Set<string>();

  for (const e of events) {
    const message =
      isRec(e) && e.type === "assistant/message" && isRec(e.data) ? e.data.message : undefined;

    const content = isRec(message) && Array.isArray(message.content) ? message.content : [];

    for (const b of content) {
      const id = isRec(b) && b.type === "tool-call" ? stringOf(b.id) : undefined;

      if (id) {
        out.add(id);
      }
    }
  }

  return out;
}

/** Whether any tool call of a folded transcript turn is one `storedCallIds` found in the log. */
export const holdsAnyCall = (
  calls: ReadonlySet<string>,
  turn: Pick<FoldedTurn, "steps">,
): boolean => turn.steps.some((step) => step.calls.some((c) => calls.has(c.id)));

/** Reads one log's events, oldest first, into `LogContents`, prompts newest first. */
function readLog(events: ReadonlyArray<unknown>): LogContents {
  const out: LogContents = {
    prompts: [],
    ids: new Set(),
    texts: new Set(),
    calls: storedCallIds(events),
  };

  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const data = isRec(e) && e.type === "user/message" && isRec(e.data) ? e.data : undefined;

    const content: ReadonlyArray<unknown> | undefined = Array.isArray(data?.content)
      ? data.content
      : undefined;

    if (!data || !content) {
      continue;
    }

    const id = stringOf(data.id);

    if (id) {
      out.ids.add(id);
    }

    out.texts.add(spaced(assistantMessageText(content)));

    if (!isRec(data.source) || data.source.kind !== "user") {
      continue;
    }

    const text = content
      .map((b) => (isRec(b) && b.type === "text" ? (stringOf(b.text) ?? "") : ""))
      .join("");

    if (text.trim() !== "") {
      out.prompts.push({ text, time: (isRec(e) ? numberValue(e.time) : undefined) ?? 0 });
    }
  }

  return out;
}

/** A folded transcript turn as a prompt: its text as typed (dsh's runtime block and the plugin's
 *  echoes cut by `typedPrompt`, the image notes and `[image]` lines by `withoutImageNotes`). */
export const turnPrompt = (t: Pick<FoldedTurn, "time" | "content">): TypedPrompt => ({
  time: t.time,
  text: withoutImageNotes(typedPrompt(t.content.map((c) => c.text).join("\n"))),
});

/**
 * The prompts of one dsh session, newest first: its log's (see `promptsOfEvents`), plus each of
 * `turns` (its transcript's) the log does not hold under any source. Those are turns typed in a
 * terminal on the session, which `foldTranscriptDelta` copies into the log only when the session is
 * reopened from Restore; a dsh notice the CLI took as a prompt of its own is in the log under its
 * own source, so it stays out. Opens the log for `read`, which never takes ownership, so it works
 * while the session is running. A log that cannot be read, or holds no prompt, answers an empty
 * list, never throws, and the caller folds the transcript instead.
 */
export async function sessionPrompts(
  store: LogReader,
  sessionId: string,
  turns: ReadonlyArray<FoldedTurn> = [],
): Promise<Array<TypedPrompt>> {
  let handle: Awaited<ReturnType<LogReader["open"]>>;

  try {
    handle = await store.open(asSessionId(sessionId), "read");
  } catch {
    return [];
  }

  let log: LogContents;

  try {
    log = readLog((await handle.read(0)).events);
  } catch {
    return [];
  } finally {
    await handle.close().catch(() => undefined);
  }

  if (log.prompts.length === 0) {
    return [];
  }

  // The same test `foldTranscriptDelta` uses to decide what a reopen appends.
  const typedOnlyInTerminal = turns.flatMap((t) => {
    const raw = assistantMessageText(t.content);

    const held =
      log.ids.has(t.id) ||
      CLI_ECHO.test(raw) ||
      storedHolds(log.texts, raw) ||
      holdsAnyCall(log.calls, t);

    const p = turnPrompt(t);

    return held || p.text === "" ? [] : [p];
  });

  return [...log.prompts, ...typedOnlyInTerminal].toSorted((a, b) => b.time - a.time);
}

/** The note the plugin appends to a prompt for each pasted image (`imageNotes` in
 *  `adapter/prompt.ts`), both the inline and the oversize form, with the blank line before it. */
const IMAGE_NOTE = /\n*\[Image (?:"(?:[^"\\]|\\.)*" )?\(sha256:[0-9a-f]{64}\): [^\n]*\]/g;

/** A transcript prompt with the plugin's image notes taken out, the fold's `[image]` placeholder
 *  lines kept: the Rewind tab's rows, where an image-only prompt still needs a label. */
export const withoutImageNote = (text: string): string => text.replaceAll(IMAGE_NOTE, "").trim();

/** A transcript prompt as the person typed it: the plugin's image notes and the fold's `[image]`
 *  placeholder lines taken out. Gets wrong: a person who typed `[image]` on a line by itself. */
export const withoutImageNotes = (text: string): string =>
  withoutImageNote(text)
    .replaceAll(/^\[image\]$\n?/gm, "")
    .trim();

/** A prompt's text with each run of spaces and tabs as one space and no space at either end of a
 *  line, so the same words compare equal however the CLI and dsh each spaced them. */
export const spaced = (text: string): string =>
  text
    .replaceAll(/[ \t]+/g, " ")
    .replaceAll(/ ?\n ?/g, "\n")
    .trim();

/** Whether a transcript prompt is one the stored log already holds: the stored text, alone or
 *  followed by a line break. The adapter sends a typed prompt to the CLI with more after it that
 *  dsh does not store: its context blocks after a blank line (the runtime snapshot, instructions,
 *  the skill catalog; measured 2026-09-23: 542 characters against 150 for the same prompt), and an
 *  attached file's handle on the very next line. Spacing is not compared: dsh stores what was typed,
 *  trailing space and all, and the CLI trims a slash command's args. Measured 2026-10-07 over 551
 *  stored logs with the exact comparison this replaces: 84 of 139 slash-command prompts and every
 *  prompt with an attachment read as missing, and would have been appended a second time. A short
 *  stored text can shadow a later prompt that begins with it and a line break; that reads as stored,
 *  the safe side. Narrowing it to a blank line or a file handle was tried and put back the same day:
 *  an attached image (`[image]`) and a subagent's finish notice also follow on the next line, and
 *  twelve stored prompts in those 551 logs read as missing again.
 *  @param texts stored user texts, each already through `spaced` */
export const storedHolds = (texts: ReadonlySet<string>, prompt: string): boolean => {
  const p = spaced(prompt);

  if (texts.has(p)) {
    return true;
  }

  for (const t of texts) {
    if (t !== "" && p.startsWith(t + "\n")) {
      return true;
    }
  }

  return false;
};
