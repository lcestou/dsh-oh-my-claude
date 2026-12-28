// Claude Code transcripts (~/.claude/projects/<cwd>/<uuid>.jsonl) → dsh session events, so a
// session started in the terminal can be opened in dsh with its history and resumed from there.
// This is an I/O boundary: transcript lines are decoded here and typed shapes leave.
import type { CronResult } from "./cron-time.js";
import { TYPED_META, isTypedSteerUuid } from "./typed-steers.js";
import { stringOf, isJsonValue } from "./decode.js";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import type { Stats } from "node:fs";
import { eachLineAt, sizeAt } from "./remote-fs.js";
import type { FsBox } from "./remote-fs.js";
import { dirname, join, resolve } from "./host-path.js";
import type { JsonValue } from "./dsh.js";
import { gaveTask } from "./adapter/fork-source.js";
import { nativeToolName } from "./adapter/cli.js";
import { formatToolCall, formatToolResult } from "./translator.js";
import { serverText } from "./locale.js";
import { serialQueue } from "./state.js";

const UUID_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;
const RESULT_TEXT_LIMIT = 4000;

/** A subagent can talk for pages; the resumed step shows the same amount a tool result gets. */
const SUBAGENT_TEXT_LIMIT = 4000;
const TITLE_BYTES = 80;

/** A decoded transcript line: any JSON object. Fields are read with narrowing, never assumed. */
type Rec = Record<string, unknown>;

/** True only for a plain object, so an array or null is never read as a transcript row. */
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Claude's own tool name as dsh's presenter table keys it. Live, the translator maps `Bash` to
 * `bash` before the row is written, but a resumed transcript carries Claude's PascalCase verbatim.
 * and dsh's `TOOL_VARIANTS` is lowercase-keyed, so every native tool degraded to a generic sparkle
 * row on resume while the same tool rendered properly live.
 */
const toolNameOf = (name: unknown): string => {
  const raw = stringOf(name) ?? "tool";

  // An unlisted name falls back to Claude's own spelling.
  return nativeToolName(raw) ?? raw;
};

/** A leading byte-order mark, dropped: with it the first line is not JSON and the record is lost. */
const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfe_ff ? text.slice(1) : text);

/** A user row the CLI wrote on its own behalf, not a person's prompt: background-task notifications
 *  land as `type: "user"` with `promptSource: "system"` (`origin.kind: "task-notification"`, seen on
 *  2.1.268). Kept as an exclusion rather than a test for `"typed"` so rows from CLIs that predate the
 *  field, and `"queued"` rows (a person's prompt held while the CLI was busy), still count. */
const isSystemPrompt = (rec: Rec): boolean => rec.promptSource === "system";

/** One JSONL line as a row, or undefined for a line that is not JSON or not an object. */
const parseLine = (line: string): Rec | undefined => {
  try {
    const v: unknown = JSON.parse(line);

    return isRec(v) ? v : undefined;
  } catch {
    return undefined;
  }
};

/** Every row of a transcript's text, in order; a line that is not one is left out. */
export const transcriptRows = (text: string): Array<Rec> =>
  stripBom(text)
    .split("\n")
    .map(parseLine)
    .filter((rec) => rec !== undefined);

/** A row's timestamp in epoch milliseconds, or `fallback` when it has none that parses. */
const timeOf = (rec: Rec | undefined, fallback: number): number => {
  const t = Date.parse(typeof rec?.timestamp === "string" ? rec.timestamp : "");

  return Number.isFinite(t) ? t : fallback;
};

/** Plain text of a user prompt, or "" for tool results / injections that are not a prompt. */
function promptText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (!Array.isArray(content)) {
    return "";
  }

  const texts: Array<string> = [];

  for (const b of content) {
    if (isRec(b) && b.type === "text" && typeof b.text === "string") {
      texts.push(b.text);
    }
  }

  return texts.join("\n");
}

/** A skill's text as dsh, and `skillContent` after it, writes it behind a `/name` line. */
const SKILL_BLOCK =
  /(?:^|\n\n)<skill_content name="([^"\n]*)">\n<skill_resources>\n[\s\S]*?\n<\/skill_instructions>\n<\/skill_content>(?=\n\n|$)/g;

/** `text` without the skill blocks sent along with it. A block whose `/name` is nowhere in the rest
 *  was not sent that way, so it is something a person pasted and stays. dsh takes a `/name` only
 *  with space around it, so one inside a path does not count. */
const withoutSkillBlocks = (text: string): string => {
  const words = new Set(text.replaceAll(SKILL_BLOCK, "").split(/\s+/));

  return text.replaceAll(SKILL_BLOCK, (block: string, name: string) =>
    words.has(`/${name}`) ? "" : block,
  );
};

/**
 * What a person typed, out of a prompt as the CLI stored it. dsh sends its own text in the same
 * user message: an approval-policy notice ahead of the prompt when the access mode changed, and its
 * runtime-context block after it. A Rewind row labelled with the raw text led with the notice
 * ("The approval policy changed from "never" to "ask" …") instead of the question asked, and
 * prompt recall brought a session's first prompt back with the block attached.
 * A skill's text sent behind its `/name` line goes first, since it can hold any of the rest.
 * Text without these parts comes back trimmed and otherwise untouched, and so does text that
 * would be left empty.
 */
export const typedPrompt = (text: string): string => {
  // dsh's block starts on a line of its own after a blank line; the words mid-prompt are a person's.
  // dsh 0.2.2 follows the marker with "This snapshot supersedes earlier runtime-context snapshots."
  // on the same line, so the cut takes the rest of that line, not only a bare marker.
  const typed = withoutSkillBlocks(text)
    .replace(/\n\nCurrent runtime context\.[^\n]*\n[\s\S]*$/, "")
    // dsh-agent-loop's runtime-context snapshot (`runtime-context.ts`, already in dsh 0.2.2-rc.5):
    // one `<system-reminder>` that opens "The following information describes your current
    // session" or, once cleared, "Current runtime context: none". dsh escapes a closing tag inside
    // the body, so the first `</system-reminder>` after the opening is the block's own; text after
    // the block is kept. dsh-time-context (0.2.3-alpha.4) adds one more, opening "Time sampled
    // while preparing turn N, step M:". A reminder the person typed opens with none of these lines.
    .replaceAll(
      /\s*<system-reminder>\n(?:The following information describes your current session|Current runtime context: none\.|Time sampled while preparing turn \d+, step \d+:)[\s\S]*?<\/system-reminder>/g,
      "",
    )
    // dsh-agent's model-change note, its own user message the CLI joins onto the prompt on a line
    // of its own; the same words typed mid-sentence are the person's and stay.
    .replaceAll(
      /(?:^|\n)\s*\[model changed: assistant turns above this point were generated by [^\]\n]*; the session continues with [^\]\n]*\][ \t]*(?=\n|$)/g,
      "",
    )
    .replace(
      /^(?:The approval policy changed from "[^"]*" to "[^"]*" \(changed by the user\)\.\s*)+/,
      "",
    )
    .trim();

  return typed === "" ? text.trim() : typed;
};

/** The CLI's own user rows that no person typed: the echo it writes when a turn is interrupted. */
export const CLI_ECHO = /^\[Request interrupted by user/;

/** Injected material Claude Code stores as user lines: slash-command echoes, hook output, reminders. */
const isNoise = (text: string) => /^\s*<(command-|local-command|system-reminder)/.test(text);

/**
 * Truncate to a byte budget without splitting a character. Encode once and cut at a UTF-8 boundary:
 * this used to append a character at a time and measure `out + ch` on each one, which is quadratic
 * in the budget and ran on every tool result in a transcript. Folding a 49 MB session spent 1.2 s
 * of its 1.35 s here.
 */
export function truncateBytes(text: string, max: number): string {
  if (max <= 0) {
    return "";
  }

  const buf = Buffer.from(text, "utf8");

  if (buf.length <= max) {
    return text;
  }

  // Back off over continuation bytes (0b10xxxxxx) so the cut lands between characters, never inside
  // one. At most three steps, whatever the budget.
  let end = max;

  while (end > 0 && ((buf[end] ?? 0) & 0xc0) === 0x80) {
    end--;
  }

  return buf.toString("utf8", 0, end);
}

/** dsh's handle for an attached file up to the end of its line, capturing the quoted name. The
 *  handle goes on for some 400 characters of size, hash, path and instructions to Claude. */
const FILE_HANDLE_LINE = /\[File "((?:[^"\\]|\\.)*)" \(\d+ bytes[^\n]*/g;

/** A session title from a prompt: its first line with system reminders removed and whitespace
 *  collapsed, cut to TITLE_BYTES. An attached file's handle is cut down to the file's name, so a
 *  prompt that is only an attachment reads `report.html`, not the handle's opening words. */
