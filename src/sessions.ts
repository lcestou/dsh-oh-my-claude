// Host half of "open a Claude Code session in dsh": lists the transcripts of a workspace and turns
// one into a cold dsh session whose id is the Claude session id, so the adapter resumes it as-is.
// Served under /dsh-oh-my-claude/*, guarded by dsh's own request policy (trusted host + login cookie).
// This is an I/O boundary: HTTP bodies, probe output and JSON files are decoded here.
import { loadSearchCache } from "./search-cache.js";
import type { SteerEditReply, TurnRecord } from "./adapter.js";
import type { SpawnModeInfo } from "./adapter/spawn-mode.js";
import { stringOf, isRec } from "./decode.js";
import { livingModelId } from "./model-ids.js";
import { execFile } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir, hostname } from "node:os";
import {
  chmod,
  readdir,
  readFile,
  realpath,
  writeFile,
  copyFile,
  stat,
  mkdir,
  rm,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { dirname, join } from "./host-path.js";
import {
  assistantMessageText,
  CLI_ECHO,
  lastModelOf,
  listTranscripts,
  foldTranscriptAt,
  readTranscript,
  settingsEvents,
  spaced,
  storedHolds,
  toSessionEvents,
} from "./transcript.js";
import type { FoldedTranscript, FoldedTurn } from "./transcript.js";
import { holdsAnyCall, storedCallIds } from "./recall-prompts.js";
import { StampedLru, stringBytes } from "./prompt-fold-cache.js";
import { shq, shqCommand, sshArgs } from "./process.js";
import { cliProblem } from "./cli-problem.js";
import type { CliProblem } from "./cli-problem.js";
import { dshFloor, latestRelease, profileFromPath, updateCommand, updateOffer } from "./update.js";
import type { UpdateOffer } from "./update.js";
import { stars } from "./stars.js";
import { ClaudeUpdater, newer } from "./claude-update.js";
import type { Exec } from "./claude-update.js";
import {
  classifyReach,
  joinWithKeyScript,
  loginUrlIn,
  reachScript,
  tailscaleStatus,
  validateTailnetJoin,
  wireguardPeers,
} from "./reach.js";
import type { Reach } from "./reach.js";
import { shellKey } from "./shell-choice.js";
import {
  NATIVE_SHELL_SCRIPT,
  SYSTEM_SCRIPT,
  cliPath,
  inWindowsHome,
  isNativeWindowsShell,
  unameIsWindows,
} from "./box-platform.js";
import { spawn } from "node:child_process";
import {
  childPath,
  eachLineAt,
  farCwd,
  homeAt,
  isEnoent,
  listDirsAt,
  localCrumbs,
  makeDirAt,
  linkTarget,
  readAt,
  transcriptDirName,
  writeAt,
} from "./remote-fs.js";
import type { FsBox } from "./remote-fs.js";
import type { TranscriptListItem } from "./transcript.js";
import { isMemoryName } from "./memory.js";
import { validateFolderRules } from "./box-folders.js";
import type { FolderRule } from "./box-folders.js";
import { mappedFolder } from "./adapter/config.js";
import { localSettingsRoot, repoRoot } from "./repo.js";
import { managedDir } from "./instructions.js";
import { asSessionId, asWorkspaceId, CLAUDE_UPDATERS, CLAUDE_UPDATE_TICK } from "./dsh.js";
import {
  deleteSshToken,
  readSshToken,
  THIS_BOX,
  startSshLogin,
  pollSshLogin,
  submitSshLoginCode,
} from "./ssh-login.js";
import type { LoginOutcome } from "./ssh-login.js";
import type {
  JsonValue,
  PluginContext,
  SessionPersistence,
  WorkspaceId,
  WorkspaceRegistry,
} from "./dsh.js";
import type { FallbackRecord, HookRun, LiveTask } from "./translator.js";
import { errorText } from "./process.js";
import type { SteerAttachment } from "./process.js";
import { currentLogVersion, loadSessionCatalog } from "./rows-probe.js";
import { failureShown, scopeNeedsDirText, serverText } from "./locale.js";
import { knownRefusal } from "./session-repair.js";
import { healLog, probeLoad, rawLogPath, sweepRefusedLogs } from "./session-heal.js";
import { pruneDeletedSessions } from "./state-prune.js";
import type { HealHost, RepairsSummary } from "./session-heal.js";
import type { ToolMode, ToolModeInfo } from "./rows-probe.js";
import { isPluginScope, pluginScopeNeedsCwd } from "./plugins.js";
import type { PluginScope } from "./plugins.js";
import type { PluginLoadError } from "./plugins.js";
import {
  CLAUDE_HOME,
  STATE_DIR,
  isCliHome,
  loadWorkspaceModels,
  trace,
  writeJson,
  resolveClaudeHome,
  replaceFile,
  serialQueue,
} from "./state.js";
import { boxProviderId } from "./accounts.js";
import type { Account } from "./accounts.js";
import { accountsRoutes, readAccounts } from "./routes/accounts.js";
import type { LocalMount } from "./routes/accounts.js";
import { EFFORTS_ALL } from "./adapter/catalog.js";
import type { CustomModel } from "./adapter/config.js";
import type { Route } from "./adapter/routing.js";
import { saveCustomModels } from "./adapter/custom-models.js";
import { cliTrue } from "./switches.js";
import { projectDirName } from "./adapter/transcript-watch.js";
import type {
  LoginNeed,
  PermissionModeInfo,
  PermissionModeReply,
  PermissionModeState,
  RewindReply,
  ContextUsageReply,
  SkillDoctorReply,
  WorkspaceDiffReply,
  PermissionReadoutReply,
  McpStatusReply,
  AsideEntry,
  AsidesReply,
  IdleReply,
  LiveTurnReply,
} from "./adapter/types.js";
import type { TurnsReply, LiveTurn } from "./adapter/turn.js";
import type { EventHub, OmcEvent } from "./events.js";
import { UNHANDLED } from "./routes/context.js";
import { transcriptsRoutes } from "./routes/transcripts.js";
import { filesRoutes } from "./routes/files.js";
import { settingsRoutes } from "./routes/settings.js";
import { testGateRoutes } from "./routes/test-gate.js";
import { subagentLimitsRoutes } from "./routes/subagent-limits.js";
import { memoryRoutes } from "./routes/memory.js";
import { trustRoutes } from "./routes/trust.js";
import { boxFoldersRoutes } from "./routes/box-folders.js";
import { statusProblem, statusRoutes } from "./routes/status.js";
import { acceptProgramRoutes } from "./routes/accept-program.js";
import type { AcceptReply } from "./adapter/accept-program.js";
import { controlsRoutes } from "./routes/controls.js";
import { tasksRoutes } from "./routes/tasks.js";
import { loadRoutes } from "./routes/load.js";
import type { LoadSource } from "./adapter/load.js";
import { notifyRoutes, PUSH_SW_PATH, servePushSw } from "./routes/notify.js";
import { secondOpinionRoutes } from "./routes/second-opinion.js";

const ROUTE_PREFIX = "/dsh-oh-my-claude";

/** This plugin's own key on globalThis, so a hot reload does not start a second heal sweep. */
const HEAL_SWEEP = Symbol.for("dsh-oh-my-claude.healSweep");

/** After the adapter's resume delay (10 s), so the boot's wakes run first and take the wake
 *  path's heal for the one session the sweep cannot reach. */
const HEAL_SWEEP_DELAY_MS = 15_000;

/** This plugin's own key on globalThis, so a second registration does not warm the lists again. */
const LIST_WARM = Symbol.for("dsh-oh-my-claude.listWarm");

/** After the heal sweep has started, so a boot's wakes and the sweep go first. */
const LIST_WARM_DELAY_MS = 20_000;

/** How long a thinking figure counts as current. The CLI sends one frame per delta while the model
 *  thinks, so anything older than a beat or two means it stopped and the status row should stop
 *  saying so. Generous enough to survive a slow delta, short enough that the word does not linger. */
const BODY_LIMIT = 64 * 1024;

/** Longest selected passage `POST /side-questions` passes on; matches QUOTE_MAX in client/selection.ts. */
const SELECTION_QUOTE_MAX = 4000;

/** An imported transcript is a whole conversation, not a form field: megabytes, not kilobytes. */
const IMPORT_LIMIT = 32 * 1024 * 1024;

/** A search hit, joined to its transcript's listing metadata for the title and modification time. */
export interface SearchHit {
  id: string;
  title: string;
  modifiedAt: number;
  cwd?: string;
  count: number;
  when: number;
  role: "user" | "assistant";
  snippet: string;
}

/** How many transcript files one scan reads and parses. grep already narrowed the list to files
 *  that mention the query, but a query can still match hundreds, and reading them all holds them
 *  all in memory at once; 400 keeps one scan well under the cost of reading every transcript. */
const SEARCH_MAX_FILES = 400;

/** Maximum hits returned per search; more matches are dropped and the reply flags this via `truncated`. */
const SEARCH_LIMIT = 100;

/**
 * The files among `files` that mention `word`, case-insensitively: what `grep -ilF` answers, for
 * a box that has no grep (a Windows host). A file that cannot be read is left out.
 *
 * shortcut: reads every listed transcript to its end, one at a time, and the scan after it reads
 * the matches a second time. Fine for the hundreds of files a box holds; stop at the first match
 * if a Windows box with thousands of transcripts makes search slow.
 */
async function filesMentioning(files: ReadonlyArray<string>, word: string): Promise<Array<string>> {
  const needle = word.toLowerCase();
  const found: Array<string> = [];

  for (const file of files) {
    let mentions = false;

    // By lines, so a long transcript does not hold the event loop while it is read.
    await eachLineAt({}, file, (line) => {
      mentions ||= line.toLowerCase().includes(needle);
    }).catch(() => {});

    if (mentions) {
      found.push(file);
    }
  }

  return found;
}

/** Answer an HTTP request as JSON with a no-store cache header. Every route in this file replies
 *  through it, so no browser or proxy can hand back a stale answer for a state that changes under
 *  it, such as a session list or a login. */
const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
};

/** The JSON replier the route groups are handed; any value JSON.stringify takes goes out. */
export type JsonReply = typeof json;

/** Any JSON object, as a request body or a stored file decodes to. */
type JsonObject = Record<string, JsonValue>;

/** True only for a non-null, non-array object, so a decoded JSON body that is an array or null is
 *  treated as empty rather than read by key. */
const isJsonObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Parse a JSON request body, capped at `limit` bytes. A non-object body reads as an empty object. */
export const readBody = (req: IncomingMessage, limit = BODY_LIMIT): Promise<JsonObject> =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Array<Buffer> = [];
    req.on("data", (c: Buffer) => {
      size += c.length;

      if (size <= limit) {
        chunks.push(c);

        return;
      }

      reject(new Error("body too large"));
      req.destroy();
    });
    req.on("end", () => {
      try {
        const parsed: unknown = chunks.length
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : {};

        resolve(isJsonObject(parsed) ? parsed : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });

/** Narrows an unknown value to a string only when it passes the memory-name rules; anything else
 *  stays unknown, so the caller refuses it rather than using a name it would later reject. */
const validMemoryName = (name: unknown): name is string =>
  typeof name === "string" && isMemoryName(name);

/** Narrows an unknown value to a string only when it is a 36-character lowercase-hex UUID; a
 *  malformed id fails closed and is refused rather than used as a session id. */
const validId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);

/** A dsh session id as the repairs record keys it: the uuid, with dsh's `session-` prefix or
 *  without (a child agent's id has none). The reseed route takes this form, since its record is
 *  keyed by the dsh id rather than the transcript's. */
const validDshId = (id: unknown): id is string =>
  typeof id === "string" && /^(session-)?[0-9a-f-]{36}$/.test(id);

/** What parseSettingsText hands back: the object, or why the text is not one. */
export type ParsedSettings =
  | { value: JsonObject; error?: undefined }
  | { error: string; value?: undefined };

/** settings.json must be one JSON object; anything else Claude Code would reject or ignore. */
export function parseSettingsText(text: unknown): ParsedSettings {
  if (typeof text !== "string") {
    return { error: "text must be a string" };
  }

  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "invalid JSON" };
  }

  if (!isJsonObject(value)) {
    return { error: "settings.json must be a JSON object" };
  }

  return { value };
}

/** Why a command failed, for the panel: what it printed on stderr, else node's own reason. Node
 *  words a non-zero exit and a timeout as `Command failed:` plus the whole command line, and that
 *  line can hold a key or an MCP server's token, so those two name only the program. */
export function failureText(
  cmd: string,
  e: { message: string; code?: string | number | null; killed?: boolean },
  stderr: string,
): string {
  const own = typeof e.code === "string" ? e.message : `Command failed: ${cmd}`;

  return (stderr.trim() || (e.killed && e.code === null ? `${own} (timed out)` : own)).slice(
    0,
    300,
  );
}

/**
 * One command's stdout, and the failure text when it did not exit 0 (`failureText`). Stdout is kept on a failure too: `claude auth
 * status` prints its JSON and exits 1 on a logged-out box, and an ssh script exits with its last
 * command's status, so a combined probe that ends in it used to lose every answer before it.
 * `exit` is the status the command exited with, and absent when it never exited on its own (killed
 * by the timeout, never started): grep's 1 is "no match", which a timeout's empty stdout is not.
 * `missing` is set when `cmd` itself was not found (ENOENT), which callers tell apart from a CLI
 * that ran and said no.
 * `input` goes to its stdin, for a value the process list must not show.
 */
const run = (
  cmd: string,
  args: Array<string>,
  env?: NodeJS.ProcessEnv,
  cwd?: string,
  timeout = 8000,
  input?: string,
): Promise<{ out: string; error?: string; exit?: number; missing?: true }> =>
  new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout, windowsHide: true, env, cwd }, (e, out, err) => {
      if (!e) {
        resolve({ out, exit: 0 });

        return;
      }

      const error = failureText(cmd, e, err);

      if (e.code === "ENOENT") {
        resolve({ out, error, missing: true });

        return;
      }

      resolve(
        typeof e.code === "number" && !e.killed ? { out, error, exit: e.code } : { out, error },
      );
    });

    if (input !== undefined) {
      // A command that ends before it reads makes the write fail; its exit already says why.
      child.stdin?.on("error", () => {});
      child.stdin?.end(input);
    }
  });

/** A file at the plugin's root. Source runs from src/, the tsc build from lib/server/, so the
 *  root is one or two levels up: try the nearer first and fall back to the farther. */
const readPluginFile = (name: string): Promise<string> =>
  readFile(new URL(`../${name}`, import.meta.url), "utf8").catch(() =>
    readFile(new URL(`../../${name}`, import.meta.url), "utf8"),
  );

const packageJsonText = await readPluginFile("package.json");
const packageJson: unknown = JSON.parse(packageJsonText);

/** The lowest dsh this build runs on, off its own peer range; reported on `/status`. */
const DSH_FLOOR = dshFloor(packageJsonText);

const PLUGIN_VERSION =
  isJsonObject(packageJson) && typeof packageJson.version === "string" ? packageJson.version : "";

const PLUGIN_NAME =
  isJsonObject(packageJson) && typeof packageJson.name === "string" ? packageJson.name : "";

/** Mirrors bugs.url in package.json; the report's Open issue link. */
const ISSUES_URL = "https://github.com/lcestou/dsh-oh-my-claude/issues/new";

/** How many releases the Settings card lists; the rest is a link to the file on GitHub. The card's
 *  summary line in `src/client/index.tsx` says "five", so a change here changes that too. */
const CHANGELOG_RELEASES = 5;

/** The one `dsh plugin ... update` line for this install; the profile is read off this file's path.
 *  Undefined under DSH Desktop, which updates plugins from its own Plugins page, so the pill offers
 *  that page and no command. */
const UPDATE_COMMAND = updateCommand(PLUGIN_NAME, profileFromPath(import.meta.url));

/** The box-wide booleans and non-negative numbers under `hints.json`: one-time hints and the
 *  settings switches. Only `true` and finite non-negative numbers are kept, so a missing or
 *  unreadable file reads as every switch at its default. */
export async function readHints(hintsPath: string): Promise<Record<string, boolean | number>> {
  // One stat per read instead of a read and a parse: the file is asked for once a second by the
  // steer card's poll and every three by the update card's, and it changes only when a switch is
  // flipped. A stamp that has not moved answers from memory; a hand edit moves it and is seen.
  const stamp = await hintsStamp(hintsPath);
  const cached = hintsCache.get(hintsPath);

  // A copy each time, as the old read built a fresh object: a caller that edits its answer must
  // not edit the cache.
  if (cached && cached.stamp === stamp) {
    return { ...cached.value };
  }

  const parsed: unknown =
    stamp === ""
      ? null
      : await readFile(hintsPath, "utf8")
          .then((t): unknown => JSON.parse(t))
          .catch(() => null);

  const out: Record<string, boolean | number> = {};

  if (isJsonObject(parsed)) {
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) {
        out[k] = true;
      } else if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        out[k] = v;
      }
    }
  }

  hintsCache.set(hintsPath, { stamp, value: out });

  return { ...out };
}

/** The last parse of each hints file, keyed by path, with the stamp it was read at. `updateHints`
 *  refreshes it after every write, since two writes inside one clock tick share an mtime. */
const hintsCache = new Map<string, { stamp: string; value: Record<string, boolean | number> }>();

/**
 * A hints file's mtime, size and inode, or "" when it cannot be stat'ed. The mtime moves only once
 * per clock tick, a few milliseconds here, so a write landing in the tick of the last read kept its
 * old answer: the memory-gate suite saw `{}` after writing `{"memoryGateOn":true}` about one run in
 * three (2026-12-04). The size or, for an atomic rename, the inode moves with it.
 */
const hintsStamp = (path: string): Promise<string> =>
  stat(path)
    .then((st) => `${st.mtimeMs}:${st.size}:${st.ino}`)
    .catch(() => "");

let hintsChain: Promise<unknown> = Promise.resolve();

/**
 * Apply one patch to the hints store, serialized against every other patch.
 *
 * The store is read-modify-write, and two requests that overlap both read the file before either
 * writes it: the second write then puts back a map from before the first, and every key the first
 * added is gone. That is not theoretical. A run of rapid switch changes on 2026-09-17 left the
 * file holding one key out of eight. Requests queue here instead, and the write goes through
 * `writeJson` so a crash mid-write cannot truncate the file either.
 *
 * `true` and finite non-negative numbers are kept; `false` and `null` drop the key, which is how a
 * switch returning to its default clears itself. Anything else is ignored, key names included.
 */
export function updateHints(
  hintsPath: string,
  patch: Record<string, unknown>,
): Promise<Record<string, boolean | number>> {
  const next = hintsChain.then(async () => {
    const current = await readHints(hintsPath);
    const merged = { ...current };

    for (const [k, v] of Object.entries(patch)) {
      // A letter first keeps `__proto__` and friends out. The rest is anything without whitespace:
      // a scoped key ends in a model id (`hideModel:claude-code-lilly:claude-opus-5`), and an id may
      // hold a slash, an at sign or the CLI's `[1m]` mark and run to 200 characters. A narrower
      // rule dropped those keys in silence, so the switch for such a model flipped back on.
      if (!/^[a-zA-Z]\S{0,300}$/.test(k)) {
        continue;
      }

      if (v === true) {
        merged[k] = true;
      } else if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        merged[k] = v;
      } else if (v === false || v === null) {
        delete merged[k];
      }
    }

    await writeJson(hintsPath, merged);
    hintsCache.set(hintsPath, { stamp: await hintsStamp(hintsPath), value: merged });

    return merged;
  });

  // The chain must survive a failed patch, or one unwritable moment stops every later write.
  hintsChain = next.catch(() => {});

  return next;
}

/** A newer release on npm than the one running: the command that brings it in, or the dsh it needs
 *  when this box's is older (`updateOffer`). Only this box asks: a remote dsh box answers its own
 *  `/status` from its own copy. The Update notice switch (`updateCheckOff` in the hints store)
 *  turns the read off entirely, not just the pill. */
async function pluginUpdate(
  hintsPath: string,
  dsh: string | null | undefined,
): Promise<UpdateOffer | undefined> {
  if (!PLUGIN_NAME || !PLUGIN_VERSION) {
    return undefined;
  }

  if ((await readHints(hintsPath)).updateCheckOff === true) {
    return undefined;
  }

  return updateOffer(PLUGIN_VERSION, await latestRelease(PLUGIN_NAME), dsh, UPDATE_COMMAND);
}

/** The repo's star count for the nudge in Settings, this box only. The dismiss flag (`starOff` in
 *  the hints store) turns the read off, so a person who hid the line pays no GitHub call. */
async function pluginStars(hintsPath: string): Promise<number | undefined> {
  if ((await readHints(hintsPath)).starOff === true) {
    return undefined;
  }

  return stars();
}

const MAX_BOXES = 20;

/** Another dsh server this panel can hop to; `token` is that box's dsh launch token. */
export interface Box {
  name: string;
  url: string;
  token?: string;
}

/** What validateBoxes hands back: the cleaned list, or why the input is not one. */
export type ValidatedBoxes =
  | { boxes: Array<Box>; error?: undefined }
  | { error: string; boxes?: undefined };

/**
 * The saved list of other dsh servers ("boxes"), each running this plugin with its own Claude
 * Code login. The browser hops between them; nothing is proxied. `token` is that box's dsh launch
 * token, kept so a browser without its cookie can still open it (same trick as the NPM proxy).
 */
export function validateBoxes(input: unknown): ValidatedBoxes {
  if (!Array.isArray(input)) {
    return { error: "boxes must be an array" };
  }

  if (input.length > MAX_BOXES) {
    return { error: serverText("boxesMax", { n: String(MAX_BOXES) }) };
  }

  const boxes: Array<Box> = [];
  const seen = new Set<string>();

  for (const raw of input) {
    const b = isJsonObject(raw) ? raw : {};
    const name = (stringOf(b.name) ?? "").trim();

    const url = (stringOf(b.url) ?? "").trim().replace(/\/+$/, "");

    const token = (stringOf(b.token) ?? "").trim();

    if (!name || name.length > 40) {
      return { error: serverText("boxNameLength") };
    }

    let parsed: URL;

    try {
      parsed = new URL(url);
    } catch {
      return { error: serverText("boxAddress", { name }) };
    }

    if (!/^https?:$/.test(parsed.protocol)) {
      return { error: serverText("boxAddress", { name }) };
    }

    if (token.length > 200) {
      return { error: serverText("boxTokenLong", { name }) };
    }

    if (seen.has(url)) {
      return { error: serverText("boxAddressTwice", { name }) };
    }

    seen.add(url);
    const box: Box = { name, url };

    if (token) {
      box.token = token;
    }

    boxes.push(box);
  }

  return { boxes };
}

/** Read the local boxes file and return the validated list, or [] when it is missing, corrupt or
 *  not an array, so a box list never throws on a gone or malformed file. */
async function readBoxes(path: string): Promise<Array<Box>> {
  try {
    const v = validateBoxes(JSON.parse(await readFile(path, "utf8")));

    return v.boxes ?? [];
  } catch {
    return [];
  }
}

/** A remote host this plugin drives Claude Code on over SSH. `name` labels it in the picker; `host`
 * is the ssh target (`[user@]host` or an `~/.ssh/config` alias). Stored in the plugin's own state,
 * so a box is added from the panel, never by hand-editing dsh config. */
export interface SshBox {
  name: string;
  host: string;
  /** How the host is reached, when it is a tunnel address rather than a plain ssh host. */
  via?: "tailscale" | "wireguard";
  /** Folders of this PC the box has under another path; absent when there are none. */
  folders?: Array<FolderRule>;
}

/** The provider id a box mounts under: `claude-code-<slug of name>`, so each box is an independent
 * instance with its own login, state and process registry, the way a hand-written mount would be. */
export function sshBoxProviderId(name: string): string {
  return boxProviderId(name);
}

