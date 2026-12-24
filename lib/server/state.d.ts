import type { AsideEntry } from "./adapter/types.js";
import type { TurnRecord } from "./adapter/turn.js";
import type { ToolMode } from "./rows-probe.js";
/** Claude Code's config dir: transcripts, settings.json. Honors CLAUDE_CONFIG_DIR like the CLI. */
export declare const CLAUDE_HOME: string;
/** Resolve a raw configDir value to an absolute path for this plugin instance.
 * Non-empty → expanded absolute path; empty → falls through to CLAUDE_HOME. */
export declare function resolveClaudeHome(dir: string): string;
export declare const STATE_DIR: string;
/** A test run: a `*.test.*` entry file (`bun src/x.test.ts`) or a runner that sets NODE_ENV=test (`bun test`). */
export declare function isTestRun(entry?: string, env?: NodeJS.ProcessEnv): boolean;
/** Derive per-instance state dir from a provider id; default id uses the shared top-level path. */
export declare function stateDir(providerId: string): string;
/**
 * A one-at-a-time queue for one file's read-modify-write: each task starts once every earlier one
 * has settled and answers with its own outcome. The queue itself never stays rejected: a write
 * that failed would otherwise hold up, or silently drop, the task queued after it.
 */
export declare function serialQueue(): <T>(work: () => Promise<T>) => Promise<T>;
/** Append one line to the resume trace; best effort, never throws. */
export declare function trace(fileOrLine: string, maybeLine?: string): Promise<void>;
/** Put `text` in place of `file` in one step: into a temp name beside it, then renamed over it. When
 *  that fails (a full disk) the old file stands and the temp one goes, or every save tried on a full
 *  disk would leave one more. The temp name carries a uuid, since two writers to one path would
 *  otherwise share it, and the loser's rename would find the file the winner already moved. */
export declare function replaceFile(file: string, text: string, mode?: number): Promise<void>;
/**
 * Write JSON so a crash mid-write cannot leave half a file behind (`replaceFile`).
 *
 * Every store in this module is read-modify-write, and every reader treats an unparseable file as
 * empty. A truncated write is therefore not the loss of one entry but of the whole ledger: the next
 * save reads nothing and writes the map back from nothing.
 */
export declare function writeJson(file: string, value: unknown, opts?: {
    pretty?: boolean;
    mode?: number;
    ours?: boolean;
    /** False for stored JSON this store's reader takes as empty; see `keepUnreadable`. */
    fits?: (stored: unknown) => boolean;
}): Promise<void>;
/** Record (or clear) that a session's turn is running; serialized read-modify-write. */
export declare function markBusy(id: string, on: boolean, path?: string): Promise<void>;
/** Sessions whose turn the previous dsh process left unfinished; cleared on read. Queued behind
 *  `markBusy`'s writes: read and cleared on its own, it could empty the file between a mark's read
 *  and its write, or wipe a mark a turn had just made. */
export declare function takeInterrupted(path?: string): Promise<Array<string>>;
/** The sessions the busy file lists now, left in place for the boot resume to take. Queued behind
 *  `markBusy` like `takeInterrupted`, so it never reads between a mark's read and write. */
export declare function peekInterrupted(path?: string): Promise<Array<string>>;
/** A `model/selection` no request has run on yet: the newest selection after the last
 *  `request/header`, if any. dsh treats a pick as spent once a request runs (its
 *  modelSelection projection), and a fork child carries its parent's spent picks, so a selection
 *  before the last header says nothing about what the session runs on. Read from the tail. */
export declare function pendingSelection(events: ReadonlyArray<{
    type: string;
    data?: unknown;
}>): {
    provider: string;
    model: string | undefined;
} | undefined;
/** How long a name stays in the saved catalog after the last init frame that named it. The catalog
 *  is box-wide and unions every frame, so a command from a repo since deleted, or a skill since
 *  removed, would otherwise stay in every session's menu for good. */
export declare const COMMAND_UNSEEN_MS: number;
/** The bridged slash-command names a frame named within `COMMAND_UNSEEN_MS` of `now`, or an empty
 *  list when the file is missing or unreadable. A restart restores from here without a frame, so
 *  the age filter is what drops a gone name from the menu. Never throws. Read synchronously: the
 *  restore has to register every name inside dsh's boot signal, before a page can connect. */