const titleFrom = (text: string): string =>
  truncateBytes(
    (
      text
        .replaceAll(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
        .replaceAll(FILE_HANDLE_LINE, "$1")
        .trim()
        .split("\n")[0] ?? ""
    ).replaceAll(/\s+/g, " "),
    TITLE_BYTES,
  );

/**
 * A title for a session that opened on a slash command or a skill: the command and what was typed
 * after it, `/design-pass A Skills tab in the panel`. The CLI stores that opening prompt as
 * `<command-name>` markup, which `isNoise` rightly keeps out of the turns, so a session whose
 * only prompts in the head are commands had no title at all and listed as "Untitled" plus an id.
 * dsh's runtime-context block lands inside the args (it is the whole args when nothing was typed)
 * and is cut. Returns "" for text that carries no command name, a `<local-command-stdout>` echo
 * for one.
 */
export const commandTitle = (text: string): string => {
  const cmd = commandOf(text);

  if (!cmd) {
    return "";
  }

  const args = cmd.args.replace(/(?:^|\n\n)Current runtime context\.[\s\S]*$/, "");

  return titleFrom(`${cmd.name} ${titleFrom(args)}`.trim());
};

/** The command name and raw args out of the markup the CLI stores a slash command as, or undefined
 *  for text with no command name in it (a `<local-command-stdout>` echo, a system reminder). */
const commandOf = (text: string): { name: string; args: string } | undefined => {
  const name = /<command-name>\s*([^<\s]+)\s*<\/command-name>/.exec(text)?.[1];

  if (!name) {
    return undefined;
  }

  return { name, args: /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? "" };
};

/** What dsh appends to a prompt it sends, when it is all a bare command's args hold: its runtime
 *  context, as dsh 0.2.1 wrote it and as a `<system-reminder>` from 0.2.2 on, and its model-change
 *  note. Measured 2026-11-30 over 100 command rows on this box: 5 bare commands carried the
 *  reminder and one the model note, every one on the command's own line before this. */
const DSH_BLOCK =
  /^(?:Current runtime context\.|<system-reminder>\n(?:The following information describes your current session|Current runtime context: none\.)|\[model changed: )/;

/**
 * A slash command as the person sent it, `/skill what they typed`, from the CLI's markup: the
 * bubble a restored session shows for it. A dsh block that is the whole args (`DSH_BLOCK`) is kept
 * and set off by a blank line, the shape every other restored prompt has, so the bubble reads like
 * its neighbours and matches dsh's stored text the way `storedHolds` compares. Undefined for text that names no command.
 */
const commandPrompt = (text: string): string | undefined => {
  const cmd = commandOf(text);

  if (!cmd) {
    return undefined;
  }

  if (cmd.args === "") {
    return cmd.name;
  }

  if (DSH_BLOCK.test(cmd.args)) {
    return `${cmd.name}\n\n${cmd.args}`;
  }

  // An attachment sent with a bare command: dsh puts the file's handle on the line after it.
  return cmd.args.startsWith('[File "') ? `${cmd.name}\n${cmd.args}` : `${cmd.name} ${cmd.args}`;
};

/** One-shots older plugin versions ran inside the workspace dir (titles now run from a scratch dir). */
const isAuxPrompt = (text: string) => text.startsWith("Generate the session title");

/**
 * Read only the head of a transcript: first real prompt, timestamps, summary. Cheap for a listing.
 * Whole lines, not a byte window: a first prompt with pasted images is one JSON line of several
 * hundred KB, and cutting it mid-line made the transcript vanish from the list.
 */
async function peek(
  path: string,
  maxBytes = 256 * 1024,
): Promise<{ lines: Array<string>; partial: boolean }> {
  // ONE READ, NOT A LINE STREAM. This used to run `readline` over a `createReadStream` and call
  // `rl.close()` once the running byte total passed the cap, which was both slow and wrong:
  // `close()` does not stop the iterator, so every line already buffered in the current chunk was
  // still yielded. A 42 MB transcript returned 77 lines by the cap arithmetic and 89 in practice,
  // and the surplus moved with the chunk boundary, so `turns` for a capped file was not stable
  // between two peeks of the same bytes. Reading the head once and splitting it is deterministic
  // and, measured over 187 transcripts, 88 ms became 24 ms.
  const fh = await open(path, "r");

  try {
    // `allocUnsafe`: only the first `bytesRead` bytes are ever read back, and the default head is
    // far past `Buffer.poolSize`, so this is a fresh allocation rather than a slice of the shared
    // pool. Zeroing 256 KB per transcript would be part of the cost this rewrite is about.
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await fh.read(buf, 0, maxBytes, 0);
    const partial = bytesRead >= maxBytes;
    const lines = buf.toString("utf8", 0, bytesRead).split("\n");

    // The last element is either the empty string after a trailing newline or, when the cap cut
    // the file mid-record, a fragment. Neither is a line; a fragment would fail to parse anyway.
    if (lines.at(-1) === "" || partial) {
      lines.pop();
    }

    return { lines, partial };
  } finally {
    await fh.close();
  }
}

/** One transcript in a listing: what the session browser shows before opening it. */
export interface TranscriptListItem {
  id: string;
  title: string;
  createdAt: number;
  modifiedAt: number;
  bytes: number;
  turns: number;
  turnsPartial: boolean;
  cwd?: string;
  /** Brought in from a file rather than written by a CLI run on this box. */
  imported?: boolean;
}

/** How many transcripts to stat and peek at once. Two descriptors each; see `listTranscripts`. */
const LIST_BATCH = 32;

/** What a listing made of one transcript file, kept while the file's mtime and size stay the same.
 *  `item` is undefined for a file the listing drops (no turns, commands only). */
interface ListedFile {
  mtimeMs: number;
  size: number;
  item: TranscriptListItem | undefined;
}

/**
 * Listed transcripts, by resolved dir and then file name. A listing used to peek and parse 256 KB of
 * every transcript on every call, though only the one or two live sessions had changed since the
 * last: 300 ms for this checkout's 331 transcripts and 1.5 s for `?all=1` over 47 project dirs
 * (measured 2026-12-03). The CLI only appends to a transcript, so an unchanged mtime and size mean
 * an unchanged head. Each listing replaces its dir's map with the names on disk, so a removed file's
 * row goes with it.
 */
const listedFiles = new Map<string, Map<string, ListedFile>>();

/** How many files `listTranscripts` holds a row for; for tests. */
export const listedFileCount = (): number =>
  [...listedFiles.values()].reduce((sum, rows) => sum + rows.size, 0);

// Head bound for the retry in `listTranscripts` when the first peek found no turn at all. Sized
// against the worst dir on this box (194 transcripts): 2 MB recovers every one of them, and a
// batch of 32 retries at once is 64 MB of transient buffer rather than the 128 MB 4 MB would cost.
const DEEP_PEEK_BYTES = 2 * 1024 * 1024;

/** What one pass over a transcript head yields; `scan` in `listTranscripts` fills it. */
interface Scan {
  turns: number;
  createdAt: number;
  title: string;
  /** `commandTitle` of the first slash command seen, used only when no typed prompt gave a title. */
  command: string;
  /** An assistant row was seen. A session of commands the CLI answered on its own (`/usage`,
   *  `/model`) has none, and nothing in it to restore. */
  answered: boolean;
  /** A prompt that is not an injection was seen, answered or not. */
  typed: boolean;
  summary?: string;
  cwd?: string;
}

/** What a listing needs from the head of one transcript. */
const scan = (lines: Array<string>, fallbackTime: number): Scan => {
  const found: Scan = {
    turns: 0,
    createdAt: fallbackTime,
    title: "",
    command: "",
    answered: false,
    typed: false,
  };

  for (const line of lines) {
    const rec = parseLine(line);

    if (!rec) {
      continue;
    }

    if (found.cwd === undefined && typeof rec.cwd === "string") {
      found.cwd = rec.cwd;
    }

    if (rec.type === "summary" && typeof rec.summary === "string") {
      found.summary = rec.summary;
    }

    if (rec.type === "assistant" && !rec.isSidechain) {
      found.answered = true;
    }

    if (rec.type !== "user" || rec.isSidechain || rec.isMeta || isSystemPrompt(rec)) {
      continue;
    }

    const text = promptText(isRec(rec.message) ? rec.message.content : undefined);

    if (!text) {
      continue;
    }

    if (found.turns === 0 && isAuxPrompt(text)) {
      break;
    }

    found.turns += 1;

    if (found.turns === 1) {
      found.createdAt = timeOf(rec, found.createdAt);
    }

    const noise = isNoise(text);

    if (!noise) {
      found.typed = true;
    }

    if (found.title) {
      continue;
    }

    // The first thing a person wrote names the session: a prompt, or a command with words after
    // it. A bare `/skill` says less than the prompt that follows it, so it waits as a fallback,
    // and the CLI's interrupt echo is nobody's words at all.
    const cmd = commandTitle(text);

    if (cmd.includes(" ")) {
      found.title = cmd;
    } else if (cmd) {
      found.command ||= cmd;
    } else if (!noise && !CLI_ECHO.test(text)) {
      found.title = titleFrom(text);
    }
  }

  return found;
};

/** Peeks and scans one transcript, or undefined when the listing drops it. */
async function listFile(
  id: string,
  path: string,
  info: { mtimeMs: number; size: number },
): Promise<TranscriptListItem | undefined> {
  let head = await peek(path);
  let found = scan(head.lines, info.mtimeMs);

  // A SECOND LOOK, ONLY WHEN THE FIRST ONE FOUND NOTHING. A transcript can open with a single
  // enormous record, a pasted image or a dumped file, and push its first real user turn past the
  // head bound, which makes a real session look empty and drops it from the list entirely. Nine
  // of 194 transcripts on this box do exactly that. Re-reading a larger head costs nothing in
  // the common case because the common case never reaches this line.
  if (found.turns === 0 && head.partial) {
    head = await peek(path, DEEP_PEEK_BYTES);
    found = scan(head.lines, info.mtimeMs);
  }

  if (found.turns === 0) {
    return undefined;
  }

  // Commands only and no reply anywhere in a file read whole: `/usage` and nothing else. Opening
  // one fails with "no completed turn", so the row was a dead end. A capped head proves nothing
  // about the rest of the file, and a typed prompt still waiting for its answer stays listed.
  if (!found.typed && !found.summary && !found.answered && !head.partial) {
    return undefined;
  }

  const item: TranscriptListItem = {
    id,
    title: found.summary ?? (found.title || found.command),
    createdAt: found.createdAt,
    modifiedAt: info.mtimeMs,
    bytes: info.size,
    turns: found.turns,
    turnsPartial: head.partial,
  };

  if (found.cwd) {
    item.cwd = found.cwd;
  }

  return item;
}

/**
 * Transcripts in one project dir, newest first. `exclude` holds Claude session ids that already
 * belong to dsh sessions the plugin started itself (their dsh side is the source of truth).
 */
export async function listTranscripts(
  dir: string,
  exclude: Set<string> = new Set(),
): Promise<Array<TranscriptListItem>> {
  let names: Array<string>;

  try {
    names = await readdir(dir);
  } catch {
    return [];
  }

  // ONE FILE AT A TIME WAS THE WHOLE COST HERE. Every transcript needs a `stat` and a bounded
  // `peek`, and awaiting them in a plain loop made 187 files into 374 sequential round-trips.
  // That is 160 ms on a warm cache for one project dir, and `listAllTranscripts` pays it per dir.
  // The stats all go at once: they hold no descriptor, and 2,127 of them take about 5 ms where
  // batches of 32 took 60 ms (2026-12-03). The peeks run in batches: the caller already fans out
  // across every project dir at once, and an unbounded map would multiply that into hundreds of
  // open descriptors for no extra speed.
  const here = resolve(dir);
  const known = listedFiles.get(here);
  // Rebuilt from the names on disk, so a removed file's row goes with it.
  const kept = new Map<string, ListedFile>();
  const wanted: Array<{ name: string; id: string; path: string }> = [];

  for (const name of names) {
    const id = UUID_FILE.exec(name)?.[1];
    const was = known?.get(name);

    if (!id) {
      continue;
    }

    // An excluded file keeps its row for a listing that does not exclude it.
    if (exclude.has(id)) {
      if (was) {
        kept.set(name, was);
      }

      continue;
    }

    wanted.push({ name, id, path: join(dir, name) });
  }

  // A `stat` that fails rejects the whole listing, as it always has.
  const infos = await Promise.all(wanted.map((w) => stat(w.path)));
  const out: Array<TranscriptListItem> = [];
  const changed: Array<{ name: string; id: string; path: string; info: Stats }> = [];

  for (const [i, w] of wanted.entries()) {
    const info = infos[i];
    const was = known?.get(w.name);

    if (info === undefined) {
      continue;
    }

    if (was?.mtimeMs === info.mtimeMs && was.size === info.size) {
      kept.set(w.name, was);

      if (was.item) {
        out.push(was.item);
      }
    } else {
      changed.push({ ...w, info });
    }
  }

  for (let i = 0; i < changed.length; i += LIST_BATCH) {
    const batch = changed.slice(i, i + LIST_BATCH);
    const items = await Promise.all(batch.map((c) => listFile(c.id, c.path, c.info)));

    for (const [j, c] of batch.entries()) {
      const item = items[j];
      kept.set(c.name, { mtimeMs: c.info.mtimeMs, size: c.info.size, item });

      if (item) {
        out.push(item);
      }
    }
  }

  listedFiles.set(here, kept);

  return out.toSorted((a, b) => b.modifiedAt - a.modifiedAt);
}

/** The dsh content blocks a transcript turn becomes. */
export type SeedBlock =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool-call"; id: string; name: string; arguments: string };

/** The text blocks of a message, with an image kept as the word `[image]` and every other block
 *  type dropped. An empty string gives no block. */
const textBlocks = (content: unknown): Array<{ type: "text"; text: string }> => {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }

  if (!Array.isArray(content)) {
    return [];
  }

  const out: Array<{ type: "text"; text: string }> = [];

  for (const b of content) {
    if (!isRec(b)) {
      continue;
    }

    if (b.type === "text" && typeof b.text === "string") {
      out.push({ type: "text", text: b.text });
    } else if (b.type === "image") {
      out.push({ type: "text", text: "[image]" });
    }
  }

  return out;
};

/** A tool result as one text block cut to RESULT_TEXT_LIMIT bytes, or none if it has no text. */
const resultBlocks = (content: unknown): Array<{ type: "text"; text: string }> => {
  const blocks = textBlocks(content);
  const text = blocks.map((b) => b.text).join("\n");

  return text ? [{ type: "text", text: truncateBytes(text, RESULT_TEXT_LIMIT) }] : [];
};

/** The subagent a Task result names, from the `toolUseResult` the CLI writes beside the result. */
const agentIdOf = (result: unknown): string | undefined => {
  if (!isRec(result)) {
    return undefined;
  }

  return typeof result.agentId === "string" && result.agentId ? result.agentId : undefined;
};

/**
 * What a subagent said, from its own transcript: its assistant text, its tool calls left out.
 *
 * This is what the live view shows. The CLI forwards a subagent's messages as whole assistant
 * messages and the translator folds them into one reasoning row each (`↳ subagent`), so a resumed
 * Task reads the way the same run did while it was running instead of a call with nothing between
 * it and its result.
 */
export function subagentText(rows: ReadonlyArray<Rec>, limit = SUBAGENT_TEXT_LIMIT): string {
  const said: Array<string> = [];

  for (const rec of rows) {
    if (rec.type !== "assistant") {
      continue;
    }

    const msg = isRec(rec.message) ? rec.message : undefined;

    for (const b of textBlocks(msg?.content)) {
      said.push(b.text);
    }
  }

  return truncateBytes(said.join("\n").trim(), limit);
}

/**
 * Fold each subagent's own text into the step that called it, right behind the Task call, which is
 * where the live run put it. `texts` is what each said, by Task call id; a subagent whose file could not be
 * read is simply not there, and its call resumes the way it does today.
 */
export function attachSubagents(folded: FoldedTranscript, texts: Map<string, string>): void {
  if (texts.size === 0) {
    return;
  }

  for (const turn of folded.turns) {
    for (const step of turn.steps)
    // Backwards, so an insert cannot shift a block this loop has not looked at yet.
    {
      for (let i = step.content.length - 1; i >= 0; i--) {
        const block = step.content[i];

        if (block?.type !== "tool-call") {
          continue;
        }

        const said = texts.get(block.id);

        if (said) {
          step.content.splice(i + 1, 0, { type: "reasoning", text: `↳ subagent\n${said}` });
        }
      }
    }
  }
}

/** One tool call's outcome inside a folded step. */
export interface FoldedResult {
  content: Array<{ type: "text"; text: string }>;
  isError: boolean;
  time: number;
  /** The record's structured `toolUseResult` fields a CronCreate carries (job id, `maxAgeMs`,
   *  `durable`), when the record holds this one result only. */
  cron?: CronResult;
}

/** One assistant message of a turn: its blocks, its tool calls, and their results by call id. */
export interface FoldedStep {
  msgId: string | undefined;
  id: string;
  model: string | undefined;
  time: number;
  content: Array<SeedBlock>;
  calls: Array<{ id: string; name: string; arguments: Record<string, JsonValue> }>;
  results: Map<string, FoldedResult>;
}

/** One user prompt and the assistant steps that answered it. */
export interface FoldedTurn {
  id: string;
  time: number;
  content: Array<{ type: "text"; text: string }>;
  steps: Array<FoldedStep>;
  /** The prompt was a slash command, rebuilt from the CLI's markup by `commandPrompt`. */
  command?: true;
  /** Opened by a message a person sent while Claude was working (`typed-steers.ts`). The CLI holds
   *  no user message for it, so it is not a point the Rewind tab can rewind to. */
  steer?: true;
}

export interface FoldedTranscript {
  turns: Array<FoldedTurn>;
  title: string | undefined;
  createdAt: number;
  /** Task call id to the subagent that answered it, for the records kept in a file of their own. */
  agents: Map<string, string>;
  /** `permissionMode` of the last prompt row, the mode the CLI ran that session in; undefined on
   *  a transcript older than the field. */
  permissionMode: string | undefined;
}

/**
 * Fold a transcript into turns: one user prompt, then assistant steps (one per Claude message id)
 * with their tool calls and results. Unfinished trailing prompts are dropped; the seed must end on
 * a completed turn.
 *
 * A subagent's own records are not folded here. On 2.1 they are not in this file at all. They live
 * in `<session>/subagents/agent-<id>.jsonl` and are attached by `attachSubagents`. The inline
 * `isSidechain` records older transcripts carry are skipped, because the turn they belong to is the
 * Task call that spawned them rather than a prompt of the user's own.
 */
/** Text the owner typed while the CLI was busy. Claude Code records it as a `queue-operation` row
 *  rather than a user row: no `entrypoint`, no `message`, just the text. Both the fold and the
 *  foreign-row filter below key off those fields, so a message queued mid-turn reached dsh by no
 *  route at all. A terminal-only session opens from neither the mirror nor the seed. Measured on
 *  a real transcript 2026-09-11: 68 `enqueue` rows, of which 25 never appeared as a user row. */
const queuedPrompt = (rec: Rec): string | undefined => {
  if (rec.type !== "queue-operation" || rec.operation !== "enqueue") {
    return undefined;
  }

  const text = typeof rec.content === "string" ? rec.content : "";

  // The CLI queues its own background-task notices on the same rows (2.1.3xx: `<task-notification>`,
  // with a matching `queued_command` attachment whose `origin.kind` is "task-notification"). They are
  // no one's words, and reading them as typed put a bubble of task-id markup in the owner's name into
  // every restored session that ran a background command (owner, 2026-11-04).
  if (TASK_NOTICE.test(text)) {
    return undefined;
  }

  return text.trim() ? text : undefined;
};

/** The start of a background-task notice Claude Code queues on its own behalf. */
const TASK_NOTICE = /^\s*<task-notification>/;

/** How a queued message is matched against the prompts, on a trimmed head rather than the whole text
 *  so a stray newline does not make the same words look like two different messages. */
const queueKey = (text: string): string => text.trim().slice(0, 200);

/** Queued texts that also arrive as a prompt of their own. The CLI writes the queue row when the
 *  message is typed and, when it delivers it, usually writes it again as a real user row carrying
 *  `promptSource: "queued"`. Folding both puts the same words in twice as two exchanges with
 *  different replies, which is what makes a mirrored conversation read as though it jumped around.
 *  Measured on this session: 85 enqueue rows, 46 of them also a user row. The user row is the
 *  canonical one, since it sits where the CLI actually delivered the message, so the queue row is
 *  skipped wherever its text turns up there, and kept where it does not, which is the case this
 *  reads queue rows for at all. */
const deliveredAsPrompt = (rows: ReadonlyArray<Rec | undefined>): Set<string> => {
  const out = new Set<string>();

  for (const rec of rows) {
    if (rec?.type !== "user") {
      continue;
    }

    const content = isRec(rec.message) ? rec.message.content : undefined;

    if (typeof content === "string" && content.trim()) {
      out.add(queueKey(content));
    }
  }

  return out;
};

/** The person's mid-turn messages a transcript row carries a mark for (`typed-steers.ts`): the text of a marked
 *  `queued_command` attachment's prompt, or the texts a tool result row's `mcpMeta` lists. Empty
 *  for every other row. */
export function typedMessagesOf(rec: Rec): Array<string> {
  const attachment =
    rec.type === "attachment" && isRec(rec.attachment) ? rec.attachment : undefined;

  if (attachment?.type === "queued_command" && isTypedSteerUuid(stringOf(attachment.source_uuid))) {
    const prompt = attachment.prompt;

    const text =
      stringOf(prompt) ??
      (Array.isArray(prompt)
        ? prompt
            .map((b) => (isRec(b) && b.type === "text" ? (stringOf(b.text) ?? "") : ""))
            .join("")
        : "");

    return text.trim() === "" ? [] : [text];
  }

  const meta =
    rec.type === "user" && isRec(rec.mcpMeta) && isRec(rec.mcpMeta["_meta"])
      ? rec.mcpMeta["_meta"]
      : undefined;

  const typed = meta?.[TYPED_META];

  return Array.isArray(typed)
    ? typed.flatMap((t) => {
        const text = stringOf(t);

        return text && text.trim() !== "" ? [text] : [];
      })
    : [];
}

/** The uuids of a transcript's user rows: a marked mid-turn message the CLI delivered as a prompt
 *  of its own has one under its stdin line's uuid. */
const userRowUuids = (rows: ReadonlyArray<Rec>): Set<string> => {
  const out = new Set<string>();

  for (const rec of rows) {
    if (rec.type === "user" && typeof rec.uuid === "string") {
      out.add(rec.uuid);
    }
  }

  return out;
};

/** Folds raw transcript lines into turns, dropping injected noise (hook output, reminders, the
 *  stdout of a command the CLI ran itself) and turning a slash command into the prompt a person
 *  sent, but never dropping a message the CLI removed: it keeps such a line and folds it at its own prompt
 *  arrival rather than showing a retraction. */
export function foldTranscript(text: string): FoldedTranscript {
  return foldRows(transcriptRows(text));
}

/** Above this a transcript waits its turn with the other large ones. One below it folds in under
 *  half a second. */
const LARGE_FOLD_BYTES = 32 * 1024 * 1024;

/** One fold at a time, whoever asks: three tabs on a 442 MB transcript held 1.8 GB together
 *  (2026-12-23). Small transcripts have a line of their own, so none waits seconds behind a large
 *  one. A fold asks for no other fold while it holds its place, so a line always moves on. */
const smallFolds = serialQueue();
const largeFolds = serialQueue();

/** `foldTranscript` for a file, or undefined when there is none. The file is read a piece at a time
 *  and each row parsed as it arrives, so other sessions keep streaming meanwhile: read and folded
 *  whole, a 308 MB transcript held the event loop for 2.6 s (2026-12-22). One on an SSH box waits
 *  for no other: it is small, and a box that does not answer would hold up the ones here. Throws
 *  what `readAt` throws. */
export async function foldTranscriptAt(
  box: FsBox,
  path: string,
): Promise<FoldedTranscript | undefined> {
  /** Reads the rows and folds them. */
  const fold = async () => {
    const rows = await foldableRowsAt(box, path);

    return rows && foldRows(rows);
  };

  if (box.sshHost) {
    return fold();
  }

  const size = await sizeAt(box, path);

  if (size === null) {
    return undefined;
  }

  return size > LARGE_FOLD_BYTES ? largeFolds(fold) : smallFolds(fold);
}

/** The image blocks of a content list without the image itself, in place: a fold only says that
 *  one was there. Looks inside tool results too. */
const dropImageData = (content: unknown): void => {
  for (const b of Array.isArray(content) ? content : []) {
    if (isRec(b) && b.type === "image") {
      delete b.source;
    } else if (isRec(b) && b.type === "tool_result") {
      dropImageData(b.content);
    }
  }
};

/** A row without what `foldRows` never looks at, or undefined when it looks at none of it. Most of a
 *  transcript is such rows (progress, file snapshots), images and `toolUseResult`, the CLI's own copy
 *  of a result with whole files in it: 510 MB of a 442 MB transcript's rows, 72 without them
 *  (2026-12-23). A field `foldRows` starts to read has to be kept here too. Edits `rec` in place. */
const foldable = (rec: Rec): Rec | undefined => {
  if (rec.type === "attachment") {
    return typedMessagesOf(rec).length > 0 ? rec : undefined;
  }

  if (rec.type === "summary" || rec.type === "queue-operation") {
    return rec;
  }

  if (rec.type !== "user" && rec.type !== "assistant") {
    return undefined;
  }

  dropImageData(isRec(rec.message) ? rec.message.content : undefined);

  const result = isRec(rec.toolUseResult) ? rec.toolUseResult : undefined;

  if (result) {
    const { agentId, id, maxAgeMs, durable } = result;
    rec.toolUseResult = { agentId, id, maxAgeMs, durable };
  } else {
    delete rec.toolUseResult;
  }

  return rec;
};

/** `transcriptRows` for a file read a piece at a time, each cut down to what a fold needs, or
 *  undefined when there is none. */
async function foldableRowsAt(box: FsBox, path: string): Promise<Array<Rec> | undefined> {
  const rows: Array<Rec> = [];

  const found = await eachLineAt(box, path, (line) => {
    const rec = parseLine(stripBom(line));
    const kept = rec && foldable(rec);

    if (kept) {
      rows.push(kept);
    }
  });

  return found ? rows : undefined;
}

/** A line that calls one of the CLI's schedule tools; its list of tools names them without an input. */
const SCHEDULE_CALL = /"name":"(?:CronCreate|CronDelete|ScheduleWakeup)","input"/;

/** Only the calls that make or cancel a schedule and their results, folded as one turn. Every other
 *  line is passed over unparsed: a dsh start reads this for each session whose Claude is still
 *  running, and whole transcripts of a busy day are gigabytes. */
export async function foldScheduleCalls(
  box: FsBox,
  path: string,
): Promise<FoldedTranscript | undefined> {
  // A step needs a turn to stand in; nobody reads this one's prompt.
  const rows: Array<Rec> = [{ type: "user", message: { content: "schedules" } }];
  const made = new Set<string>();

  const found = await eachLineAt(box, path, (line) => {
    // The plain search first: it passes over a long line several times faster than the pattern.
    const calls =
      (line.includes('"Cron') || line.includes('"ScheduleWakeup"')) && SCHEDULE_CALL.test(line);

    const answers =
      !calls &&
      made.size > 0 &&
      [...line.matchAll(/"tool_use_id":"([^"]+)"/g)].some((m) => made.has(m[1] ?? ""));

    if (!calls && !answers) {
      return;
    }

    const rec = parseLine(line);

    if (!rec) {
      return;
    }

    rows.push(rec);

    for (const [, id] of calls ? line.matchAll(/"id":"([^"]+)"/g) : []) {
      made.add(id ?? "");
    }
  });

  return found ? foldRows(rows) : undefined;
}

