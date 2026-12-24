// Files this plugin keeps on disk, and the one Claude Code file it reads: session ids it started,
// sessions with a turn in flight, the resume trace, the aux scratch dir, and the stored OAuth
// token for the Models API (on macOS, from the Keychain when the file has none). This is an I/O
// boundary: JSON from disk is decoded here and typed values leave.
import { isRec } from "./decode.js";
import { execFile } from "node:child_process";
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve as resolvePath } from "node:path";
import type { AsideEntry } from "./adapter/types.js";
import type { TurnRecord } from "./adapter/turn.js";
import type { ToolMode } from "./rows-probe.js";

/** Claude Code's config dir: transcripts, settings.json. Honors CLAUDE_CONFIG_DIR like the CLI. */
export const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

/** Resolve a raw configDir value to an absolute path for this plugin instance.
 * Non-empty → expanded absolute path; empty → falls through to CLAUDE_HOME. */
export function resolveClaudeHome(dir: string): string {
  if (!dir) {
    return CLAUDE_HOME;
  }

  const expanded = dir.startsWith("~") ? join(homedir(), dir.slice(1)) : dir;

  return isAbsolute(expanded) ? expanded : join(process.cwd(), expanded);
}

// Session state: which Claude sessions this plugin started, so resume does not depend on guessing
// where Claude Code keeps its transcripts. A wrong guess still degrades to a fresh full-transcript run.
// `DSH_OMC_STATE_DIR` moves every store below. Under a test it defaults to a fresh temp dir: the
// stores are read-modify-write, and a test file run without the variable rewrote the running
// plugin's files (a test session id in permission-modes.json, test lines in resume.log, test
// model lists). The variable is set here too, so modules that read it directly follow.
export const STATE_DIR = process.env.DSH_OMC_STATE_DIR || defaultStateDir();

/** A test run: a `*.test.*` entry file (`bun src/x.test.ts`) or a runner that sets NODE_ENV=test (`bun test`). */
export function isTestRun(
  entry = process.argv[1] ?? "",
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return /\.test\.[cm]?[jt]sx?$/.test(entry) || env.NODE_ENV === "test";
}