export declare function loadCommandCatalog(dir: string, now?: number): Array<string>;
/** Stamp `names` as named by an init frame at `now`, keep the other saved names, and drop every
 *  name no frame has named for `COMMAND_UNSEEN_MS`. Writes the names to `commands.json` and their
 *  stamps to `commands-seen.json`, and neither while every name is saved with a stamp from the last
 *  day and none is due to drop. A write that fails leaves the menu to the next init frame, not an
 *  error. */
export declare function saveCommandCatalog(dir: string, names: Array<string>, now?: number): Promise<void>;
/** The saved holds keyed by session id, or an empty record when the file is missing, unreadable
 *  or not an object. Never throws. */
export declare function loadHolds(dir: string): Promise<Record<string, unknown>>;
/** Set one session's hold; serialized read-modify-write. */
export declare function saveHold(dir: string, sessionId: string, record: unknown): Promise<void>;
/**
 * Drop a session's hold, but only the one named: a respawn writes the new hold's record before the
 * old hold's exit arrives, and that exit must not take the new record with it.
 */
export declare function dropHold(dir: string, sessionId: string, name?: string): Promise<void>;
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
/** Each waiting session's wait, keyed by session id. A missing or corrupt file reads as no waits,
 *  and an entry that names no time is dropped. Never throws. */
export declare function loadLimitWaits(dir: string): Promise<Map<string, StoredWait>>;
/** Record (or with `wait` undefined, forget) a session's wait; saves serialize. */
export declare function saveLimitWait(dir: string, sessionId: string, wait: StoredWait | undefined): Promise<void>;
/** Scratch cwd for title and compaction one-shots, so their transcripts stay out of workspaces. */
export declare const auxCwd: () => Promise<string>;
/**
 * The Claude session IDs this plugin has started.
 *
 * Read from disk every time rather than cached for the life of the process: the state directory is
 * shared, so a second dsh over the same one, or a hand edit, is invisible to a cache that was
 * filled at startup, and the sessions it started would stay hidden from this one's list until a
 * restart. The file holds a few hundred ids at most and is read once per request.
 */
export declare function loadStarted(stateFile?: string): Promise<Set<string>>;
/**
 * Records or removes a Claude session ID from the known sessions list.
 *
 * The whole set is written back, so it is re-read inside the same serialized step: writing a set
 * that was loaded earlier would erase every id another writer added in between.
 */
export declare function rememberStarted(id: string, keep?: boolean, stateFile?: string): Promise<void>;
/**
 * The macOS Keychain service Claude Code keeps a config dir's login under. The CLI (2.1.328, its
 * service-name builder) uses the plain `Claude Code-credentials` for the default dir when
 * CLAUDE_CONFIG_DIR is unset, and otherwise appends `-` and the first 8 hex digits of the
 * sha256 of the dir, so each account's login is an entry of its own. Gets wrong: a dir the CLI
 * was handed in another spelling (a trailing slash, a symlink) hashes to another name; the plugin
 * always hands it the string resolveClaudeHome gives, which is what this is called with.
 */
export declare function keychainService(home: string, envDir?: string | undefined): string;
/**
 * Whether `dir` is the config dir the CLI picks when it is handed no CLAUDE_CONFIG_DIR: dsh's own
 * CLAUDE_CONFIG_DIR, or `~/.claude`. Compared resolved, so `~/.claude/` and `~/.claude` agree.
 * Exporting the variable for such a dir is not a no-op to the CLI: it renames the macOS Keychain
 * login (keychainService) and moves `.claude.json` into the dir.
 */
export declare function isCliHome(dir: string): boolean;
/**
 * The CLAUDE_SECURESTORAGE_CONFIG_DIR that makes a CLI run under another CLAUDE_CONFIG_DIR (the
 * transcript mirror) read and write `home`'s login. The CLI (2.1.329) names the Keychain entry and
 * places `.credentials.json` by this variable when it is set, and reads the empty string as the
 * plain default entry under `~/.claude`, which no non-empty value reaches; so "" for a home whose
 * login is that entry, the home itself otherwise.
 */
export declare function secureStorageDir(home: string, envDir?: string | undefined): string;
/**
 * Headers for the Anthropic Models API: an API key from the env, else Claude Code's stored OAuth
 * token. The file leads; a missing or expired one falls back to the Keychain, where the CLI keeps
 * the login on macOS, under the entry named for that config dir (keychainService).
 */