/** What validateSshBoxes hands back: the cleaned list, or why the input is not one. */
export type ValidatedSshBoxes =
  | { boxes: Array<SshBox>; error?: undefined }
  | { error: string; boxes?: undefined };

/** Coerces each entry to a plain object and returns a structured error instead of throwing,
 *  enforcing the box-count cap and per-box name and host rules. */
export function validateSshBoxes(input: unknown): ValidatedSshBoxes {
  if (!Array.isArray(input)) {
    return { error: "SSH boxes must be an array" };
  }

  if (input.length > MAX_BOXES) {
    return { error: serverText("sshBoxesMax", { n: String(MAX_BOXES) }) };
  }

  const boxes: Array<SshBox> = [];
  const ids = new Set<string>();
  const hosts = new Set<string>();

  for (const raw of input) {
    const b = isJsonObject(raw) ? raw : {};
    const name = (stringOf(b.name) ?? "").trim();
    const host = (stringOf(b.host) ?? "").trim();

    if (!name || name.length > 40) {
      return { error: serverText("sshBoxNameLength") };
    }

    // The name has to slug to a non-empty, unique provider id, else two boxes would collide on one
    // instance. `[user@]host[:port]` and config aliases only; no shell metacharacters near ssh.
    const id = sshBoxProviderId(name);

    if (id === "claude-code-") {
      return { error: serverText("boxNameLetters", { name }) };
    }

    if (ids.has(id)) {
      return { error: serverText("boxNameTwice", { name }) };
    }

    if (!host || host.length > 200) {
      return { error: serverText("boxHostLength", { name }) };
    }

    if (!/^[A-Za-z0-9][A-Za-z0-9._@:%+-]*$/.test(host)) {
      return { error: serverText("boxHostChars", { name }) };
    }

    if (hosts.has(host)) {
      return { error: serverText("boxHostTwice", { name, host }) };
    }

    ids.add(id);
    hosts.add(host);
    const via = b.via === "tailscale" || b.via === "wireguard" ? b.via : undefined;
    const folders = validateFolderRules(b.folders ?? []);

    if (folders.error !== undefined) {
      return { error: folders.error };
    }

    const box: SshBox = { name, host };

    if (via !== undefined) {
      box.via = via;
    }

    if (folders.rules.length > 0) {
      box.folders = folders.rules;
    }

    boxes.push(box);
  }

  return { boxes };
}

/** `boxes` with the folder rules each host has in `before`. A box list never carries rules of its
 *  own: they have their own save (`PUT /box-folders`), so an old tab's list cannot undo one. */
const keepingFolders = (
  boxes: ReadonlyArray<SshBox>,
  before: ReadonlyArray<SshBox>,
): Array<SshBox> =>
  boxes.map(({ folders: _sent, ...box }) => {
    const folders = before.find((b) => b.host === box.host)?.folders;

    return folders === undefined ? box : { ...box, folders };
  });

/** Read the SSH-boxes file and return the validated list, or [] when it is missing or corrupt, so
 *  a box list never throws on a gone or malformed file. */
export async function readSshBoxes(path: string): Promise<Array<SshBox>> {
  try {
    const v = validateSshBoxes(JSON.parse(await readFile(path, "utf8")));

    return v.boxes ?? [];
  } catch {
    return [];
  }
}

/** A dsh workspace this plugin points at a directory on an SSH box. dsh stores and stat-checks local
 * paths only, so each remote workspace owns an empty local placeholder dir that dsh adopts as an
 * ordinary workspace (`path`); at spawn the ssh spawner swaps `path` for `remoteCwd` on `host`, so the
 * far `claude` runs in the real remote directory. No file mirror: the remote Claude reads the box's
 * own files. Stored in the plugin's own state, added from the panel. */
export interface RemoteWorkspace {
  name: string;
  host: string;
  remoteCwd: string;
  /** Canonical local placeholder path dsh stores as the workspace cwd; the spawner's match key. */
  path: string;
  workspaceId: string;
}

/** A slug safe as one path segment: lowercase alnum, other runs to one dash, bounded. */
export const slugForDir = (s: string): string => {
  const base =
    s
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, "-")
      .replaceAll(/^-+|-+$/g, "")
      .slice(0, 48) || "x";

  // Two long cwds sharing a 48-char prefix would collide onto one workspace dir; when the slug
  // was actually truncated, suffix a hash of the full string so distinct inputs stay distinct.
  if (base.length < 48) {
    return base;
  }

  let h = 0x81_1c_9d_c5;

  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01_00_01_93);
  }

  return `${base}-${(h >>> 0).toString(36)}`;
};

/** What the add form sends; cleaned or rejected before a placeholder or workspace is made. */
export type ValidatedRemoteWorkspace =
  | { value: { name: string; host: string; remoteCwd: string }; error?: undefined }
  | { error: string; value?: undefined };

/** Clean an add-workspace form into a name, host and absolute remote path, or a structured error,
 *  so a bad name or relative path cannot seed a placeholder directory. */
export function validateRemoteWorkspaceInput(input: unknown): ValidatedRemoteWorkspace {
  const b = isJsonObject(input) ? input : {};
  const name = (stringOf(b.name) ?? "").trim();
  const host = (stringOf(b.host) ?? "").trim();
  const remoteCwd = (stringOf(b.remoteCwd) ?? "").trim();

  if (!name || name.length > 40) {
    return { error: serverText("remoteName") };
  }

  if (!host || host.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._@:%+-]*$/.test(host)) {
    return { error: serverText("remoteHost") };
  }

  // remoteCwd is single-quoted into a remote `cd`, so a newline or NUL is the only break-out risk;
  // require an absolute path since a quoted `~` does not expand.
  if (!remoteCwd || remoteCwd.length > 4096) {
    return { error: serverText("remotePath") };
  }

  if (/[\n\r\0]/.test(remoteCwd)) {
    return { error: serverText("remotePathChars") };
  }

  if (!remoteCwd.startsWith("/")) {
    return { error: serverText("remotePathAbsolute") };
  }

  return { value: { name, host, remoteCwd } };
}

/** Read the placeholder-workspaces file and return its rows, or [] when it is missing, corrupt or
 *  not an array, so a reconcile never throws on a gone or malformed file. */
export async function readRemoteWorkspaces(path: string): Promise<Array<RemoteWorkspace>> {
  try {
    const raw: unknown = JSON.parse(await readFile(path, "utf8"));

    if (!Array.isArray(raw)) {
      return [];
    }

    const rows: ReadonlyArray<unknown> = raw;
    const out: Array<RemoteWorkspace> = [];

    for (const r of rows) {
      const b = isJsonObject(r) ? r : {};
      const name = stringOf(b.name) ?? "";
      const host = stringOf(b.host) ?? "";
      const remoteCwd = stringOf(b.remoteCwd) ?? "";
      const p = stringOf(b.path) ?? "";
      const workspaceId = stringOf(b.workspaceId) ?? "";

      if (name && host && remoteCwd && p && workspaceId) {
        out.push({ name, host, remoteCwd, path: p, workspaceId });
      }
    }

    return out;
  } catch {
    return [];
  }
}

/** The file, minus every row whose dsh workspace is gone. dsh's registry owns which workspaces
 *  exist (the sidebar's trash deletes there and never here), so a row the registry no longer
 *  lists is a ghost: dropped, its placeholder removed, the file rewritten. Without a registry (a
 *  dsh that lacks the service, or a request before it mounts) the file is answered as it is. */
export async function syncRemoteWorkspaces(
  path: string,
  reg: Pick<WorkspaceRegistry, "get"> | undefined,
  log: (level: string, msg: string) => void = () => {},
): Promise<{ workspaces: Array<RemoteWorkspace>; dropped: Array<RemoteWorkspace> }> {
  const rows = await readRemoteWorkspaces(path);

  if (!reg) {
    return { workspaces: rows, dropped: [] };
  }

  // SAFETY: workspaceId came from registry.create and is stored verbatim; get() answers undefined
  // for an id it does not know, which is the whole test.
  const dropped = rows.filter((w) => reg.get(asWorkspaceId(w.workspaceId)) === undefined);

  if (dropped.length === 0) {
    return { workspaces: rows, dropped };
  }

  const workspaces = rows.filter((w) => !dropped.includes(w));
  await writeJson(path, workspaces, { pretty: true });

  for (const w of dropped) {
    await rm(w.path, { recursive: true, force: true }).catch(() => {});
    log("info", `remote workspace ${w.name} on ${w.host} dropped: dsh no longer lists it`);
  }

  return { workspaces, dropped };
}

/** The instance whose local spawns take this box's panel login. */
const DEFAULT_PROVIDER = "claude-code";

/** `authMethod` a status reports when the login is a token the panel minted, not the CLI's own. */
export const PANEL_TOKEN = "panel token";

/** What a box's `/status` reports; the panel shows these fields as pills. */
export interface RuntimeStatus {
  host: string;
  plugin: string;
  binary: string | null;
  version: string | null;
  error?: string;
  configDir: string;
  loggedIn: boolean;
  authMethod: string | null;
  email?: string | null;
  projectsDirectory?: string | null;
  /** For an SSH box: why it did not answer, sorted so the row can name the fix (reach.ts). */
  reach?: Reach;
  /** This box's CLI is not installed or cannot start (`cliProblem`). */
  problem?: CliProblem;
  /** This box's OS, so the Boxes row offers the install command it needs and the Shell choice. An
   *  SSH box has it only when it is a Windows PC. */
  platform?: NodeJS.Platform;
  /** A newer plugin release on npm, and the command that installs it, or the dsh it needs when
   *  this box's dsh is older (then no `update`). DSH Desktop gets `latest` alone: its CLI has no
   *  command for the pill to copy, so the pill opens dsh's Plugins page. This box only. */
  latest?: string;
  update?: string;
  needsDsh?: string;
  /** GitHub stargazers_count for this repo; absent when offline, rate-limited or dismissed. This box only. */
  stars?: number;
  /** Session logs the plugin healed, could not heal, or rolled back since the last dismissal. */
  sessionRepairs?: RepairsSummary;
  /** Claude processes still running on the box; they answer on the login they loaded at start. */
  running?: number;
  /** The dsh this plugin is loaded beside, and the lowest dsh this build runs on. This box only. */
  dsh?: string | null;
  dshFloor?: string | null;
}

/** `classifyReach`, after asking a box that let ssh in but could not follow a POSIX command whether it
 *  runs cmd or PowerShell. */
async function settleReach(
  host: string,
  code: number | null,
  err: string,
  out: string,
): Promise<Reach> {
  const reach = classifyReach(code, err, out);

  if (reach.stage !== "shell" && reach.stage !== "no-cli") {
    return reach;
  }

  const said = await run("ssh", sshArgs(host, NATIVE_SHELL_SCRIPT));
  const native = isNativeWindowsShell(said.out);

  if (native) {
    // The shared connection keeps the shell it started with: left open, a Refresh after the user
    // followed the hint would still find the old one.
    await run("ssh", ["-O", "exit", ...sshArgs(host, "true")]);
  }

  return classifyReach(code, err, out, native);
}

/**
 * One ssh to the box, kept apart from `run` because the stage needs the exit code as well as the
 * text: 255 is ssh's own failure, anything else is the far shell's.
 */
const probeReach = (host: string, command: string, timeout = 12_000): Promise<Reach> =>
  new Promise((resolve) => {
    execFile(
      "ssh",
      sshArgs(host, reachScript(command)),
      { timeout, windowsHide: true },
      (e, out, err) => {
        // execFile's error carries the child's exit code as `code` when it exited.
        const code = e && typeof e.code !== "number" ? null : Number(e?.code ?? 0);
        resolve(settleReach(host, code, err, out));
      },
    );
  });

/** One probe's outcome: the decoded body, or why the box could not be reached. */
export type Probe<T> = { ok: true; status: T } | { ok: false; error: string };

/** The subset of fetch the probe uses, so tests can hand in a fake. */
export type FetchLike = (
  url: string,
  init: { headers?: Record<string, string>; redirect: "manual"; signal: AbortSignal },
) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
  body?: ReadableStream<Uint8Array> | null;
}>;

/** The most of another box's reply probeBox reads. A status is a few KB, but `sessions?all=1` lists
 *  every transcript at about 250 bytes each, and a busy box already has 2,000 (500 KB, 2026-11-25),
 *  so the cap leaves that list room to grow while still stopping a host that streams without end. */
export const PROBE_REPLY_MAX = 16 * 1024 * 1024;

/**
 * A reply's text read through a byte cap, so a host that streams without end cannot fill dsh-web's
 * memory. Throws once the reply passes `max` bytes, cancelling the rest of the stream. A reply with
 * no stream (a test double) falls back to `text()` and is checked after the read.
 */
export async function cappedText(
  r: { text(): Promise<string>; body?: ReadableStream<Uint8Array> | null },
  max = PROBE_REPLY_MAX,
): Promise<string> {
  const tooBig = () => new Error(serverText("boxReplyBig", { mb: String(max / 1_048_576) }));

  if (!r.body) {
    const text = await r.text();

    if (Buffer.byteLength(text) > max) {
      throw tooBig();
    }

    return text;
  }

  const reader = r.body.getReader();
  const parts: Array<Uint8Array> = [];
  let size = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    size += value.byteLength;

    if (size > max) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }

    parts.push(value);
  }

  return Buffer.concat(parts).toString("utf8");
}

/** Fetch options the probe builds, extended with optional method/body for proxy routes. */
interface ProbeFetchOpts {
  headers?: Record<string, string>;
  redirect: "manual";
  signal: AbortSignal;
  method?: string;
  body?: string;
}

/** Take only the name=value part of a set-cookie header, dropping the path and expiry, so a launch
 *  token rides the cookie and nothing else reaches the plugin. */
const cookieOf = (r: { headers: { get(name: string): string | null } }) =>
  (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

/**
 * Log into a box like a browser would (dsh's `/?token=` sets the auth cookie; an NPM-style proxy
 * redirects to that URL by itself) and read its plugin status. Never throws: the panel shows why.
 */
export async function probeBox(
  box: Box,
  fetchImpl: FetchLike = fetch,
  path = "status",
  init?: { method?: string; body?: string },
): Promise<Probe<JsonObject>> {
  const { url, token } = box;
  const signal = AbortSignal.timeout(path === "status" ? 6000 : 12_000);

  /** Fetch the box's plugin route with the login cookie and any proxy method or body attached, so
   *  the same call works with or without a token-injecting proxy in front. */
  const status = (cookie: string) => {
    const fetchHeaders: Record<string, string> = {};

    if (cookie) {
      fetchHeaders.cookie = cookie;
    }

    if (init?.body !== undefined) {
      fetchHeaders["content-type"] = "application/json";
    }

    const opts: ProbeFetchOpts = { redirect: "manual", signal };

    if (Object.keys(fetchHeaders).length) {
      opts.headers = fetchHeaders;
    }

    if (init?.method !== undefined) {
      opts.method = init.method;
    }

    if (init?.body !== undefined) {
      opts.body = init.body;
    }

    return fetchImpl(`${url}/dsh-oh-my-claude/${path}`, opts);
  };

  try {
    let cookie = "";

    if (token) {
      cookie = cookieOf(
        await fetchImpl(`${url}/?token=${encodeURIComponent(token)}`, {
          redirect: "manual",
          signal,
        }),
      );
    }

    let r = await status(cookie);

    if (!cookie && (r.status === 401 || (r.status >= 300 && r.status < 400))) {
      // A token-injecting proxy answers the front page with a redirect or a tiny page whose
      // only job is to navigate to /?token=…; take the token from either and log in with it.
      const front = await fetchImpl(`${url}/`, { redirect: "manual", signal });

      const hint =
        (front.headers.get("location") ?? "") +
        (front.status === 200 ? (await cappedText(front)).slice(0, 4000) : "");

      const found = /[?&]token=([A-Za-z0-9_.~-]+)/.exec(hint);

      if (found) {
        cookie = cookieOf(
          await fetchImpl(`${url}/?token=${found[1]}`, { redirect: "manual", signal }),
        );
        r = await status(cookie);
      }
    }

    if (r.status === 401 || r.status === 403) {
      return { ok: false, error: serverText("boxNeedsToken") };
    }

    if (r.status === 404) {
      return { ok: false, error: serverText("boxNeedsPlugin") };
    }

    if (!r.ok) {
      return { ok: false, error: serverText("boxStatus", { status: String(r.status) }) };
    }

    // The body is another instance of this plugin answering the same route with a JSON object;
    // the caller reads only the fields that route publishes, each checked.
    const answer: unknown = JSON.parse(await cappedText(r));

    return isJsonObject(answer)
      ? { ok: true, status: answer }
      : { ok: false, error: serverText("boxNotPlugin") };
  } catch (error) {
    // A page where the plugin's JSON should be: another program answers at that address.
    if (error instanceof SyntaxError) {
      return { ok: false, error: serverText("boxNotPlugin") };
    }

    const cause =
      error instanceof Error && error.cause instanceof Error ? error.cause.message : undefined;

    const timedOut = error instanceof Error && error.name === "TimeoutError";
    const text = (cause ?? errorText(error)).slice(0, 200);

    // `fetch` hangs the socket's own words (ECONNREFUSED, a DNS miss) on `cause`; bare, they do not
    // say it is the box that is silent.
    return {
      ok: false,
      error: cause !== undefined || timedOut ? serverText("boxNoAnswer", { detail: text }) : text,
    };
  }
}

/** The login half of `claude auth status` output. */
export interface AuthStatus {
  loggedIn: boolean;
  authMethod: string | null;
  email?: string | null;
  projectsDirectory?: string | null;
  /** When the stored claude.ai sign-in ends, in epoch ms (`loginExpiresAt`, CLI 2.1.318). Absent
   *  on an older CLI, an API-key login, or a date that does not parse. */
  loginEndsAt?: number;
}

/** The login half of `claude auth status` output, tolerant of an older CLI printing prose. */
export function authFromStatus(text: string): AuthStatus {
  try {
    const parsed: unknown = JSON.parse(text);
    const j = isJsonObject(parsed) ? parsed : {};

    const auth: AuthStatus = {
      loggedIn: j.loggedIn === true,
      authMethod: typeof j.authMethod === "string" ? j.authMethod : null,
      email: typeof j.email === "string" ? j.email : null,
      projectsDirectory: typeof j.projectsDirectory === "string" ? j.projectsDirectory : null,
    };

    const ends = typeof j.loginExpiresAt === "string" ? Date.parse(j.loginExpiresAt) : Number.NaN;

    if (Number.isFinite(ends)) {
      auth.loginEndsAt = ends;
    }

    return auth;
  } catch {
    return { loggedIn: /logged in/i.test(text) && !/not logged in/i.test(text), authMethod: null };
  }
}

/** Which box and which login the usage belongs to; the CLI call is cached ten minutes. */
export interface AccountIdentity {
  host: string;
  email: string | null;
  loggedIn: boolean;
  /** When this login ends, when the CLI says (`AuthStatus.loginEndsAt`). */
  loginEndsAt?: number;
  /** Set when the CLI itself did not answer: not installed, or installed and unable to start. */
  problem?: CliProblem;
}

/** Per config dir: a second plugin instance has its own login, so its own answer. */
const identityCache = new Map<string, { at: number; value: AccountIdentity }>();

/** A panel login or logout changed who a box is: the next ask reads the CLI again. */
export function forgetIdentity(): void {
  identityCache.clear();
  statusCache.clear();
}

/** Answers who is logged in on a box, shelling out to `claude auth status` (over ssh for a remote
 *  box, where a local configDir is meaningless) and caching the answer per config dir for ten
 *  minutes. */
export async function accountIdentity(
  command = "claude",
  configDir?: string,
  sshHost = "",
): Promise<AccountIdentity> {
  const key = `${sshHost}\0${configDir ?? ""}`;
  const hit = identityCache.get(key);

  if (hit && Date.now() - hit.at < 10 * 60_000) {
    return hit.value;
  }

  // A remote box reports its own login over ssh (its own `~/.claude`); a local configDir would be
  // meaningless there, so it is never sent.
  const status = sshHost
    ? await run("ssh", sshArgs(sshHost, `${shqCommand(command)} auth status`))
    : await run(command, ["auth", "status"], cliEnvFor(configDir));

  const auth = authFromStatus(status.out);

  const value: AccountIdentity = {
    host: sshHost || hostname(),
    email: auth.email ?? null,
    loggedIn: auth.loggedIn,
  };

  const problem = cliProblem(status, command);

  if (problem) {
    value.problem = problem;
  }

  if (auth.loginEndsAt !== undefined) {
    value.loginEndsAt = auth.loginEndsAt;
  }

  identityCache.set(key, { at: Date.now(), value });

  return value;
}

/**
 * The environment for a `claude` call on this box. `CLAUDE_CONFIG_DIR` is exported only when the
 * instance's dir is not the CLI's own default: with the variable set, the CLI keeps its
 * `.claude.json` (local and user MCP servers, project trust) inside that dir instead of at
 * `~/.claude.json`, so an MCP server added from the panel with the default dir landed in a shadow
 * file no terminal and no plugin-started Claude ever read (found 2026-09-10). The spawn env
 * follows the same rule, so the routes and the process see one config.
 */
export function cliEnvFor(dir?: string): NodeJS.ProcessEnv {
  return dir && !isCliHome(dir) ? { ...process.env, CLAUDE_CONFIG_DIR: dir } : process.env;
}

/**
 * What the panel needs to answer "is this the right machine and account": which `claude` dsh
 * spawns, its version, the config dir it will read, and who is logged in. When `sshHost` is set the
 * instance drives Claude Code on that box, so every probe runs there over ssh and reports the remote
 * binary, version and login rather than this box's.
 */
async function runtimeStatus(
  configDir: string,
  command = "claude",
  sshHost = "",
): Promise<RuntimeStatus> {
  // Three processes a call, over ssh three connections, and the tab asks on load, on every
  // Diagnostics open and on every Boxes refresh. The answer changes when a login changes or a CLI
  // updates from the panel, both of which clear this through `forgetIdentity`; a minute covers the
  // rest, an update run in a terminal on the box included.
  const key = `${configDir}\0${command}\0${sshHost}`;
  const hit = statusCache.get(key);

  if (hit && Date.now() - hit.at < STATUS_TTL_MS) {
    return structuredClone(await hit.value);
  }

  const value = probeRuntime(configDir, command, sshHost);
  statusCache.set(key, { at: Date.now(), value });

  try {
    return structuredClone(await value);
  } catch (error) {
    statusCache.delete(key);
    throw error;
  }
}

const STATUS_TTL_MS = 60_000;

/**
 * Whether a probe command names a file by path on a Windows host. `where` reads the colon of a
 * drive letter as `path:pattern` and exits 2 with "Invalid pattern", so asking it about
 * `C:\...\claude.exe` reported a working CLI as not on PATH; a path is its own answer.
 */
export const isWindowsPathCommand = (command: string, platform = process.platform): boolean =>
  platform === "win32" && /[\\/]/.test(command);

/** What one probe command answered: its stdout, and the failure text when it did not run. */
interface ProbeOutput {
  out: string;
  error?: string;
  exit?: number;
  missing?: true;
}

const statusCache = new Map<string, { at: number; value: Promise<RuntimeStatus> }>();

/** The probes behind `runtimeStatus`, uncached. Exported for its test only. */
export async function probeRuntime(
  configDir: string,
  command: string,
  sshHost: string,
): Promise<RuntimeStatus> {
  let which: ProbeOutput;
  let version: ProbeOutput;
  let status: ProbeOutput;
  let windowsBox = false;

  if (sshHost) {
    // One ssh connection for the four answers, split on a marker the CLI never prints: three
    // connections per box, per refresh, was the cost that grew with every box added.
    const sep = "__OMC_SPLIT__";

    const script = [
      SYSTEM_SCRIPT,
      `printf '\\n${sep}\\n'`,
      `command -v ${shqCommand(command)}`,
      `printf '\\n${sep}\\n'`,
      `${shqCommand(command)} --version`,
      `printf '\\n${sep}\\n'`,
      `${shqCommand(command)} auth status`,
    ].join("; ");

    const all = await run("ssh", sshArgs(sshHost, script));
    const [system = "", w = "", v = "", st = ""] = all.out.split(sep);
    windowsBox = unameIsWindows(system);
    which = { out: w };
    version = { out: v };

    if (all.error && !v.trim()) {
      version.error = all.error;
    }

    status = { out: st };
  } else {
    [which, version, status] = await Promise.all([
      // A path is its own answer when the file is there; a missing one is no binary, as a bare
      // name `where` cannot find is.
      isWindowsPathCommand(command)
        ? Promise.resolve<ProbeOutput>({ out: existsSync(command) ? command : "" })
        : run(
            process.platform === "win32" ? "where" : "sh",
            process.platform === "win32" ? [command] : ["-c", `command -v ${shqCommand(command)}`],
          ),
      run(command, ["--version"]),
      // The mount's own dir: without it every local mount reported the default login (2026-11-20,
      // an empty account dir read back as logged in with This box's email).
      run(command, ["auth", "status"], cliEnvFor(configDir)),
    ]);
  }

  const out: RuntimeStatus = {
    host: sshHost || hostname(),
    plugin: PLUGIN_VERSION,
    binary: which.out.trim().split(/\r?\n/)[0] || null,
    version: version.out.trim() || null,
    configDir: sshHost ? "(remote ~/.claude)" : configDir,
    ...authFromStatus(status.out),
  };

  if (version.error) {
    out.error = version.error;
  }

  // Only when something is wrong, and only over ssh: the stage names the fix the row shows.
  if (sshHost && (version.error || !out.binary)) {
    out.reach = await probeReach(sshHost, command);
    windowsBox ||= out.reach.stage === "git-bash";
  }

  // Here, the version call's own exit says whether the CLI is missing or cannot start. Over ssh
  // the script's exit is its last command's, so a box's row leaves that to `accountIdentity`.
  const problem = sshHost ? undefined : cliProblem(version, command);

  if (!sshHost) {
    out.platform = process.platform;
  } else if (windowsBox) {
    out.platform = "win32";
  }

  if (problem) {
    out.problem = problem;
  }

  return out;
}

/** Every transcript under the Claude projects dir, each with the cwd its records name. */
async function listAllTranscripts(
  projectsDirs: Array<string>,
  hidden: Set<string>,
): Promise<Array<TranscriptListItem>> {
  const dirs: Array<string> = [];

  for (const root of projectsDirs) {
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) {
        dirs.push(join(root, entry.name));
      }
    }
  }

  const lists = await Promise.all(dirs.map((dir) => listTranscripts(dir, hidden).catch(() => [])));

  return lists.flat();
}