/** The fold itself, over rows already parsed: it looks at them three times, and parsing them again
 *  for each look was most of what a long transcript cost. */
function foldRows(rows: ReadonlyArray<Rec>): FoldedTranscript {
  const turns: Array<FoldedTurn> = [];
  const delivered = deliveredAsPrompt(rows);
  const promptUuids = userRowUuids(rows);
  let cur: FoldedTurn | undefined;
  let title: string | undefined;
  let command = "";
  let createdAt: number | undefined;
  let permissionMode: string | undefined;
  const agents = new Map<string, string>();

  const close = () => {
    if (cur?.steps.length) {
      turns.push(cur);
    }

    cur = undefined;
  };

  /** Opens the exchange a person's mid-turn messages start: the steps after them answer them.
   *  Onto a turn with no step yet they are added instead, as their own text block after a blank
   *  line, since `close` would drop that turn: another such message, or the prompt itself when
   *  the CLI took the message before Claude's first reply (6 of 439 queued rows on this box,
   *  2026-12-01). Nothing is lost; the two share one bubble. */
  const steer = (texts: Array<string>, rec: Rec, id: string) => {
    const joined = texts.join("\n\n");

    if (cur && cur.steps.length === 0) {
      cur.content.push({ type: "text", text: `\n\n${joined}` });

      return;
    }

    close();
    const at = timeOf(rec, Date.now());
    createdAt ??= at;
    cur = { id, time: at, content: [{ type: "text", text: joined }], steps: [], steer: true };
  };

  for (const rec of rows) {
    if (rec.isSidechain) {
      continue;
    }

    if (rec.type === "user" && typeof rec.permissionMode === "string") {
      permissionMode = rec.permissionMode;
    }

    if (rec.type === "summary" && typeof rec.summary === "string") {
      title = rec.summary;
      continue;
    }

    // A person's message written to stdin mid-turn, marked when the plugin sent it. One the CLI
    // later delivered as a prompt of its own has a user row under the same uuid and folds there.
    if (rec.type === "attachment") {
      const typed = typedMessagesOf(rec);
      const source = isRec(rec.attachment) ? rec.attachment.source_uuid : undefined;

      if (typed.length > 0 && !(typeof source === "string" && promptUuids.has(source))) {
        steer(typed, rec, typeof source === "string" ? source : `s${turns.length}`);
      }

      continue;
    }

    const queued = queuedPrompt(rec);

    if (queued !== undefined) {
      // A message typed mid-turn opens an exchange of its own here. The CLI hands it to the same
      // turn it was typed during, but dsh has no way to show a second prompt inside one turn, and a
      // bubble in the wrong place reads better than words that are simply gone.
      // A later `remove` row for this text is not a reason to drop it. Two attempts at reading one
      // as a retraction both lost real messages: the CLI writes `remove` when it *delivers* a queued
      // message, under `absorbed_mid_turn`, under `delivered_to_agent`, and under no reason at all.
      // Counted across every transcript on this box: 2046 removals, of which 1238 are absorbed, 3
      // are delivered_to_agent and 805 carry no reason, and of those 805, 439 hold text that never
      // appears as a user row anywhere, which is the signature of a message delivered mid-turn. Not
      // one removal in 2046 names a retraction. Showing a line someone took back is a cosmetic
      // oddity; dropping one is the failure this reads queue rows to prevent, so nothing is dropped.
      // The exception is a message that also arrives as a prompt of its own: fold it there, once.
      if (delivered.has(queueKey(queued))) {
        continue;
      }

      close();
      const qtime = timeOf(rec, Date.now());
      createdAt ??= qtime;
      title ??= titleFrom(queued);
      cur = {
        id: typeof rec.uuid === "string" ? rec.uuid : `q${turns.length}`,
        time: qtime,
        content: [{ type: "text", text: queued }],
        steps: [],
      };
      continue;
    }

    const msg = isRec(rec.message) ? rec.message : undefined;

    if (rec.type === "user") {
      const content: Array<unknown> = Array.isArray(msg?.content) ? msg.content : [];
      const results = content.filter((b): b is Rec => isRec(b) && b.type === "tool_result");

      if (results.length) {
        const step = cur?.steps.at(-1);

        if (!step) {
          continue;
        }

        // A Task's result carries the id of the subagent that ran it, and the record holds one
        // result, so the id belongs to that call. Two results in a record leave it unclaimed rather
        // than guessing which call the subagent answered.
        const agent = agentIdOf(rec.toolUseResult);

        // Same rule for a CronCreate's structured result: it belongs to the record's only result.
        const tur =
          results.length === 1 && isRec(rec.toolUseResult) ? rec.toolUseResult : undefined;

        const cron: CronResult | undefined = tur && {
          id: typeof tur.id === "string" ? tur.id : undefined,
          maxAgeMs: typeof tur.maxAgeMs === "number" ? tur.maxAgeMs : undefined,
          durable: typeof tur.durable === "boolean" ? tur.durable : undefined,
        };

        for (const r of results) {
          const id = typeof r.tool_use_id === "string" ? r.tool_use_id : String(r.tool_use_id);

          if (agent !== undefined && results.length === 1) {
            agents.set(id, agent);
          }

          const folded: FoldedResult = {
            content: resultBlocks(r.content),
            isError: r.is_error === true,
            time: timeOf(rec, step.time),
          };

          // Set only when there is one, so a result without it keeps the shape it always had.
          if (cron && (cron.id ?? cron.maxAgeMs ?? cron.durable) !== undefined) {
            folded.cron = cron;
          }

          step.results.set(id, folded);
        }

        // The person's messages that rode on this result, listed in its `mcpMeta`.
        const typed = typedMessagesOf(rec);

        if (typed.length > 0) {
          steer(typed, rec, typeof rec.uuid === "string" ? rec.uuid : `s${turns.length}`);
        }

        continue;
      }

      // Claude Code's compaction summary is a user row nobody typed (`isCompactSummary`, about 20k
      // characters). Read as a prompt, it became a bubble in a restored session and a turn a
      // reopen appended a second time with the steps that follow it (2026-11-30).
      if (rec.isMeta || isSystemPrompt(rec) || rec.isCompactSummary === true) {
        continue;
      }

      const prompt = textBlocks(msg?.content);

      if (prompt.length === 0) {
        continue;
      }

      const plain = promptText(msg?.content);

      // Slash-command echoes, hook stdout and system reminders are stored as user lines, but they
      // are injections, not prompts: live they never render as a turn of their own, and copying
      // them in gave a resumed session user bubbles full of `<command-message>` markup. Checked
      // before `close()`, so an injection between a prompt and its answer does not end the turn.
      if (isNoise(plain)) {
        command ||= commandTitle(plain);
        // A slash command is the one injection a person typed, and what Claude says next answers
        // it. Dropping it left a session begun with a skill without its opening bubble, and with it
        // the words typed after the skill's name. It opens a turn like a prompt, but never over a
        // prompt still waiting for its answer, which would be dropped in its favour. A command the
        // CLI answers by itself (`/model`) gets no step and `close()` drops it again.
        const sent = cur === undefined || cur.steps.length > 0 ? commandPrompt(plain) : undefined;

        if (sent === undefined) {
          continue;
        }

        close();
        const sentAt = timeOf(rec, Date.now());
        createdAt ??= sentAt;
        // Same order as the listing: a command with words after it names the session.
        const named = commandTitle(plain);

        if (!title && named.includes(" ")) {
          title = named;
        }

        cur = {
          id: typeof rec.uuid === "string" ? rec.uuid : `c${turns.length}`,
          time: sentAt,
          content: [{ type: "text", text: sent }],
          steps: [],
          command: true,
        };
        continue;
      }

      close();
      const time = timeOf(rec, Date.now());
      createdAt ??= time;

      if (!title && !CLI_ECHO.test(plain)) {
        title = titleFrom(plain);
      }

      cur = {
        id: typeof rec.uuid === "string" ? rec.uuid : `u${turns.length}`,
        time,
        content: prompt,
        steps: [],
      };
    } else if (rec.type === "assistant" && cur) {
      const last = cur.steps.at(-1);
      const msgId = typeof msg?.id === "string" ? msg.id : undefined;

      const step: FoldedStep =
        last && last.msgId === msgId
          ? last
          : {
              msgId,
              id:
                msgId ??
                (typeof rec.uuid === "string" ? rec.uuid : `a${turns.length}:${cur.steps.length}`),
              model: typeof msg?.model === "string" ? msg.model : undefined,
              time: timeOf(rec, cur.time),
              content: [],
              calls: [],
              results: new Map(),
            };

      if (step !== last) {
        cur.steps.push(step);
      }

      const blocks: Array<unknown> = Array.isArray(msg?.content) ? msg.content : [];

      for (const b of blocks) {
        if (!isRec(b)) {
          continue;
        }

        if (b.type === "text" && typeof b.text === "string") {
          step.content.push({ type: "text", text: b.text });
        } else if (b.type === "thinking" && typeof b.thinking === "string") {
          step.content.push({ type: "reasoning", text: b.thinking });
        } else if (b.type === "tool_use" && typeof b.id === "string") {
          // A tool_use input is the JSON object Claude sent; the check types it as a JsonValue map.
          const input = b.input;
          const args = isJsonValue(input) && isRec(input) ? input : {};
          const name = toolNameOf(b.name);
          // dsh keeps tool-call arguments as a JSON string (its token meter reads `.length`).
          step.content.push({
            type: "tool-call",
            id: b.id,
            name,
            arguments: JSON.stringify(args),
          });
          step.calls.push({ id: b.id, name, arguments: args });
        }
      }
    }
  }

  close();

  return {
    turns,
    title: title || command || undefined,
    createdAt: createdAt ?? Date.now(),
    agents,
    permissionMode,
  };
}