export declare function authHeaders(home?: string, keychain?: (() => Promise<string | null>) | undefined): Promise<Record<string, string> | null>;
/** The credentials text `authHeaders` reads for this config dir, whether its token still holds or not. */
export declare function storedLogin(home?: string): Promise<string | null>;
/** Whether these credentials hold a login whose token has run out: Claude renews it by itself the next
 *  time it works, so nobody has to log in. */
export declare function loginRanOut(raw: string | null): boolean;
/** The same read from the text of a credentials file already in hand: a remote box's, fetched
 *  over ssh, decodes here the way this box's does. */
export declare function authHeadersFrom(raw: string | null): Record<string, string> | null;
/**
 * Record this boot's time in `file` and return how long ago the previous boot was, or undefined
 * when there was none (or the file is unreadable). Best effort, never throws.
 */
export declare function noteBoot(file: string, now?: number): Promise<number | undefined>;
/** The shape of a durable session event this module inspects; anything else is ignored. */
interface LooseEvent {
    type: string;
    data?: unknown;
}
/** Whether an inbox message is a notice of `plugin`, or carries one of `texts` as a block. */
export declare function isNoticeOf(m: unknown, plugin: string, texts: ReadonlyArray<string>): boolean;
/**
 * True when the session's inbox still holds a notice from `plugin`, or one of `texts`: in the
 * next-turn queue, or in `target`, since a message from a parent waits in a subagent's next step.
 * dsh restores the inbox from the log on resume, so nudging again would queue a duplicate notice
 * (14 of them on 2026-09-05 after a crash loop). The queue is replayed as dsh does it: a turn takes
 * its message out with a splice, and so does a notice the plugin withdrew, which counted as waiting
 * for good and kept a session from ever being continued after a usage limit (2026-12-23).
 */
export declare function hasPendingNotice(events: Iterable<LooseEvent>, plugin: string, texts?: ReadonlyArray<string>, target?: "next-turn" | "next-step"): boolean;
/** Claude Code permission modes the CLI accepts for `--permission-mode` and `set_permission_mode`. */
export declare const PERMISSION_MODES: readonly ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
export type PermissionMode = (typeof PERMISSION_MODES)[number];
/** Narrow an unchecked string, from config or a request body, to a mode the CLI accepts.
 *  The match is exact and case-sensitive. */
export declare const isPermissionMode: (v: string) => v is PermissionMode;
/** Modes at or below the given ceiling, in table order. */
export declare const modesUpTo: (ceiling: PermissionMode) => Array<PermissionMode>;
/** Per-session permission mode overrides. Keyed by dsh session id; null means unset. */
export declare const PERMISSION_MODES_FILE: (d: string) => string;
/** Per-session turn cost records; keyed by dsh session id; value is a ring buffer of last 50. */
export declare const TURNS_FILE: (d: string) => string;
/** Load the per-session permission mode overrides from disk. A file that is cut or has a typo still
 *  gives every pair that stands whole in it: read as empty, it put a session held to plan back on
 *  what its shield allows, up to bypass, with nobody asked. */
export declare function loadPermissionModes(dir: string): Promise<Map<string, string | null>>;
/** Save a session's permission mode override (or clear it with null); serialized read-modify-write. */
export declare function savePermissionMode(dir: string, sessionId: string, mode: string | null): Promise<void>;
/** Load the per-session turn cost records from disk. Drops entries with missing or non-numeric fields; missing apiMs/turns default to 0 for backward compat. */
export declare function loadTurnRecords(dir: string): Promise<Map<string, Array<TurnRecord>>>;
/** Save a session's turn cost records (already capped at 50); serialized read-modify-write. */
export declare function saveTurnRecords(dir: string, sessionId: string, records: Array<TurnRecord>): Promise<void>;
/** How long a session missing from dsh's list keeps its turn rows. A session made after the list
 *  was read writes its first row before the prune runs; this keeps that row. */
export declare const TURNS_GRACE_MS = 3600000;
/** The most sessions `turns.json` keeps, the newest by last turn. A backstop for when dsh's list
 *  still names every session ever made: at about 1 KB a session, 3,000 is a 3 MB file. */