// A self-contained lister that runs on an SSH box, sent to `node -` on stdin: walk
// `~/.claude/projects`, peek the head of each transcript (bounded to 256 KB so only metadata crosses
// the wire, never a whole pasted image) and emit `TranscriptListItem[]` as JSON. That matches the
// shape `listTranscripts` builds locally, so a box's rows read like this box's. Node is present
// wherever `claude` runs, so no extra install; a box without it just errors.
export const SSH_TRANSCRIPT_LISTER = `(function(){
const fs=require("fs"),os=require("os"),p=require("path");
const root=p.join(os.homedir(),".claude","projects");
let dirs=[];try{dirs=fs.readdirSync(root)}catch(e){process.stdout.write("[]");return}
const out=[];
for(const d of dirs){
 const dir=p.join(root,d);let names;
 try{names=fs.readdirSync(dir)}catch(e){continue}
 for(const n of names){
  const m=/^([0-9a-f-]{36})\\.jsonl$/.exec(n);if(!m)continue;
  const fp=p.join(dir,n);let st;
  try{st=fs.statSync(fp)}catch(e){continue}
  const readHead=function(cap){
   const buf=Buffer.alloc(cap);let bytes=0,fd;
   try{fd=fs.openSync(fp,"r");bytes=fs.readSync(fd,buf,0,cap,0);fs.closeSync(fd)}catch(e){return null}
   return {text:buf.slice(0,bytes).toString("utf8"),partial:bytes>=cap};
  };
  const scan=function(head){
   let cwd,summary,title="",command="",turns=0,answered=false,typed=false;
   const first=function(x){return (x.replace(/<system-reminder>[\\s\\S]*?<\\/system-reminder>/g,"").replace(/\\[File "((?:[^"\\\\]|\\\\.)*)" \\(\\d+ bytes[^\\n]*/g,"$1").trim().split("\\n")[0]||"").replace(/\\s+/g," ").slice(0,120)};
   for(const line of head.split("\\n")){
    if(!line)continue;let r;
    try{r=JSON.parse(line)}catch(e){continue}
    if(cwd===undefined&&typeof r.cwd==="string")cwd=r.cwd;
    if(r.type==="summary"&&typeof r.summary==="string")summary=r.summary;
    if(r.type==="assistant"&&!r.isSidechain)answered=true;
    if(r.type!=="user"||r.isSidechain||r.isMeta)continue;
    const c=r.message&&r.message.content;let t="";
    if(typeof c==="string")t=c;
    else if(Array.isArray(c)){const a=[];for(const b of c){if(b&&b.type==="text"&&typeof b.text==="string")a.push(b.text)}t=a.join("\\n")}
    if(!t)continue;
    if(turns===0&&t.indexOf("Generate the session title")===0)break;
    turns++;
    const noise=/^\\s*<(command-|local-command|system-reminder)/.test(t);
    if(!noise)typed=true;
    if(title)continue;
    let cmd="";const n=/<command-name>\\s*([^<\\s]+)\\s*<\\/command-name>/.exec(t);
    if(n){const a=/<command-args>([\\s\\S]*?)<\\/command-args>/.exec(t);
     cmd=first((n[1]+" "+first((a?a[1]:"").replace(/(?:^|\\n\\n)Current runtime context\\.[\\s\\S]*$/,""))).trim())}
    if(cmd.indexOf(" ")>=0)title=cmd;
    else if(cmd){if(!command)command=cmd}
    else if(!noise&&t.indexOf("[Request interrupted by user")!==0)title=first(t);
   }
   return {cwd:cwd,summary:summary,title:title||command,turns:turns,dead:!typed&&!summary&&!answered};
  };
  let h=readHead(262144);if(!h)continue;
  let f=scan(h.text);
  // Same second look as listTranscripts: one huge opening record can push the first real turn past
  // the head bound and make a live session read as empty. Only the files that found nothing pay it.
  if(f.turns===0&&h.partial){const d2=readHead(2097152);if(d2){h=d2;f=scan(h.text)}}
  if(f.turns===0)continue;
  if(f.dead&&!h.partial)continue;
  const item={id:m[1],title:f.summary||f.title,createdAt:st.mtimeMs,modifiedAt:st.mtimeMs,bytes:st.size,turns:f.turns,turnsPartial:h.partial};
  if(f.cwd)item.cwd=f.cwd;
  out.push(item);
 }
}
out.sort(function(a,b){return b.modifiedAt-a.modifiedAt});
process.stdout.write(JSON.stringify(out));
})();`;

/** List an SSH box's Claude transcripts by running {@link SSH_TRANSCRIPT_LISTER} on it over ssh. */
async function sshTranscripts(
  host: string,
): Promise<{ ok: true; sessions: Array<TranscriptListItem> } | { ok: false; error: string }> {
  const r = await run(
    "ssh",
    // On stdin, not `-e`: Windows halves a script's double backslashes on the way to node.
    sshArgs(host, "node -"),
    undefined,
    undefined,
    15_000,
    SSH_TRANSCRIPT_LISTER,
  );

  if (r.error) {
    return { ok: false, error: r.error };
  }

  try {
    const parsed: unknown = JSON.parse(r.out);

    if (!Array.isArray(parsed)) {
      return { ok: false, error: serverText("boxSessionsUnread") };
    }

    // Our own lister prints TranscriptListItem[]; a row without an id is dropped, and the client
    // re-reads each other field defensively.
    return { ok: true, sessions: parsed.filter(isListItem) };
  } catch {
    return { ok: false, error: serverText("boxSessionsUnread") };
  }
}

/** Claude Code's settings file as the editor reads it. */
export interface SettingsFile {
  path: string;
  exists: boolean;
  text: string;
  mtime: number;
}

/** The local settings files as last read. Every turn asks for the same few several times over. */
const settingsRead = new StampedLru<SettingsFile>(200, 4 * 1024 * 1024);

/** How old a local file's last change must be before its text is kept: a second write inside the
 *  same clock tick leaves the stamp as it was. */
const SETTINGS_SETTLED_MS = 1000;

/**
 * Read Claude Code's settings file on the session's own box; a missing file reads as an empty object.
 * A local file is stat'ed every time and read again only when it changed (its ctime counts, so a
 * `chmod` does too), so an edit is still seen at once.
 */
