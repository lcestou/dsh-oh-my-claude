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
import { CLI_ECHO, assistantMessageText, storedHolds, spaced, typedPrompt } from "./transcript.js";
import { StampedLru, stringBytes } from "./prompt-fold-cache.js";
import type { PromptTurn } from "./prompt-fold-cache.js";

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
  /** dsh's `SessionPersistence.stat`: its `revision` is equal only while the log is unchanged. A
   *  reader without it (a test fake) has every log read again. */
  stat?(id: SessionId): Promise<{ revision: string } | undefined>;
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
  turn: Pick<PromptTurn, "steps">,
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
export const turnPrompt = (t: Pick<PromptTurn, "time" | "content">): TypedPrompt => ({
  time: t.time,
  text: withoutImageNotes(typedPrompt(t.content.map((c) => c.text).join("\n"))),
});

// 300 logs and 16 MB. `texts` holds every user message's text under any source, skill bodies
// included, so a log costs more here than its prompts alone.
const logs = new StampedLru<LogContents>(300, 16 * 1024 * 1024);

/** Estimated bytes of one read log, for `StampedLru`. */
const logBytes = (log: LogContents): number =>
  stringBytes(log.prompts.map((p) => p.text)) +
  stringBytes(log.ids) +
  stringBytes(log.texts) +
  stringBytes(log.calls);

/** Drops every cached log read; for tests. */
export const clearLogCache = (): void => logs.clear();

/**
 * Reads one session's log into `LogContents`, from the cache when `store.stat` answers the
 * revision it was read at. Without a revision the log is read and nothing is kept. Throws what
 * `open` or `read` throws.
 */
async function readSessionLog(store: LogReader, id: SessionId): Promise<LogContents> {
  const revision = await store
    .stat?.(id)
    .then((snap) => snap?.revision)
    .catch(() => undefined);

  const hit = revision === undefined ? undefined : logs.get(id, revision);

  if (hit !== undefined) {
    return hit;
  }

  const handle = await store.open(id, "read");
  let log: LogContents;

  try {
    log = readLog((await handle.read(0)).events);
  } finally {
    await handle.close().catch(() => undefined);
  }

  if (revision !== undefined) {
    logs.set(id, revision, log, logBytes(log));
  }

  return log;
}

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
  turns: ReadonlyArray<PromptTurn> = [],
): Promise<Array<TypedPrompt>> {
  let log: LogContents;

  try {
    log = await readSessionLog(store, asSessionId(sessionId));
  } catch {
    return [];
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