/** The live state dir, or under a test a fresh temp dir that is exported and removed at exit. */
function defaultStateDir(): string {
  if (!isTestRun()) {
    return join(homedir(), ".local", "state", "dsh-oh-my-claude");
  }

  const dir = mkdtempSync(join(tmpdir(), "omc-test-state-"));
  process.env.DSH_OMC_STATE_DIR = dir;
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

const STATE_FILE = join(STATE_DIR, "sessions.json");

/** Derive per-instance state dir from a provider id; default id uses the shared top-level path. */
export function stateDir(providerId: string): string {
  return providerId === "claude-code" ? STATE_DIR : join(STATE_DIR, providerId);
}

/** Sessions with a turn in flight. Survives a dsh restart so those sessions can be nudged back. */
const BUSY_FILE = join(STATE_DIR, "busy.json");

/**
 * A one-at-a-time queue for one file's read-modify-write: each task starts once every earlier one
 * has settled and answers with its own outcome. The queue itself never stays rejected: a write
 * that failed would otherwise hold up, or silently drop, the task queued after it.
 */
export function serialQueue(): <T>(work: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();

  return (work) => {
    const run = tail.then(work);

    // Settles with nothing: the queue would else keep the last answer until the next task, and one
    // can be a whole transcript.
    tail = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  };
}

/** Plugin info logs never reach dsh's web.log; the resume path keeps its own trace file. */
const RESUME_LOG = join(STATE_DIR, "resume.log");
const busyQueue = serialQueue();

/** The trace file is cut back to its newest `TRACE_KEEP` bytes once it passes `TRACE_MAX`: it
 *  had reached 2.7 MB with nothing trimming it (2026-10-22). Checked every 256th append, not
 *  every one, since the stat would otherwise cost more than the line. */
const TRACE_MAX = 4 * 1024 * 1024;
const TRACE_KEEP = 2 * 1024 * 1024;
let traceAppends = 0;

/** Append one line to the resume trace; best effort, never throws. */
export async function trace(fileOrLine: string, maybeLine?: string): Promise<void> {
  const file = maybeLine === undefined ? RESUME_LOG : fileOrLine;
  const line = maybeLine ?? fileOrLine;

  try {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${new Date().toISOString()} ${line}\n`);

    if (++traceAppends % 256 === 0 && (await stat(file)).size > TRACE_MAX) {
      const text = await readFile(file, "utf8");
      const cut = text.indexOf("\n", text.length - TRACE_KEEP);
      await writeFile(file, text.slice(cut + 1));
    }
  } catch {
    // The trace is diagnostics only: a failed append or trim loses a line, never a turn.
  }
}

/** Set a file aside as `<file>.corrupt-<ms>` when it holds text that is not JSON, or JSON that `fits`
 *  refuses. Every store here reads a file it cannot take as empty and then writes its next state
 *  over it, so one typo from a hand edit wiped every row (all switches, every workspace's model, all
 *  cost records). The write still goes ahead; the old text survives beside it to be mended by hand.
 *  A file that may not be read is moved instead of copied. A missing or empty file is nothing to
 *  keep. */
async function keepUnreadable(file: string, fits?: (stored: unknown) => boolean): Promise<void> {
  const aside = `${file}.corrupt-${Date.now()}`;
  let text: string;

  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    // No file yet, or a directory in its place, which the write then reports.
    if (!isRec(error) || (error.code !== "ENOENT" && error.code !== "EISDIR")) {
      await rename(file, aside).catch(() => {});
    }

    return;
  }

  if (text.trim() === "") {
    return;
  }

  let taken = false;

  try {
    const stored: unknown = JSON.parse(text);
    taken = fits?.(stored) ?? true;
  } catch {
    // Not JSON.
  }

  if (!taken) {
    await copyFile(file, aside).catch(() => {});
  }
}

/** Put `text` in place of `file` in one step: into a temp name beside it, then renamed over it. When
 *  that fails (a full disk) the old file stands and the temp one goes, or every save tried on a full
 *  disk would leave one more. The temp name carries a uuid, since two writers to one path would
 *  otherwise share it, and the loser's rename would find the file the winner already moved. */
export async function replaceFile(file: string, text: string, mode?: number): Promise<void> {
  const tmp = `${file}.tmp-${randomUUID()}`;

  try {
    await writeFile(tmp, text, { encoding: "utf8", mode });

    if (mode !== undefined) {
      await chmod(tmp, mode);
    }

    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});

    throw error;
  }
}

/**
 * Write JSON so a crash mid-write cannot leave half a file behind (`replaceFile`).
 *
 * Every store in this module is read-modify-write, and every reader treats an unparseable file as
 * empty. A truncated write is therefore not the loss of one entry but of the whole ledger: the next
 * save reads nothing and writes the map back from nothing.
 */
export async function writeJson(
  file: string,
  value: unknown,
  opts: {
    pretty?: boolean;
    mode?: number;
    ours?: boolean;
    /** False for stored JSON this store's reader takes as empty; see `keepUnreadable`. */
    fits?: (stored: unknown) => boolean;
  } = {},
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });

  // `ours`: this process wrote the file last, so its text is the JSON it wrote; parsing it again
  // costs a full read on every write of a large file.
  if (!opts.ours) {
    await keepUnreadable(file, opts.fits);
  }

  const text = opts.pretty ? `${JSON.stringify(value, null, 2)}\n` : JSON.stringify(value);
  await replaceFile(file, text, opts.mode);
}

/** Record (or clear) that a session's turn is running; serialized read-modify-write. */
export function markBusy(id: string, on: boolean, path = BUSY_FILE): Promise<void> {
  return busyQueue(async () => {
    let listed: ReadonlyArray<unknown> = [];

    try {
      const ids: unknown = JSON.parse(await readFile(path, "utf8"));

      if (Array.isArray(ids)) {
        listed = ids;
      }
    } catch {
      // No file yet, or not JSON: no session is marked.
    }

    const set = new Set(listed);

    if (on ? set.has(id) : !set.has(id)) {
      return;
    }

    if (on) {
      set.add(id);
    } else {
      set.delete(id);
    }

    await writeJson(path, [...set]);
  });
}

/** Sessions whose turn the previous dsh process left unfinished; cleared on read. Queued behind
 *  `markBusy`'s writes: read and cleared on its own, it could empty the file between a mark's read
 *  and its write, or wipe a mark a turn had just made. */
export function takeInterrupted(path = BUSY_FILE): Promise<Array<string>> {
  const run = busyQueue(async () => {
    let ids: unknown;

    try {
      ids = JSON.parse(await readFile(path, "utf8"));
    } catch {
      return [];
    }

    await writeJson(path, []).catch(() => {});

    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  });

  return run;
}

/** The sessions the busy file lists now, left in place for the boot resume to take. Queued behind
 *  `markBusy` like `takeInterrupted`, so it never reads between a mark's read and write. */
export function peekInterrupted(path = BUSY_FILE): Promise<Array<string>> {
  const run = busyQueue(async () => {
    try {
      const ids: unknown = JSON.parse(await readFile(path, "utf8"));

      return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });

  return run;
}

/** A `model/selection` no request has run on yet: the newest selection after the last
 *  `request/header`, if any. dsh treats a pick as spent once a request runs (its
 *  modelSelection projection), and a fork child carries its parent's spent picks, so a selection
 *  before the last header says nothing about what the session runs on. Read from the tail. */
export function pendingSelection(
  events: ReadonlyArray<{ type: string; data?: unknown }>,
): { provider: string; model: string | undefined } | undefined {
  // From the tail by index: the log can be long and the answer is usually near its end.
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];

    if (e === undefined) {
      continue;
    }

    if (e.type === "request/header") {
      return undefined;
    }

    if (e.type !== "model/selection" || !isRec(e.data)) {
      continue;
    }

    // Both fields read are checked for string before use.
    const { provider, model } = e.data;

    if (typeof provider === "string") {
      return { provider, model: typeof model === "string" ? model : undefined };
    }
  }

  return undefined;
}

/**
 * The Claude Code slash commands the CLI's last init frame named, kept so a dsh restart can put
 * them back. The catalog arrives once per spawned process, and a restart adopts the running Claude
 * rather than spawning a new one, so without this file every bridged command (`/claude-llama` and
 * the rest) vanished from the menu until the next cold start.
 */
const COMMANDS_FILE = (dir: string) => join(dir, "commands.json");

/** How long a name stays in the saved catalog after the last init frame that named it. The catalog
 *  is box-wide and unions every frame, so a command from a repo since deleted, or a skill since
 *  removed, would otherwise stay in every session's menu for good. */
export const COMMAND_UNSEEN_MS = 30 * 24 * 60 * 60 * 1000;

/** When an init frame last named each saved command (ms), beside `commands.json`. Kept in its own
 *  file so `commands.json` stays the plain list of names every released version reads: a plugin
 *  downgraded to one of those still restores the menu at boot. */
const COMMANDS_SEEN_FILE = (dir: string) => join(dir, "commands-seen.json");

/** The names saved in `commands.json`, or none when it is missing, unreadable or not a list. */
function savedCommandNames(dir: string): Array<string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(COMMANDS_FILE(dir), "utf8"));

    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

/** The stamps saved in `commands-seen.json`, or none when it is missing or unreadable. */
function savedCommandStamps(dir: string): Map<string, number> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(COMMANDS_SEEN_FILE(dir), "utf8"));

    return isRec(parsed)
      ? new Map(
          Object.entries(parsed).flatMap(([n, at]) => (typeof at === "number" ? [[n, at]] : [])),
        )
      : new Map<string, number>();
  } catch {
    return new Map();
  }
}

/** The saved catalog as name to the time (ms) an init frame last named it. A name with no stamp
 *  (a list saved before the stamps, or by an older version) counts as seen at `now`, so its first
 *  prune is a month out. Empty when `commands.json` is missing or unreadable. Never throws. */
function commandStamps(
  dir: string,
  now: number,
  seen = savedCommandStamps(dir),
): Map<string, number> {
  return new Map(savedCommandNames(dir).map((n) => [n, seen.get(n) ?? now]));
}

/** The bridged slash-command names a frame named within `COMMAND_UNSEEN_MS` of `now`, or an empty
 *  list when the file is missing or unreadable. A restart restores from here without a frame, so
 *  the age filter is what drops a gone name from the menu. Never throws. Read synchronously: the
 *  restore has to register every name inside dsh's boot signal, before a page can connect. */
export function loadCommandCatalog(dir: string, now = Date.now()): Array<string> {
  return [...commandStamps(dir, now)].flatMap(([name, at]) =>
    now - at < COMMAND_UNSEEN_MS ? [name] : [],
  );
}

/** One catalog save at a time: two init frames at boot would otherwise each read both files and
 *  write them interleaved, leaving `commands.json` from one and `commands-seen.json` from the other. */
const catalogQueue = serialQueue();

/** How old a name's stamp may be before a frame that names it again is worth a write. Claude sends
 *  a frame with every turn, and against `COMMAND_UNSEEN_MS` a day more or less does not matter. */
const COMMAND_RESTAMP_MS = 24 * 60 * 60 * 1000;

/** Stamp `names` as named by an init frame at `now`, keep the other saved names, and drop every
 *  name no frame has named for `COMMAND_UNSEEN_MS`. Writes the names to `commands.json` and their
 *  stamps to `commands-seen.json`, and neither while every name is saved with a stamp from the last
 *  day and none is due to drop. A write that fails leaves the menu to the next init frame, not an
 *  error. */
export function saveCommandCatalog(
  dir: string,
  names: Array<string>,
  now = Date.now(),
): Promise<void> {
  return catalogQueue(async () => {
    const seen = savedCommandStamps(dir);
    const stamps = commandStamps(dir, now, seen);

    const current =
      names.every((n) => stamps.has(n) && now - (seen.get(n) ?? 0) < COMMAND_RESTAMP_MS) &&
      [...stamps.values()].every((at) => now - at < COMMAND_UNSEEN_MS);

    if (current) {
      return;
    }

    for (const name of names) {
      stamps.set(name, now);
    }

    const kept = [...stamps].filter(([, at]) => now - at < COMMAND_UNSEEN_MS);

    await writeJson(COMMANDS_SEEN_FILE(dir), Object.fromEntries(kept)).catch(() => {});
    await writeJson(
      COMMANDS_FILE(dir),
      kept.map(([name]) => name),
    ).catch(() => {});
  });
}

/**
 * Holds: the Claude processes this instance left running on SSH boxes, keyed by dsh session id (one
 * still being ended, by its own name), with how far turns have used each one's log. A restart reattaches from here (see `hold.ts`). The shape
 * is `hold.ts`'s `HoldRecord`; it is kept loose here so this module does not import the process one.
 * A message the box has not confirmed is in there as typed, so only this user can read the file.
 */
const HOLDS_FILE = (dir: string) => join(dir, "holds.json");
const holdsQueue = serialQueue();

/** The saved holds keyed by session id, or an empty record when the file is missing, unreadable
 *  or not an object. Never throws. */
export async function loadHolds(dir: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(HOLDS_FILE(dir), "utf8"));

    if (!isRec(parsed)) {
      return {};
    }

    // A plain object read from this module's own file; callers validate each value
    return parsed;
  } catch {
    return {};
  }
}

/** Set one session's hold; serialized read-modify-write. */
export function saveHold(dir: string, sessionId: string, record: unknown): Promise<void> {
  const run = holdsQueue(async () => {
    const all = await loadHolds(dir);
    all[sessionId] = record;
    await writeJson(HOLDS_FILE(dir), all, { mode: 0o600 });
  });

  return run;
}

/**
 * Drop a session's hold, but only the one named: a respawn writes the new hold's record before the
 * old hold's exit arrives, and that exit must not take the new record with it.
 */
export function dropHold(dir: string, sessionId: string, name?: string): Promise<void> {
  const run = holdsQueue(async () => {
    const all = await loadHolds(dir);
    const held = all[sessionId];

    if (held === undefined) {
      return;
    }

    if (name !== undefined) {
      // A plain object from this module's own file; the one field read is checked.
      if (!isRec(held) || held.name !== name) {
        return;
      }
    }

    delete all[sessionId];
    await writeJson(HOLDS_FILE(dir), all, { mode: 0o600 });
  });

  return run;
}

/** A session's wait as the next dsh needs it. A bare number in the file is an `at` alone: every file
 *  from before the other fields, and still every wait that has none of them. */
export interface StoredWait {
  /** When the wait ends, in ms since the epoch. */
  at: number;
  /** When the refusal came, in ms since the epoch. */
  since?: number;
  /** How often in a row the session went on before `at` and was refused again. */
  early?: number;
  /** The model it was refused on. */
  model?: string;
  /** `at` is a guess: the refusal named no time. */
  blind?: boolean;
  /** The API was throttling requests, not a usage limit: how many times in a row by now. */
  throttled?: number;
}

/** Sessions waiting for a usage limit to reset, or for a throttled API: session id to its wait. */
const LIMIT_WAITS_FILE = (dir: string) => join(dir, "limit-waits.json");
const limitQueue = serialQueue();

/** Each waiting session's wait, keyed by session id. A missing or corrupt file reads as no waits,
 *  and an entry that names no time is dropped. Never throws. */
export async function loadLimitWaits(dir: string): Promise<Map<string, StoredWait>> {
  const map = new Map<string, StoredWait>();

  try {
    const parsed: unknown = JSON.parse(await readFile(LIMIT_WAITS_FILE(dir), "utf8"));

    if (typeof parsed === "object" && parsed !== null) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "number") {
          map.set(k, { at: v });
        } else if (isRec(v) && typeof v.at === "number") {
          map.set(k, {
            at: v.at,
            since: typeof v.since === "number" ? v.since : 0,
            early: typeof v.early === "number" ? v.early : 0,
            model: typeof v.model === "string" ? v.model : undefined,
            blind: v.blind === true,
            throttled: typeof v.throttled === "number" ? v.throttled : 0,
          });
        }
      }
    }
  } catch {
    // No file, or not JSON: no session is waiting.
  }

  return map;
}

/** Record (or with `wait` undefined, forget) a session's wait; saves serialize. */
export function saveLimitWait(dir: string, sessionId: string, wait: StoredWait | undefined) {
  const run = limitQueue(async () => {
    const map = await loadLimitWaits(dir);

    if (wait === undefined) {
      map.delete(sessionId);
    } else {
      map.set(sessionId, wait);
    }

    // A wait with nothing but its time stays a number, which an older plugin reads as well.
    const rows = [...map].map(([id, w]) => [
      id,
      w.since || w.early || w.model || w.blind || w.throttled ? w : w.at,
    ]);

    await writeJson(LIMIT_WAITS_FILE(dir), Object.fromEntries(rows));
  });

  return run;
}

const AUX_DIR = join(STATE_DIR, "aux");
let auxReady: Promise<string> | undefined;

/** Scratch cwd for title and compaction one-shots, so their transcripts stay out of workspaces. */
export const auxCwd = (): Promise<string> =>
  (auxReady ??= mkdir(AUX_DIR, { recursive: true }).then(() => AUX_DIR));

const startedQueue = serialQueue();

/**
 * The Claude session IDs this plugin has started.
 *
 * Read from disk every time rather than cached for the life of the process: the state directory is
 * shared, so a second dsh over the same one, or a hand edit, is invisible to a cache that was
 * filled at startup, and the sessions it started would stay hidden from this one's list until a
 * restart. The file holds a few hundred ids at most and is read once per request.
 */
export async function loadStarted(stateFile = STATE_FILE): Promise<Set<string>> {
  try {
    const ids: unknown = JSON.parse(await readFile(stateFile, "utf8"));

    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set<string>();
  }
}

/**
 * Records or removes a Claude session ID from the known sessions list.
 *
 * The whole set is written back, so it is re-read inside the same serialized step: writing a set
 * that was loaded earlier would erase every id another writer added in between.
 */
export function rememberStarted(id: string, keep = true, stateFile = STATE_FILE): Promise<void> {
  return startedQueue(async () => {
    const set = await loadStarted(stateFile);

    if (keep ? set.has(id) : !set.has(id)) {
      return;
    }

    if (keep) {
      set.add(id);
    } else {
      set.delete(id);
    }

    try {
      await writeJson(stateFile, [...set]);
    } catch {
      /* state is an optimization only */
    }
  });
}

/**
 * The macOS Keychain service Claude Code keeps a config dir's login under. The CLI (2.1.328, its
 * service-name builder) uses the plain `Claude Code-credentials` for the default dir when
 * CLAUDE_CONFIG_DIR is unset, and otherwise appends `-` and the first 8 hex digits of the
 * sha256 of the dir, so each account's login is an entry of its own. Gets wrong: a dir the CLI
 * was handed in another spelling (a trailing slash, a symlink) hashes to another name; the plugin
 * always hands it the string resolveClaudeHome gives, which is what this is called with.
 */
export function keychainService(home: string, envDir = process.env.CLAUDE_CONFIG_DIR): string {
  const plain = "Claude Code-credentials";

  if (!envDir && home === join(homedir(), ".claude")) {
    return plain;
  }

  return `${plain}-${createHash("sha256").update(home.normalize("NFC")).digest("hex").slice(0, 8)}`;
}

/**
 * Whether `dir` is the config dir the CLI picks when it is handed no CLAUDE_CONFIG_DIR: dsh's own
 * CLAUDE_CONFIG_DIR, or `~/.claude`. Compared resolved, so `~/.claude/` and `~/.claude` agree.
 * Exporting the variable for such a dir is not a no-op to the CLI: it renames the macOS Keychain
 * login (keychainService) and moves `.claude.json` into the dir.
 */
export function isCliHome(dir: string): boolean {
  return resolvePath(dir) === resolvePath(CLAUDE_HOME);
}

/**
 * The CLAUDE_SECURESTORAGE_CONFIG_DIR that makes a CLI run under another CLAUDE_CONFIG_DIR (the
 * transcript mirror) read and write `home`'s login. The CLI (2.1.329) names the Keychain entry and
 * places `.credentials.json` by this variable when it is set, and reads the empty string as the
 * plain default entry under `~/.claude`, which no non-empty value reaches; so "" for a home whose
 * login is that entry, the home itself otherwise.
 */
export function secureStorageDir(home: string, envDir = process.env.CLAUDE_CONFIG_DIR): string {
  return keychainService(home, envDir) === "Claude Code-credentials" ? "" : home;
}

/** The credentials JSON Claude Code keeps in the macOS Keychain under `service` instead of
 *  `.credentials.json`; null off macOS, when there is no entry, or when `security` does not answer. */
const keychainCredentials = (service: string): Promise<string | null> =>
  process.platform !== "darwin"
    ? Promise.resolve(null)
    : new Promise((resolve) => {
        execFile(
          "security",
          ["find-generic-password", "-s", service, "-w"],
          { timeout: 5000, maxBuffer: 64 * 1024 },
          (err, stdout) => resolve(err ? null : stdout),
        );
      });

/**
 * Headers for the Anthropic Models API: an API key from the env, else Claude Code's stored OAuth
 * token. The file leads; a missing or expired one falls back to the Keychain, where the CLI keeps
 * the login on macOS, under the entry named for that config dir (keychainService).
 */
export async function authHeaders(
  home = CLAUDE_HOME,
  keychain: (() => Promise<string | null>) | undefined = () =>
    keychainCredentials(keychainService(resolvePath(home))),
): Promise<Record<string, string> | null> {
  if (process.env.ANTHROPIC_API_KEY) {
    return { "x-api-key": process.env.ANTHROPIC_API_KEY };
  }

  const fromFile = authHeadersFrom(
    await readFile(join(home, ".credentials.json"), "utf8").catch(() => null),
  );

  if (fromFile || !keychain) {
    return fromFile;
  }

  return authHeadersFrom(await keychain());
}

/** The credentials text `authHeaders` reads for this config dir, whether its token still holds or not. */
export async function storedLogin(home = CLAUDE_HOME): Promise<string | null> {
  const file = await readFile(join(home, ".credentials.json"), "utf8").catch(() => null);

  return file ?? (await keychainCredentials(keychainService(resolvePath(home))));
}

/** Whether these credentials hold a login whose token has run out: Claude renews it by itself the next
 *  time it works, so nobody has to log in. */
export function loginRanOut(raw: string | null): boolean {
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    const oauth = isRec(parsed) ? parsed.claudeAiOauth : undefined;

    return (
      isRec(oauth) &&
      typeof oauth.refreshToken === "string" &&
      oauth.refreshToken !== "" &&
      typeof oauth.expiresAt === "number" &&
      oauth.expiresAt <= Date.now()
    );
  } catch {
    return false;
  }
}

/** The same read from the text of a credentials file already in hand: a remote box's, fetched
 *  over ssh, decodes here the way this box's does. */
export function authHeadersFrom(raw: string | null): Record<string, string> | null {
  if (raw === null) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    const oauth =
      typeof parsed === "object" && parsed !== null && "claudeAiOauth" in parsed
        ? parsed.claudeAiOauth
        : undefined;

    if (typeof oauth === "object" && oauth !== null && "accessToken" in oauth) {
      const token = oauth.accessToken;

      const expiresAt =
        "expiresAt" in oauth && typeof oauth.expiresAt === "number" ? oauth.expiresAt : 0;

      if (typeof token === "string" && token && expiresAt > Date.now()) {
        return { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" };
      }
    }
  } catch {
    /* no stored credential */
  }

  return null;
}

/**
 * Record this boot's time in `file` and return how long ago the previous boot was, or undefined
 * when there was none (or the file is unreadable). Best effort, never throws.
 */
export async function noteBoot(file: string, now = Date.now()): Promise<number | undefined> {
  let previous: number | undefined;

  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "at" in parsed &&
      typeof parsed.at === "number"
    ) {
      previous = parsed.at;
    }
  } catch {
    // No previous boot recorded, or the file is unreadable.
  }

  try {
    await writeJson(file, { at: now });
  } catch {
    // Best effort: the next boot then reads no previous one.
  }

  return previous === undefined ? undefined : now - previous;
}

/** The shape of a durable session event this module inspects; anything else is ignored. */
interface LooseEvent {
  type: string;
  data?: unknown;
}

/** Whether an inbox message is a notice of `plugin`, or carries one of `texts` as a block. */
export function isNoticeOf(m: unknown, plugin: string, texts: ReadonlyArray<string>): boolean {
  if (!isRec(m)) {
    return false;
  }

  const src = m.source;

  // v3 logs wrap the plugin name in `{ kind: "plugin", plugin }`; v4 logs carry it in the kind.
  if (isRec(src) && (src.plugin === plugin || src.kind === `plugin:${plugin}`)) {
    return true;
  }

  // Notices sent on the owner's behalf carry the user source; match them by their text.
  const content: ReadonlyArray<unknown> = Array.isArray(m.content) ? m.content : [];

  return content.some(
    (block) => isRec(block) && typeof block.text === "string" && texts.includes(block.text),
  );
}

/**
 * True when the session's inbox still holds a notice from `plugin`, or one of `texts`: in the
 * next-turn queue, or in `target`, since a message from a parent waits in a subagent's next step.
 * dsh restores the inbox from the log on resume, so nudging again would queue a duplicate notice
 * (14 of them on 2026-09-05 after a crash loop). The queue is replayed as dsh does it: a turn takes
 * its message out with a splice, and so does a notice the plugin withdrew, which counted as waiting
 * for good and kept a session from ever being continued after a usage limit (2026-12-23).
 */
export function hasPendingNotice(
  events: Iterable<LooseEvent>,
  plugin: string,
  texts: ReadonlyArray<string> = [],
  target: "next-turn" | "next-step" = "next-turn",
): boolean {
  const queue: Array<unknown> = [];

  for (const { type, data } of events) {
    if (type !== "agent/inbox/spliced" || !isRec(data) || data.target !== target) {
      continue;
    }

    const inserted: ReadonlyArray<unknown> = Array.isArray(data.inserted) ? data.inserted : [];
    const start = typeof data.start === "number" ? data.start : queue.length;
    const removed = typeof data.removedCount === "number" ? data.removedCount : 0;
    queue.splice(start, removed, ...inserted);
  }

  return queue.some((m) => isNoticeOf(m, plugin, texts));
}

/** Claude Code permission modes the CLI accepts for `--permission-mode` and `set_permission_mode`. */
export const PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "plan",
  "auto",
  "dontAsk",
  "bypassPermissions",
] as const;

export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** Narrow an unchecked string, from config or a request body, to a mode the CLI accepts.
 *  The match is exact and case-sensitive. */
export const isPermissionMode = (v: string): v is PermissionMode =>
  PERMISSION_MODES.some((m) => m === v);

/** Rank by loosening: plan (strictest) through bypassPermissions (loosest). */
const PERMISSION_RANK = {
  plan: 0,
  default: 1,
  acceptEdits: 2,
  auto: 3,
  dontAsk: 3,
  bypassPermissions: 4,
} as const satisfies Record<PermissionMode, number>;

/** Modes at or below the given ceiling, in table order. */
export const modesUpTo = (ceiling: PermissionMode): Array<PermissionMode> =>
  PERMISSION_MODES.filter((m) => PERMISSION_RANK[m] <= PERMISSION_RANK[ceiling]);

/** Per-session permission mode overrides. Keyed by dsh session id; null means unset. */
export const PERMISSION_MODES_FILE = (d: string) => join(d, "permission-modes.json");
const permissionModesQueue = serialQueue();

/** Per-session turn cost records; keyed by dsh session id; value is a ring buffer of last 50. */
export const TURNS_FILE = (d: string) => join(d, "turns.json");
const turnsQueue = serialQueue();

/** Load the per-session permission mode overrides from disk. A file that is cut or has a typo still
 *  gives every pair that stands whole in it: read as empty, it put a session held to plan back on
 *  what its shield allows, up to bypass, with nobody asked. */
export async function loadPermissionModes(dir: string): Promise<Map<string, string | null>> {
  const text = await readFile(PERMISSION_MODES_FILE(dir), "utf8").catch(() => "");

  try {
    const parsed: unknown = JSON.parse(text);
    const map = new Map<string, string | null>();

    if (isRec(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" || v === null) {
          map.set(k, v);
        }
      }
    }

    return map;
  } catch {
    const pairs = text.matchAll(/"([^"\\]+)"\s*:\s*"(\w+)"/g);

    return new Map([...pairs].flatMap(([, id, mode]) => (id && mode ? [[id, mode]] : [])));
  }
}

/** Save a session's permission mode override (or clear it with null); serialized read-modify-write. */
export function savePermissionMode(
  dir: string,
  sessionId: string,
  mode: string | null,
): Promise<void> {
  const run = permissionModesQueue(async () => {
    const file = PERMISSION_MODES_FILE(dir);
    const map = await loadPermissionModes(dir);

    if (mode === null) {
      map.delete(sessionId);
    } else {
      map.set(sessionId, mode);
    }

    const obj: Record<string, string | null> = {};

    for (const [k, v] of map) {
      obj[k] = v;
    }

    await writeJson(file, obj);
  });

  // The caller sees a failed write; the chain itself carries on for the next save.

  return run;
}

/** Load the per-session turn cost records from disk. Drops entries with missing or non-numeric fields; missing apiMs/turns default to 0 for backward compat. */
export async function loadTurnRecords(dir: string): Promise<Map<string, Array<TurnRecord>>> {
  const file = TURNS_FILE(dir);

  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    const map = new Map<string, Array<TurnRecord>>();

    if (typeof parsed === "object" && parsed !== null) {
      for (const [k, v] of Object.entries(parsed)) {
        if (!Array.isArray(v)) {
          continue;
        }

        const records: Array<TurnRecord> = [];

        for (const entry of v) {
          if (!isRec(entry)) {
            continue;
          }

          // A non-null object; every field is re-checked as a number below
          const r = entry;

          const num = (key: string): number | undefined =>
            typeof r[key] === "number" ? r[key] : undefined;

          const at = num("at");
          const costUsd = num("costUsd");
          const durationMs = num("durationMs");
          const input = num("input");
          const output = num("output");
          const cacheRead = num("cacheRead");
          const cacheWrite = num("cacheWrite");

          if (
            at === undefined ||
            costUsd === undefined ||
            durationMs === undefined ||
            input === undefined ||
            output === undefined ||
            cacheRead === undefined ||
            cacheWrite === undefined
          ) {
            continue;
          }

          // apiMs and turns were not always written; older files read as 0.
          const record: TurnRecord = {
            at,
            costUsd,
            durationMs,
            input,
            output,
            cacheRead,
            cacheWrite,
            apiMs: num("apiMs") ?? 0,
            turns: num("turns") ?? 0,
          };

          // ttftMs is optional and absent from older files; carry it only when it was written.
          const ttftMs = num("ttftMs");

          if (ttftMs !== undefined) {
            record.ttftMs = ttftMs;
          }

          const costTotal = num("costTotal");
          const apiTotal = num("apiTotal");

          if (costTotal !== undefined && apiTotal !== undefined) {
            record.costTotal = costTotal;
            record.apiTotal = apiTotal;
          }

          // The router a turn went through. Dropped here, a routed turn came back from a restart
          // as one of Claude's and its figure went back into the money.
          if (typeof r.via === "string") {
            record.via = r.via;
          }

          records.push(record);
        }

        if (records.length > 0) {
          map.set(k, records);
        }
      }
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Save a session's turn cost records (already capped at 50); serialized read-modify-write. */
export function saveTurnRecords(
  dir: string,
  sessionId: string,
  records: Array<TurnRecord>,
): Promise<void> {
  const run = turnsQueue(async () => {
    const file = TURNS_FILE(dir);
    const texts = await turnsTexts(file);

    texts.set(sessionId, turnsText(sessionId, records));
    await writeTurns(file, texts);
  });

  return run;
}

/** What each turns file held after this process last wrote it: per session, its `"id":[rows]` text.
 *  Every write of the file goes through `turnsQueue`, so this is the file's content; a turn end then
 *  skips re-reading and re-parsing a file that grows with every session (1.6 MB, 32 ms a turn on a
 *  heavy box), and turns only its own session's rows into text again, not everyone's (12 ms more).
 *  A hand edit made while dsh runs is overwritten by the next turn end. */
const turnsWritten = new Map<string, Map<string, string>>();

/** One session's place in the file, without the comma that follows it. */
const turnsText = (id: string, rows: unknown): string =>
  `${JSON.stringify(id)}:${JSON.stringify(rows)}`;

/** The whole file's text. */
const turnsJson = (texts: ReadonlyMap<string, string>): string =>
  `{${[...texts.values()].join(",")}}`;

/** The stored sessions' texts for `file`: the copy this process last wrote, else from the file. An
 *  absent or unreadable file, or one of the wrong shape, answers an empty map. */
async function turnsTexts(file: string): Promise<Map<string, string>> {
  const known = turnsWritten.get(file);

  if (known) {
    return known;
  }

  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

    // An array is an object too, but its keys are places in it, not sessions.
    if (isRec(parsed)) {
      return new Map(Object.entries(parsed).map(([id, rows]) => [id, turnsText(id, rows)]));
    }
  } catch {
    // No file yet, or not JSON: start from an empty map.
  }

  return new Map();
}

/** Write the turns file atomically and remember its content. A failed write forgets the copy, so
 *  the next write reads the file again rather than trusting memory. */
async function writeTurns(file: string, texts: Map<string, string>): Promise<void> {
  const ours = turnsWritten.has(file);

  turnsWritten.delete(file);
  await mkdir(dirname(file), { recursive: true });

  if (!ours) {
    await keepUnreadable(file);
  }

  await replaceFile(file, turnsJson(texts));
  turnsWritten.set(file, texts);
}

/** The time of a stored session's newest turn row; 0 for a value that is not a list of rows. */
const lastAt = (v: unknown): number =>
  Array.isArray(v)
    ? Math.max(0, ...v.map((r) => (isRec(r) && typeof r.at === "number" ? r.at : 0)))
    : 0;

/** How long a session missing from dsh's list keeps its turn rows. A session made after the list
 *  was read writes its first row before the prune runs; this keeps that row. */
export const TURNS_GRACE_MS = 3_600_000;

/** The most sessions `turns.json` keeps, the newest by last turn. A backstop for when dsh's list
 *  still names every session ever made: at about 1 KB a session, 3,000 is a 3 MB file. */
export const TURNS_SESSIONS_MAX = 3000;

/**
 * Drop the turn rows of sessions dsh no longer has, then the oldest sessions past
 * `TURNS_SESSIONS_MAX`. `live` is every session id dsh lists. An empty `live` prunes nothing: it is
 * what a failed or not-yet-ready list looks like, and pruning on it would wipe every cost record.
 * Rows newer than `TURNS_GRACE_MS` stay whatever the list says. Answers how many sessions were
 * dropped; the file is rewritten only when that is more than none.
 */
export function pruneTurnRecords(
  dir: string,
  live: ReadonlySet<string>,
  now = Date.now(),
): Promise<number> {
  return turnsQueue(async () => {
    if (live.size === 0) {
      return 0;
    }

    const file = TURNS_FILE(dir);
    const texts = await turnsTexts(file);
    const parsed: unknown = JSON.parse(turnsJson(texts));
    const obj = isRec(parsed) ? parsed : {};

    let dropped = 0;

    for (const [id, rows] of Object.entries(obj)) {
      if (!live.has(id) && now - lastAt(rows) > TURNS_GRACE_MS) {
        delete obj[id];
        texts.delete(id);
        dropped++;
      }
    }

    const keys = Object.keys(obj);

    if (keys.length > TURNS_SESSIONS_MAX) {
      const oldest = keys
        .toSorted((a, b) => lastAt(obj[b]) - lastAt(obj[a]))
        .slice(TURNS_SESSIONS_MAX);

      for (const id of oldest) {
        texts.delete(id);
      }

      dropped += oldest.length;
    }

    if (dropped > 0) {
      await writeTurns(file, texts);
    }

    return dropped;
  });
}

/** Per-session `/btw` asides; keyed by dsh session id; value is the session's aside ring. */
export const ASIDES_FILE = (d: string) => join(d, "asides.json");
const asidesQueue = serialQueue();

/**
 * Load the persisted `/btw` asides. Pending entries are dropped: a pending aside never got its
 * answer, and the process that would have delivered it is gone after a restart, so restoring a
 * forever-spinner would be a lie. Entries missing the required fields are skipped.
 */
export async function loadAsides(dir: string): Promise<Map<string, Array<AsideEntry>>> {
  const file = ASIDES_FILE(dir);

  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    const map = new Map<string, Array<AsideEntry>>();

    if (typeof parsed === "object" && parsed !== null) {
      for (const [k, v] of Object.entries(parsed)) {
        if (!Array.isArray(v)) {
          continue;
        }

        const entries: Array<AsideEntry> = [];

        for (const raw of v) {
          if (!isRec(raw)) {
            continue;
          }

          // A non-null object; each field is checked for its type before use.
          const r = raw;

          if (typeof r.id !== "string" || typeof r.question !== "string") {
            continue;
          }

          if (typeof r.at !== "number") {
            continue;
          }

          if (r.pending === true) {
            continue;
          }

          const entry: AsideEntry = { id: r.id, question: r.question, pending: false, at: r.at };

          if (typeof r.answer === "string") {
            entry.answer = r.answer;
          }

          if (typeof r.error === "string") {
            entry.error = r.error;
          }

          if (r.dismissed === true) {
            entry.dismissed = true;
          }

          if (typeof r.quote === "string") {
            entry.quote = r.quote;
          }

          entries.push(entry);
        }

        if (entries.length > 0) {
          map.set(k, entries);
        }
      }
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Save one session's aside ring (already capped by the caller); serialized read-modify-write. */
export function saveAsides(
  dir: string,
  sessionId: string,
  entries: Array<AsideEntry>,
): Promise<void> {
  const run = asidesQueue(async () => {
    const file = ASIDES_FILE(dir);
    let obj: Record<string, unknown> = {};

    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

      if (isRec(parsed)) {
        obj = parsed;
      }
    } catch {
      // No file yet, or not JSON: start from an empty map.
    }

    obj[sessionId] = entries;
    await writeJson(file, obj);
  });

  return run;
}

/** Why a log was or was not rewritten. `fine` loads; `healed` was rewritten and loads now;
 *  `unknown` is refused for a reason the plugin does not mend; `rolled-back` was rewritten, still
 *  refused, and the .bak was put back; `owned` was skipped because another process holds its
 *  write lock; `reseeded` was moved to .bak on the person's click and the session seeded again
 *  from its transcript (the old log's dsh-only rows, subagents, permissions, title, tool cards,
 *  notices and side questions, are in the .bak only). */
export type RepairVerdict = "fine" | "healed" | "unknown" | "rolled-back" | "owned" | "reseeded";

/** Every verdict a repair record can carry, for checking one read back from disk. */
const REPAIR_VERDICTS: ReadonlyArray<RepairVerdict> = [
  "fine",
  "healed",
  "unknown",
  "rolled-back",
  "owned",
  "reseeded",
];

/** Whether `v` is one of the repair verdicts. */
const isRepairVerdict = (v: string): v is RepairVerdict => REPAIR_VERDICTS.some((r) => r === v);

/** One log's verdict, as the sweep and the on-open heal record it. */
export interface SessionRepairRecord {
  /** The log's absolute path as dsh's `locate()` or its own error text named it. */
  path: string;
  /** `stat` at the time of the verdict; a changed pair re-probes the log on the next sweep. */
  mtimeMs: number;
  size: number;
  verdict: RepairVerdict;
  /** The refusal text dsh gave, first 300 chars, for `unknown` and `rolled-back`. */
  reason?: string;
  /** The backup written beside the log, for `healed` and `rolled-back`. */
  bak?: string;
  /** What the repair did, for `healed`: the counts `repair()` returns. */
  did?: { droppedCalls: number; addedHead: boolean; closedCalls: number };
  /** When the verdict was reached, ms since epoch. */
  at: number;
}

/** The box-wide record of session-log repairs, one entry per dsh session id. */
export interface SessionRepairsFile {
  version: 1;
  /** When the last full sweep finished; 0 before the first. */
  lastSweepAt: number;
  /** Keyed by dsh session id (the log header's `id`). */
  logs: Record<string, SessionRepairRecord>;
}

/** The repairs record; its key is the dsh session id, never the path, which can move. */
export const SESSION_REPAIRS_FILE = (d: string) => join(d, "session-repairs.json");
const repairsQueue = serialQueue();

/** Load the repairs record. An unreadable or unparseable file reads as the empty default, and an
 *  entry missing `path`, `verdict` or `at` is skipped, so a hand-edited file cannot put a notice
 *  on screen for a log nobody can find. */
export async function loadSessionRepairs(dir: string): Promise<SessionRepairsFile> {
  const empty: SessionRepairsFile = { version: 1, lastSweepAt: 0, logs: {} };

  try {
    const parsed: unknown = JSON.parse(await readFile(SESSION_REPAIRS_FILE(dir), "utf8"));

    if (!isRec(parsed)) {
      return empty;
    }

    // A non-null object; each field is checked for its type before use.
    const r = parsed;

    const out: SessionRepairsFile = {
      version: 1,
      lastSweepAt: typeof r.lastSweepAt === "number" ? r.lastSweepAt : 0,
      logs: {},
    };

    if (typeof r.logs === "object" && r.logs !== null) {
      for (const [id, raw] of Object.entries(r.logs)) {
        if (!isRec(raw)) {
          continue;
        }

        // Same check as above, one entry at a time.
        const e = raw;

        if (typeof e.path !== "string" || typeof e.verdict !== "string") {
          continue;
        }

        if (typeof e.at !== "number") {
          continue;
        }

        if (!isRepairVerdict(e.verdict)) {
          continue;
        }

        const rec: SessionRepairRecord = {
          path: e.path,
          mtimeMs: typeof e.mtimeMs === "number" ? e.mtimeMs : 0,
          size: typeof e.size === "number" ? e.size : 0,
          verdict: e.verdict,
          at: e.at,
        };

        if (typeof e.reason === "string") {
          rec.reason = e.reason;
        }

        if (typeof e.bak === "string") {
          rec.bak = e.bak;
        }

        if (isRec(e.did)) {
          // A non-null object; the three counts are read with their own type checks.
          const d = e.did;
          rec.did = {
            droppedCalls: typeof d.droppedCalls === "number" ? d.droppedCalls : 0,
            addedHead: d.addedHead === true,
            closedCalls: typeof d.closedCalls === "number" ? d.closedCalls : 0,
          };
        }

        out.logs[id] = rec;
      }
    }

    return out;
  } catch {
    return empty;
  }
}

/** Write the whole record; serialized behind the same chain as `recordRepair`. */
export function saveSessionRepairs(dir: string, next: SessionRepairsFile): Promise<void> {
  const run = repairsQueue(() => writeJson(SESSION_REPAIRS_FILE(dir), next));

  return run;
}

/** Replace one session's entry; see `recordRepairs`. */
export function recordRepair(dir: string, id: string, record: SessionRepairRecord): Promise<void> {
  return recordRepairs(dir, { [id]: record });
}

/** Replace the entries of `records`, keyed by session id: read, set, write, serialized so two heals
 *  cannot lose each other's verdict. Each call reads and writes the whole record once, however many
 *  entries it carries. */
export function recordRepairs(
  dir: string,
  records: Record<string, SessionRepairRecord>,
): Promise<void> {
  const run = repairsQueue(async () => {
    const file = await loadSessionRepairs(dir);
    Object.assign(file.logs, records);
    await writeJson(SESSION_REPAIRS_FILE(dir), file);
  });

  return run;
}

/** Per-session opening prompt, keyed by dsh session id, plus the shared `default` key the starter card
 *  offers a session that has none of its own. */
const STARTERS_FILE = (d: string) => join(d, "starters.json");
const startersQueue = serialQueue();

/** Load the saved openers. A non-string or blank value is skipped, so a hand-edited file cannot put a
 *  card on screen with nothing in it. */
export async function loadStarters(dir: string): Promise<Map<string, string>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(STARTERS_FILE(dir), "utf8"));
    const map = new Map<string, string>();

    if (typeof parsed === "object" && parsed !== null) {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim() !== "") {
          map.set(k, v);
        }
      }
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Save one opener, or drop it when the text is blank; serialized read-modify-write. */
export function saveStarter(dir: string, key: string, text: string | undefined): Promise<void> {
  const run = startersQueue(async () => {
    const file = STARTERS_FILE(dir);
    let obj: Record<string, unknown> = {};

    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

      if (isRec(parsed)) {
        // A top-level JSON object with string keys.
        obj = parsed;
      }
    } catch {
      // No file yet, or not JSON: start from an empty map.
    }

    if (text === undefined || text.trim() === "") {
      delete obj[key];
    } else {
      obj[key] = text;
    }

    await writeJson(file, obj);
  });

  return run;
}

/** Per-workspace last Claude model, keyed by workspace cwd. Read by the client on a blank session. */
const WORKSPACE_MODELS_FILE = (d: string) => join(d, "workspace-models.json");
const workspaceModelsQueue = serialQueue();

export interface WorkspaceModel {
  model: string;
  /** The Claude mount the model ran on (`claude-code`, or a box's `claude-code-<name>`). Absent
   *  on rows written before 2026-09-22, which then only name the model. */
  provider?: string;
  /** The reasoning effort the workspace last ran at (`low` to `max`), so a new session reopens on
   *  the same effort as well as the same model. Absent on rows written before 2026-11-04, and
   *  when the turn ran on the model's own default. */
  effort?: string;
  at: number;
}

/** `{ [cwd]: { model, at } }`; a row whose model is not a non-empty string is skipped. */
export async function loadWorkspaceModels(dir: string): Promise<Map<string, WorkspaceModel>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(WORKSPACE_MODELS_FILE(dir), "utf8"));
    const map = new Map<string, WorkspaceModel>();

    if (typeof parsed === "object" && parsed !== null) {
      for (const [cwd, v] of Object.entries(parsed)) {
        if (!isRec(v)) {
          continue;
        }

        // workspace-models.json rows have model (string) and at (number) fields.
        const row = v;

        if (typeof row.model !== "string" || row.model.trim() === "") {
          continue;
        }

        const entry: WorkspaceModel = {
          model: row.model,
          at: typeof row.at === "number" && Number.isFinite(row.at) ? row.at : 0,
        };

        if (typeof row.provider === "string" && row.provider !== "") {
          entry.provider = row.provider;
        }

        if (typeof row.effort === "string" && row.effort !== "") {
          entry.effort = row.effort;
        }

        map.set(cwd, entry);
      }
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Whether a turn's model is the workspace's to remember. A temporary side call is not, and nor is
 *  a dsh subagent child: it shares its parent's cwd, and writing its model and effort (a Sonnet
 *  review, say) moved the next new session in that workspace onto the child's choice. */
export const countsForWorkspaceMemory = (turn: {
  model: string | undefined;
  temporary: boolean | undefined;
  origin: string | undefined;
  /** The router the turn went through, when it did (`TurnRecord.via`). Its model is the router's
   *  name for something else, and remembered it replaced the workspace's Claude model: with the
   *  router off again, `sonnet` resolved to Claude Sonnet and the Fable the workspace ran was gone. */
  via?: string;
}): boolean =>
  Boolean(turn.model) && !turn.temporary && turn.origin !== "subagent" && turn.via === undefined;

/** Save the model (and the mount and effort it ran on) for one cwd, or forget the row when `model`
 *  is undefined or blank. The row is replaced whole, so an absent effort clears a remembered one:
 *  a turn on the model's own default means "default" next time too. */
export function saveWorkspaceModel(
  dir: string,
  cwd: string,
  model: string | undefined,
  at = Date.now(),
  provider?: string,
  effort?: string,
): Promise<void> {
  const run = workspaceModelsQueue(async () => {
    const file = WORKSPACE_MODELS_FILE(dir);
    let obj: Record<string, unknown> = {};

    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

      if (isRec(parsed)) {
        // A top-level JSON object with string keys.
        obj = parsed;
      }
    } catch {
      // No file yet, or not JSON: start from an empty map.
    }

    if (model === undefined || model.trim() === "") {
      delete obj[cwd];
    } else {
      const row: WorkspaceModel = { model, at };

      if (provider) {
        row.provider = provider;
      }

      if (effort) {
        row.effort = effort;
      }

      obj[cwd] = row;
    }

    await writeJson(file, obj);
  });

  return run;
}

/** The model and effort a new Claude session opens on when its workspace remembers none, set in
 *  Settings → Oh My Claude. `all` also pulls a blank in a workspace that has never run Claude onto
 *  Claude; without it the default only picks the model for a blank that is Claude already. Its own
 *  file rather than a hint, because the hints store holds only switches and numbers. */
export interface NewSessionDefault {
  provider: string;
  model: string;
  effort?: string;
  all?: boolean;
}

/** Where the default lives under the plugin's state dir. */
const NEW_SESSION_DEFAULT_FILE = (d: string) => join(d, "new-session-default.json");

/** The saved default, or undefined for none, a missing file or a row that lost its model. */
export async function loadNewSessionDefault(dir: string): Promise<NewSessionDefault | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(NEW_SESSION_DEFAULT_FILE(dir), "utf8"));

    if (!isRec(parsed)) {
      return undefined;
    }

    // A JSON object; every field is checked below before it is used.
    const row = parsed;

    if (typeof row.provider !== "string" || !row.provider) {
      return undefined;
    }

    if (typeof row.model !== "string" || !row.model.trim()) {
      return undefined;
    }

    const out: NewSessionDefault = { provider: row.provider, model: row.model };

    if (typeof row.effort === "string" && row.effort) {
      out.effort = row.effort;
    }

    if (row.all === true) {
      out.all = true;
    }

    return out;
  } catch {
    return undefined;
  }
}

/** Write the default, or clear it with undefined. The caller validates; this only stores. */
export const saveNewSessionDefault = (
  dir: string,
  value: NewSessionDefault | undefined,
): Promise<void> => writeJson(NEW_SESSION_DEFAULT_FILE(dir), value ?? {});

/** Per-workspace character cost of each dsh context block, keyed by workspace cwd, read by the
 *  Settings card. Its own file rather than a field on `workspace-models.json`: that loader skips
 *  any row without a non-empty model, and its writer replaces the row whole, so sizes parked next
 *  to a model would be lost on read and again on the next model change. */
const CONTEXT_SIZES_FILE = (d: string) => join(d, "context-sizes.json");
const contextSizesQueue = serialQueue();

export interface WorkspaceContextSizes {
  sizes: Record<string, number>;
  at: number;
}

/** `{ [cwd]: { sizes, at } }`; a row without a sizes object is skipped, and a size that is not a
 *  finite number is dropped rather than shown as a wrong figure. */
export async function loadContextSizes(dir: string): Promise<Map<string, WorkspaceContextSizes>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(CONTEXT_SIZES_FILE(dir), "utf8"));
    const map = new Map<string, WorkspaceContextSizes>();

    if (typeof parsed === "object" && parsed !== null) {
      for (const [cwd, v] of Object.entries(parsed)) {
        if (!isRec(v)) {
          continue;
        }

        // context-sizes.json rows have sizes (object of numbers) and at (number) fields.
        const row = v;

        if (!isRec(row.sizes)) {
          continue;
        }

        const sizes: Record<string, number> = {};

        // SAFETY: checked as a non-null object on the line above.
        for (const [key, n] of Object.entries(row.sizes)) {
          if (typeof n === "number" && Number.isFinite(n)) {
            sizes[key] = n;
          }
        }

        map.set(cwd, {
          sizes,
          at: typeof row.at === "number" && Number.isFinite(row.at) ? row.at : 0,
        });
      }
    }

    return map;
  } catch {
    return new Map();
  }
}

/** Merge one turn's measurements into the row for `cwd`, or forget the row when `sizes` is
 *  undefined. Merged, not replaced: a resumed turn carries no instruction bundle and no skill
 *  catalog, and overwriting the row with what that one turn happened to contain would show the
 *  owner a zero for a block dsh really did send at the start of the session. */
export function saveContextSizes(
  dir: string,
  cwd: string,
  sizes: Record<string, number> | undefined,
  at = Date.now(),
): Promise<void> {
  const run = contextSizesQueue(async () => {
    const file = CONTEXT_SIZES_FILE(dir);
    let obj: Record<string, unknown> = {};

    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));

      if (isRec(parsed)) {
        // A top-level JSON object with string keys.
        obj = parsed;
      }
    } catch {
      // No file yet, or not JSON: start from an empty map.
    }

    if (sizes === undefined) {
      delete obj[cwd];
    } else {
      const before = (await loadContextSizes(dir)).get(cwd)?.sizes ?? {};
      obj[cwd] = { sizes: { ...before, ...sizes }, at };
    }

    await writeJson(file, obj);
  });

  return run;
}

/** The word has to end a name segment: `GH_TOKEN`, `API_KEY` and `PGPASSWORD` match; `SECRETARY`
 *  does not. `PASS` also has to start one: `SMTP_PASS` matches, `COMPASS` does not. */
const SECRET_NAME =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|(?<![A-Z])PASS|CREDENTIALS?)(_|$)/i;

/** The user, password and database of an address such as `postgres://user:password@host/database`. */
const URL_LOGIN = /:\/\/([^\s/:@]*):([^\s/@]+)@(?:[^\s/]*\/([^\s/?#]+))?/;

/** Stock passwords that are also plain words in a developer's output. */
const STOCK_PASSWORD =
  /^(?:administrator|admin|changeme|database|default|development|elasticsearch|example|guest|localhost|mariadb|minioadmin|mongodb|mysql|passw(?:or)?d|postgres|postgresql|production|rabbitmq|redis|root|secret|staging|test|testing|user|username|welcome)\d{0,4}$/i;

/** Whether an address's password also turns up as plain text: the user's or the database's own name,
 *  fewer than eight characters, or a stock one with at most a short number behind it. A list and
 *  not a shape: a random password can be all letters, and one that leaks costs more than a word
 *  that is masked by mistake. */
const isWordy = (password: string, user: string, database: string | undefined): boolean =>
  password === user ||
  password === database ||
  password.length < 8 ||
  STOCK_PASSWORD.test(password);

/**
 * A replacer that masks the values of secret-looking environment variables (`*KEY`, `*TOKEN`,
 * `*SECRET`, `*PASSWORD`, `*_PASS`, `*PASSPHRASE`, `*CREDENTIAL`, eight characters or longer) as
 * `[redacted:NAME]`, and the password inside an address whatever the variable is called. One that is
 * also a plain word (`isWordy`) is masked only as `:password@`: elsewhere it is likely just the word.
 * Built once per adapter from its own environment; the Claude CLI inherits that environment, so a
 * `cat .env` or an echoed header would otherwise land verbatim in the session log.
 */
export function buildRedactor(env: Record<string, string | undefined>): (s: string) => string {
  /** What to look for, and what takes its place. */
  const secrets: Array<[string, string]> = [];

  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string" || value.length < 8) {
      continue;
    }

    const mask = `[redacted:${name}]`;

    if (SECRET_NAME.test(name)) {
      secrets.push([value, mask]);
      continue;
    }

    const [, user = "", password, database] = URL_LOGIN.exec(value) ?? [];

    if (password !== undefined) {
      secrets.push(
        isWordy(password, user, database) ? [`:${password}@`, `:${mask}@`] : [password, mask],
      );
    }
  }

  secrets.sort((a, b) => b[0].length - a[0].length); // longest first, so a prefix never masks part

  return (s: string) => {
    let out = s;

    for (const [secret, mask] of secrets) {
      if (out.includes(secret)) {
        out = out.split(secret).join(mask);
      }
    }

    return out;
  };
}

/** Tool activity as the Tune switch last set it; absent means the config default. */
export const TOOL_MODE_FILE = (d: string) => join(d, "tool-mode.json");

/** The saved tool mode, or undefined when the file is missing, corrupt or names a mode this version
 *  does not know, so the caller keeps its config default. Never throws. */
export async function loadToolMode(dir: string): Promise<ToolMode | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(TOOL_MODE_FILE(dir), "utf8"));

    // A top-level JSON object; the one key read is checked against its two values below.
    const mode = isRec(parsed) ? parsed.mode : undefined;

    return mode === "inline" || mode === "rows" ? mode : undefined;
  } catch {
    return undefined;
  }
}

/** Save the tool mode for the next dsh start to read back through `loadToolMode`. */
export const saveToolMode = (dir: string, mode: ToolMode): Promise<void> =>
  writeJson(TOOL_MODE_FILE(dir), { mode });

/** Where each watched session's transcript stood when it was last read: `{ [dshSessionId]:
 *  { path, seen } }`, so a restart carries on where the watch left off instead of re-showing or
 *  skipping what landed meanwhile. */
export const WATCH_FILE = (d: string) => join(d, "watch.json");

/** `provider` is the plugin instance that ran the session's turns and so owns its mirror turns; a
 *  second instance watching the same file would send a followup the first does not recognise, and
 *  that would reach Claude as a prompt (seen 2026-09-11 on a session on an SSH box). */
export type WatchRecord = {
  path: string;
  seen: number;
  host?: string;
  provider?: string;
  claudeId?: string;
};

/** Every watch record saved under `dir`, keyed by dsh session id. Waits for any save still queued
 *  for that directory first, so a reader never sees a baseline older than one already handed to
 *  `saveWatch`. */
export async function loadWatches(dir: string): Promise<Map<string, WatchRecord>> {
  await watchWrites.get(dir);

  return readWatches(dir);
}

/** The pending save per state directory. `saveWatch` reads the whole file, changes one entry and
 *  writes it back, so two saves in flight at once raced: the one that read first could write last
 *  and put an older baseline back, and the next dsh start re-mirrored exchanges it had already
 *  shown. Chaining the saves makes the last one called the last one written. */
const watchWrites = new Map<string, Promise<void>>();

/** The watch file as read right now, with no wait for pending saves; `saveWatch` reads through
 *  this inside its own queue. A missing or corrupt file, or a malformed entry, reads as nothing. */
async function readWatches(dir: string): Promise<Map<string, WatchRecord>> {
  const out = new Map<string, WatchRecord>();

  try {
    const parsed: unknown = JSON.parse(await readFile(WATCH_FILE(dir), "utf8"));

    if (!isRec(parsed)) {
      return out;
    }

    // Each value is checked field by field before it is kept.
    for (const [id, r] of Object.entries(parsed)) {
      if (!isRec(r) || typeof r.path !== "string" || typeof r.seen !== "number") {
        continue;
      }

      const record: WatchRecord = { path: r.path, seen: r.seen };

      if (typeof r.host === "string") {
        record.host = r.host;
      }

      if (typeof r.provider === "string") {
        record.provider = r.provider;
      }

      if (typeof r.claudeId === "string") {
        record.claudeId = r.claudeId;
      }

      out.set(id, record);
    }
  } catch {
    // no file yet, or unreadable: every watch starts from its own baseline
  }

  return out;
}

/** Read the watch file, set one session's record and write the whole file back. */
async function writeWatch(dir: string, sessionId: string, record: WatchRecord): Promise<void> {
  const all = await readWatches(dir);
  all.set(sessionId, record);
  await writeJson(WATCH_FILE(dir), Object.fromEntries(all));
}

/** Record where a session's watch has read up to. Queued behind any save already pending for
 *  `dir`, so saves land in the order they were called; the returned promise settles when this one
 *  has been written. Not `async`: callers leave the promise alone, and the one an async function
 *  makes would carry a failed save (a full disk) to nobody, which ends dsh. */
export function saveWatch(dir: string, sessionId: string, record: WatchRecord): Promise<void> {
  const next = (watchWrites.get(dir) ?? Promise.resolve()).then(() =>
    writeWatch(dir, sessionId, record),
  );

  // A failed save must not stall the ones behind it; its caller still sees the rejection.
  watchWrites.set(
    dir,
    next.catch(() => {}),
  );

  return next;
}

/** The terminal mirror: whether the plugin copies exchanges from a terminal that picked this session
 *  up with `claude /resume` into the dsh session as they land. Off unless the owner turned it on,
 *  and a missing or unreadable file reads as off, so a fresh box does not get it by surprise: the
 *  mirror holds a dsh turn open while it fills, which can leave a typed prompt queued behind it.
 *  Carrying a session between dsh and a terminal does not depend on this and never did. Claude Code
 *  writes the transcript itself, so `/resume` sees dsh's turns, and opening a terminal session in dsh
 *  seeds it from that transcript. This flag only governs the live copy in one direction. */
export const TERMINAL_SYNC_FILE = (d: string) => join(d, "terminal-sync.json");

/** The saved choice, or undefined when there is none to read. Undefined rather than a value on a
 *  missing or corrupt file so the caller keeps its own default instead of having one asserted over
 *  it: the read is asynchronous, and answering `false` here overwrote a value set meanwhile. */
export async function loadTerminalSync(dir: string): Promise<boolean | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(TERMINAL_SYNC_FILE(dir), "utf8"));

    if (typeof parsed !== "object" || parsed === null) {
      return undefined;
    }

    // SAFETY: parsed is a non-null object; the one key read is compared, not trusted as a type.
    const enabled = (parsed as { enabled?: unknown }).enabled;

    return typeof enabled === "boolean" ? enabled : undefined;
  } catch {
    return undefined;
  }
}

/** Save the terminal-mirror switch for the next dsh start to read back through `loadTerminalSync`. */
export const saveTerminalSync = (dir: string, enabled: boolean): Promise<void> =>
  writeJson(TERMINAL_SYNC_FILE(dir), { enabled });