async function readSettings(box: FsBox, path: string): Promise<SettingsFile> {
  const absent = { path, exists: false, text: "{}\n", mtime: 0 };
  let stamp: string | undefined;

  if (!box.sshHost) {
    try {
      const st = await stat(path);

      if (Date.now() - st.ctimeMs > SETTINGS_SETTLED_MS) {
        stamp = `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
      }
    } catch (error) {
      if (isEnoent(error)) {
        return absent;
      }

      throw error;
    }
  }

  const kept = stamp === undefined ? undefined : settingsRead.get(path, stamp);

  if (kept !== undefined) {
    return { ...kept };
  }

  const file = await readAt(box, path);

  if (file === null) {
    return absent;
  }

  const read = { path, exists: true, text: file.text, mtime: file.mtimeMs };

  if (stamp !== undefined) {
    settingsRead.set(path, stamp, { ...read }, stringBytes([file.text]));
  }

  return read;
}

/**
 * The file a scope names for a session in `cwd` on `box`. `settingsScopePath` with the two
 * directories only the box can answer: its managed directory, and where its CLI keeps the local
 * file, which is the repository root rather than `cwd` for a subdirectory or a worktree.
 */
async function scopePathAt(
  box: FsBox,
  scope: SettingsScope,
  userPath: string,
  cwd: string | null,
): Promise<string | undefined> {
  const localDir = scope === "local" && cwd !== null ? await localSettingsRoot(box, cwd) : cwd;

  return settingsScopePath(
    scope,
    userPath,
    cwd,
    managedDir(box, process.platform, userPath),
    localDir,
  );
}

/**
 * Every settings file that exists for a cwd, highest precedence first, which is the order the
 * per-key merges in `switches.ts` and `plugins.ts` expect.
 */
async function settingsTexts(
  box: FsBox,
  userPath: string,
  cwd: string | null,
): Promise<Array<{ scope: string; text: string }>> {
  const texts: Array<{ scope: string; text: string }> = [];

  for (const scope of SETTINGS_SCOPES) {
    const path = await scopePathAt(box, scope, userPath, cwd);

    if (path === undefined) {
      continue;
    }

    // A file the box cannot answer for is a fault, not an empty one: reading it as empty shows
    // every key it sets as unset, and the roster built from that says a plugin is off when it is
    // on. Only the managed file, which is root-owned by design, is allowed to drop out of the merge.
    const file = await readSettings(box, path).catch((error: unknown) => {
      if (scope !== "managed") {
        throw error;
      }

      return null;
    });

    if (file?.exists === true) {
      texts.push({ scope, text: file.text });
    }

    // In a subdirectory or a worktree the CLI's local file is the repository root's, and it still
    // reads the session directory's own file below that one. Both count; the root's goes first.
    const own = scope === "local" ? settingsScopePath("local", userPath, cwd) : undefined;

    if (own !== undefined && own !== path) {
      const below = await readSettings(box, own);

      if (below.exists) {
        texts.push({ scope, text: below.text });
      }
    }
  }

  return texts;
}

/** One `modelPicker.options` row, down to what a picker row shows. A row that comes from the
 *  plugin's own `customModels` config can also say how large the model's window is and which
 *  effort levels it takes, which settings.json has no key for. */
export interface PickerOption {
  model: string;
  label?: string;
  contextWindow?: number;
  efforts?: Array<string>;
  /** True for a row the plugin added (`customModels`, the Settings form), unset for one
   *  settings.json's own `modelPicker.options` names. Only the first kind follows the router
   *  state: see `mergeCatalog`. */
  added?: true;
}

type EffortLevel = (typeof EFFORTS_ALL)[number];

/** True only when the value is one of the CLI's effort levels; an unknown string is not a level, so
 *  a settings file cannot offer an effort the picker cannot name. */
const isEffortLevel = (v: unknown): v is EffortLevel =>
  typeof v === "string" && EFFORTS_ALL.some((level) => level === v);

/** One model as the Settings card's Models block gets it. `hidden` is the row's switch, `locked`
 *  a hide the plugin config holds, `off` the picker leaving it out for the box's route.
 *  `window` is the context window the row reports, and `routers` the alias a router took over,
 *  present only on such a row: the key its window is kept under in the hints store. */
export interface PickerRow {
  id: string;
  name: string;
  hidden: boolean;
  locked: boolean;
  off: boolean;
  window: number;
  routers?: string;
}

/** The two settings.json keys that shape Claude Code's own `/model` picker. */
export interface PickerSettings {
  /** Allowlist entries: a family alias, a version prefix or a full id. Absent means no allowlist. */
  availableModels?: Array<string>;
  /** Extra rows, in the order the CLI shows them after its built-in lineup. */
  options: Array<PickerOption>;
  /** The CLI keeps only the Default row and those extra rows. */
  replaceBuiltInOptions: boolean;
  /** settings.json `maxEffortLevel`: the highest effort the pickers offer. Absent means no cap. */
  maxEffortLevel?: EffortLevel;
  /** Per-model `modelSettings.<id>.maxEffortLevel`, which overrides the top level for that model. */
  modelEffortCaps?: Record<string, EffortLevel>;
  /** Names settings.json's `env` gives the CLI's aliases, by alias (`sonnet`, `opus`, `haiku`,
   *  `fable`): `ANTHROPIC_DEFAULT_<ALIAS>_MODEL_NAME`. A router such as CC Switch sets these to say
   *  which model an alias really reaches, and the CLI's own picker shows them. */
  aliasNames?: AliasNames;
  /** The model ids the same `env` points the aliases at (`ANTHROPIC_DEFAULT_<ALIAS>_MODEL`), by
   *  alias. A router that names nothing still says here which aliases it took over. */
  aliasModels?: AliasNames;
  /** The context window someone set in Settings for a router's alias, by alias: the size of the
   *  model the router really sends it to, which no file of the router's states. Present, even
   *  empty, only for a mount whose requests do not go straight to Anthropic: its presence is
   *  what makes `mergeCatalog` treat a renamed alias as a model with a window of its own. */
  routerWindows?: Record<string, number>;
}

/** A name per CLI alias (`sonnet`, `opus`, `haiku`, `fable`), as someone set them. */
export type AliasNames = Record<string, string>;

/** The alias names an `env` block sets (`ANTHROPIC_DEFAULT_SONNET_MODEL_NAME` gives `sonnet`),
 *  blank ones left out. Also read off the plugin's own environment by the adapter, since the same
 *  variables work exported in a shell. With `suffix` empty it reads the model ids the aliases
 *  are pointed at instead (`ANTHROPIC_DEFAULT_SONNET_MODEL`). */
export function aliasNamesIn(
  env: Record<string, string | undefined>,
  suffix: "_NAME" | "" = "_NAME",
) {
  const out: AliasNames = {};
  const pattern = new RegExp(`^ANTHROPIC_DEFAULT_([A-Z]+)_MODEL${suffix}$`);

  for (const [key, value] of Object.entries(env)) {
    const alias = pattern.exec(key)?.[1];

    if (alias !== undefined && value !== undefined && value.trim() !== "") {
      out[alias.toLowerCase()] = value.trim();
    }
  }

  return out;
}

/**
 * The `env` the settings files give the CLI for a session in `cwd` on this box, merged the way
 * the CLI merges them (user, then the workspace's project file, then its local file, then the
 * managed file, each outranking the one before), string values only. `from` names the scope
 * that had the last word on each variable, which is how a caller can tell that an address and
 * the key sent to it were set by two different files. With `cwd` null only the user and managed
 * files are read: that is the box's own answer, before any workspace has its say. A file that
 * is missing or mid-edit contributes nothing. A workspace file that cannot be read at all drops
 * the workspace's files from the answer and keeps the box's. Nothing here throws: the callers
 * ask "do the settings route Claude Code somewhere", and no answer is "no".
 */
export async function settingsEnvAt(userPath: string, cwd: string | null): Promise<SettingsEnv> {
  // `settingsTexts` refuses the whole read when one workspace file cannot be read. Here that
  // would hide the box's own files as well, the router's address among them, so the fallback is
  // the box's answer without the workspace, and nothing only when that fails too.
  const texts = await settingsTexts({}, userPath, cwd)
    .catch(() => settingsTexts({}, userPath, null))
    .catch(() => []);

  return settingsEnvIn(texts);
}

/** The memory folder the managed or the user settings name, undefined for the default one. The first
 *  file that sets the key decides, as in the CLI, and a value that is not an absolute path counts as
 *  none. `texts` are those two files, highest precedence first; `home` is asked only for a `~`. */
async function memoryDirSet(
  texts: ReadonlyArray<{ text: string }>,
  home: () => string | Promise<string>,
  platform: string,
): Promise<string | undefined> {
  for (const { text } of texts) {
    const set = parseSettingsText(text).value?.autoMemoryDirectory;

    if (set === undefined || set === null) {
      continue;
    }

    const dir =
      typeof set === "string" && /^~[/\\]/.test(set) ? join(await home(), set.slice(2)) : set;

    return validCwd(dir, platform) ? dir : undefined;
  }

  return undefined;
}

/** The same for an SSH box, whose user settings are the file `userPath`. A Windows box may name a
 *  drive path (`C:\\notes`); it comes back with forward slashes, which Git Bash there takes and this
 *  computer's path functions split on. */
export async function boxMemoryDirSet(
  texts: ReadonlyArray<{ text: string }>,
  home: () => string | Promise<string>,
  userPath: string,
): Promise<string | undefined> {
  if (!inWindowsHome(userPath)) {
    return memoryDirSet(texts, home, "linux");
  }

  return (await memoryDirSet(texts, home, "win32"))?.replaceAll("\\", "/");
}

/**
 * The folder Claude Code on this computer keeps a workspace's auto memory in, or undefined when the
 * person turned auto memory off, by `autoMemoryEnabled` or `CLAUDE_CODE_DISABLE_AUTO_MEMORY`.
 * `settingsCwd` is null where the workspace's own settings do not count (an untrusted folder);
 * `env` is what the settings files set, which outranks dsh's own environment. Throws when the user
 * settings cannot be read, so a "no" that nobody could read is never taken for a yes.
 */
export async function autoMemoryDirAt(
  claudeHome: string,
  cwd: string,
  settingsCwd: string | null,
  env: Record<string, string>,
): Promise<string | undefined> {
  const off = env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;

  if (cliTrue(off)) {
    return undefined;
  }

  const texts = await settingsTexts({}, join(claudeHome, "settings.json"), settingsCwd);

  const enabled = texts
    .map(({ text }) => parseSettingsText(text).value?.autoMemoryEnabled)
    .find((value) => typeof value === "boolean");

  if (enabled === false) {
    return undefined;
  }

  // Only the box's own files may say where: a checked-out repository must not.
  const own = texts.filter(({ scope }) => scope === "managed" || scope === "user");

  return (
    (await memoryDirSet(own, homedir, process.platform)) ??
    join(claudeHome, "projects", projectDirName(await repoRoot({}, cwd)), "memory")
  );
}

/** What a stack of settings files gives the CLI's environment. */
export interface SettingsEnv {
  env: Record<string, string>;
  /** The scope that had the last word on each variable. */
  from: Record<string, string>;
  /** The `autoCompactWindow` key of the highest file that sets one: a window someone chose. */
  autoCompactWindow?: number;
}

/**
 * Merge the `env` blocks of settings texts given highest precedence first, as `settingsTexts`
 * answers them (and as an ssh box's files are read in `box-route.ts`). A text that does not
 * parse, or has no `env`, contributes nothing; only string values count.
 */
export function settingsEnvIn(texts: ReadonlyArray<{ scope: string; text: string }>): SettingsEnv {
  const env: Record<string, string> = {};
  const from: Record<string, string> = {};
  let autoCompactWindow: number | undefined;

  // Assigning lowest first lets each scope overwrite the ones it outranks.
  for (const { scope, text } of texts.toReversed()) {
    const value = parseSettingsText(text).value;

    if (typeof value?.autoCompactWindow === "number") {
      autoCompactWindow = value.autoCompactWindow;
    }

    const block = value?.env;

    if (!isJsonObject(block)) {
      continue;
    }

    for (const [k, v] of Object.entries(block)) {
      if (typeof v === "string") {
        env[k] = v;
        from[k] = scope;
      }
    }
  }

  return autoCompactWindow === undefined ? { env, from } : { env, from, autoCompactWindow };
}

/**
 * Read what settings.json says about the picker. Anything the CLI would ignore is dropped here,
 * and a file that is missing, unreadable or silent on both keys reads as undefined, so a settings
 * file someone is halfway through editing can never empty the picker.
 */
export async function readPickerSettings(path: string): Promise<PickerSettings | undefined> {
  const file = await readSettings({}, path).catch(() => undefined);

  if (!file?.exists) {
    return undefined;
  }

  const { value } = parseSettingsText(file.text);

  if (!value) {
    return undefined;
  }

  const picker = value.modelPicker;
  const allowed = value.availableModels;
  const cap = value.maxEffortLevel;
  const modelSettings = value.modelSettings;
  const named: Record<string, string> = {};

  if (isJsonObject(value.env)) {
    for (const [k, v] of Object.entries(value.env)) {
      if (typeof v === "string") {
        named[k] = v;
      }
    }
  }

  const aliasNames = aliasNamesIn(named);

  if (
    !Array.isArray(allowed) &&
    !isJsonObject(picker) &&
    !isEffortLevel(cap) &&
    !isJsonObject(modelSettings) &&
    Object.keys(aliasNames).length === 0
  ) {
    return undefined;
  }

  const out: PickerSettings = { options: [], replaceBuiltInOptions: false };

  if (Object.keys(aliasNames).length > 0) {
    out.aliasNames = aliasNames;
  }

  if (Array.isArray(allowed)) {
    out.availableModels = allowed.filter((m): m is string => typeof m === "string");
  }

  if (isJsonObject(picker)) {
    out.replaceBuiltInOptions = picker.replaceBuiltInOptions === true;

    if (Array.isArray(picker.options)) {
      for (const row of picker.options) {
        if (!isJsonObject(row) || typeof row.model !== "string") {
          continue;
        }

        const option: PickerOption = { model: row.model };

        if (typeof row.label === "string") {
          option.label = row.label;
        }

        out.options.push(option);
      }
    }
  }

  if (isEffortLevel(cap)) {
    out.maxEffortLevel = cap;
  }

  if (isJsonObject(modelSettings)) {
    const caps: Record<string, EffortLevel> = {};

    for (const [id, cfg] of Object.entries(modelSettings)) {
      if (isJsonObject(cfg) && isEffortLevel(cfg.maxEffortLevel)) {
        caps[id] = cfg.maxEffortLevel;
      }
    }

    if (Object.keys(caps).length > 0) {
      out.modelEffortCaps = caps;
    }
  }

  return out;
}

/** The mtime an editor sends back with its save; a body without one asks for no conflict check. */
export const mtimeOf = (body: Record<string, unknown>): number | undefined =>
  typeof body.mtime === "number" && Number.isFinite(body.mtime) ? body.mtime : undefined;

/**
 * Keep the previous copy as .bak, write to a temp file, rename over: never a half-written file.
 * `expect` is the mtime the editor read, when it sent one: a file that has moved since is someone
 * else's edit, and a whole-file write would put it back the way this tab last saw it. That edit
 * is the CLI rewriting settings.json while the tab sat open, or a second tab.
 */
export async function writeWithBackup(
  box: FsBox,
  path: string,
  text: string,
  expect?: number,
): Promise<{ path: string; backup: string; mtime: number }> {
  if (expect !== undefined) {
    // Compared exactly: the value the editor sends is the one a read answered, and it survives
    // JSON unchanged. Rounding it would only widen the window in which two writes look alike.
    const now = (await readAt(box, path))?.mtimeMs ?? 0;

    if (now !== expect) {
      throw new Error(serverText("fileChanged", { path }));
    }
  }

  // A box's file is written by the same script that reads it, backup and temp file included, so a
  // dropped connection cannot leave half a settings file behind.
  if (box.sshHost) {
    return { path, backup: `${path}.bak`, mtime: await writeAt(box, path, text) };
  }

  // A project that has never had settings has no `.claude/` yet; every other target dir exists.
  await mkdir(dirname(path), { recursive: true });
  const backup = `${path}.bak`;
  // Settings can hold API keys: a file its owner made private stays private, backup included.
  let mode: number | undefined;

  try {
    mode = (await stat(path)).mode & 0o777;
    // A read-only backup from an earlier save would refuse the copy.
    await rm(backup, { force: true });
    await copyFile(path, backup);
    await chmod(backup, mode);
  } catch (error) {
    if (!isEnoent(error)) {
      throw error;
    }
  }

  // Two writes to one path race otherwise: both would use this name, the loser's rename finds it
  // gone, and its backup copy can land after the winner's rename and overwrite the pre-edit copy.
  const target = await linkTarget(path, undefined, resolveClaudeHome(box.configDir ?? ""));
  await replaceFile(target, text.endsWith("\n") ? text : `${text}\n`, mode);

  return { path, backup, mtime: (await stat(path)).mtimeMs };
}

/**
 * A dsh subagent run lives inside its parent conversation; dsh refuses to open it standalone
 * ("subagent Sessions require their durable parent address"), so it has no working row in any
 * listing: not this cwd's, not every cwd's, not a box's.
 */
export const withoutSubagents = <T extends { id: string; dsh?: { subagent?: boolean } }>(
  rows: Array<T>,
): Array<T> => rows.filter((s) => !s.dsh?.subagent);

/** A dsh session a transcript belongs to, and whether it is archived. */
export interface OwnedSession {
  id: string;
  archived: boolean;
  /** The folder dsh keeps the session under. A box session's is on this computer, while its
   *  transcript names the folder on the box. */
  cwd?: string;
  /** A dsh subagent run: it lives inside its parent conversation and cannot be opened standalone. */
  subagent?: boolean;
}

/**
 * Claude transcript id → the dsh session it belongs to, for the dsh sessions of one workspace.
 * A session this plugin started keeps its Claude transcript under `claudeIdOf(dsh id)`; one opened
 * from this panel shares the id. Archived sessions are included so the panel can bring them back
 * without any archive plugin.
 */
/** dsh 0.1.5's `sessionPersistence.list()` answers snapshots that wrap the header; before that the
 *  entries were the headers. Either way in, a header out. */
type StoredHeader = { id: string; cwd?: string; origin?: string };

/** True for a row of a box's transcript listing that has its id; its other fields are read
 *  defensively by the client. */
const isListItem = (v: unknown): v is TranscriptListItem =>
  isJsonObject(v) && typeof v.id === "string";

/** Pull the bare session header out of a persistence entry, unwrapping dsh 0.1.5's wrapped shape so
 *  both the newest and the oldest entries answer the same header. */
const headerOf = (entry: StoredHeader | { header: StoredHeader }): StoredHeader =>
  isWrapped(entry) ? entry.header : entry;

/** True for dsh 0.1.5's wrapped entry: one with a `header` member that is set. Anything else is
 *  the bare header shape of the union. */
const isWrapped = (
  entry: StoredHeader | { header: StoredHeader },
): entry is { header: StoredHeader } => "header" in entry && entry.header !== undefined;

/** Builds a lookup that indexes each session under both its dsh id and its claude id, so a session
 *  is found by whichever id a caller has. */
export function dshSessionsFor(
  entries: ReadonlyArray<StoredHeader | { header: StoredHeader }>,
  cwd: string | null,
  claudeIdOf: (id: string) => string,
  archived: Set<string> = new Set(),
): Map<string, OwnedSession> {
  const map = new Map<string, OwnedSession>();

  for (const h of entries.map(headerOf)) {
    if (cwd !== null && h.cwd !== cwd) {
      continue;
    }

    const id = h.id;
    const entry: OwnedSession = { id, archived: archived.has(id) };

    if (h.cwd !== undefined) {
      entry.cwd = h.cwd;
    }

    if (h.origin === "subagent") {
      entry.subagent = true;
    }

    map.set(id, entry);
    map.set(claudeIdOf(id), entry);
  }

  return map;
}

/** Narrows an unknown value to an absolute path string with no NUL; a relative or control-char path
 *  is refused rather than used as a directory. On a Windows host a drive path (`C:\…`, `C:/…`)
 *  counts too, since that is what dsh hands over there; a drive-relative `C:x`, a UNC share and a
 *  `\\?\` device path stay refused, so a request cannot point a read at another machine. */
export const validCwd = (
  cwd: JsonValue | undefined | null,
  platform: string = process.platform,
): cwd is string =>
  typeof cwd === "string" &&
  !cwd.includes("\0") &&
  (cwd.startsWith("/") || (platform === "win32" && /^[A-Za-z]:[\\/]/.test(cwd)));

/** What /open answers: the dsh session id to open, and whether it existed before. */
export interface Opened {
  id: string;
  existed: boolean;
  /** The stored log was refused and healed before this open handed it over. */
  healed?: boolean;
  /** Completed transcript turns the stored log did not hold yet, appended by this open. */
  turnsAdded?: number;
  turns?: number;
  events?: number;
  /** The permission mode the transcript's last prompt ran under; only on a freshly seeded open. */
  permissionMode?: string;
}

/** The host services the routes read; injected before the route mounts. */
export type RouteHost = Required<
  Pick<PluginContext, "webServer" | "sessions" | "sessionPersistence">
>;

/**
 * What a route group needs from this file's scope: the module helpers its blocks call, the closure
 * helpers of `registerSessionRoutes`, and the options it was handed. Built once per registration
 * beside `webServer.register`, so a group is a pure function of it. A group may import types from
 * here but never values (that would close the import cycle), so everything a block reaches for at
 * runtime comes through this object. `remoteWorkspaces`, `rwChain` and `injectedRegistry` stay out:
 * no block reads them directly, they only back the functions passed here, and a future direct read
 * should fail to compile rather than silently capture a snapshot.
 */
export interface RouteCtx {
  CHANGELOG_RELEASES: typeof CHANGELOG_RELEASES;
  DEFAULT_PROVIDER: typeof DEFAULT_PROVIDER;
  DSH_FLOOR: typeof DSH_FLOOR;
  IMPORT_LIMIT: typeof IMPORT_LIMIT;
  ISSUES_URL: typeof ISSUES_URL;
  PANEL_TOKEN: typeof PANEL_TOKEN;
  PLUGIN_VERSION: typeof PLUGIN_VERSION;
  ROUTE_PREFIX: typeof ROUTE_PREFIX;
  SEARCH_LIMIT: typeof SEARCH_LIMIT;
  SEARCH_MAX_FILES: typeof SEARCH_MAX_FILES;
  SELECTION_QUOTE_MAX: typeof SELECTION_QUOTE_MAX;
  SETTINGS_SCOPES: typeof SETTINGS_SCOPES;
  applyReload: (session: JsonValue | undefined) => Promise<boolean>;
  applyReloadSkills: (session: JsonValue | undefined) => Promise<boolean>;
  askAside: SessionRouteOptions["askAside"];
  awaiting: SessionRouteOptions["awaiting"];
  boxOf: (url: URL) => MountBox;
  boxTranscripts: (ws: RemoteWorkspace, hidden: Set<string>) => Promise<Array<TranscriptListItem>>;
  cacheBoxTranscript: (ws: RemoteWorkspace, id: string) => Promise<void>;
  claudeHomeOf: typeof claudeHomeOf;
  claudeIdOf: SessionRouteOptions["claudeIdOf"];
  cliEnvFor: typeof cliEnvFor;
  command: SessionRouteOptions["command"];
  compactNow: SessionRouteOptions["compactNow"];
  configDir: SessionRouteOptions["configDir"];
  contextUsage: SessionRouteOptions["contextUsage"];
  continueAfterLimit: SessionRouteOptions["continueAfterLimit"];
  ctx: PluginContext;
  dshSessionsFor: typeof dshSessionsFor;
  dshVersion: SessionRouteOptions["dshVersion"];
  events: SessionRouteOptions["events"];
  filesMentioning: typeof filesMentioning;
  firstTranscript: typeof firstTranscript;
  headerOf: typeof headerOf;
  heal: HealHost;
  holdSteers: SessionRouteOptions["holdSteers"];
  idIn: typeof idIn;
  idle: SessionRouteOptions["idle"];
  idTaken: typeof idTaken;
  importedDir: SessionRouteOptions["importedDir"];
  isSettingsScope: typeof isSettingsScope;
  json: typeof json;
  knownCwd: typeof knownCwd;
  listAllTranscripts: typeof listAllTranscripts;
  /** dsh's sessions from the kept index (`cachedSessionList`). */
  sessionList: () => ReturnType<typeof cachedSessionList>;
  liveCount: SessionRouteOptions["liveCount"];
  liveTasks: SessionRouteOptions["liveTasks"];
  taskTokens: SessionRouteOptions["taskTokens"];
  processStartedAt: SessionRouteOptions["processStartedAt"];
  load: SessionRouteOptions["load"];
  liveTurn: SessionRouteOptions["liveTurn"];
  log: SessionRouteOptions["log"];
  loginNeeded: SessionRouteOptions["loginNeeded"];
  mcp: SessionRouteOptions["mcp"];
  memoryDirAt: (box: MountBox, cwd: string) => Promise<string>;
  models: SessionRouteOptions["models"];
  offeredModels: SessionRouteOptions["offeredModels"];
  pickerModels: SessionRouteOptions["pickerModels"];
  modelsUpdated: SessionRouteOptions["modelsUpdated"];
  setCustomModels: SessionRouteOptions["setCustomModels"];
  mtimeOf: typeof mtimeOf;
  notOnBox: (
    url: URL,
    what: "plugin changes" | "MCP server changes",
    cwd?: string | null,
  ) => string | undefined;
  onLoginStatus: SessionRouteOptions["onLoginStatus"];
  openTranscript: typeof openTranscript;
  openTranscriptOnce: typeof openTranscriptOnce;
  parseSettingsText: typeof parseSettingsText;
  permissionAsks: SessionRouteOptions["permissionAsks"];
  permissionModes: SessionRouteOptions["permissionModes"];
  permissionReadout: SessionRouteOptions["permissionReadout"];
  hookRuns: SessionRouteOptions["hookRuns"];
  persistAsides: SessionRouteOptions["persistAsides"];
  pickFor: (cwd: string) => PickSettings;
  pluginErrors: SessionRouteOptions["pluginErrors"];
  /** The checked scope and the cwd a `project` or `local` scope needs, or the reason it failed. */
  pluginScopeCwd: (
    scope: unknown,
    session: JsonValue | undefined,
  ) => Promise<{ scope: PluginScope; cwd: string | undefined } | { error: string }>;
  pluginStars: typeof pluginStars;
  pluginUpdate: typeof pluginUpdate;
  pluginWarnings: SessionRouteOptions["pluginWarnings"];
  projectDir: SessionRouteOptions["projectDir"];
  projectDirAt: typeof projectDirAt;
  projectsDir: SessionRouteOptions["projectsDir"];
  readBody: typeof readBody;
  readHints: typeof readHints;
  readPluginFile: typeof readPluginFile;
  readSettings: typeof readSettings;
  readSshBoxes: typeof readSshBoxes;
  recapIsRepeat: typeof recapIsRepeat;
  releaseHold: SessionRouteOptions["releaseHold"];
  rewind: SessionRouteOptions["rewind"];
  routeHost: RouteHost;
  run: typeof run;
  runtimeStatus: typeof runtimeStatus;
  scopePathAt: typeof scopePathAt;
  sendSteerNow: SessionRouteOptions["sendSteerNow"];
  sessionCwd: typeof sessionCwd;
  sessionFallbacks: SessionRouteOptions["sessionFallbacks"];
  sessionPersistence: RouteHost["sessionPersistence"];
  sessionTranscript: typeof sessionTranscript;
  setStarter: SessionRouteOptions["setStarter"];
  settingsPath: SessionRouteOptions["settingsPath"];
  settingsTexts: typeof settingsTexts;
  checkTrust: SessionRouteOptions["checkTrust"];
  mountIds: SessionRouteOptions["mountIds"];
  claudeSession: SessionRouteOptions["claudeSession"];
  providerOf: SessionRouteOptions["providerOf"];
  isolated: SessionRouteOptions["isolated"];
  sideQuestions: SessionRouteOptions["sideQuestions"];
  skillDoctor: SessionRouteOptions["skillDoctor"];
  sshBoxesPath: SessionRouteOptions["sshBoxesPath"];
  startedIds: SessionRouteOptions["startedIds"];
  starters: SessionRouteOptions["starters"];
  steersFor: SessionRouteOptions["steersFor"];
  stopTask: SessionRouteOptions["stopTask"];
  targetOf: {
    (url: URL, cwd: string): Promise<CwdTarget<string>>;
    (url: URL, cwd: string | null): Promise<CwdTarget<string | null>>;
  };
  taskOutput: SessionRouteOptions["taskOutput"];
  spawnMode: SessionRouteOptions["spawnMode"];
  terminalSync: SessionRouteOptions["terminalSync"];
  thinking: SessionRouteOptions["thinking"];
  toolMode: SessionRouteOptions["toolMode"];
  transcriptDirs: (cwd: string) => Array<string>;
  turnRecords: SessionRouteOptions["turnRecords"];
  updateBoxOf: (url: URL, sessionId: string | null) => { host: string; label: string };
  updateHints: typeof updateHints;
  updaterFor: (host: string, label: string) => ClaudeUpdater;
  updaters: Map<string, ClaudeUpdater>;
  updatesOff: () => Promise<boolean>;
  userSettingsPathOf: (box: MountBox) => Promise<string | undefined>;
  validCwd: typeof validCwd;
  validDshId: typeof validDshId;
  validId: typeof validId;
  validMemoryName: typeof validMemoryName;
  withoutSubagents: typeof withoutSubagents;
  workspaceAt: (cwd: string | null) => RemoteWorkspace | undefined;
  farFolderAt: (
    url: URL,
    cwd: string | null,
  ) => Pick<RemoteWorkspace, "host" | "remoteCwd"> | undefined;
  workspaceDiff: SessionRouteOptions["workspaceDiff"];
  workspaceRegistry: () => WorkspaceRegistry | undefined;
  writeWithBackup: typeof writeWithBackup;
}

/**
 * Create the dsh session for one transcript: seed with the converted history, flush to disk,
 * attach it to the workspace, leave. The client then refreshes dsh's session list, which is how
 * its store learns of the session, and opens it.
 */
const opening = new Map<string, Promise<Opened>>();

/** The id the transcript's own records carry, which is what the CLI knew the session by. */
const idIn = (text: string): string | undefined =>
  /"sessionId"\s*:\s*"([0-9a-f-]{36})"/.exec(text.slice(0, 8192))?.[1];

/**
 * Whether that id is already in use here: by a live dsh session, a transcript under any project
 * dir, or an earlier import. An import that reused one would shadow the real conversation, so it
 * takes a fresh id instead; the original still sits inside the file's own records.
 */
async function idTaken(
  live: (id: string) => boolean,
  projectsDirs: Array<string>,
  importedDir: string,
  id: string,
): Promise<boolean> {
  if (live(id)) {
    return true;
  }

  const here = [importedDir];

  for (const root of projectsDirs) {
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) {
        here.push(join(root, entry.name));
      }
    }
  }

  for (const dir of here) {
    if ((await stat(join(dir, `${id}.jsonl`)).catch(() => null)) !== null) {
      return true;
    }
  }

  return false;
}

/** The transcript for `id` from the first of `dirs` that holds it, folded ready to seed a session. */
async function firstTranscript(
  dirs: Array<string>,
  id: string,
): Promise<FoldedTranscript | undefined> {
  for (const dir of dirs) {
    const folded = await readTranscript({}, join(dir, `${id}.jsonl`));

    if (folded !== undefined) {
      return folded;
    }
  }

  return undefined;
}

/** The turn number a `turn/start` row carries, 0 when the row has none. */
const turnOf = (e: { data: Record<string, JsonValue> }): number =>
  typeof e.data.turn === "number" ? e.data.turn : 0;

/** A stored user message's id and rendered text. v4 keeps `id` and `content` flat on `data`, the
 *  shape the seed writes; a row without them answers empty strings. */
const userMessageOf = (e: { data: Record<string, JsonValue> }) => ({
  id: typeof e.data.id === "string" ? e.data.id : "",
  text: assistantMessageText(e.data.content),
});

/** The text of a folded turn's prompt, rendered the way a stored user message renders. */
const promptTextOf = (t: FoldedTurn): string => assistantMessageText(t.content);

/** Append to a stored log the completed transcript turns it does not hold yet. A turn is new
 *  when its prompt's uuid is not a stored user message id, its text is not a stored user message
 *  text (a prompt dsh ran or mirrored carries a dsh id and matches by text only), and none of its
 *  tool calls is in the log (`holdsAnyCall`: a turn dsh ran whose prompt reads differently in the
 *  transcript, a command carrying dsh's blocks, a plugin-sent `/model`, an image sent alone). Two
 *  distinct prompts with the same text, one stored, lose the other; a turn count cannot be the
 *  check, since dsh turns include notices and steers the transcript never had (146 to 86 on one
 *  log measured 2026-09-23). Skips, with a log line, when another process owns the log
 *  (`SessionAlreadyOwnedError`), when the stored log's tail turn is still open (dsh closes it on
 *  its own next resume, and a turn appended inside it is a shape nobody has measured dsh
 *  loading), or when the transcript is not on this box. Returns the turns added. */
async function foldTranscriptDelta(
  ctx: RouteHost,
  dirs: Array<string>,
  cwd: string,
  dshId: string,
  transcriptId: string,
): Promise<number> {
  const folded = await firstTranscript(dirs, transcriptId);

  if (folded === undefined || folded.turns.length === 0) {
    return 0;
  }

  let handle: Awaited<ReturnType<RouteHost["sessionPersistence"]["open"]>>;

  try {
    handle = await ctx.sessionPersistence.open(asSessionId(dshId), "write");
  } catch (error) {
    if (error instanceof Error && error.name === "SessionAlreadyOwnedError") {
      await trace(`fold ${dshId}: owned elsewhere, skipped`);

      return 0;
    }

    throw error;
  }

  try {
    const { events } = await handle.read(0);
    const ids = new Set<string>();
    const texts = new Set<string>();
    const calls = storedCallIds(events);
    let lastTurn = 0;
    let openTurn = false;

    for (const e of events) {
      if (e.type === "turn/start") {
        lastTurn = Math.max(lastTurn, turnOf(e));
        openTurn = true;
      }

      if (e.type === "turn/end") {
        openTurn = false;
      }

      if (e.type !== "user/message") {
        continue;
      }

      const m = userMessageOf(e);

      if (m.id) {
        ids.add(m.id);
      }

      if (m.text) {
        texts.add(spaced(m.text));
      }
    }

    if (openTurn) {
      await trace(`fold ${dshId}: tail turn ${lastTurn} open, skipped`);

      return 0;
    }

    const fresh = folded.turns.filter((t) => {
      const text = promptTextOf(t);

      return (
        !ids.has(t.id) &&
        !CLI_ECHO.test(text) &&
        !storedHolds(texts, text) &&
        !holdsAnyCall(calls, t)
      );
    });

    if (fresh.length === 0) {
      return 0;
    }

    // A copy of the log before the append, so a fold that turns out wrong is one file move away
    // from undone; the trace line names it.
    // dsh's locate needs the cwd as well as the id to name the log's directory.
    const located = ctx.sessionPersistence.locate?.({ id: dshId, cwd })?.path;
    let bak = "";

    if (located !== undefined) {
      bak = `${located}.bak-${Date.now()}`;
      await copyFile(located, bak).catch(() => {
        bak = "";
      });
    }

    if (bak === "") {
      // No copy, no append: the promise that a wrong fold is one file move from undone holds or
      // the fold waits (a dsh without `locate`, a disk that refused the copy).
      await trace(`fold ${dshId}: no backup could be written, skipped`);

      return 0;
    }

    const delta = toSessionEvents(
      { ...folded, turns: fresh, title: undefined },
      handle.header.version,
      { seq: events.length, turn: lastTurn },
    );

    await handle.append(delta);
    await handle.flush();
    await trace(`fold ${dshId}: +${fresh.length} turns${bak ? ` (before: ${bak})` : ""}`);

    return fresh.length;
  } finally {
    await handle.close();
  }
}

/** The model a restored transcript should open on, and the mount that serves it; undefined
 *  fields leave dsh's own fallback in place. */
export type PickSettings = (
  folded: FoldedTranscript,
) => Promise<{ provider: string | undefined; model: string | undefined }>;

/** Same id opened twice at once (double click, two tabs) shares one creation. */
function openTranscript(
  ctx: RouteHost,
  dirs: Array<string>,
  cwd: string,
  id: string,
  claudeIdOf: (id: string) => string,
  registry: WorkspaceRegistry | undefined,
  heal?: HealHost,
  pickSettings?: PickSettings,
): Promise<Opened> {
  let job = opening.get(id);

  if (!job) {
    job = openTranscriptOnce(
      ctx,
      dirs,
      cwd,
      id,
      claudeIdOf,
      registry,
      heal,
      undefined,
      pickSettings,
    ).finally(() => opening.delete(id));
    opening.set(id, job);
  }

  return job;
}

/**
 * The session format the installed dsh creates: its catalog's current version; without the
 * catalog, the version of a stored log dsh marks current; without either, 4, the only version a
 * supported dsh creates. A lower guess fails the open, since dsh refuses to create an older log
 * ("encodeCurrent requires Session format v4"), which is what Restore hit on Windows (#246). The
 * stored-log fallback is @kiluahh's, from the same issue.
 */
export async function createVersion(persistence: {
  list: SessionPersistence["list"];
}): Promise<number> {
  const fromCatalog = await currentLogVersion();

  if (fromCatalog !== undefined) {
    return fromCatalog;
  }

  const listed = await persistence.list().catch(() => []);

  const current = listed.flatMap((e) =>
    "header" in e && e.formatStatus === "current" ? [e.header.version] : [],
  );

  return current.length > 0 ? Math.max(...current) : 4;
}

/**
 * Loads a Claude Code transcript and creates a dsh session from it, or
 * returns the existing session if one with this id is already live.
 */
export async function openTranscriptOnce(
  ctx: RouteHost,
  dirs: Array<string>,
  cwd: string,
  id: string,
  claudeIdOf: (id: string) => string,
  registry: WorkspaceRegistry | undefined,
  heal?: HealHost,
  reseedFrom?: string,
  pickSettings?: PickSettings,
): Promise<Opened> {
  // dsh 0.1.5 lists a session under a workspace only once it is on that workspace's own
  // `sessionIds`; a session that merely exists (older dsh derived the workspace from its cwd)
  // shows "Show" in the archive but opens nowhere. Attach after the log is written, since dsh
  // validates the stored header's cwd against the workspace path. Idempotent, so an already-open
  // session from before this ran is attached on its next Open.
  // `sessionId` is dsh's id for the session. A row's `id` is the transcript's, which differs
  // for a session the plugin started (see `claudeIdOf`), and dsh knows only its own.
  const attach = async (sessionId: string) => {
    if (!registry) {
      return;
    }

    const ws = (await registry.resolveByPath(cwd)) ?? (await registry.create(cwd));
    await ws.attachSession(asSessionId(sessionId));
  };

  // Through dsh's own `unarchiveSession`, which edits under the registry's lock. Every path that
  // opens a row runs it: an archived session the store still holds took the early return below and stayed
  // archived, and the client hides archived sessions, so Restore opened nothing.
  const unarchive = async (sessionId: string) => {
    if (!registry?.archivedSessionIds.includes(asSessionId(sessionId))) {
      return;
    }

    await registry.unarchiveSession(asSessionId(sessionId));
  };

  if (ctx.sessions.get(asSessionId(id))) {
    await unarchive(id);
    await attach(id);

    return { id, existed: true };
  }

  // Owned by id across every workspace, not just this `cwd`: an SSH-box session is stored under a
  // local placeholder cwd, not the transcript's own path, so filtering by `cwd` would miss it and
  // fall through to a local transcript read that ENOENTs (the body lives on the box). `cwd` is only
  // needed for the non-owned read below, where the transcript really is on this box's disk.
  // A reseed moved the refused log aside a moment ago; dsh's list may still name the id, and the
  // create path below is the point of the call. `reseedFrom` is the transcript to seed from: for a
  // dsh-started session that is the hash of the dsh id, while the session keeps its own id.
  const reseed = reseedFrom !== undefined;

  const owned = reseed
    ? undefined
    : dshSessionsFor(
        await ctx.sessionPersistence.list(),
        null,
        claudeIdOf,
        new Set(registry?.archivedSessionIds ?? []),
      ).get(id);

  if (owned) {
    // The stored log is the session, so make sure dsh can load it before handing it over: a log
    // refused for one of the reasons the plugin mends is healed here, and one refused for any
    // other reason is answered as an error instead of a silent "did not appear" (dsh's own
    // resume 500s later, out of this route's sight). No heal host (the old signature) skips it.
    const refusal = heal ? await probeLoad(heal, owned.id) : undefined;

    if (heal && refusal !== undefined) {
      const path = heal.persistence.locate?.({ id: owned.id, cwd }).path ?? rawLogPath(refusal);

      const verdict =
        path !== undefined && knownRefusal(refusal)
          ? (await healLog(heal, owned.id, path, refusal)).verdict
          : "unknown";

      if (verdict !== "healed") {
        throw new Error(serverText("logRefused", { reason: refusal.slice(0, 200) }));
      }
    }

    // A session driven from the terminal since it was last in dsh has transcript turns the stored
    // log lacks; append them now, before the tab reads the log, so the reopen shows the whole
    // conversation rather than the count it had when first restored.
    const turnsAdded = heal ? await foldTranscriptDelta(ctx, dirs, cwd, owned.id, id) : 0;
    await unarchive(owned.id);
    // Persisted but not in the store (a restart unloads it): the workspace list is the only way it
    // reaches the sidebar, and dsh reads its header from persistence, which lists it by now.
    await attach(owned.id);

    return { id: owned.id, existed: true, healed: refusal !== undefined, turnsAdded };
  }

  // This PC: the archive lists only local transcripts, so an opened one is always here. An
  // imported one is not under `projects/` at all, which is why the caller passes both dirs.
  const folded = await firstTranscript(dirs, reseedFrom ?? id);

  if (folded === undefined) {
    throw new Error(serverText("transcriptNotFound"));
  }

  if (folded.turns.length === 0) {
    throw new Error(serverText("transcriptNoTurn"));
  }

  // The version this dsh writes decides both the header below and the shape of every tool result.
  const logVersion = await createVersion(ctx.sessionPersistence);
  const seed = toSessionEvents(folded, logVersion);
  const pick = await pickSettings?.(folded);

  if (pick) {
    seed.push(
      ...settingsEvents(
        { ...pick, permissionMode: folded.permissionMode },
        seed.at(-1)?.time ?? folded.createdAt,
        seed.length,
      ),
    );
  }

  // A session's log reaches disk only through the persistence write handle its creator opens
  // (dsh 0.1.5 does this in the agent-loop creation transaction). The store's own
  // prepare/enter/announce/flush owns no handle, so `session/flush` found no writer for this id and
  // answered nothing: the seed was dropped silently, and the client's adopting `sessions.create`
  // then found no stored session and made a blank one under the same id. Write the log here.
  let handle: Awaited<ReturnType<typeof ctx.sessionPersistence.create>>;

  try {
    handle = await ctx.sessionPersistence
      .create({
        // The version the installed dsh reads: since 0.1.7 dsh writes v4 files and refuses one whose
        // header says 3 ("session generation filename identifies v4, but its header identifies v3"),
        // which would make every adopted transcript unreadable there.
        version: logVersion,
        id: asSessionId(id),
        createdAt: folded.createdAt,
        cwd,
        isSeeded: false,
      })
      // Once the create settles, either way, the kept session list may lack this one.
      .finally(() => forgetSessionList(ctx.sessionPersistence));
  } catch (error) {
    // create() scans the disk and throws SessionAlreadyExistsError when the log is already there,
    // even though neither ctx.sessions nor the persistence list this route read had it loaded: a
    // session dropped from the running catalog whose file survived (a failed load, a log restored
    // by hand), or a create racing another open. Reseeding would collide and the stored log IS the
    // session, so surface it instead of answering 500 "already exists": unarchive, attach to the
    // workspace, open it. Match the class by name so no persistence-internal import is needed.
    // Only the error's `name` is read; any other value rethrows.
    if (!isRec(error) || error.name !== "SessionAlreadyExistsError") {
      throw error;
    }

    await unarchive(id);
    await attach(id);

    return { id, existed: true };
  }

  try {
    await handle.append(seed);
    await handle.flush();
  } finally {
    await handle.close();
  }

  await attach(id);

  return {
    id,
    existed: false,
    turns: folded.turns.length,
    events: seed.length,
    permissionMode: folded.permissionMode,
  };
}

/** A cwd-scoped read's destination: the box it runs on, and the path to read there. */
export interface CwdTarget<T extends string | null> {
  box: MountBox;
  cwd: T;
}

/** One mount's own box: which `claude` to run, where its config lives, and whether it is remote. */
export interface MountBox {
  configDir: string;
  command?: string;
  sshHost?: string;
  /** The mount's `systemPrompt` config; absent reads as `claude`, the default. */
  systemPrompt?: "claude" | "dsh";
  /** The mount's `loginKey` (class.ts): what `liveCount` compares, so a status read for an account
   *  counts that account's processes, not This box's. Absent for the fallback box (this box). */
  loginKey?: string;
}

/**
 * That box's `~/.claude`, where its user-scope CLAUDE.md and settings both live. A mount's
 * `configDir` is resolved against this PC's home, so a remote box's path has to come from its own
 * `$HOME`, which `homeAt` asks once per host.
 */
const claudeHomeOf = async (box: MountBox): Promise<string> =>
  box.sshHost ? `${await homeAt(box)}/.claude` : box.configDir;

/**
 * Where that box keeps a directory's transcripts. The same directory the adapter's own
 * `projectDir` names for this PC, resolved against the box's `~/.claude` instead. The cwd is
 * already the remote path, since it is the directory the session runs in. Auto-memory sits under
 * the same kind of directory but is keyed by repository, not by cwd; see `memoryDirAt`.
 * With `ids`, the directory that really holds one of those transcripts on an SSH box: a chat keeps
 * its file where it began, also after a folder rule moved it (`transcriptDirName`).
 */
const projectDirAt = async (
  box: MountBox,
  cwd: string,
  ids: ReadonlyArray<string> = [],
): Promise<string> => {
  const home = await claudeHomeOf(box);
  const projects = join(home, "projects");
  const own = projectDirName(box.sshHost ? cliPath(home, cwd) : cwd);

  return join(projects, await transcriptDirName(box, projects, own, ids));
};

/** What the event stream needs from the adapter; see `SessionRouteOptions.events`. */
export interface EventsDeps {
  hub: EventHub;
  snapshot: (session: string | null) => Array<OmcEvent>;
  /** The snapshot part that needs a read, written once the connection is registered. */
  late?: (session: string | null) => Promise<Array<OmcEvent>>;
  replies: {
    liveTurn: (sessionId: string) => LiveTurnReply | Record<string, never>;
    turns: (sessionId: string) => TurnsReply;
    asides: (sessionId: string) => AsidesReply;
    idle: (sessionId: string) => IdleReply;
    permissionMode: (sessionId: string) => PermissionModeState;
  };
}

/** Everything the routes need from the adapter. */
export interface SessionRouteOptions {
  log: (level: string, msg: string) => void;
  /** Hands the adapter the heal host the routes build, so a wake that finds a session refused
   *  can heal it too. */
  onHeal?: (heal: HealHost) => void;
  /**
   * Claude Code project dirs for a workspace path, in read order. Normally one; with the transcript
   * switch on it is the plugin's own store first and the real `~/.claude` second, so a session
   * started from a terminal is still listed and still opens.
   */
  projectDir: (cwd: string) => Array<string>;
  /** The parents of every project dir, same order. */
  projectsDir: Array<string>;
  /** Claude session ids the adapter started itself. */
  startedIds: () => Promise<Iterable<string>>;
  claudeIdOf: (id: string) => string;
  settingsPath?: string;
  configDir: string;
  boxesPath?: string;
  /** Where an imported transcript is kept: the plugin's own state dir, never Claude's `projects/`. */
  importedDir?: string;
  /** State file holding the SSH boxes the panel manages; the adapter mounts one instance per box. */
  sshBoxesPath?: string;
  /** Mount or withdraw provider instances so they match the saved SSH-box list, without a restart. */
  onSshBoxes?: (boxes: Array<SshBox>) => Promise<void> | void;
  /** The accounts beside this box's default login (Settings → Boxes, under This box). Absent in a
   *  registration that mounts none, such as the suite's. */
  accounts?: {
    /** `<STATE_DIR>/accounts.json`. */
    path: string;
    /** Mount or withdraw account instances to match the saved list, without a restart. */
    onChange: (accounts: Array<Account>) => Promise<void> | void;
    /** Every local mount other than the default, plugin-added or hand-written. */
    localMounts: () => Array<LocalMount>;
    /** Ids this plugin mounted from accounts.json. */
    mounted: () => Set<string>;
  };
  /** State file mapping placeholder workspaces to their box + real remote path. */
  remoteWorkspacesPath?: string;
  /** Refresh the adapter's live placeholder→remote-cwd map after the list changes, without a restart. */
  onRemoteWorkspaces?: (workspaces: Array<RemoteWorkspace>) => Promise<void> | void;
  command?: string;
  /** `command` as it stands now: a bare name the adapter looks up again until it is found
   *  (`localConfig`), so a `claude` installed after load is reached without a restart. */
  commandNow?: () => string;
  /** The `command` as configured, before this box's PATH resolution. Work on another box is named
   *  this: an absolute path found here means nothing there, and probing a box with it left every
   *  box reading "no claude" and its Claude Code version unknown (owner, 2026-09-22). Defaults to
   *  `command`. */
  boxCommand?: string;
  /** Non-empty when this instance drives Claude Code on a remote host over ssh; the status and
   * identity probes run there so the panel reports the remote box, not this one. */
  sshHost?: string;
  /**
   * The box behind a provider id, for a request that names the session's own mount. Routes register
   * once, under whichever instance mounted first, so without this every session read the registering
   * instance's box: pick a box's model in the picker and the panel still reported this PC. The
   * client resolves the session's provider from dsh's model directory and sends it along; an id the
   * registry does not know (an instance withdrawn since the tab loaded) falls back to the
   * registering instance, which is what the request would have used anyway.
   */
  instanceFor?: (provider: string | null) => MountBox | undefined;
  /**
   * The box behind a hostname, for a read that is about a remote workspace rather than about a
   * provider the client named. A remote workspace's files live on its box whichever model the
   * session runs, the same way the turn itself does (adapter's `boxFor`), so the mount is looked up
   * by host here instead of by provider id. Falls back to a plain ssh box when no mount matches.
   */
  instanceForHost?: (host: string) => MountBox | undefined;
  /** What a login probe found for a mount (`null` = the default one), so the adapter can name a
   *  logged-out box in the picker. `problem`: the CLI itself is missing or cannot start. */
  onLoginStatus?: (provider: string | null, loggedIn: boolean, problem?: CliProblem) => void;
  /** Per-session turn accounting buffer from the adapter. */
  turnRecords?: Map<string, Array<TurnRecord>>;
  /** dsh version read off the package this plugin loads beside; null when unavailable. */
  dshVersion?: string | null;
  /** The running turn's figures per session, for the status row; absent when no turn is running. */
  liveTurn?: Map<string, LiveTurn>;
  /** The event stream to open tabs (src/events.ts): the hub the `/events` route attaches to, the
   *  snapshot a tab gets on connect, and the reply builders the polled routes answer with so a
   *  route body and an event body are one function's output. Absent in tests that wire only the
   *  maps, in which case each route keeps its own body. */
  events?: EventsDeps;
  /** Idle watchdog state from the adapter. */
  idle?: {
    deadlineFor(session: string): number | null;
    extend(session: string): boolean;
    timeoutMs: number;
  };
  /** Tool activity as the Tune switch reads and sets it, with whether this dsh takes rows at all. */
  toolMode?: {
    info(): Promise<ToolModeInfo>;
    set(mode: ToolMode): Promise<ToolModeInfo>;
  };
  /** The keeper switch's facts: the config's `spawn` key and whether this platform runs a keeper. */
  spawnMode?: { info(): SpawnModeInfo };
  /** Terminal sync: whether terminal `/resume` exchanges mirror into the dsh session. */
  terminalSync?: {
    info(): { enabled: boolean };
    set(enabled: boolean): Promise<{ enabled: boolean }>;
  };
  /** Per-session permission mode: read the effective mode, set or clear the override. */
  permissionModes?: {
    info: (sessionId: string) => PermissionModeInfo;
    set: (sessionId: string, mode: string | null) => Promise<PermissionModeReply>;
    /** Store the mode a restored transcript ran under, unchecked; dsh's shield clamps it at spawn. */
    restore: (sessionId: string, mode: string) => Promise<void>;
  };
  /** Rewind a session's files (and, unless a dry run, Claude's conversation) to a user prompt. */
  rewind?: (sessionId: string, uuid: string, dryRun: boolean) => Promise<RewindReply>;
  /** The CLI's own context breakdown for a session with a live process. */
  contextUsage?: (sessionId: string) => Promise<ContextUsageReply>;
  /** The CLI's own skill report (`/skill-doctor`) for a session, run as a throwaway one-shot. */
  skillDoctor?: (sessionId: string) => Promise<SkillDoctorReply>;
  /** The dock card's Trust action for a session whose folder ran untrusted (`routes/trust.ts`). */
  trustFolder?: (sessionId: string) => Promise<{ ok: boolean; error?: string }>;
  /** The session's trust state when the dock opens it, before any turn (`routes/trust.ts`). */
  checkTrust?: (sessionId: string) => Promise<{ ok: boolean }>;
  /** Every Claude mount's provider id, the ids a browser names as `provider`. */
  mountIds?: () => Array<string>;
  /** Whether a session runs on one of this plugin's Claude mounts. */
  claudeSession?: (sessionId: string) => boolean;
  /** The mount a session runs on; undefined for one that runs on none of the plugin's. */
  providerOf?: (sessionId: string) => string | undefined;
  /** Whether the session's Claude runs without the person's settings, and so keeps no checkpoints. */
  isolated?: (sessionId: string) => Promise<boolean>;
  /** The CLI's working-tree diff for a session with a live process. */
  workspaceDiff?: (sessionId: string) => Promise<WorkspaceDiffReply>;
  /** Permission rules and hooks for a session with a live process. */
  permissionReadout?: (sessionId: string) => Promise<PermissionReadoutReply>;
  /** The hooks the session's CLI has run so far, oldest first, for the Diagnostics tab. */
  hookRuns?: (sessionId: string) => Array<HookRun>;
  /** MCP servers of a session's live process, and a reconnect for one of them. */
  mcp?: {
    status: (sessionId: string) => Promise<McpStatusReply>;
    reconnect: (sessionId: string, name: string) => Promise<{ ok: boolean; error?: string }>;
    /** Pin one MCP server's tools back to asking, or clear the pin. */
    ask: (
      sessionId: string,
      name: string,
      ask: boolean,
    ) => Promise<{ ok: boolean; error?: string }>;
    /** Start an OAuth login for one server; the reply carries the sign-in page to open. */
    authenticate: (
      sessionId: string,
      name: string,
    ) => Promise<{ ok: boolean; authUrl?: string; error?: string }>;
  };
  /** The rules recent approval requests suggest, per session; the Tune tab offers them as chips. */
  permissionAsks?: Map<string, Array<string>>;
  /** Ask a side question over HTTP, optionally seeded with the working-tree diff. The answer lands
   *  in the ring `sideQuestions` serves, so the caller gets only whether the question went out. */
  askAside?: (
    sessionId: string,
    question: string,
    seed: { withDiff: boolean; path: string; quote: string },
  ) => Promise<{ ok: boolean; error?: string }>;
  /** `/btw` side questions and their answers, per session; the client bubble reads them. */
  sideQuestions?: Map<string, Array<AsideEntry>>;
  /** Claude's own live tasks for a session, for the Tasks tab. */
  liveTasks?: (sessionId: string) => Array<LiveTask>;
  /** Tokens the session's background tasks and subagents have used, rows long dropped included. */
  taskTokens?: (sessionId: string) => number;
  /** When the session's live Claude process started, in ms; undefined when none is alive. Session
   *  crons live only in that process, so the Tasks tab lists only the ones it made. */
  processStartedAt?: (sessionId: string) => number | undefined;
  /** The load view: every live Claude process's facts, and the reaper's kill for one or all idle. */
  load?: {
    sources: () => Array<LoadSource>;
    end: (sessionId: string, force: boolean) => "ended" | "busy" | "missing";
    endIdle: () => number;
  };
  /** Ask the CLI to stop one of its tasks. */
  stopTask?: (sessionId: string, taskId: string) => Promise<{ ok: boolean; error?: string }>;
  /** Send `/compact` to the session as its next prompt, for the context nudge's button. */
  compactNow?: (sessionId: string) => Promise<{ ok: boolean; error?: string }>;
  /** The tail of one task's output, or the CLI's error. */
  taskOutput?: (
    sessionId: string,
    taskId: string,
  ) => Promise<{ ok: boolean; output?: string; error?: string }>;
  /** The steer card's poll: typed steers Claude has not read yet (in the CLI's queue, or in dsh's
   *  inbox while a dsh tool runs), and holds open for an edit. Calling it re-arms the holds' idle
   *  timers. */
  steersFor?: (sessionId: string) => {
    inTool?: true;
    waiting: Array<{
      id: string;
      text: string;
      at: number;
      relayed?: true;
      attachments?: Array<SteerAttachment>;
    }>;
    held: Array<{ id: string; text: string; attachments?: Array<SteerAttachment> }>;
  };
  /** Take waiting steers back from Claude for an edit; the answer names the hold and its text. */
  holdSteers?: (
    sessionId: string,
    ids: Array<string>,
  ) => Promise<
    | { ok: true; holdId: string; text: string }
    | { ok: false; reason: "sent" | "gone" | "error" | "relayed"; error?: string }
  >;
  /** Cut the running turn short and send these waiting steers as the next turn. */
  sendSteerNow?: (sessionId: string, ids: Array<string>) => Promise<SteerEditReply>;
  /** End a hold: put it back as it was, drop it, or send one message with new text in its place. */
  releaseHold?: (
    sessionId: string,
    holdId: string,
    how: "restore" | "drop" | { text: string },
  ) => Promise<
    { ok: true } | { ok: false; reason: "sent" | "gone" | "error" | "relayed"; error?: string }
  >;
  /** Sessions whose last turn failed for want of a login, read beside the asides for the card. */
  loginNeeded?: Map<string, LoginNeed>;
  /** Run `claude accept-program` for a session's recorded refusal (the card's button). */
  acceptProgram?: (sessionId: string, list: boolean) => Promise<AcceptReply | undefined>;
  /** dsh session id → the model switch its last turn reported, for the `fallback` field beside the
   *  card; the notices tick reads it at the stop transition. */
  sessionFallbacks?: Map<string, FallbackRecord>;
  /** The box a session runs on, for the update card and the Tune rows: this box when `host` is empty. */
  boxOfSession?: (sessionId: string) => { host: string; label: string };
  /** A box's `claude` moved on: forget its flag probe so the next spawn reads the new binary. */
  claudeUpdated?: (host: string) => void;
  /** A panel login on a box (this box when empty) succeeded: clear its cards, relist its models. */
  loginDone?: (host: string) => void;
  /** Log out on a box: kill its live Claude processes so nothing keeps answering on a gone login. */
  logoutDone?: (host: string) => void;
  /** Live Claude processes on a box, for the row to name when the box reads logged out. */
  liveCount?: (host: string) => number;
  /** Persist a session's aside ring after the route mutates it (e.g. a dismiss), so the change survives a restart. */
  persistAsides?: (sessionId: string) => void;
  /** Saved opening prompts, keyed by session id plus `default`, and the writer the starter card uses. */
  starters?: Map<string, string>;
  setStarter?: (key: string, text: string | undefined) => void;
  /** The live thinking budget the Tune selector reads and sets per session. */
  thinking?: {
    info: (sessionId: string) => { tokens: number | null | undefined };
    set: (
      sessionId: string,
      tokens: number | null,
    ) => Promise<{ ok: boolean; tokens: number | null; live: boolean; error?: string }>;
  };
  /** The model catalog for advisor model selection. */
  models?: () => Promise<Array<{ id: string; name: string }>>;
  /** Every model one mount can still name, whatever its picker leaves out right now: what a
   *  remembered model is judged against (`ClaudeCodeAdapter.offeredModels`). */
  offeredModels?: (provider?: string) => Promise<Array<{ id: string; name: string }>>;
  /** The Settings card's Models block: every mount with its rows, hidden ones included, and
   *  where the mount's traffic goes. */
  pickerModels?: () => Promise<
    Array<{
      provider: string;
      host: string | null;
      models: Array<PickerRow>;
      custom: Array<CustomModel>;
      route: Route;
    }>
  >;
  /** Announces a changed picker to dsh, after a hints write that hid or showed a model. */
  modelsUpdated?: () => void;
  /** Replaces the models added in Settings for one mount; `error` is the sentence to show. */
  setCustomModels?: (
    provider: string,
    models: ReadonlyArray<CustomModel>,
  ) => Promise<{ models: Array<CustomModel> } | { error: string }>;
  /** The provider id this machine's Claude mounts under; a restored session is put on it. */
  providerId?: string;
  /** Re-read plugins into a session's live process after a plugin/marketplace mutation, so the
   *  change applies now instead of at the next spawn. `live` is false when there is no process. */
  reloadPlugins?: (sessionId: string) => Promise<{ ok: boolean; live: boolean; error?: string }>;
  /** Re-read skills into a session's live process after a create, edit or remove, so the change
   *  applies now instead of at the next spawn. `live` is false when there is no process. */
  reloadSkills?: (sessionId: string) => Promise<{ ok: boolean; live: boolean; error?: string }>;
  /** The plugins a session's live process failed to load, from its init frame. Empty when clean or
   *  when no process has run. */
  pluginErrors?: (sessionId: string) => Array<PluginLoadError>;
  /** The plugins a session's live process loaded with a warning, from its init frame. Empty when
   *  clean or when no process has run. */
  pluginWarnings?: (sessionId: string) => Array<PluginLoadError>;
  /** Every session holding an open prompt, for the browser's background notices. */
  awaiting?: () => Record<
    string,
    { kind: "approval" | "question" | "plan"; id: string; since: number }
  >;
  /** Whether this plugin waits out a usage limit and continues the turn itself. */
  continueAfterLimit?: boolean;
}

/** The transcript of a dsh session, read from the box it runs on: under its Claude id (sessions the
 *  adapter started) or its own id (sessions restored from a transcript), whichever exists. Without
 *  what its subagents said (`readTranscript` adds that): the Rewind and Tasks tabs do not show it,
 *  and 26 of them took up to 5 s to read. */
async function sessionTranscript(
  box: MountBox,
  dir: string,
  sessionId: string,
  claudeIdOf: (id: string) => string,
): Promise<FoldedTranscript | undefined> {
  for (const id of [claudeIdOf(sessionId), sessionId]) {
    const folded = await foldTranscriptAt(box, join(dir, `${id}.jsonl`));

    if (folded !== undefined) {
      return folded;
    }
  }

  return undefined;
}

/**
 * When each session last had a recap asked for it, so the second tab asking for the same return is
 * dropped instead of billed. The watcher that fires a recap runs in every open tab, and its queue is
 * in-memory and per-tab: a laptop and a phone both looking at the box both notice the same return
 * and both post. Only the server sees both, so the guard lives here.
 *
 * A minute is enough and needs nothing from the client: two tabs noticing one return post within a
 * second or two of each other, and a second recap cannot be *earned* faster than the away bar, whose
 * smallest offered value is a minute. Nothing expires it on a timer. A stale entry is one number,
 * and the write path sweeps what it passes.
 */
const RECAP_GAP_MS = 60_000;
const recapAsked = new Map<string, number>();

/** True when this session already had one within the gap. Records the ask when it does not. */
function recapIsRepeat(sessionId: string, now: number): boolean {
  const last = recapAsked.get(sessionId);

  if (last !== undefined && now - last < RECAP_GAP_MS) {
    return true;
  }

  for (const [id, at] of recapAsked) {
    if (now - at >= RECAP_GAP_MS) {
      recapAsked.delete(id);
    }
  }

  recapAsked.set(sessionId, now);

  return false;
}

/** `projectDir(cwd)` → Claude Code project dir; `startedIds()` → ids the adapter started itself. */
export function registerSessionRoutes(
  ctx: PluginContext,
  {
    log,
    onHeal,
    projectDir,
    projectsDir,
    startedIds,
    claudeIdOf,
    settingsPath,
    configDir,
    boxesPath,
    importedDir,
    sshBoxesPath,
    onSshBoxes,
    accounts,
    remoteWorkspacesPath,
    onRemoteWorkspaces,
    command: commandAtLoad,
    commandNow,
    boxCommand,
    sshHost,
    turnRecords,
    dshVersion,
    liveTurn,
    events,
    idle,
    toolMode,
    spawnMode,
    terminalSync,
    permissionModes,
    thinking,
    rewind,
    contextUsage,
    skillDoctor,
    trustFolder,
    checkTrust,
    mountIds,
    claudeSession,
    providerOf,
    isolated,
    workspaceDiff,
    permissionReadout,
    hookRuns,
    askAside,
    mcp,
    permissionAsks,
    sideQuestions,
    liveTasks,
    taskTokens,
    processStartedAt,
    load,
    stopTask,
    taskOutput,
    compactNow,
    steersFor,
    holdSteers,
    releaseHold,
    sendSteerNow,
    loginNeeded,
    acceptProgram,
    sessionFallbacks,
    boxOfSession,
    claudeUpdated,
    loginDone,
    logoutDone,
    liveCount,
    persistAsides,
    starters,
    setStarter,
    models,
    offeredModels,
    pickerModels,
    modelsUpdated,
    setCustomModels,
    providerId,
    reloadPlugins,
    reloadSkills,
    pluginErrors,
    pluginWarnings,
    awaiting,
    continueAfterLimit,
    instanceFor,
    instanceForHost,
    onLoginStatus,
  }: SessionRouteOptions,
): void {
  /** This box's `claude` as it stands at the moment of the call (`commandNow`), else as loaded. */
  const commandOf = (): string | undefined => commandNow?.() ?? commandAtLoad;

  // Claude Code updaters, one per box, on globalThis so a second registration in one process reuses
  // them rather than a stale closure (the WATCH_SWEEP pattern in adapter.ts). A headless claude never
  // updates itself; the tick below is the plugin standing in for the CLI's own terminal updater.
  // The two symbol keys are this plugin's own, declared in dsh.ts; nothing else writes them.
  const g: typeof globalThis & {
    [CLAUDE_UPDATERS]?: Map<string, ClaudeUpdater>;
    [CLAUDE_UPDATE_TICK]?: { timer: ReturnType<typeof setInterval>; tick: () => Promise<void> };
  } = globalThis;

  const updaters = (g[CLAUDE_UPDATERS] ??= new Map<string, ClaudeUpdater>());

  /** The updater for `host` ("" for this box), built on first sight. */
  const updaterFor = (host: string, label: string): ClaudeUpdater => {
    const have = updaters.get(host);

    if (have) {
      return have;
    }

    // A box runs its own claude, by the configured name: this box's resolved absolute path
    // means nothing there, and probing with it left the box reading "no claude".
    const cli = (host ? (boxCommand ?? commandOf()) : commandOf()) ?? "claude";

    const exec: Exec = host
      ? (args, timeoutMs) =>
          run(
            "ssh",
            sshArgs(host, `${shqCommand(cli)} ${args.map(shq).join(" ")}`),
            undefined,
            undefined,
            timeoutMs,
          )
      : (args, timeoutMs) =>
          run(commandOf() ?? cli, args, cliEnvFor(configDir), undefined, timeoutMs);

    const made = new ClaudeUpdater({
      dir: STATE_DIR,
      host,
      label,
      settingsPath: host ? undefined : settingsPath,
      env: host ? {} : cliEnvFor(configDir),
      exec,
      // The Boxes rows read the version through `runtimeStatus`, whose minute of cache still held
      // the old binary, so the row the update button refreshes on success, and Refresh after it,
      // kept the old version until the minute ran out.
      onUpdated: (updated) => {
        forgetIdentity();
        claudeUpdated?.(updated);
      },
    });

    updaters.set(host, made);

    return made;
  };

  /** The Settings switch for the whole feature (`claudeUpdateOff` in the hints store): off means
   *  no check, no card and no install; the Tune rows still show the history. */
  const updatesOff = async (): Promise<boolean> =>
    sshBoxesPath
      ? (await readHints(join(dirname(sshBoxesPath), "hints.json"))).claudeUpdateOff === true
      : false;

  /** Every box: this one plus each saved ssh box; a box removed in Settings drops out. */
  const tick = async () => {
    if (await updatesOff()) {
      return;
    }

    const boxes = sshBoxesPath ? await readSshBoxes(sshBoxesPath) : [];
    const keep = new Set([""]);
    updaterFor("", hostname());

    for (const b of boxes) {
      keep.add(b.host);
      updaterFor(b.host, b.name);
    }

    for (const host of updaters.keys()) {
      if (!keep.has(host)) {
        updaters.delete(host);
      }
    }

    for (const u of updaters.values()) {
      const state = await u.check().catch(() => undefined);

      // The one place an install starts without a click.
      if (state && state.auto && newer(state) && !state.busy) {
        void u
          .runUpdate("auto")
          .catch((cause: unknown) =>
            log("warn", `claude update on ${u.state().label}: ${errorText(cause)}`),
          );
      }
    }
  };

  // The interval calls through the global, so a re-registration in one process (a re-mount after a
  // config change) swaps in its own `tick`, with its own `command` and env, instead of the first one's.
  if (boxOfSession) {
    const held = g[CLAUDE_UPDATE_TICK];

    // Nothing in a tick throws today (every read catches), but a timer callback has no caller to
    // reject to, so the one that ever does is logged rather than left as an unhandled rejection.
    const fire = () =>
      void g[CLAUDE_UPDATE_TICK]
        ?.tick()
        .catch((cause: unknown) => log("warn", `claude update tick: ${errorText(cause)}`));

    if (held) {
      held.tick = tick;
    } else {
      setTimeout(fire, 60_000).unref?.();
      const timer = setInterval(fire, 30 * 60_000);
      timer.unref?.();
      g[CLAUDE_UPDATE_TICK] = { timer, tick };
    }
  }

  /** The box a request is about: the session's own mount when it named one, else this instance. */
  const boxOf = (url: URL): MountBox =>
    instanceFor?.(url.searchParams.get("provider")) ?? {
      configDir,
      command: commandOf(),
      sshHost,
    };

  /**
   * The box whose Claude Code an update card is about: the mount the session's model picker names,
   * so the card and its Update button follow the CLI you chose.
   *
   * Not the box the turn runs on. Those differ in a remote workspace, whose turns go to its box
   * whichever mount answers: keying the card to that made it report a version the person had not
   * selected, in a session where they had deliberately picked another (owner, 2026-09-22). The
   * picker is the choice; the card reports on the choice.
   *
   * A provider that names no box, and a request that names no provider, both mean this box.
   */
  const updateBoxOf = (url: URL, sessionId: string | null) => {
    const named = url.searchParams.get("provider");

    if (named !== null) {
      const host = instanceFor?.(named)?.sshHost ?? "";

      // The box's saved name when an updater already knows it ("Lilly"), its ssh host otherwise.
      return host
        ? { host, label: updaters.get(host)?.state().label ?? host }
        : { host: "", label: hostname() };
    }

    const own = sessionId === null ? undefined : boxOfSession?.(sessionId);

    return own ?? { host: "", label: hostname() };
  };

  /** The remote workspaces, as the routes below last wrote them; seeded from disk at registration. */
  let remoteWorkspaces: Array<RemoteWorkspace> = [];
  /** One writer at a time on remote-workspaces.json. POST, DELETE, a box removal and the GET
   *  reconcile each read the file, change the list and write it back, and the Boxes card refetches
   *  whenever dsh's workspace store changes, so two of them can overlap; unserialized, the second
   *  would write back a list that lacks the row the first just added. The seed read rides the same
   *  chain so it cannot land after a reconcile and put a dropped row back in memory. */
  let rwChain: Promise<unknown> = Promise.resolve();

  /** One read-and-write of the SSH box list at a time: two tabs saving together would otherwise each
   *  start from the same list, and the second would drop what the first added. */
  const sshBoxesQueue = serialQueue();

  const withRwFile = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = rwChain.then(fn, fn);
    rwChain = p.catch(() => {});

    return p;
  };

  /** Settled once the list above holds what is on disk. Until then a remote workspace reads as a
   *  local folder, and a save for its box would land in the placeholder here. Never rejects. */
  let workspacesRead: Promise<void> = Promise.resolve();

  if (remoteWorkspacesPath !== undefined) {
    const seedPath = remoteWorkspacesPath;
    workspacesRead = withRwFile(async () => {
      // The adapter's redirect map is fed from here and nowhere else, in the chain's order: a
      // second read of its own could land after a reconcile and put a dropped row back.
      remoteWorkspaces = await readRemoteWorkspaces(seedPath);
      await onRemoteWorkspaces?.(remoteWorkspaces);
    }).catch((error: unknown) => log("warn", `remote workspaces: ${errorText(error)}`));
  }

  /**
   * Where a cwd-scoped read has to run, and under which path.
   *
   * A remote workspace's dsh cwd is an empty local placeholder dir; its CLAUDE.md files, transcripts,
   * memory and project settings all live on its box, under the real remote path, which is also where
   * the turn runs whichever model is selected (adapter's `boxFor`). Reading them through the named
   * provider at the placeholder path answered about this PC and about a directory nothing uses: an
   * Instructions tab listing the owner's own `~/CLAUDE.md`, a Memory tab pointing at a project dir
   * slugged from the placeholder. Any other cwd is this request's own mount, at the folder a turn
   * there runs in (`farCwd`: a box without that folder runs it in its home).
   */
  const workspaceAt = (cwd: string | null): RemoteWorkspace | undefined =>
    cwd === null ? undefined : remoteWorkspaces.find((w) => w.path === cwd);

  /** The model and mount a transcript restored into `cwd` opens on: the transcript's own last
   *  model, else the one this workspace last ran, in whatever form the lineup still offers (a
   *  retired model takes its family's). A box workspace never run in dsh has no known mount, so
   *  its model stays dsh's fallback. */
  const pickFor =
    (cwd: string): PickSettings =>
    async (folded) => {
      const saved = (await loadWorkspaceModels(STATE_DIR)).get(cwd);
      const wanted = lastModelOf(folded) ?? saved?.model;
      // Against the workspace's own mount and everything it can name: the advisor list this
      // used to read knows no added model and no second mount's rows, so a workspace last run
      // on either came back with no model at all.
      const list = offeredModels ? () => offeredModels(saved?.provider) : models;
      const offered = list ? (await list()).map((m) => m.id) : undefined;

      return {
        provider: saved?.provider ?? (workspaceAt(cwd) ? undefined : (providerId ?? "claude-code")),
        model: wanted && offered ? livingModelId(wanted, offered) : undefined,
      };
    };

  /** That workspace's own transcripts on its box, newest first; an unreachable box lists nothing. */
  const boxTranscripts = async (
    ws: RemoteWorkspace,
    hidden: Set<string>,
  ): Promise<Array<TranscriptListItem>> => {
    const r = await sshTranscripts(ws.host);

    if (!r.ok) {
      log("warn", `transcripts on ${ws.host}: ${r.error}`);

      return [];
    }

    const home = await homeAt({ sshHost: ws.host }).catch(() => "");
    const here = cliPath(`${home}/`, ws.remoteCwd);

    /** A transcript's folder, a Windows box's backslashes as forward ones. */
    const folderOf = (t: TranscriptListItem) =>
      here === ws.remoteCwd ? t.cwd : t.cwd?.replaceAll("\\", "/");

    return r.sessions.filter((t) => folderOf(t) === here && !hidden.has(t.id));
  };

  /**
   * Bring a remote workspace's transcript to this disk so `open` can seed a dsh session from it.
   * The body lives on the box, dsh reads the seed from here, and the plugin's import dir is already
   * one of the directories `open` looks in. A box that cannot be read leaves the open to fall
   * through to whatever is on this disk, which is what it did before.
   */
  const cacheBoxTranscript = async (ws: RemoteWorkspace, id: string): Promise<void> => {
    if (importedDir === undefined) {
      return;
    }

    const box = instanceForHost?.(ws.host) ?? { configDir, command: commandOf(), sshHost: ws.host };
    const path = join(await projectDirAt(box, await farCwd(box, ws.remoteCwd)), `${id}.jsonl`);
    const read = await readAt(box, path).catch(() => null);

    if (read === null) {
      return;
    }

    await mkdir(importedDir, { recursive: true });
    await writeFile(join(importedDir, `${id}.jsonl`), read.text, "utf8");
  };

  /** The folder on a box that `cwd` stands for, so project files may be written there: a remote
   *  workspace's, or the one a folder rule of the request's box names. Undefined on this PC, and
   *  for a folder the box was told nothing about. */
  const farFolderAt = (
    url: URL,
    cwd: string | null,
  ): Pick<RemoteWorkspace, "host" | "remoteCwd"> | undefined => {
    const host = boxOf(url).sshHost;
    const there = host && cwd !== null ? mappedFolder(host, cwd) : undefined;

    return workspaceAt(cwd) ?? (host && there ? { host, remoteCwd: there } : undefined);
  };

  /** Decide which box and path a cwd-scoped read runs against: a remote workspace's real remote
   *  path, else the request's own mount. A string cwd answers a string one: a workspace is only
   *  ever found for a non-null cwd, and its remote cwd is a string. */
  function targetOf(url: URL, cwd: string): Promise<CwdTarget<string>>;
  function targetOf(url: URL, cwd: string | null): Promise<CwdTarget<string | null>>;
  async function targetOf(url: URL, cwd: string | null): Promise<CwdTarget<string | null>> {
    const ws = workspaceAt(cwd);

    if (ws === undefined) {
      const box = boxOf(url);

      return {
        box,
        cwd: cwd === null ? null : await farCwd(box, farFolderAt(url, cwd)?.remoteCwd ?? cwd),
      };
    }

    const box = instanceForHost?.(ws.host) ?? { configDir, command: commandOf(), sshHost: ws.host };

    return { box, cwd: await farCwd(box, ws.remoteCwd) };
  }

  /**
   * Where a transcript for this workspace can be: Claude's own project dir, then the plugin's
   * import dir. An imported file is deliberately not written into `projects/`, so every read that
   * takes an id has to look in both.
   */
  const transcriptDirs = (cwd: string): Array<string> =>
    importedDir === undefined ? projectDir(cwd) : [...projectDir(cwd), importedDir];

  /**
   * Where that box keeps the user-scope settings file. A mount's `configDir` is resolved against
   * this PC's home, so a remote box's path has to come from its own `$HOME` (asked once per host);
   * the project and local scopes hang off the session's cwd, which is already the remote path.
   * An extra account on this computer has a config dir, and so a user file, of its own.
   */
  const userSettingsPathOf = async (box: MountBox): Promise<string | undefined> => {
    if (box.sshHost) {
      return `${await claudeHomeOf(box)}/settings.json`;
    }

    return settingsPath && box.configDir !== configDir
      ? join(box.configDir, "settings.json")
      : settingsPath;
  };

  /**
   * Where that box's CLI keeps a workspace's auto-memory. Not the transcript directory: memory is
   * keyed by repository (`repoRoot`), and `autoMemoryDirectory` in the managed or the user
   * settings moves it somewhere else altogether. The first file that sets the key decides, as in
   * the CLI, and a value that is not an absolute path falls back to the default.
   *
   * The project and local files can set the key too, but the CLI honours those only in a trusted
   * workspace, which the plugin cannot see, and this route writes files: a checked-out repository
   * must not be able to say where. A workspace that relies on one of them lists the default
   * directory here.
   */
  const memoryDirAt = async (box: MountBox, cwd: string): Promise<string> => {
    const userPath = await userSettingsPathOf(box);

    const texts = userPath ? await settingsTexts(box, userPath, null) : [];
    const home = () => homeAt(box);

    const set =
      box.sshHost && userPath
        ? await boxMemoryDirSet(texts, home, userPath)
        : await memoryDirSet(texts, home, process.platform);

    if (set !== undefined) {
      return set;
    }

    return join(await projectDirAt(box, await repoRoot(box, cwd)), "memory");
  };

  // Optional: stock dsh has it; without it archived sessions list but cannot be restored. The
  // routes can serve before it mounts. A request in the first seconds after a restart found no
  // registry and skipped the workspace attach silently, so the session it had just written was
  // nowhere in the sidebar. Hence the live `get` alongside the injected handle.
  let injectedRegistry: WorkspaceRegistry | undefined;

  /** The workspace registry dsh provides, whether injected or looked up on demand, so routes can
   *  serve even before it mounts. */
  const workspaceRegistry = (): WorkspaceRegistry | undefined =>
    injectedRegistry ?? ctx.get?.("workspaceRegistry");

  /** The remote-workspace rows dsh's registry still backs, the file and the adapter's redirect map
   *  brought in line when a row was dropped. Declared ahead of the inject below, which may call it
   *  at once. */
  const reconcileRemoteWorkspaces = (path: string): Promise<Array<RemoteWorkspace>> =>
    withRwFile(async () => {
      const { workspaces, dropped } = await syncRemoteWorkspaces(path, workspaceRegistry(), log);

      if (dropped.length > 0) {
        remoteWorkspaces = workspaces;
        await onRemoteWorkspaces?.(workspaces);
      }

      return workspaces;
    });

  /** Take one remote workspace out of dsh and off disk; answers whether dsh let it go. A row whose
   *  registry delete threw stays whole, row and placeholder both: the sidebar still draws it, and
   *  the reconcile above only ever drops rows the registry lacks, so a row removed here while dsh
   *  kept its workspace would be a sidebar entry with no redirect that nothing puts back. */
  const dropRemoteWorkspace = async (w: RemoteWorkspace): Promise<boolean> => {
    try {
      // SAFETY: workspaceId was returned by registry.create as a WorkspaceId and stored verbatim;
      // delete ignores an unknown id, so a stale value is harmless.
      await workspaceRegistry()?.delete(asWorkspaceId(w.workspaceId));
    } catch (error) {
      log("warn", `remote-workspace delete: ${errorText(error)}`);

      return false;
    }

    await rm(w.path, { recursive: true, force: true }).catch(() => {});

    return true;
  };

  ctx.inject?.(["workspaceRegistry"], (host) => {
    injectedRegistry = host.workspaceRegistry;

    // cordis calls this once the registry is active, its records loaded, so a row it cannot find
    // was deleted (from the sidebar, while this plugin was not looking) and not merely unread.
    if (remoteWorkspacesPath !== undefined) {
      void reconcileRemoteWorkspaces(remoteWorkspacesPath).catch((error: unknown) =>
        log("warn", `remote workspaces sync: ${errorText(error)}`),
      );
    }
  });

  // The CLI wrote the plugin change to settings; ask this session's live process to re-read it so
  // it applies now. Returns whether a live process took it. False (next spawn) when none is up.
  const applyReload = async (session: JsonValue | undefined): Promise<boolean> => {
    if (!reloadPlugins || typeof session !== "string") {
      return false;
    }

    return (await reloadPlugins(session)).live;
  };

  ctx.inject?.(["webServer", "sessions", "sessionPersistence"], (host) => {
    const { webServer, sessions, sessionPersistence } = host;

    if (!webServer || !sessionPersistence) {
      return;
    }

    const routeHost: RouteHost = { webServer, sessions, sessionPersistence };

    // What the heal needs from dsh: its persistence (read-open never takes the write lock), its
    // catalog, and this plugin's state dir. Shared with the adapter's wake path through onHeal.
    const heal: HealHost = {
      persistence: sessionPersistence,
      catalog: () => loadSessionCatalog(),
      stateDir: STATE_DIR,
      log,
    };

    onHeal?.(heal);
    // One sweep per process, after the resume delay, so a boot is not slowed by it and a hot
    // reload does not start a second. Heals the logs dsh refuses for the reasons the plugin
    // knows; anything else is recorded and shown, never touched.
    // The symbol is this plugin's own key on globalThis, typed here once
    const sweepFlag: typeof globalThis & { [HEAL_SWEEP]?: true } = globalThis;

    if (!sweepFlag[HEAL_SWEEP]) {
      sweepFlag[HEAL_SWEEP] = true;
      setTimeout(() => {
        void sweepRefusedLogs(heal)
          .catch((cause: unknown) => log("warn", `heal sweep: ${errorText(cause)}`))
          // Same once-per-process walk: drop the cost rows of sessions dsh has deleted.
          .then(() => pruneDeletedSessions(heal));
      }, HEAL_SWEEP_DELAY_MS).unref?.();
    }

    // A session dsh makes or loads may own a transcript the kept session list does not know. This
    // runs inside dsh's own announcement, where a throw would veto the session.
    ctx.on?.("session/created", (session) => {
      const header = isRec(session) && isRec(session.header) ? session.header : {};

      if (typeof header.id === "string" && typeof header.cwd === "string") {
        addToSessionList(sessionPersistence, {
          id: header.id,
          cwd: header.cwd,
          origin: stringOf(header.origin),
        });
      } else {
        forgetSessionList(sessionPersistence);
      }
    });

    // Once per process, read every transcript list and dsh's sessions ahead of the first Sessions
    // tab open, which otherwise pays the whole read itself: 1.3 s on the owner's box (2026-12-03)
    // against about 170 ms once the rows are kept.
    const warmFlag: typeof globalThis & { [LIST_WARM]?: true } = globalThis;

    if (!warmFlag[LIST_WARM]) {
      warmFlag[LIST_WARM] = true;
      setTimeout(() => {
        void warmSessionLists(projectsDir, importedDir, sessionPersistence).catch(
          (cause: unknown) => log("warn", `list warm-up: ${errorText(cause)}`),
        );
      }, LIST_WARM_DELAY_MS).unref?.();
    }

    // Shared by the plugin-manager routes: check the scope and resolve the session's directory,
    // which is where a `project` or `local` write lands (a `user` write goes to configDir).
    const pluginScopeCwd = async (
      scope: unknown,
      session: JsonValue | undefined,
    ): Promise<{ scope: PluginScope; cwd: string | undefined } | { error: string }> => {
      if (!isPluginScope(scope)) {
        return { error: "scope is user, project or local" };
      }

      const cwd = await sessionCwd(session, sessionPersistence);

      if (pluginScopeNeedsCwd(scope) && cwd === null) {
        return { error: scopeNeedsDirText(scope) };
      }

      return { scope, cwd: cwd ?? undefined };
    };

    // Every `claude plugin` and `claude mcp` mutation below runs on this PC, with the binary and
    // config dir of the session's own mount (an account's change lands in the account's dir, not
    // This box's), while the rosters they act on are read from the session's own box. On a session
    // running over ssh that would write this PC and leave the box alone.
    // The roster then re-reads remote and still shows the old state, so the panel reports nothing
    // happened while the wrong machine changed. Refuse instead, until the verbs run over ssh.
    // The cwd matters as much as the named provider: a remote workspace's directory is on its box
    // whichever model the session runs, so a local mount would happily run the verb here, against a
    // placeholder dir, and report success for a box that never changed.
    const notOnBox: RouteCtx["notOnBox"] = (url, what, cwd = null) =>
      (workspaceAt(cwd)?.host ?? boxOf(url).sshHost)
        ? serverText(what === "plugin changes" ? "pluginsNotOnBox" : "mcpNotOnBox")
        : undefined;

    // A reload the live process refused counts as not applied: the file is written, the next
    // spawn reads it, and the note says so rather than claiming it landed.
    const applyReloadSkills = async (session: JsonValue | undefined): Promise<boolean> => {
      if (!reloadSkills || typeof session !== "string") {
        return false;
      }

      const r = await reloadSkills(session);

      if (!r.ok) {
        log("warn", `reload_skills refused for ${session}: ${r.error ?? "unknown"}`);
      }

      return r.ok && r.live;
    };

    // The route groups, built once per registration, in the chain's order; the boxes routes stay
    // inline between them because they reassign this closure's remote-workspace list.
    const routeCtx: RouteCtx = {
      CHANGELOG_RELEASES,
      DEFAULT_PROVIDER,
      DSH_FLOOR,
      IMPORT_LIMIT,
      ISSUES_URL,
      PANEL_TOKEN,
      PLUGIN_VERSION,
      ROUTE_PREFIX,
      SEARCH_LIMIT,
      SEARCH_MAX_FILES,
      SELECTION_QUOTE_MAX,
      SETTINGS_SCOPES,
      applyReload,
      applyReloadSkills,
      askAside,
      awaiting,
      boxOf,
      boxTranscripts,
      cacheBoxTranscript,
      claudeHomeOf,
      claudeIdOf,
      cliEnvFor,
      command: commandAtLoad,
      compactNow,
      configDir,
      contextUsage,
      continueAfterLimit,
      ctx,
      dshSessionsFor,
      dshVersion,
      events,
      filesMentioning,
      firstTranscript,
      headerOf,
      heal,
      holdSteers,
      idIn,
      idle,
      idTaken,
      importedDir,
      isSettingsScope,
      json,
      knownCwd,
      listAllTranscripts,
      sessionList: () => cachedSessionList(sessionPersistence),
      liveCount,
      liveTasks,
      taskTokens,
      processStartedAt,
      load,
      liveTurn,
      log,
      loginNeeded,
      mcp,
      memoryDirAt,
      models,
      offeredModels,
      pickerModels,
      modelsUpdated,
      setCustomModels,
      mtimeOf,
      notOnBox,
      onLoginStatus,
      openTranscript,
      openTranscriptOnce,
      parseSettingsText,
      permissionAsks,
      permissionModes,
      permissionReadout,
      hookRuns,
      persistAsides,
      pickFor,
      pluginErrors,
      pluginScopeCwd,
      pluginStars,
      pluginUpdate,
      pluginWarnings,
      projectDir,
      projectDirAt,
      projectsDir,
      readBody,
      readHints,
      readPluginFile,
      readSettings,
      readSshBoxes,
      recapIsRepeat,
      releaseHold,
      rewind,
      routeHost,
      run,
      runtimeStatus,
      scopePathAt,
      sendSteerNow,
      sessionCwd,
      sessionFallbacks,
      sessionPersistence,
      sessionTranscript,
      setStarter,
      settingsPath,
      settingsTexts,
      checkTrust,
      mountIds,
      claudeSession,
      providerOf,
      isolated,
      sideQuestions,
      skillDoctor,
      spawnMode,
      sshBoxesPath,
      startedIds,
      starters,
      steersFor,
      stopTask,
      targetOf,
      taskOutput,
      terminalSync,
      thinking,
      toolMode,
      transcriptDirs,
      turnRecords,
      updateBoxOf,
      updateHints,
      updaterFor,
      updaters,
      updatesOff,
      userSettingsPathOf,
      validCwd,
      validDshId,
      validId,
      validMemoryName,
      withoutSubagents,
      workspaceAt,
      farFolderAt,
      workspaceDiff,
      workspaceRegistry,
      writeWithBackup,
    };

    const beforeBoxes = [
      transcriptsRoutes(routeCtx),
      filesRoutes(routeCtx),
      settingsRoutes(routeCtx),
      statusRoutes(routeCtx),
      controlsRoutes(routeCtx),
      notifyRoutes(routeCtx),
      testGateRoutes({ ROUTE_PREFIX, stateDir: STATE_DIR, json, readBody }),
      acceptProgramRoutes({ ROUTE_PREFIX, json, readBody, acceptProgram }),
      memoryRoutes({ ROUTE_PREFIX, json }),
      trustRoutes({ ROUTE_PREFIX, json, readBody, trustFolder, checkTrust }),
      boxFoldersRoutes({
        ROUTE_PREFIX,
        json,
        run,
        readBody,
        sshBoxes: async () => (sshBoxesPath ? readSshBoxes(sshBoxesPath) : []),
        updateBoxes: async (change) => {
          if (!sshBoxesPath) {
            return;
          }

          await sshBoxesQueue(async () => {
            const next = change(await readSshBoxes(sshBoxesPath));

            if (next === undefined) {
              return;
            }

            await writeJson(sshBoxesPath, next, { pretty: true });
            await onSshBoxes?.(next);
            events?.hub.publish({ kind: "boxes", session: null, data: {} });
          });
        },
      }),
      secondOpinionRoutes(routeCtx),
      subagentLimitsRoutes({
        ROUTE_PREFIX,
        json,
        spawnMode,
        cwds: async () =>
          (await cachedSessionList(sessionPersistence))
            .map(headerOf)
            .flatMap((h) => (h.cwd ? [h.cwd] : [])),
        extraHomes: () => accounts?.localMounts().map((m) => m.home) ?? [],
      }),
    ];

    if (accounts) {
      beforeBoxes.push(
        accountsRoutes({
          ROUTE_PREFIX,
          path: accounts.path,
          home: homedir(),
          defaultHome: CLAUDE_HOME,
          /** Read per request, so an account falls back to this box's `claude` as found now. */
          get command() {
            return commandOf() ?? "claude";
          },
          json,
          readBody,
          run,
          cliEnvFor,
          loggedIn: (out) => authFromStatus(out).loggedIn,
          status: (home, cmd) => runtimeStatus(home, cmd, ""),
          forgetIdentity,
          sshIds: async () =>
            sshBoxesPath
              ? (await readSshBoxes(sshBoxesPath)).map((b) => sshBoxProviderId(b.name))
              : [],
          localMounts: accounts.localMounts,
          mounted: accounts.mounted,
          onChange: accounts.onChange,
          liveCount: (key) => liveCount?.(key) ?? 0,
          loginDone: (key) => loginDone?.(key),
          logoutDone: (key) => logoutDone?.(key),
          onLoginStatus: (provider, loggedIn) => onLoginStatus?.(provider, loggedIn),
          publish: () => events?.hub.publish({ kind: "boxes", session: null, data: {} }),
          log,
        }),
      );
    }

    const afterBoxes = [tasksRoutes(routeCtx), loadRoutes(routeCtx)];
    host.effect?.(() => {
      // Exact beats prefix, so this one path skips the login the prefix route requires. Registered
      // first: the route tests' fake webServer keeps the last handler it is given, the prefix one.
      // A throw here (a duplicate path) must not cost the prefix route below: without the worker
      // only phone notices' Web Push is missing, without the prefix every plugin route is.
      let disposeSw: (() => void) | undefined;

      try {
        disposeSw = webServer.register({
          kind: "exact",
          path: PUSH_SW_PATH,
          auth: "anonymous",
          handler: servePushSw,
        });
      } catch (error) {
        log("warn", `phone notices: worker route not registered: ${errorText(error)}`);
      }

      const dispose = webServer.register({
        kind: "prefix",
        path: ROUTE_PREFIX,
        handler: async (req: IncomingMessage, res: ServerResponse) => {
          const url = new URL(req.url ?? "/", "http://dsh");

          await workspacesRead;

          try {
            for (const route of beforeBoxes) {
              if ((await route(req, res, url)) !== UNHANDLED) {
                return;
              }
            }

            if (boxesPath && url.pathname === `${ROUTE_PREFIX}/boxes`) {
              if (req.method === "GET") {
                return json(res, 200, { boxes: await readBoxes(boxesPath) });
              }

              if (req.method === "PUT") {
                const v = validateBoxes((await readBody(req)).boxes);

                if (v.error !== undefined) {
                  return json(res, 400, { error: v.error });
                }

                // Owner-only. A saved box carries that remote dsh's launch token in plain text,
                // and the default mode left it readable by every account on the machine, which
                // is a login to the other box for any of them. `mode` applies on create only, so
                // `chmod` follows for a file an older build already wrote as 0664.
                await writeJson(boxesPath, v.boxes, {
                  pretty: true,
                  mode: 0o600,
                  fits: (stored) => validateBoxes(stored).error === undefined,
                });
                // Logged, not swallowed: if the chmod fails the token stays readable, and a
                // hardening step that quietly does nothing is worse than one that says so.
                await chmod(boxesPath, 0o600).catch((error: unknown) =>
                  log("warn", `boxes file left readable by others: ${errorText(error)}`),
                );

                return json(res, 200, { boxes: v.boxes });
              }
            }

            if (sshBoxesPath && url.pathname === `${ROUTE_PREFIX}/ssh-boxes`) {
              // Each row carries the provider id its box mounts under, so a client that edits a
              // box's settings.json (the update channel in Settings) can name the mount.
              if (req.method === "GET") {
                return json(res, 200, {
                  boxes: (await readSshBoxes(sshBoxesPath)).map((b) => ({
                    ...b,
                    provider: sshBoxProviderId(b.name),
                  })),
                });
              }

              if (req.method === "PUT") {
                const v = validateSshBoxes((await readBody(req)).boxes);

                if (v.error !== undefined) {
                  return json(res, 400, { error: v.error });
                }

                // Boxes and accounts share one id namespace: the id names the mount.
                const accountIds = new Set(
                  (accounts ? await readAccounts(accounts.path, homedir(), CLAUDE_HOME) : []).map(
                    (a) => boxProviderId(a.name),
                  ),
                );

                const clash = v.boxes.find((b) => accountIds.has(sshBoxProviderId(b.name)));

                if (clash) {
                  return json(res, 400, {
                    error: serverText("accountTaken", { name: clash.name }),
                  });
                }

                const { before, listed } = await sshBoxesQueue(async () => {
                  const was = await readSshBoxes(sshBoxesPath);
                  const now = keepingFolders(v.boxes, was);
                  await writeJson(sshBoxesPath, now, {
                    pretty: true,
                    fits: (stored) => validateSshBoxes(stored).error === undefined,
                  });

                  return { before: was, listed: now };
                });

                // A box takes its remote workspaces with it: their sessions ran over that box's
                // ssh, and the sidebar rows would otherwise outlive the box they were pinned to.
                // Same removal the card's own Remove does, one per row, so dsh's store tells every
                // tab. The box file is written first: a crash between the two leaves rows for a
                // host no box names, which the card still lists and its Remove still clears.
                const kept = new Set(v.boxes.map((b) => b.host));
                const gone = new Set(before.map((b) => b.host).filter((h) => !kept.has(h)));

                // A box takes its Shell choice and its Models switches with it: its `hideModel:<provider>:` hints would
                // otherwise sit in the store for good, and hide models on a box later added under
                // the same name. Dropped by prefix; a failure is logged, the box is already gone.
                if (gone.size > 0) {
                  const hintsPath = join(dirname(sshBoxesPath), "hints.json");

                  const prefixes = before
                    .filter((b) => gone.has(b.host))
                    .map((b) => `hideModel:${sshBoxProviderId(b.name)}:`);

                  const shells = new Set([...gone].map((h) => shellKey(h)));

                  await readHints(hintsPath)
                    .then((hints) => {
                      const drop = Object.keys(hints).filter(
                        (k) => shells.has(k) || prefixes.some((p) => k.startsWith(p)),
                      );

                      return drop.length === 0
                        ? undefined
                        : updateHints(hintsPath, Object.fromEntries(drop.map((k) => [k, false])));
                    })
                    .catch((error: unknown) =>
                      log("warn", `box removal, hints: ${errorText(error)}`),
                    );

                  // And the models added for it in Settings, for the same reason.
                  for (const b of before.filter((x) => gone.has(x.host))) {
                    await saveCustomModels(
                      dirname(sshBoxesPath),
                      sshBoxProviderId(b.name),
                      [],
                    ).catch((error: unknown) =>
                      log("warn", `box removal, added models: ${errorText(error)}`),
                    );
                  }
                }

                if (remoteWorkspacesPath && gone.size > 0) {
                  const rwPath = remoteWorkspacesPath;

                  const removed = await withRwFile(async () => {
                    const existing = await readRemoteWorkspaces(rwPath);
                    const out: Array<RemoteWorkspace> = [];

                    for (const w of existing.filter((row) => gone.has(row.host))) {
                      if (await dropRemoteWorkspace(w)) {
                        out.push(w);
                      }
                    }

                    if (out.length === 0) {
                      return out;
                    }

                    const next = existing.filter((w) => !out.includes(w));
                    await writeJson(rwPath, next, { pretty: true });
                    remoteWorkspaces = next;
                    await onRemoteWorkspaces?.(next);

                    return out;
                  }).catch((error: unknown) => {
                    // The box is already saved; its workspaces stay listed for a second try.
                    log("warn", `box removal, remote workspaces: ${errorText(error)}`);

                    return [];
                  });

                  if (removed.length > 0) {
                    log("info", `box removed: ${removed.length} remote workspace(s) went with it`);
                  }
                }

                // Mount or withdraw the provider instances so the picker matches the saved list
                // without a dsh restart; a mount failure is reported, the file already saved.
                let live = true;

                try {
                  // The file, not `listed`: a folder rule may have been saved since.
                  await sshBoxesQueue(async () => onSshBoxes?.(await readSshBoxes(sshBoxesPath)));
                } catch (error) {
                  live = false;
                  log("warn", `ssh-boxes reconcile: ${errorText(error)}`);
                }

                events?.hub.publish({ kind: "boxes", session: null, data: {} });

                return json(res, 200, { boxes: listed, live });
              }
            }

            // This node's tailnet state (or a box's, over ssh, with ?host=): installed, logged in,
            // who it is, and its peers. Not installed is a state, not an error.
            if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/tailscale/status`) {
              const boxHost = url.searchParams.get("host") ?? "";

              const r = boxHost
                ? await run(
                    "ssh",
                    sshArgs(boxHost, "tailscale status --json"),
                    undefined,
                    undefined,
                    12_000,
                  )
                : await run("tailscale", ["status", "--json"], undefined, undefined, 5000);

              const parsed = r.error ? undefined : tailscaleStatus(r.out);

              if (!parsed) {
                return json(res, 200, {
                  installed: !/not found|ENOENT|no such file/i.test(r.error ?? ""),
                  state: "NoState",
                  loggedIn: false,
                  peers: [],
                  error: r.error?.split(/\r?\n/).at(-1),
                });
              }

              return json(res, 200, { installed: true, ...parsed });
            }

            // Join the tailnet from here (or a box, with {host}): `tailscale login` prints an
            // approval link and waits; the link is answered as soon as it appears and the command
            // is left running until the browser approves. Prefs need root, so passwordless sudo
            // is tried first, then the operator path; a refusal names the terminal command.
            if (req.method === "POST" && url.pathname === `${ROUTE_PREFIX}/tailscale/login`) {
              const body = await readBody(req);
              const boxHost = (stringOf(body.host) ?? "").trim();
              // A self-hosted tailnet (Headscale) is the same client pointed at another server;
              // a pre-auth key from that server joins with no browser at all. Both are optional
              // and both are checked before they reach a shell.
              const joinInput = validateTailnetJoin(body);

              if (joinInput.error !== undefined || !joinInput.value) {
                return json(res, 400, { error: joinInput.error ?? "bad join" });
              }

              const { loginServer, authKey } = joinInput.value;
              const flags = loginServer ? ` --login-server ${shq(loginServer)}` : "";

              if (authKey) {
                // `up` with a key finishes on its own: answer the state it reached.
                const up = joinWithKeyScript(loginServer);
                const input = `${authKey}\n`;

                const r = boxHost
                  ? await run("ssh", sshArgs(boxHost, up), undefined, undefined, 45_000, input)
                  : await run("sh", ["-c", up], undefined, undefined, 45_000, input);

                if (r.error) {
                  // `2>&1` puts Tailscale's own reason on stdout.
                  return json(res, 200, {
                    error: (r.out.trim() || r.error).split(/\r?\n/).at(-1),
                  });
                }

                return json(res, 200, { joined: true });
              }

              const script = `sudo -n tailscale login${flags} 2>&1 || tailscale login${flags} 2>&1`;

              const child = boxHost
                ? spawn("ssh", sshArgs(boxHost, script), { stdio: ["ignore", "pipe", "pipe"] })
                : spawn("sh", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] });

              child.unref();

              const link = await new Promise<string | { error: string }>((resolve) => {
                let text = "";

                /** Accumulate the login command's output and resolve as soon as it prints an approval
                 *  link, so the browser can open it. */
                const look = (chunk: Buffer | string) => {
                  text += String(chunk);
                  const found = loginUrlIn(text);

                  if (found) {
                    resolve(found);
                  }
                };

                child.stdout?.on("data", look);
                child.stderr?.on("data", look);
                child.on("close", () =>
                  resolve({
                    error: text.trim().split(/\r?\n/).at(-1) || serverText("tailscaleEnded"),
                  }),
                );
                child.on("error", (e) => resolve({ error: e.message }));
                setTimeout(() => resolve({ error: serverText("tailscaleNoLink") }), 15_000).unref();
              });

              if (typeof link === "string") {
                return json(res, 200, { url: link });
              }

              return json(res, 200, {
                error: boxHost
                  ? serverText("tailscaleRunOn", { error: link.error, host: boxHost })
                  : serverText("tailscaleRun", { error: link.error }),
              });
            }

            // WireGuard peers this node can dial: `wg show all dump` needs root, so passwordless
            // sudo first, then plain (for a box where the user is in the wireguard group).
            if (req.method === "GET" && url.pathname === `${ROUTE_PREFIX}/wireguard/status`) {
              const which = await run("sh", ["-c", "command -v wg"], undefined, undefined, 3000);

              if (which.error || !which.out.trim()) {
                return json(res, 200, { installed: false, peers: [] });
              }

              const r = await run(
                "sh",
                ["-c", "sudo -n wg show all dump 2>/dev/null || wg show all dump"],
                undefined,
                undefined,
                5000,
              );

              return json(res, 200, {
                installed: true,
                peers: r.error ? [] : wireguardPeers(r.out),
                error: r.error?.split(/\r?\n/).at(-1),
              });
            }

            // Probe each ssh box's `claude` over ssh so the panel shows its login without leaving.
            if (
              sshBoxesPath &&
              req.method === "GET" &&
              url.pathname === `${ROUTE_PREFIX}/ssh-boxes/status`
            ) {
              const boxes = await readSshBoxes(sshBoxesPath);

              const probed = await Promise.all(
                boxes.map((b) => runtimeStatus("", boxCommand ?? commandOf(), b.host)),
              );

              // A panel login stores a CLAUDE_CODE_OAUTH_TOKEN the plugin injects at spawn; the box's
              // own `claude auth status` can't see it, so a stored token counts as logged in here.
              return json(res, 200, {
                boxes: boxes.map((b, i) => {
                  const tokenLogin = !!readSshToken(dirname(sshBoxesPath), b.host);
                  const status = tokenLogin ? { ...probed[i], loggedIn: true } : probed[i];

                  if (status) {
                    status.running = liveCount?.(b.host) ?? 0;
                  }

                  if (status) {
                    onLoginStatus?.(
                      sshBoxProviderId(b.name),
                      status.loggedIn,
                      probed[i] === undefined ? undefined : statusProblem(probed[i]),
                    );
                  }

                  return { name: b.name, host: b.host, status };
                }),
              });
            }

            // One directory level on an SSH box, for the Add workspace dialog's box dropdown. dsh's
            // own picker lists this PC only (its listing seam takes a path and nothing else), so a
            // level on a box comes from here instead. The host must be a saved box, which is what
            // keeps this from being an ssh-anywhere route. An empty host is this PC: dsh's native
            // picker serves `pick` only and refuses to list (#419), so the dialog asks here then.
            if (sshBoxesPath && url.pathname === `${ROUTE_PREFIX}/box-dirs`) {
              const dirsHost = url.searchParams.get("host") ?? "";

              if (
                dirsHost !== "" &&
                !(await readSshBoxes(sshBoxesPath)).some((b) => b.host === dirsHost)
              ) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              const box: FsBox = { sshHost: dirsHost };
              // This PC follows its own path rules (drive letters and backslashes on Windows); a box
              // is always reached over a POSIX shell.
              const local = dirsHost === "";

              /** Whether `p` is absolute by this PC's own rules, or a POSIX absolute path on a box. */
              const absolute = (p: string): boolean => (local ? isAbsolute(p) : p.startsWith("/"));

              /** A folder's child path, joined the way the box that holds it writes paths. */
              const child = (dir: string, name: string): string =>
                local ? join(dir, name) : childPath(dir, name);

              if (req.method === "GET") {
                const dir = url.searchParams.get("path") ?? "";

                // On this PC a relative path would be read against dsh's own working directory.
                if (local && dir !== "" && !absolute(dir)) {
                  return json(res, 400, { error: serverText("absoluteDir") });
                }

                const level = await listDirsAt(box, dir).catch((error: unknown) =>
                  errorText(error),
                );

                if (typeof level === "string") {
                  return json(res, 502, { error: level });
                }

                if (level === null) {
                  return json(res, 404, {
                    error: serverText(dirsHost ? "noFolderOn" : "noFolder", {
                      dir: dir || "~",
                      host: dirsHost,
                    }),
                  });
                }

                // The same shape dsh's own listing answers in, so the dialog reads one type
                // whichever box is picked. A box's crumbs the dialog builds from the POSIX path
                // itself; this PC's come from here, split by this host's own path rules.
                return json(res, 200, {
                  path: level.path,
                  home: level.home,
                  entries: level.names.map((name) => ({
                    name,
                    path: child(level.path, name),
                    hidden: name.startsWith("."),
                  })),
                  ...(local ? { crumbs: localCrumbs(level.path) } : null),
                });
              }

              if (req.method === "POST") {
                const body = await readBody(req);
                const parent = stringOf(body.path) ?? "";
                const name = stringOf(body.name) ?? "";

                if (!absolute(parent)) {
                  return json(res, 400, { error: serverText("absoluteDir") });
                }

                // A name is one path segment: a slash or a control byte would write outside the
                // level the dialog is showing. A backslash is a separator only in a Windows path on
                // this PC; elsewhere it is a legal, if odd, folder name.
                const backslash = local && process.platform === "win32";

                const segment =
                  name !== "" &&
                  name !== "." &&
                  name !== ".." &&
                  !name
                    .split("")
                    .some((ch) => ch === "/" || (backslash && ch === "\\") || ch < " ");

                if (!segment) {
                  return json(res, 400, { error: serverText("folderName", { name }) });
                }

                const dir = child(parent, name);

                const failed = await makeDirAt(box, dir).then(
                  () => "",
                  (error: unknown) => errorText(error),
                );

                if (failed) {
                  return json(res, 502, { error: failed });
                }

                return json(res, 200, { path: dir });
              }
            }

            // A workspace pinned to a directory on an SSH box: dsh adopts a local placeholder, the
            // ssh spawner runs the far claude in the real remote path (see sshSpawner).
            if (remoteWorkspacesPath && url.pathname === `${ROUTE_PREFIX}/remote-workspaces`) {
              if (req.method === "GET") {
                return json(res, 200, {
                  workspaces: await reconcileRemoteWorkspaces(remoteWorkspacesPath),
                });
              }

              if (req.method === "POST") {
                const reg = workspaceRegistry();

                if (!reg) {
                  return json(res, 501, {
                    error: serverText("workspacesUnavailable"),
                  });
                }

                const v = validateRemoteWorkspaceInput(await readBody(req));

                if (v.error !== undefined) {
                  return json(res, 400, { error: v.error });
                }

                const { name, host: boxHost, remoteCwd } = v.value;
                // Empty local placeholder dsh stat-checks and adopts; the far claude never sees it.
                const base = join(dirname(remoteWorkspacesPath), "remote-workspaces");
                const dir = join(base, `${slugForDir(boxHost)}__${slugForDir(remoteCwd)}`);
                await mkdir(dir, { recursive: true });
                // Sessions carry this folder as their cwd in the form dsh keeps it: links resolved.
                const path = await realpath(dir);
                let ws: { id: WorkspaceId };

                try {
                  ws = await reg.create(path, `${name} · ${boxHost}`);
                } catch (error) {
                  return json(res, 500, {
                    error: serverText("workspaceNotCreated", { error: errorText(error) }),
                  });
                }

                const rwPath = remoteWorkspacesPath;

                const entry: RemoteWorkspace = {
                  name,
                  host: boxHost,
                  remoteCwd,
                  path,
                  workspaceId: ws.id,
                };

                await withRwFile(async () => {
                  const existing = await readRemoteWorkspaces(rwPath);
                  const next = [...existing.filter((w) => w.path !== path), entry];
                  await writeJson(rwPath, next, { pretty: true });
                  // Only after the file took it: a failed write must not leave the routes
                  // reading a workspace list that nothing on disk agrees with.
                  remoteWorkspaces = next;
                  await onRemoteWorkspaces?.(next);
                });

                return json(res, 200, { workspace: entry });
              }

              if (req.method === "DELETE") {
                const target = stringOf((await readBody(req)).path) ?? "";
                const rwPath = remoteWorkspacesPath;

                const out = await withRwFile(async () => {
                  const existing = await readRemoteWorkspaces(rwPath);
                  const entry = existing.find((w) => w.path === target);

                  // A row dsh would not let go of stays in the file (see dropRemoteWorkspace).
                  if (entry && !(await dropRemoteWorkspace(entry))) {
                    return { workspaces: existing, stuck: entry.name };
                  }

                  const next = existing.filter((w) => w.path !== target);
                  await writeJson(rwPath, next, { pretty: true });
                  remoteWorkspaces = next;
                  await onRemoteWorkspaces?.(next);

                  return { workspaces: next, stuck: "" };
                });

                if (out.stuck) {
                  return json(res, 502, {
                    error: serverText("workspaceStuck", { name: out.stuck }),
                    workspaces: out.workspaces,
                  });
                }

                return json(res, 200, { workspaces: out.workspaces });
              }
            }

            // Log a box in from the panel: start runs `claude setup-token` there and returns the
            // OAuth URL it prints; code writes the pasted code back to the same process and
            // stores the minted token. The host must be a saved box, so this cannot ssh
            // elsewhere; an empty host is this box, run under a local PTY, and its token goes to
            // the default instance's local spawns.
            /** The box's own `claude auth status`, the proof a login took once its process exits. */
            const verifyLogin = (loginHost: string) => async () => {
              const cli =
                (loginHost === THIS_BOX ? commandOf() : (boxCommand ?? commandOf())) ?? "claude";

              const st =
                loginHost === THIS_BOX
                  ? await run(cli, ["auth", "status"], cliEnvFor(boxOf(url).configDir))
                  : await run("ssh", sshArgs(loginHost, `${shqCommand(cli)} auth status`));

              return authFromStatus(st.out).loggedIn;
            };

            /** Record a finished SSH login: forget the cached identity, tell the panel the box is
             *  logged in, and relist. A login that did not finish hands back its error. */
            const storeLogin = (
              loginHost: string,
              loginBoxes: Array<SshBox>,
              fin: LoginOutcome,
            ) => {
              if (!fin.done) {
                return { done: false, error: fin.error };
              }

              forgetIdentity();
              const loginName = loginBoxes.find((b) => b.host === loginHost)?.name;
              onLoginStatus?.(loginName === undefined ? null : sshBoxProviderId(loginName), true);
              loginDone?.(loginHost);

              return { done: true, loggedIn: true };
            };

            if (
              sshBoxesPath &&
              req.method === "POST" &&
              url.pathname === `${ROUTE_PREFIX}/ssh-boxes/login/start`
            ) {
              const loginHost = stringOf((await readBody(req)).host) ?? "";
              const loginBoxes = await readSshBoxes(sshBoxesPath);

              if (loginHost !== THIS_BOX && !loginBoxes.some((b) => b.host === loginHost)) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              // The box runs its own claude by the configured name; this box's resolved absolute
              // path means nothing there (a login on lilly ran /home/<me>/.local/bin/claude).
              return json(
                res,
                200,
                await startSshLogin(
                  loginHost,
                  undefined,
                  undefined,
                  (loginHost === THIS_BOX ? commandOf() : (boxCommand ?? commandOf())) ?? "claude",
                ),
              );
            }

            if (
              sshBoxesPath &&
              req.method === "POST" &&
              url.pathname === `${ROUTE_PREFIX}/ssh-boxes/login/code`
            ) {
              const body = await readBody(req);
              const loginHost = stringOf(body.host) ?? "";
              const loginBoxes = await readSshBoxes(sshBoxesPath);

              if (loginHost !== THIS_BOX && !loginBoxes.some((b) => b.host === loginHost)) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              const submit = await submitSshLoginCode(
                loginHost,
                stringOf(body.code) ?? "",
                verifyLogin(loginHost),
              );

              return json(res, 200, storeLogin(loginHost, loginBoxes, submit));
            }

            // The panel asks this after showing the link: setup-token on a box that already has
            // a login finishes on its own, no code, so the token is stored the moment it lands.
            if (
              sshBoxesPath &&
              req.method === "POST" &&
              url.pathname === `${ROUTE_PREFIX}/ssh-boxes/login/poll`
            ) {
              const loginHost = stringOf((await readBody(req)).host) ?? "";
              const loginBoxes = await readSshBoxes(sshBoxesPath);

              if (loginHost !== THIS_BOX && !loginBoxes.some((b) => b.host === loginHost)) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              const poll = await pollSshLogin(loginHost, verifyLogin(loginHost));

              if (poll.pending) {
                return json(res, 200, { pending: true });
              }

              return json(res, 200, storeLogin(loginHost, loginBoxes, poll));
            }

            // Drop a box's stored login token. Local only: the plugin forgets the token so it stops
            // injecting it; the token stays valid on Anthropic's side until revoked in the account.
            if (
              sshBoxesPath &&
              req.method === "POST" &&
              url.pathname === `${ROUTE_PREFIX}/ssh-boxes/login/logout`
            ) {
              const logoutHost = stringOf((await readBody(req)).host) ?? "";
              const logoutBoxes = await readSshBoxes(sshBoxesPath);

              if (logoutHost !== THIS_BOX && !logoutBoxes.some((b) => b.host === logoutHost)) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              deleteSshToken(dirname(sshBoxesPath), logoutHost);
              // The box's own CLI login goes too, so Log out means logged out: with only the
              // panel token forgotten, a terminal login kept the row logged in and the click read
              // as a no-op. `claude auth logout` is non-interactive and answers a box without a
              // login harmlessly.
              const logoutBox = boxOf(url);

              const cli =
                (logoutHost === THIS_BOX ? commandOf() : (boxCommand ?? commandOf())) ?? "claude";

              await (logoutHost === THIS_BOX
                ? run(cli, ["auth", "logout"], cliEnvFor(logoutBox.configDir))
                : run("ssh", sshArgs(logoutHost, `${shqCommand(cli)} auth logout`)));
              forgetIdentity();
              logoutDone?.(logoutHost);
              const logoutName = logoutBoxes.find((b) => b.host === logoutHost)?.name;
              onLoginStatus?.(
                logoutName === undefined ? null : sshBoxProviderId(logoutName),
                false,
              );

              return json(res, 200, { loggedIn: false });
            }

            // SSH boxes list their transcripts over ssh, not HTTP: they run `claude` on their host
            // and their `~/.claude/projects` never reaches this box's disk. One group per box so
            // each appears as its own filter chip alongside the HTTP boxes.
            if (
              sshBoxesPath &&
              req.method === "GET" &&
              url.pathname === `${ROUTE_PREFIX}/boxes/ssh-sessions`
            ) {
              const boxes = await readSshBoxes(sshBoxesPath);
              const listed = await Promise.all(boxes.map((b) => sshTranscripts(b.host)));

              const owned = dshSessionsFor(
                await cachedSessionList(sessionPersistence),
                null,
                claudeIdOf,
                new Set(workspaceRegistry()?.archivedSessionIds ?? []),
              );

              return json(res, 200, {
                boxes: boxes.map((b, i) => {
                  const r = listed[i];
                  // The box's provider id lets the client bind a resumed transcript to this box's
                  // model directory, so opening one runs it back on the box, not the local claude.
                  const provider = sshBoxProviderId(b.name);

                  if (!r || !r.ok) {
                    return {
                      name: b.name,
                      host: b.host,
                      provider,
                      ok: false,
                      error: r?.error ?? serverText("boxSessionsUnread"),
                    };
                  }

                  const items = withoutSubagents(
                    r.sessions.map((s) => {
                      const d = owned.get(s.id);

                      return d ? { ...s, dsh: d } : s;
                    }),
                  );

                  return { name: b.name, host: b.host, provider, ok: true, sessions: items };
                }),
              });
            }

            if (
              boxesPath &&
              req.method === "GET" &&
              url.pathname === `${ROUTE_PREFIX}/boxes/sessions`
            ) {
              const boxes = await readBoxes(boxesPath);

              const probed = await Promise.all(
                boxes.map((b) => probeBox(b, fetch, "sessions?all=1")),
              );

              return json(res, 200, {
                boxes: boxes.map((b, i) => {
                  const p = probed[i];

                  if (!p) {
                    return { name: b.name, url: b.url, ok: false, error: "not probed" };
                  }

                  return p.ok
                    ? {
                        name: b.name,
                        url: b.url,
                        ok: true,
                        host: stringOf(p.status.host),
                        sessions: Array.isArray(p.status.sessions) ? p.status.sessions : [],
                      }
                    : { name: b.name, url: b.url, ok: false, error: p.error };
                }),
              });
            }

            if (
              boxesPath &&
              req.method === "GET" &&
              url.pathname === `${ROUTE_PREFIX}/boxes/status`
            ) {
              const boxes = await readBoxes(boxesPath);
              const probed = await Promise.all(boxes.map((b) => probeBox(b)));

              return json(res, 200, {
                self: { plugin: PLUGIN_VERSION, host: hostname() },
                boxes: boxes.map((b, i) => ({ name: b.name, url: b.url, ...probed[i] })),
              });
            }

            // A linked dsh box's login lives on that dsh: its own copy of this plugin runs the
            // same login routes for its own "this box", so these forward start, code, poll and
            // logout there with the box's token. The sign-in tab opens on that desktop, if any;
            // the link shows here, and a page that cannot reach that CLI shows the code to paste.
            const loginProxy = /^\/boxes\/login\/(start|code|poll|logout)$/.exec(
              url.pathname.slice(ROUTE_PREFIX.length),
            );

            if (boxesPath && req.method === "POST" && loginProxy) {
              const body = await readBody(req);
              const target = stringOf(body.url) ?? "";
              const box = (await readBoxes(boxesPath)).find((b) => b.url === target);

              if (!box) {
                return json(res, 400, { error: serverText("boxGone") });
              }

              const p = await probeBox(box, fetch, `ssh-boxes/login/${loginProxy[1]}`, {
                method: "POST",
                body: JSON.stringify({ host: "", code: body.code ?? "" }),
              });

              return json(res, 200, p.ok ? p.status : { error: p.error });
            }

            if (boxesPath && url.pathname === `${ROUTE_PREFIX}/boxes/settings`) {
              const urlParam = url.searchParams.get("url");

              if (!urlParam) {
                return json(res, 400, { error: "url parameter required" });
              }

              const boxes = await readBoxes(boxesPath);
              const box = boxes.find((b) => b.url === urlParam);

              if (!box) {
                return json(res, 404, { error: serverText("boxGone") });
              }

              if (req.method === "GET") {
                const p = await probeBox(box, fetch, "settings", { method: "GET" });

                if (!p.ok) {
                  return json(res, 502, { error: p.error });
                }

                return json(res, 200, p.status);
              }

              if (req.method === "PUT") {
                const body = await readBody(req, 1024 * 1024);
                const parsed = parseSettingsText(body.text);

                if (parsed.error !== undefined) {
                  return json(res, 400, { error: parsed.error });
                }

                const p = await probeBox(box, fetch, "settings", {
                  method: "PUT",
                  // The mtime rides along: the box's own route is what checks the file there has
                  // not moved since this tab read it, and dropping it here would waive the check.
                  body: JSON.stringify({ text: body.text, mtime: mtimeOf(body) }),
                });

                if (!p.ok) {
                  return json(res, 502, { error: p.error });
                }

                return json(res, 200, p.status);
              }

              return json(res, 405, { error: "method not allowed" });
            }

            for (const route of afterBoxes) {
              if ((await route(req, res, url)) !== UNHANDLED) {
                return;
              }
            }

            return json(res, 404, { error: "not found" });
          } catch (error) {
            log("warn", `session route failed: ${errorText(error)}`);

            return json(res, 500, { error: failureShown(errorText(error), hostname()) });
          }
        },
      });

      // A reload or shutdown disposes the route; every open stream ends with it and each tab's
      // EventSource reconnects to the next bundle's route.
      return () => {
        events?.hub.close();
        dispose();
        disposeSw?.();
      };
    }, "dsh-oh-my-claude session routes");
  });
}

