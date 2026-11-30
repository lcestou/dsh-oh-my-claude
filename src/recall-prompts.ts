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
// the browser; this reads the whole log.
import { isRec, numberValue, stringOf } from "./decode.js";
import { asSessionId } from "./dsh.js";
import type { SessionId } from "./dsh.js";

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
  const out: Array<TypedPrompt> = [];

  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const data = isRec(e) && e.type === "user/message" && isRec(e.data) ? e.data : undefined;

    const content: ReadonlyArray<unknown> | undefined = Array.isArray(data?.content)
      ? data.content
      : undefined;

    if (!data || !isRec(data.source) || data.source.kind !== "user" || !content) {
      continue;
    }

    const text = content
      .map((b) => (isRec(b) && b.type === "text" ? (stringOf(b.text) ?? "") : ""))
      .join("");

    if (text.trim() !== "") {
      out.push({ text, time: (isRec(e) ? numberValue(e.time) : undefined) ?? 0 });
    }
  }

  return out;
}

/**
 * The prompts of one dsh session, newest first (see `promptsOfEvents`). Opens the log for `read`,
 * which never takes ownership, so it works while the session is running. An id that is not a dsh
 * session (a bare transcript id) or a log that cannot be read answers an empty list, never throws,
 * and the caller falls back to the transcript.
 */
export async function sessionPrompts(
  store: LogReader,
  sessionId: string,
): Promise<Array<TypedPrompt>> {
  let handle: Awaited<ReturnType<LogReader["open"]>>;

  try {
    handle = await store.open(asSessionId(sessionId), "read");
  } catch {
    return [];
  }

  try {
    return promptsOfEvents((await handle.read(0)).events);
  } catch {
    return [];
  } finally {
    await handle.close().catch(() => undefined);
  }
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