export declare const TURNS_SESSIONS_MAX = 3000;
/**
 * Drop the turn rows of sessions dsh no longer has, then the oldest sessions past
 * `TURNS_SESSIONS_MAX`. `live` is every session id dsh lists. An empty `live` prunes nothing: it is
 * what a failed or not-yet-ready list looks like, and pruning on it would wipe every cost record.
 * Rows newer than `TURNS_GRACE_MS` stay whatever the list says. Answers how many sessions were
 * dropped; the file is rewritten only when that is more than none.
 */
export declare function pruneTurnRecords(dir: string, live: ReadonlySet<string>, now?: number): Promise<number>;
/** Per-session `/btw` asides; keyed by dsh session id; value is the session's aside ring. */
export declare const ASIDES_FILE: (d: string) => string;
/**
 * Load the persisted `/btw` asides. Pending entries are dropped: a pending aside never got its
 * answer, and the process that would have delivered it is gone after a restart, so restoring a
 * forever-spinner would be a lie. Entries missing the required fields are skipped.
 */
export declare function loadAsides(dir: string): Promise<Map<string, Array<AsideEntry>>>;
/** Save one session's aside ring (already capped by the caller); serialized read-modify-write. */
export declare function saveAsides(dir: string, sessionId: string, entries: Array<AsideEntry>): Promise<void>;
/** Why a log was or was not rewritten. `fine` loads; `healed` was rewritten and loads now;
 *  `unknown` is refused for a reason the plugin does not mend; `rolled-back` was rewritten, still
 *  refused, and the .bak was put back; `owned` was skipped because another process holds its
 *  write lock; `reseeded` was moved to .bak on the person's click and the session seeded again
 *  from its transcript (the old log's dsh-only rows, subagents, permissions, title, tool cards,
 *  notices and side questions, are in the .bak only). */
export type RepairVerdict = "fine" | "healed" | "unknown" | "rolled-back" | "owned" | "reseeded";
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
    did?: {
        droppedCalls: number;
        addedHead: boolean;
        closedCalls: number;
    };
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
export declare const SESSION_REPAIRS_FILE: (d: string) => string;
/** Load the repairs record. An unreadable or unparseable file reads as the empty default, and an
 *  entry missing `path`, `verdict` or `at` is skipped, so a hand-edited file cannot put a notice
 *  on screen for a log nobody can find. */
export declare function loadSessionRepairs(dir: string): Promise<SessionRepairsFile>;
/** Write the whole record; serialized behind the same chain as `recordRepair`. */
export declare function saveSessionRepairs(dir: string, next: SessionRepairsFile): Promise<void>;
/** Replace one session's entry; see `recordRepairs`. */
export declare function recordRepair(dir: string, id: string, record: SessionRepairRecord): Promise<void>;
/** Replace the entries of `records`, keyed by session id: read, set, write, serialized so two heals
 *  cannot lose each other's verdict. Each call reads and writes the whole record once, however many
 *  entries it carries. */
export declare function recordRepairs(dir: string, records: Record<string, SessionRepairRecord>): Promise<void>;
/** Load the saved openers. A non-string or blank value is skipped, so a hand-edited file cannot put a
 *  card on screen with nothing in it. */
export declare function loadStarters(dir: string): Promise<Map<string, string>>;
/** Save one opener, or drop it when the text is blank; serialized read-modify-write. */
export declare function saveStarter(dir: string, key: string, text: string | undefined): Promise<void>;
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
export declare function loadWorkspaceModels(dir: string): Promise<Map<string, WorkspaceModel>>;
/** Whether a turn's model is the workspace's to remember. A temporary side call is not, and nor is
 *  a dsh subagent child: it shares its parent's cwd, and writing its model and effort (a Sonnet
 *  review, say) moved the next new session in that workspace onto the child's choice. */
export declare const countsForWorkspaceMemory: (turn: {
    model: string | undefined;
    temporary: boolean | undefined;
    origin: string | undefined;
    /** The router the turn went through, when it did (`TurnRecord.via`). Its model is the router's
     *  name for something else, and remembered it replaced the workspace's Claude model: with the
     *  router off again, `sonnet` resolved to Claude Sonnet and the Fable the workspace ran was gone. */
    via?: string;
}) => boolean;
/** Save the model (and the mount and effort it ran on) for one cwd, or forget the row when `model`
 *  is undefined or blank. The row is replaced whole, so an absent effort clears a remembered one:
 *  a turn on the model's own default means "default" next time too. */