/** One settings file as the Diagnostics tab reports it: where it is, and why the CLI refuses it. */
export interface DiagnosticFile {
  scope: SettingsScope;
  path: string;
  exists: boolean;
  parseError?: string;
}

/**
 * The four files Claude Code merges for one session, highest precedence first. Duplicated in
 * `src/client/settings.ts`: the browser half cannot import server code, and the order is the
 * CLI's, not this plugin's, so both copies have to say the same thing.
 */
export const SETTINGS_SCOPES = ["managed", "local", "project", "user"] as const;

/** One of the four settings files. The CLI's own layer names, minus the `--settings` flag layer. */
export type SettingsScope = (typeof SETTINGS_SCOPES)[number];

/** One scope's file in the `GET /settings/scopes` payload. */
export interface SettingsScopeInfo extends SettingsFile {
  scope: SettingsScope;
  readOnly: boolean;
}

/** True only when the value is one of the four settings scopes the CLI merges; anything else is an
 *  unknown scope and is refused rather than written. */
export function isSettingsScope(value: JsonValue | undefined): value is SettingsScope {
  return SETTINGS_SCOPES.some((scope) => scope === value);
}

/**
 * The file a scope names. Paths are derived here and never taken from the client: the request
 * carries a scope and a directory, not a path. Project and local have no file without a
 * directory, and answer undefined so the caller can refuse the request. `managed` is the
 * directory the CLI's policy layer lives in on the box the file is read from (`managedDir(box)`);
 * the plugin never writes it. `localDir` is where the local file sits when that is not `cwd`
 * (`localSettingsRoot`); the project file is always `cwd`'s own.
 */