/** A tool result as the seed writes it into a user message. */
type ToolResultSeed = {
  type: "tool-result";
  toolCallId: string;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

/** One dsh session event as the seed writes it: the shapes dsh persists itself. */
export interface SeedEvent {
  type: string;
  seq: number;
  time: number;
  data: Record<string, JsonValue>;
  surfaceOp?: "append";
  sourceEventSeqs?: Array<number>;
}

/** Where an appended fold continues from: the write handle's cursor and the log's last turn
 *  number. Zero for a fresh seed. With a nonzero turn the system head and the title row are
 *  not written, since the log has both. */
export interface SeedBase {
  seq: number;
  turn: number;
}

/** dsh session events for folded turns. Shapes follow what dsh writes itself; seqs are contiguous
 *  from `base.seq` and turns count on from `base.turn`, so a delta appends onto a stored log. */
export function toSessionEvents(
  folded: FoldedTranscript,
  logVersion = 3,
  base: SeedBase = { seq: 0, turn: 0 },
): Array<SeedEvent> {
  const events: Array<SeedEvent> = [];
  // Record times are copied from the transcript, where a tool result can be stamped later than the
  // `turn/end` that follows it (Claude writes the result when it arrives, not when the turn closed).
  // dsh reads these events in order, so a time that goes backwards puts a step after the end of its
  // own turn. Each event is stamped at least as late as the one before it.
  let last = 0;

  const push = (
    type: string,
    time: number,
    data: Record<string, JsonValue>,
    extra?: { surfaceOp?: "append"; sourceEventSeqs?: Array<number> },
  ): number => {
    last = Math.max(last, time);
    events.push({ type, seq: base.seq + events.length, time: last, data, ...extra });

    // The row's own seq, absolute in the log, which is what a later row's `sourceEventSeqs` cites.
    return base.seq + events.length - 1;
  };

  folded.turns.forEach((t, i) => {
    const turn = base.turn + i + 1;
    push("turn/start", t.time, { turn });
    t.steps.forEach((s, j) => {
      const step = j + 1;
      push("step/start", s.time, { turn, step });

      // The log's first surface event must be a `system/message`: dsh's loader protects that node
      // as the system head, and once any other surface event has landed it refuses a log where a
      // `system/message` follows ("system/message requires a protected first surface head"). dsh's
      // own loop writes one on every step, so a seed without it loads fine until the first live
      // turn appends one mid-log, after which the next reload (a dsh-web restart, another browser)
      // refuses the whole session. Seen on 2026-09-23 on a session restored twice. Claude Code
      // never shares the prompt it ran with, so the head says so; dsh replaces it on the first
      // live turn and this plugin never forwards history's system messages to the CLI. v3 logs
      // (dsh up to 0.1.6) require a plugin source on it, v4 (0.1.7) a system-prompt one.
      if (turn === 1 && step === 1) {
        push(
          "system/message",
          t.time,
          {
            turn,
            step,
            message: {
              id: `${t.id}:system`,
              role: "system",
              content: [{ type: "text", text: serverText("seededSystemPrompt") }],
              source:
                logVersion >= 4
                  ? { kind: "system-prompt" }
                  : { kind: "plugin", plugin: "claude-code" },
            },
          },
          { surfaceOp: "append" },
        );
      }

      if (step === 1) {
        push(
          "user/message",
          t.time,
          { id: t.id, role: "user", content: t.content, source: { kind: "user" } },
          { surfaceOp: "append" },
        );
      }

      push(
        "assistant/message",
        s.time,
        {
          turn,
          step,
          message: {
            id: s.id,
            role: "assistant",
            content: s.content,
            source: { kind: "model", provider: "claude-code", model: s.model ?? "claude-code" },
          },
          // dsh 0.1.5 keeps the raw chunk stream on the settled message and refuses a seed without
          // the field ("invalid settlement fields"). A transcript has no chunks; dsh's own v1->v2
          // migration writes the same empty stream for a message it cannot replay, and every
          // reader (usage, first-token time, images) walks it and finds nothing.
          stream: [],
        },
        { surfaceOp: "append" },
      );

      for (const c of s.calls) {
        const callSeq = push("tool/call", s.time, {
          turn,
          step,
          callId: c.id,
          name: c.name,
          arguments: JSON.stringify(c.arguments),
        });

        // A call with no result in the file never returned. The session was killed mid-tool, or
        // the transcript was cut. dsh needs a result for every call, but seeding a settled empty
        // one erased the single fact worth keeping: that this is where the session died.
        const r = s.results.get(c.id) ?? {
          content: [{ type: "text" as const, text: serverText("noResultRecorded") }],
          isError: true,
          time: s.time,
        };

        // v4 (dsh 0.1.7) stores the result as a tool-role message with the text as plain blocks
        // and refuses the wrapper block; up to v3 it is a user message holding that wrapper. See
        // `toolResultMessage` in rows-probe.ts, which the probe uses for the same choice.
        let message: SeedEvent["data"];

        if (logVersion >= 4) {
          message = {
            id: `${c.id}:result`,
            role: "tool",
            toolCallId: c.id,
            content: r.content,
            source: { kind: "tool", callId: c.id },
          };

          if (r.isError) {
            Object.assign(message, { isError: true });
          }
        } else {
          const block: ToolResultSeed = {
            type: "tool-result",
            toolCallId: c.id,
            content: r.content,
          };

          if (r.isError) {
            block.isError = true;
          }

          message = {
            id: `${c.id}:result`,
            role: "user",
            content: [block],
            source: { kind: "tool", callId: c.id },
          };
        }

        push(
          "tool/result",
          r.time,
          { turn, step, message },
          { surfaceOp: "append", sourceEventSeqs: [callSeq] },
        );
      }

      push("step/end", s.time, { turn, step });
    });
    push("turn/end", t.steps.at(-1)?.time ?? t.time, { turn, reason: { kind: "completed" } });
  });

  if (folded.title && base.turn === 0) {
    push("session/title", folded.createdAt, {
      title: titleFrom(folded.title),
      messageSeqs: [],
      source: { kind: "user" },
    });
  }

  return events;
}

/** The model the transcript's last answer ran on, undefined when no step names one. */
export const lastModelOf = (folded: FoldedTranscript): string | undefined =>
  folded.turns.flatMap((t) => t.steps).findLast((s) => s.model !== undefined)?.model;

// Claude Code permission mode to dsh's built-in preset and the approval policy that preset
// carries; its sandbox mode is the preset's own name. A box that redefined these presets reads the
// restored session as "custom" rather than failing.
const PRESET_FOR_MODE = new Map([
  ["plan", { preset: "read-only", approval: "ask" }],
  ["default", { preset: "workspace-write", approval: "ask" }],
  ["acceptEdits", { preset: "workspace-write", approval: "ask" }],
  ["auto", { preset: "danger-full-access", approval: "never" }],
  ["dontAsk", { preset: "danger-full-access", approval: "never" }],
  ["bypassPermissions", { preset: "danger-full-access", approval: "never" }],
]);

/**
 * The model and access a restored transcript ran under, as the events dsh writes when someone
 * picks them. Without them dsh fills a restored session with its fallbacks: the configured default
 * model and, because the log is seeded, the shell's sandbox with "ask" instead of the default
 * preset, which clamped a bypass transcript to acceptEdits. Appended after the turns; seqs run on
 * from `seq`. An unknown mode or an absent model writes nothing for that half.
 */
export function settingsEvents(
  pick: { provider: string | undefined; model: string | undefined; permissionMode?: string },
  time: number,
  seq: number,
): Array<SeedEvent> {
  const out: Array<SeedEvent> = [];

  const push = (type: string, data: Record<string, JsonValue>) =>
    out.push({ type, seq: seq + out.length, time, data });

  if (pick.provider !== undefined && pick.model !== undefined) {
    push("model/selection", { provider: pick.provider, model: pick.model });
  }

  const access = PRESET_FOR_MODE.get(pick.permissionMode ?? "");

  if (access !== undefined) {
    push("permission/preset", { preset: access.preset });
    push("sandbox/mode", { mode: access.preset });
    push("approval/policy", { policy: access.approval });
  }

  return out;
}

/** What another entrypoint wrote into a stretch of transcript: its completed turns, and how many
 *  bytes of the stretch are settled. A prompt still being answered is not settled: `consumed` stops
 *  at its row, so the next read starts there and reports the whole turn once. */
export interface ForeignTurns {
  turns: Array<FoldedTurn>;
  consumed: number;
  /** Bytes through the end of the first completed turn, or `consumed` when there is none. A live
   *  stream owns one exchange: settling it moves the baseline by this much rather than by
   *  `consumed`, so an exchange that landed behind it is still ahead of the baseline for the next
   *  read to mirror instead of being jumped over and lost. */
  firstEnd: number;
  /** The entrypoint stamps seen on those rows: `cli` for a terminal, `sdk-cli` for a print run. */
  stamps: Set<string>;
  /** Byte offset of the newest foreign prompt in the read, open or answered; where the latest
   *  exchange begins. `consumed` when there is no foreign prompt. Used to re-read the latest
   *  exchange when a session is opened, so the tab always catches up to it. */
  lastPromptAt: number;
  /** The turn still being answered at the end of the read, folded up to its completed steps, or
   *  undefined when the read ends on a settled turn. Live streaming renders this as it grows. */
  running?: FoldedTurn;
}

/** Whether a user row's content is a prompt: a string, or blocks with no tool result among them. */
const isPromptContent = (content: unknown): boolean =>
  typeof content === "string" ||
  (Array.isArray(content) && !content.some((b) => isRec(b) && b.type === "tool_result"));

/** Stop reasons that end a Claude turn; `tool_use` does not. The assistant resumes after it. */
const TERMINAL_STOPS = new Set(["end_turn", "stop_sequence", "max_tokens"]);

/** Whether an assistant row closes the turn it belongs to. The CLI splits one turn into several
 *  assistant rows (thinking, text, then a tool call), and stamps every row before a tool with
 *  `stop_reason: "tool_use"`; only the last row of a finished turn carries a terminal stop reason.
 *  Keying off `stop_reason` is why an answer that writes a sentence, calls a tool, then writes the
 *  rest is not cut at that first sentence. A row without the field (older transcript, a partial)
 *  falls back to "has text, no tool call", the shape used before the field was read. */
const endsTurn = (message: Rec | undefined): boolean => {
  const stop = typeof message?.stop_reason === "string" ? message.stop_reason : undefined;

  if (stop !== undefined) {
    return TERMINAL_STOPS.has(stop);
  }

  const content = message?.content;

  return (
    Array.isArray(content) &&
    content.some((b) => isRec(b) && b.type === "text") &&
    !content.some((b) => isRec(b) && b.type === "tool_use")
  );
};

const SDK_STAMPS = new Set(["sdk-cli", "sdk-ts", "sdk-py"]);

/**
 * The turns some other entrypoint wrote into a stretch of a session's transcript: a terminal that
 * picked the session up with `claude /resume` stamps every row `entrypoint: cli`, while this
 * plugin's child stamps `own`. Rows without the stamp (queue bookkeeping, summaries) never count,
 * and neither do SDK stamps: another program driving the CLI is not a person to echo, and a CLI
 * too old to keep the stamp it was given (a remote box's 2.1.123 writes sdk-cli for this plugin's own
 * child) would otherwise see its own dsh turns come back as terminal ones.
 * A prompt is running until an assistant row with a terminal `stop_reason` lands, or the row the CLI
 * writes when the person interrupts it; it and what
 * follows wait for the next read, so a reply that writes a sentence, calls a tool, then writes the
 * rest is mirrored whole, not cut at the sentence.
 */
export function foreignTurns(text: string, own: string): ForeignTurns {
  const rows: Array<Rec> = [];
  const stamps = new Set<string>();
  let offset = 0;
  let pending: { at: number; row: number } | undefined;
  let lastPromptAt: number | undefined;
  let firstEnd: number | undefined;
  const lines = text.split("\n");
  const parsed = lines.map(parseLine);
  const delivered = deliveredAsPrompt(parsed);

  for (const [i, l] of lines.entries()) {
    const e = parsed[i];
    // A queued message carries no stamp to judge it by, only its text. Nothing this plugin drives
    // queues anything. dsh sends one prompt per turn over stream-json, and the queue is the
    // terminal's own, so a queue row is a person at a terminal, which is exactly what to mirror.
    const queued = e ? queuedPrompt(e) : undefined;

    if (e && queued !== undefined && !delivered.has(queueKey(queued))) {
      pending = { at: offset, row: rows.length };
      lastPromptAt = offset;
      rows.push(e);
    } else if (
      typeof e?.entrypoint === "string" &&
      e.entrypoint !== own &&
      !SDK_STAMPS.has(e.entrypoint)
    ) {
      stamps.add(e.entrypoint);
      const content = isRec(e.message) ? e.message.content : undefined;

      // Esc in the terminal. The CLI writes this row and no closing reply, so the turn is over here.
      if (e.type === "user" && CLI_ECHO.test(promptText(content))) {
        pending = undefined;
        firstEnd ??= offset + Buffer.byteLength(l) + 1;
      }
      // A compaction summary sits inside the turn it interrupted: taken as a prompt, it cut the
      // batch there, and the fold, which opens no turn on it, then had no turn for the steps after.
      else if (
        e.type === "user" &&
        isPromptContent(content) &&
        !isSystemPrompt(e) &&
        e.isCompactSummary !== true
      ) {
        pending = { at: offset, row: rows.length };
        lastPromptAt = offset;
      } else if (e.type === "assistant" && endsTurn(isRec(e.message) ? e.message : undefined)) {
        pending = undefined;
        firstEnd ??= offset + Buffer.byteLength(l) + 1;
      }

      rows.push(e);
    }

    offset += Buffer.byteLength(l) + 1;
  }

  const done = pending ? rows.slice(0, pending.row) : rows;
  const consumed = pending?.at ?? Buffer.byteLength(text);
  // The unfinished turn at the tail, folded up to whatever completed steps it has so far, so a live
  // stream can render it while it grows. foldTranscript drops a trailing prompt with no step, so a
  // just-typed prompt with no reply yet yields nothing here until its first step lands.
  const runningRows = pending ? rows.slice(pending.row) : [];
  const running = runningRows.length > 0 ? foldRows(runningRows).turns[0] : undefined;

  return {
    turns: done.length === 0 ? [] : foldRows(done).turns,
    consumed,
    firstEnd: firstEnd ?? consumed,
    stamps,
    lastPromptAt: lastPromptAt ?? consumed,
    running,
  };
}

/** A short, stable fingerprint of a turn for dedup: its prompt and the start of its final answer,
 *  both of which the mirrored dsh message also carries, so "has the dsh log already shown this
 *  exchange?" is a substring test against the log's recent messages. Empty only for an empty turn. */
/** The text blocks of a dsh assistant/message's content, joined; other block kinds are skipped.
 *  A boundary decode so callers outside this file need no `typeof` on event data. */
export function assistantMessageText(content: unknown): string {
  if (!Array.isArray(content)) {
    return "";
  }

  const out: Array<string> = [];

  for (const b of content) {
    if (isRec(b) && typeof b.text === "string") {
      out.push(b.text);
    }
  }

  return out.join("\n");
}

/** Whether the dsh log already shows this exchange, so re-reading the latest one when a session opens
 *  does not mirror it twice. The prompt and the reply land in dsh as two separate messages, so one
 *  string spanning both can never be found in either: the fingerprint that did exactly that matched
 *  nothing at all, and every re-read mirrored the exchange again. Both halves are checked, and both
 *  must be present, because dropping an exchange that was not really shown is the worse mistake. A
 *  tool-heavy reply can open with the same rendered line as another, so the reply alone is not enough
 *  to tell two exchanges apart. `shown` must carry the text of recent user *and* assistant messages. */
export function alreadyShown(turn: FoldedTurn, shown: string, limit: number): boolean {
  if (shown === "") {
    return false;
  }

  const prompt = turn.content
    .map((b) => b.text)
    .join(" ")
    .trim()
    .slice(0, 60);

  const reply = mirrorReply(turn, limit).trim().slice(0, 60);

  return prompt !== "" && reply !== "" && shown.includes(prompt) && shown.includes(reply);
}

/** A long terminal turn (a build, a survey with dozens of tool calls) is cut here as one message. */
const MIRROR_REPLY_BYTES = 48 * 1024;

/** The reply a terminal got, as the markdown of one dsh assistant message: each step's blocks in
 *  order, tool calls and their results drawn the way the inline translator draws them in a live
 *  turn, text as it is. Thinking stays out, as it does live. Results are cut at `limit` bytes. */
export function mirrorReply(turn: FoldedTurn, limit: number): string {
  const md = mirrorReplyBlocks(turn, limit).join("\n\n") || serverText("noReply");

  if (Buffer.byteLength(md) <= MIRROR_REPLY_BYTES) {
    return md;
  }

  return `${truncateBytes(md, MIRROR_REPLY_BYTES)}\n\n${serverText("mirrorCut")}`;
}

/** The reply as one markdown chunk per rendered block, a text block or a tool call with its
 *  result, in order. Live streaming yields the chunks a running turn has gained since the last
 *  render, so a long turn fills into one dsh turn step by step instead of landing all at once. */
export function mirrorReplyBlocks(turn: FoldedTurn, limit: number): Array<string> {
  const parts: Array<string> = [];

  for (const step of turn.steps) {
    for (const block of step.content) {
      if (block.type === "text") {
        if (block.text.trim()) {
          parts.push(block.text.trim());
        }
      } else if (block.type === "tool-call") {
        const name = toolNameOf(block.name);
        const result = step.results.get(block.id);
        let filePath = "";

        try {
          const args: unknown = JSON.parse(block.arguments);

          if (isRec(args) && typeof args.file_path === "string") {
            filePath = args.file_path;
          }
        } catch {
          // arguments that are not JSON have no path to read
        }

        // The call is one block and its output is the next. The CLI writes the call row when it makes
        // the call and result row only when the tool returns. A median of 1.5s apart on this box
        // and minutes for a slow command, so pairing them into a block left the tab blank for
        // the whole run, showing nothing of what was already known to be running. Two blocks also keep
        // the live render append-only: a block that has been shown is never rewritten, only followed
        // by its output when that lands. Joined for a settled turn, the rendered text is unchanged.
        parts.push(formatToolCall(name, block.arguments));

        if (result) {
          parts.push(
            formatToolResult(
              name,
              filePath,
              truncateBytes(result.content.map((b) => b.text).join("\n"), limit),
              result.isError,
            ),
          );
        }
      }
    }
  }

  return parts;
}

/**
 * A transcript as one Markdown document: title, date, then `## You` and `## Claude` per turn, the
 * reply rendered by the same blocks the terminal mirror draws (text, tool calls, results).
 */
export function toMarkdown(folded: FoldedTranscript, limit = 4000): string {
  const lines: Array<string> = [
    `# ${folded.title ?? "Claude Code session"}`,
    "",
    `_${new Date(folded.createdAt).toISOString()}_`,
  ];

  for (const turn of folded.turns) {
    const userText = turn.content
      .map((b) => b.text)
      .join("\n")
      .trim();

    lines.push(
      "",
      "## You",
      "",
      userText || "(empty)",
      "",
      "## Claude",
      "",
      // Blocks are paragraphs: a text block followed by a fenced tool call needs the blank line.
      mirrorReplyBlocks(turn, limit).join("\n\n"),
    );
  }

  return `${lines.join("\n")}\n`;
}

/** Where 2.1 keeps a session's subagent transcripts: a directory beside the session's own file. */
export const subagentsDir = (path: string): string =>
  join(path.endsWith(".jsonl") ? path.slice(0, -".jsonl".length) : path, "subagents");

/**
 * Reads and parses a Claude Code transcript into folded turns, subagents included, from the box the
 * session runs on. Answers undefined when there is no such file; a box that cannot be reached
 * throws, rather than reading as a session with no history.
 */
export async function readTranscript(
  box: FsBox,
  path: string,
): Promise<FoldedTranscript | undefined> {
  const folded = await foldTranscriptAt(box, path);

  if (folded === undefined || folded.agents.size === 0) {
    return folded;
  }

  const dir = subagentsDir(path);
  const texts = new Map<string, string>();

  /** Reads one subagent's file and keeps what it said. */
  const read = async ([callId, agentId]: [string, string]): Promise<void> => {
    const rows: Array<Rec> = [];

    // A subagent file that is not there is normal: the directory is a 2.1 addition, and a run the
    // CLI never finished writing has none. The Task call resumes without its text either way.
    const found = await eachLineAt(box, join(dir, `agent-${agentId}.jsonl`), (line) => {
      const rec = parseLine(stripBom(line));

      if (rec?.type === "assistant") {
        rows.push(rec);
      }
    }).catch(() => false);

    if (found) {
      texts.set(callId, subagentText(rows));
    }
  };

  // Here one at a time: 26 at once held 240 MB more than the transcript itself (2026-12-23). Over ssh
  // the files are small and each is a round trip, or a timeout when the box went away.
  if (box.sshHost) {
    await Promise.all([...folded.agents].map(read));
  } else {
    for (const agent of folded.agents) {
      await read(agent);
    }
  }

  attachSubagents(folded, texts);

  return folded;
}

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

/** Where a dsh fork cuts its Claude copy (`forkPoint` in `adapter/turn.ts`): after the transcript
 *  row that made the first of `anchors` the transcript has (the kept history's Claude Code tool
 *  calls, newest first), and after each prompt row past it whose text matches the next unused one of
 *  that anchor's `after` (the kept history's user messages past the call, in order, from every
 *  source; each matches one row at most). When the transcript has none of the calls, the cut is after
 *  the turn of `newest`, the kept history's last prompt, if exactly one row has its text; `keep`,
 *  the kept history's prompt count, is the last resort. */
export interface ForkPoint {
  keep: number;
  anchors?: Array<{ toolUseId: string; after: Array<string> }>;
  newest?: string | undefined;
  /** The parent is in the middle of a turn, so the transcript has rows the fork must not get. Its
   *  copy is made only when the cut is certain: one row has `newest`, and what ends it is the next
   *  prompt or, for a fork that inherits part of the turn, the call that made it (`task`). */
  midTurn?: boolean;
  /** What the fork was asked to do, which holds the `prompt` of the call that made it, and how many
   *  calls with such a prompt it inherits after `newest`: the one after those made it. */
  task?: { text: string; inherited: number };
}

/** Whether a transcript row is a prompt a person (or the plugin, for them) sent: a user row that is
 *  not a subagent's, a skill body, a task notice, a compaction summary or a tool result. */
const isHumanRow = (entry: Rec | undefined): boolean => {
  const message = isRec(entry?.message) ? entry.message : undefined;
  const content = message?.content;

  return (
    entry?.type === "user" &&
    entry.isSidechain !== true &&
    // Skill bodies and task notices are user rows nobody typed; the lister and the fold skip
    // them, and counting them here cut the copy a prompt or more too early.
    entry.isMeta !== true &&
    !isSystemPrompt(entry) &&
    entry.isCompactSummary !== true &&
    (typeof content === "string" ||
      (Array.isArray(content) && !content.some((b) => isRec(b) && b.type === "tool_result")))
  );
};

/** A prompt row's text as dsh stored it: a slash command rebuilt from the CLI's markup. */
const humanRowText = (entry: Rec | undefined): string => {
  const plain = promptText(isRec(entry?.message) ? entry.message.content : undefined);

  return commandPrompt(plain) ?? plain;
};

/** The tool calls of an assistant row, none for any other row. */
const toolCallsOf = (entry: Rec | undefined): Array<Rec> => {
  const content =
    entry?.type === "assistant" && isRec(entry.message) ? entry.message.content : undefined;

  return Array.isArray(content)
    ? content.filter((b): b is Rec => isRec(b) && b.type === "tool_use")
    : [];
};

/** A row a fork's cut can depend on, by its line: a prompt's text, or the ids of an assistant row's
 *  tool calls, whether one is Claude Code's own tool rather than a dsh one (`mcp__dsh__*`), and, when
 *  one made this fork, the line its message starts at (`forked`). */
type ForkMark =
  | { at: number; prompt: string }
  | { at: number; ids: Array<unknown>; own: boolean; forked: number | undefined };

/** Hands `use` every line that is not empty, without the byte-order mark a file can start with. */
const filledLines = (use: (line: string) => void): ((line: string) => void) => {
  let first = true;

  return (line) => {
    const text = first ? stripBom(line) : line;
    first = false;

    if (text !== "") {
      use(text);
    }
  };
};

/** Where the copy for a fork made inside its parent's turn ends: at the `next` prompt after the
 *  newest one it inherits (`last`), or, when it inherits that turn's finished steps, before the
 *  message that called for it, the one with its task after the `inherited` ones. Claude's own tool
 *  calls between the last inherited step and that message stay in. Undefined when neither is there,
 *  or when more messages than that gave the task (a call dsh never logged, or one made since). */
function midTurnEnd(
  marks: Array<ForkMark>,
  last: number,
  next = Infinity,
  inherited = 0,
): number | undefined {
  const calls = marks.flatMap((m) =>
    "ids" in m && m.at > last && m.forked !== undefined ? [m.forked] : [],
  );

  const call = calls.filter((at) => at < next)[inherited];

  if (call === undefined) {
    return next === Infinity ? undefined : next;
  }

  return calls.at(-1) === call ? call : undefined;
}

/** How many of the transcript's filled lines a fork keeps, or undefined when there is no file or a
 *  `midTurn` fork has no certain cut. See `forkTranscriptTo` for where the cut falls. */
async function forkEnd(src: string, point: ForkPoint): Promise<number | undefined> {
  const marks: Array<ForkMark> = [];
  const task = point.task?.text ?? "";
  // Claude Code writes one row for each block of a message, all with the message's id.
  let message: { id: unknown; at: number } | undefined;
  let count = 0;

  const found = await eachLineAt(
    {},
    src,
    filledLines((line) => {
      const entry = parseLine(line);
      const calls = toolCallsOf(entry);
      const at = count++;
      const id = entry?.type === "assistant" && isRec(entry.message) ? entry.message.id : undefined;

      if (id !== undefined && id !== message?.id) {
        message = { id, at };
      }

      if (isHumanRow(entry)) {
        marks.push({ at, prompt: humanRowText(entry) });
      } else if (calls.length > 0) {
        const own = calls.some((b) => !String(b.name).startsWith("mcp__dsh__"));

        const forked = calls.some((b) =>
          gaveTask(String(b.name), isRec(b.input) ? stringOf(b.input.prompt) : undefined, task),
        )
          ? (message?.at ?? at)
          : undefined;

        marks.push({ at, ids: calls.map((b) => b.id), own, forked });
      }
    }),
  );

  if (!found) {
    return undefined;
  }

  const prompts = marks.filter((m) => "prompt" in m);
  const newest = new Set([spaced(point.newest ?? "")]);
  // A repeated text ("ok") says nothing about which of its rows is the kept one.
  const same = point.newest ? prompts.filter((m) => storedHolds(newest, m.prompt)) : [];
  const last = same.length === 1 ? same[0] : undefined;
  const next = last && prompts[prompts.indexOf(last) + 1];

  if (point.midTurn) {
    return last && midTurnEnd(marks, last.at, next?.at, point.task?.inherited);
  }

  let anchor = -1;
  let after: ReadonlyArray<string> = [];

  for (const candidate of point.anchors ?? []) {
    anchor = marks.findIndex((m) => "ids" in m && m.ids.includes(candidate.toolUseId));

    if (anchor >= 0) {
      after = candidate.after.map(spaced);
      break;
    }
  }

  if (anchor < 0) {
    const cut = last ? next : point.keep > 0 ? prompts[point.keep] : undefined;

    return cut?.at ?? count;
  }

  // Past the anchor, a prompt row is kept when the kept history has its text: matching rather
  // than counting, since a message sent mid-turn is a kept prompt with no row of its own. A
  // Claude Code call past the anchor is later work, the anchor being the newest kept one, so the
  // cut stops at the prompt that started it (a message dsh logged before the branch point but
  // Claude answered after it, seen 2026-12-01). dsh's own tools stay: the kept history names
  // them by dsh's ids, which the transcript never holds. The kept texts are matched in order and
  // each once, so a later prompt repeating one ("ok", "continue") is past the branch point; a kept
  // text with no row (sent mid-turn) is skipped over, never reused.
  let lastPrompt: number | undefined;
  let from = 0;

  for (const m of marks.slice(anchor + 1)) {
    if ("prompt" in m) {
      const match = after.findIndex((t, j) => j >= from && storedHolds(new Set([t]), m.prompt));

      if (match < 0) {
        return m.at;
      }

      from = match + 1;
      lastPrompt = m.at;
    } else if (m.own) {
      return lastPrompt ?? m.at;
    }
  }

  return count;
}

/**
 * A Claude Code transcript copied under a new id and cut where a dsh fork's kept history ends, so a
 * fork at an earlier turn rewinds Claude too. The cut is anchored on the kept history's last Claude
 * Code tool call the transcript has, which dsh and the transcript both name by the CLI's `toolu_`
 * id: counting prompts from the
 * start drifted, since the transcript holds prompt rows dsh does not count (plugin notices sent as
 * prompts, command echoes) and dsh holds prompts the transcript has no row for (messages sent
 * mid-turn). On this box's 40 newest sessions 21 of 23 forks were cut in the wrong place that way,
 * by up to 1,119 rows (2026-12-01). Past the anchor the prompt rows are matched by text (see
 * `ForkPoint`). With no such call in the transcript, the cut is before the prompt row that follows
 * the newest kept prompt, when one row alone has its text; else before the (keep+1)-th prompt row;
 * keep <= 0 keeps everything.
 *
 * Read twice, a piece at a time: once to find the cut, once to copy the lines before it. Held whole,
 * a 442 MB transcript took 3.7 GB and stopped every session for 8 s (2026-12-23), and one past 512 MB
 * could not be read at all. `dest` appears whole or not at all, readable by this user only. Answers
 * false when there is no `src`, or no certain cut for a `midTurn` fork; throws when it cannot be read or `dest` cannot be written.
 */
export async function forkTranscriptTo(
  src: string,
  dest: string,
  fromId: string,
  toId: string,
  at: number | ForkPoint,
): Promise<boolean> {
  const end = await forkEnd(src, typeof at === "number" ? { keep: at } : at);

  if (end === undefined) {
    return false;
  }

  await mkdir(dirname(dest), { recursive: true });
  // Always the same name: a copy that dsh's end cut short is written over by the next try.
  const tmp = `${dest}.tmp`;
  const file = await open(tmp, "w", 0o600);

  try {
    let copied = 0;
    // A transcript with no line at all copies as one empty line, which every reader passes over.
    let held = end === 0 ? "\n" : "";

    try {
      await eachLineAt(
        {},
        src,
        filledLines((line) => {
          if (copied < end) {
            copied++;
            held += `${line.replaceAll(fromId, toId)}\n`;
          }
        }),
        async () => {
          await file.appendFile(held);
          held = "";

          return copied < end;
        },
      );
    } finally {
      await file.close();
    }

    if (copied < end) {
      throw new Error("the transcript got shorter while it was copied");
    }

    await rename(tmp, dest);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }

  return true;
}