export declare function saveWorkspaceModel(dir: string, cwd: string, model: string | undefined, at?: number, provider?: string, effort?: string): Promise<void>;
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
/** The saved default, or undefined for none, a missing file or a row that lost its model. */
export declare function loadNewSessionDefault(dir: string): Promise<NewSessionDefault | undefined>;
/** Write the default, or clear it with undefined. The caller validates; this only stores. */
export declare const saveNewSessionDefault: (dir: string, value: NewSessionDefault | undefined) => Promise<void>;
export interface WorkspaceContextSizes {
    sizes: Record<string, number>;
    at: number;
}
/** `{ [cwd]: { sizes, at } }`; a row without a sizes object is skipped, and a size that is not a
 *  finite number is dropped rather than shown as a wrong figure. */
export declare function loadContextSizes(dir: string): Promise<Map<string, WorkspaceContextSizes>>;
/** Merge one turn's measurements into the row for `cwd`, or forget the row when `sizes` is
 *  undefined. Merged, not replaced: a resumed turn carries no instruction bundle and no skill
 *  catalog, and overwriting the row with what that one turn happened to contain would show the
 *  owner a zero for a block dsh really did send at the start of the session. */
export declare function saveContextSizes(dir: string, cwd: string, sizes: Record<string, number> | undefined, at?: number): Promise<void>;
/**
 * A replacer that masks the values of secret-looking environment variables (`*KEY`, `*TOKEN`,
 * `*SECRET`, `*PASSWORD`, `*_PASS`, `*PASSPHRASE`, `*CREDENTIAL`, eight characters or longer) as
 * `[redacted:NAME]`, and the password inside an address whatever the variable is called. One that is
 * also a plain word (`isWordy`) is masked only as `:password@`: elsewhere it is likely just the word.
 * Built once per adapter from its own environment; the Claude CLI inherits that environment, so a
 * `cat .env` or an echoed header would otherwise land verbatim in the session log.
 */
export declare function buildRedactor(env: Record<string, string | undefined>): (s: string) => string;
/** Tool activity as the Tune switch last set it; absent means the config default. */
export declare const TOOL_MODE_FILE: (d: string) => string;
/** The saved tool mode, or undefined when the file is missing, corrupt or names a mode this version
 *  does not know, so the caller keeps its config default. Never throws. */
export declare function loadToolMode(dir: string): Promise<ToolMode | undefined>;
/** Save the tool mode for the next dsh start to read back through `loadToolMode`. */
export declare const saveToolMode: (dir: string, mode: ToolMode) => Promise<void>;
/** Where each watched session's transcript stood when it was last read: `{ [dshSessionId]:
 *  { path, seen } }`, so a restart carries on where the watch left off instead of re-showing or
 *  skipping what landed meanwhile. */
export declare const WATCH_FILE: (d: string) => string;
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
export declare function loadWatches(dir: string): Promise<Map<string, WatchRecord>>;
/** Record where a session's watch has read up to. Queued behind any save already pending for
 *  `dir`, so saves land in the order they were called; the returned promise settles when this one
 *  has been written. Not `async`: callers leave the promise alone, and the one an async function
 *  makes would carry a failed save (a full disk) to nobody, which ends dsh. */
export declare function saveWatch(dir: string, sessionId: string, record: WatchRecord): Promise<void>;
/** The terminal mirror: whether the plugin copies exchanges from a terminal that picked this session
 *  up with `claude /resume` into the dsh session as they land. Off unless the owner turned it on,
 *  and a missing or unreadable file reads as off, so a fresh box does not get it by surprise: the
 *  mirror holds a dsh turn open while it fills, which can leave a typed prompt queued behind it.
 *  Carrying a session between dsh and a terminal does not depend on this and never did. Claude Code
 *  writes the transcript itself, so `/resume` sees dsh's turns, and opening a terminal session in dsh
 *  seeds it from that transcript. This flag only governs the live copy in one direction. */
export declare const TERMINAL_SYNC_FILE: (d: string) => string;
/** The saved choice, or undefined when there is none to read. Undefined rather than a value on a
 *  missing or corrupt file so the caller keeps its own default instead of having one asserted over
 *  it: the read is asynchronous, and answering `false` here overwrote a value set meanwhile. */
export declare function loadTerminalSync(dir: string): Promise<boolean | undefined>;
/** Save the terminal-mirror switch for the next dsh start to read back through `loadTerminalSync`. */
export declare const saveTerminalSync: (dir: string, enabled: boolean) => Promise<void>;
export {};