export function settingsScopePath(
  scope: SettingsScope,
  userPath: string,
  cwd: string | null,
  managed: string = managedDir(),
  localDir: string | null = cwd,
): string | undefined {
  if (scope === "user") {
    return userPath;
  }

  if (scope === "managed") {
    return join(managed, "managed-settings.json");
  }

  const dir = scope === "local" ? localDir : cwd;

  if (dir === null) {
    return undefined;
  }

  return join(dir, ".claude", scope === "local" ? "settings.local.json" : "settings.json");
}

/**
 * A directory only counts when a dsh session is open in it. Without this a browser could name
 * any directory on the box and have `.claude/settings.json` written into it.
 */
export async function knownCwd(
  cwd: JsonValue | undefined | null,
  sessions: SessionPersistence,
): Promise<string | null> {
  if (!validCwd(cwd)) {
    return null;
  }

  const index = await sessionIndex(sessions, (i) => i.cwds.has(cwd)).catch(() => undefined);

  return index?.cwds.has(cwd) === true ? cwd : null;
}

/**
 * The directory a session is open in, from dsh's own record of it. The browser names the session,
 * never the directory, so nothing it posts can point the CLI at a project it has no session in.
 */
export async function sessionCwd(
  session: JsonValue | undefined,
  sessions: SessionPersistence,
): Promise<string | null> {
  if (typeof session !== "string" || !session) {
    return null;
  }

  const index = await sessionIndex(sessions, (i) => i.byId.has(session)).catch(() => undefined);

  return index?.byId.get(session) ?? null;
}

/** One `list()` of dsh's sessions as it answered, with the cwds they are in and each one's cwd. */
interface SessionIndex {
  entries: ReadonlyArray<StoredHeader | { header: StoredHeader }>;
  cwds: Set<string>;
  byId: Map<string, string>;
  /** When the `list()` behind it was asked for. */
  builtAt: number;
}

/** How long an index answers before the next lookup reads dsh's sessions again, so a session
 *  deleted since stops counting within this long. */
export const SESSION_INDEX_MS = 30_000;

/** The last index built from each session store; see `sessionIndex`. */
const sessionIndexes = new WeakMap<SessionPersistence, SessionIndex>();

/** How many times each store's index was forgotten. A `list()` that started before the latest
 *  forget answers its caller but is not kept: it may lack the session the forget was for. */
const sessionForgets = new WeakMap<SessionPersistence, number>();

/** The build in flight for each store and the forget count it started under. A caller that finds
 *  one started since the latest forget shares it rather than reading every session header again:
 *  20 subagents spawned at once forgot the index 20 times, and each request that came in between
 *  ran its own `list()` (the session list took 205 ms instead of 25 ms, 2026-12-04). */
const sessionBuilds = new WeakMap<
  SessionPersistence,
  { forgets: number; index: Promise<SessionIndex> }
>();

/**
 * dsh's sessions, kept between requests. `list()` reads every session header, 90 ms for about 3,000
 * sessions on the owner's box (2026-12-03), and the settings, files, tasks, status, session-list,
 * history and recall routes each need it. The index is built again when `has` says it lacks what
 * the caller asks about, once it is `SESSION_INDEX_MS` old, and after `forgetSessionList` (the
 * plugin's own write of a session log); dsh's `session/created` adds to it (`addToSessionList`). dsh has no way to delete a
 * session, only to archive it, so a session gone since (a log removed by hand) counts for at most
 * `SESSION_INDEX_MS`; `knownCwd` guards where a browser may write settings. A `list()` that rejects
 * is not kept, and the rejection reaches the caller.
 */
async function sessionIndex(
  sessions: SessionPersistence,
  has: (index: SessionIndex) => boolean,
): Promise<SessionIndex> {
  const kept = sessionIndexes.get(sessions);

  if (kept !== undefined && has(kept) && Date.now() - kept.builtAt < SESSION_INDEX_MS) {
    return kept;
  }

  const running = sessionBuilds.get(sessions);

  if (running !== undefined && running.forgets === (sessionForgets.get(sessions) ?? 0)) {
    // A shared read that failed is the builder's to report; a joiner reads for itself below.
    const shared = await running.index.catch(() => undefined);

    if (shared !== undefined && has(shared)) {
      return shared;
    }
  }

  // Counted after any wait above: a forget that came during it must not leave this read unkept.
  const forgets = sessionForgets.get(sessions) ?? 0;
  const index = buildSessionIndex(sessions, forgets);

  sessionBuilds.set(sessions, { forgets, index });

  try {
    return await index;
  } finally {
    if (sessionBuilds.get(sessions)?.index === index) {
      sessionBuilds.delete(sessions);
    }
  }
}

/** One read of dsh's sessions into an index, kept unless a forget came while it read (`forgets`
 *  is the count it started under). Rejects when `list()` does, and then keeps nothing. */
async function buildSessionIndex(
  sessions: SessionPersistence,
  forgets: number,
): Promise<SessionIndex> {
  const builtAt = Date.now();
  const entries = await sessions.list();
  const index: SessionIndex = { entries, cwds: new Set(), byId: new Map(), builtAt };

  for (const h of entries.map(headerOf)) {
    if (h.cwd) {
      index.cwds.add(h.cwd);
      index.byId.set(h.id, h.cwd);
    }
  }

  if ((sessionForgets.get(sessions) ?? 0) === forgets) {
    sessionIndexes.set(sessions, index);
  }

  return index;
}

/** Reads every transcript list under `projectsDirs` (and `importedDir`), dsh's session list and the
 *  saved search records, so what they keep is there before the first request asks. Rejects when any of
 *  the reads does; what the others kept stays kept. */
export async function warmSessionLists(
  projectsDirs: Array<string>,
  importedDir: string | undefined,
  sessions: SessionPersistence,
): Promise<void> {
  await Promise.all([
    listAllTranscripts(projectsDirs, new Set()),
    importedDir ? listTranscripts(importedDir) : [],
    cachedSessionList(sessions),
    loadSearchCache(),
  ]);
}

/** dsh's `list()` answer from the kept index; see `sessionIndex`. Rejects when `list()` does. */
export async function cachedSessionList(
  sessions: SessionPersistence,
): Promise<SessionIndex["entries"]> {
  return (await sessionIndex(sessions, () => true)).entries;
}

/** Puts a session dsh just announced into the kept index. Dropping the index instead made the next
 *  lookup read every stored session: about 0.7 s of dsh's main thread for 4,800 sessions, after
 *  every burst of subagents (2026-12-22). A `list()` in flight may lack the session, so its answer
 *  is not kept. */
export function addToSessionList(
  sessions: SessionPersistence,
  header: StoredHeader & { cwd: string },
): void {
  const kept = sessionIndexes.get(sessions);

  if (sessionBuilds.has(sessions)) {
    sessionForgets.set(sessions, (sessionForgets.get(sessions) ?? 0) + 1);
  }

  if (kept !== undefined && !kept.byId.has(header.id)) {
    kept.entries = [...kept.entries, header];
    kept.cwds.add(header.cwd);
    kept.byId.set(header.id, header.cwd);
  }
}

/** Drops the kept index, so the next lookup reads dsh's sessions again: a session was made. */
export function forgetSessionList(sessions: SessionPersistence): void {
  sessionIndexes.delete(sessions);
  sessionForgets.set(sessions, (sessionForgets.get(sessions) ?? 0) + 1);
}
