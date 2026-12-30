// Workspace trust. The plugin always runs `claude -p`, which never shows the CLI's trust dialog:
// in a folder nobody trusted, a cloned repository's `.mcp.json` servers and its settings hooks run
// on the first turn (probed on 2.1.339: a SessionStart hook and an `.mcp.json` server both ran).
// The check is opt-in (the `trustCheck` hint, default `TRUST_CHECK_DEFAULT`). When it is on, before
// a spawn the plugin asks whether the folder is trusted, by the CLI's own record in
// `.claude.json` or by the plugin's list, and starts Claude in an untrusted one with
// `--setting-sources user` (see `buildArgs`).
//
// What `--setting-sources user` does on 2.1.339 (probed 2026-12-08, scratch folders):
// - drops the project's `.mcp.json` servers, even one the user approved with
//   `enableAllProjectMcpServers` or `enabledMcpjsonServers`;
// - drops the project's and the local settings files, so their hooks, `env`, `apiKeyHelper` and
//   permission rules; drops the project's `.claude/commands`, `.claude/skills` and `.claude/agents`;
// - drops every project memory file: `CLAUDE.md` and `CLAUDE.local.md` in the folder and the
//   folders above it, `.claude/CLAUDE.md` and `.claude/rules` (get_context_usage lists only
//   `~/.claude/CLAUDE.md` and what it imports);
// - keeps the user's own MCP servers, plugin MCP servers and claude.ai connectors, and anything
//   passed with `--mcp-config` or `--settings`.
// `--strict-mcp-config` is not added: it would also drop the user's own servers, and the project's
// are already gone. A project `.mcp.json` server named like the bridge (`dsh`) does not shadow it
// either: the `--mcp-config` one is the only one that starts.
import { realpath } from "node:fs/promises";
import { dirname, join } from "../host-path.js";
import z from "@deepseek-ai/schemastery";
import { isBelow } from "./config.js";
import { parsedWith } from "../schema-fits.js";
import { homeAt, listNamesAt, readTextAt } from "../remote-fs.js";
import type { FsBox } from "../remote-fs.js";
import { checkoutRootOf, projectKey, projectLevels, repoRoot } from "../repo.js";
import { STATE_DIR, serialQueue, writeJson } from "../state.js";

/** The plugin's own list of folders the person trusted from the session card. */
export const TRUST_FILE = "trusted-folders.json";

/** The slice of `.claude.json` the check reads; a file of another shape trusts nothing. */
const Projects = z.object({
  projects: z.dict(z.object({ hasTrustDialogAccepted: z.boolean() })),
});

/** One row of the trust file, as read. */
const TrustRow = z.object({ path: z.string().required(), host: z.string() });

const TrustList = z.object({ folders: z.array(TrustRow) });

/** One row of the trust list: a path on this PC, or on the ssh box `host`. */
export interface TrustEntry {
  path: string;
  host?: string | undefined;
}

/** A trust map in the CLI's shape: directory key to whether it is trusted. */
export type TrustMap = Record<string, { hasTrustDialogAccepted?: boolean | undefined } | undefined>;

/** The session card's record: the folder a Trust click records, and what its spawn left out. */
export interface UntrustedFolder {
  folder: string;
  /** `folder` as the card shows it: under the home directory, with `~` in its place. */
  shown: string;
  /** What the folder ships that an untrusted spawn leaves out (`shippedConfig`), as the card shows
   *  each: relative to `folder` inside it, with `~` for the home directory outside. May be empty:
   *  the card asks about any untrusted folder, as the terminal does. */
  ships: Array<string>;
}

/** `path` with the `home` prefix written as `~`; any other path as it is. */
export const tildePath = (path: string, home: string): string =>
  path === home ? "~" : isBelow(path, home) ? `~${path.slice(home.length)}` : path;

/** One of `shippedConfig`'s paths as the card lists it: relative to `folder` inside it, else with
 *  `~` for the home directory. */
export const shortPath = (path: string, folder: string, home: string): string =>
  isBelow(path, folder) ? path.slice(folder.length + 1) : tildePath(path, home);

/**
 * The CLI's trust rule, read from 2.1.337's code (the 2.1.339 binary is compiled and has no
 * readable source): trusted when the repository's own key is, or when `cwd` or a directory above
 * it is, walking up no further than the checkout's root, or to the filesystem root outside a
 * repository. So a trusted home directory covers loose folders under it, and not a cloned
 * repository there. `repo` is the main checkout's root (`repoRoot`), `checkout` the root of the
 * checkout `cwd` is in, null outside one. Keys are spelled as the CLI spells them (`projectKey`).
 */
export function trustedIn(
  projects: TrustMap | undefined,
  cwd: string,
  checkout: string | null,
  repo: string,
  key: (dir: string) => string = (d) => d,
): boolean {
  if (projects === undefined) {
    return false;
  }

  const trusted = (dir: string) => projects[key(dir)]?.hasTrustDialogAccepted === true;

  if (trusted(repo)) {
    return true;
  }

  for (let dir = cwd; ; dir = dirname(dir)) {
    if (trusted(dir)) {
      return true;
    }

    if (dir === checkout || dir === dirname(dir)) {
      return false;
    }
  }
}

/** The plugin's trust list from `STATE_DIR`; a missing or unreadable file lists nothing. */
export async function readTrustList(stateDir = STATE_DIR): Promise<Array<TrustEntry>> {
  const text = await readTextAt({}, join(stateDir, TRUST_FILE)).catch(() => null);

  return (text === null ? undefined : parsedWith(TrustList, text)?.folders) ?? [];
}

/** One writer at a time: two Trust clicks read the same list, and the later write would drop the
 *  earlier one's row. */
const trustQueue = serialQueue();

/** Adds `folder` on `host` (this PC when undefined) to the plugin's trust list, once. */
export function addTrusted(
  folder: string,
  host: string | undefined,
  stateDir = STATE_DIR,
): Promise<void> {
  return trustQueue(() => addTrustedNow(folder, host, stateDir));
}

/** `addTrusted`'s read-modify-write, run inside the queue. */
async function addTrustedNow(
  folder: string,
  host: string | undefined,
  stateDir: string,
): Promise<void> {
  const list = await readTrustList(stateDir);

  if (list.some((e) => e.path === folder && e.host === host)) {
    return;
  }

  const entry: TrustEntry = host === undefined ? { path: folder } : { path: folder, host };
  await writeJson(join(stateDir, TRUST_FILE), { folders: [...list, entry] }, { pretty: true });
}

/** The trust list's rows for one box, as a trust map. */
const listMap = (list: ReadonlyArray<TrustEntry>, host: string | undefined): TrustMap =>
  Object.fromEntries(
    list.flatMap((e) => (e.host === host ? [[e.path, { hasTrustDialogAccepted: true }]] : [])),
  );

/** `folderTrust`'s answer: whether the folder is trusted, and the folder a Trust click records. */
export interface FolderTrust {
  trusted: boolean;
  repo: string;
}

/**
 * Whether a session in `cwd` on `box` may load its project's settings: the CLI's record in that
 * box's `.claude.json` (`claudeJson`, read-only) or the plugin's list says so. A `.claude.json`
 * that cannot be read trusts nothing, so a box whose CLI keeps it elsewhere errs on the side of
 * the untrusted spawn. `repo` is the folder a Trust click records.
 */
export async function folderTrust(
  box: FsBox,
  cwd: string,
  claudeJson: string,
  stateDir = STATE_DIR,
): Promise<FolderTrust> {
  // The CLI resolves links before it looks; a far box's path is used as the session gives it.
  const at = box.sshHost ? cwd : await realpath(cwd).catch(() => cwd);

  const [text, list, repo, checkout] = await Promise.all([
    readTextAt(box, claudeJson).catch(() => null),
    readTrustList(stateDir),
    repoRoot(box, at),
    checkoutRootOf(box, at),
  ]);

  const projects = text === null ? undefined : parsedWith(Projects, text)?.projects;
  const key = (dir: string) => projectKey(box, dir, process.platform, claudeJson);

  const trusted =
    trustedIn(projects, at, checkout, repo, key) ||
    trustedIn(listMap(list, box.sshHost), at, checkout, repo);

  return { trusted, repo };
}

/** Memory files the CLI reads from a folder and every folder above it. */
const MEMORY_NAMES = ["CLAUDE.md", "CLAUDE.local.md", ".mcp.json"];

/** The same under a folder's `.claude`, which in the home directory is the user's own and stays. */
const DOT_MEMORY_NAMES = ["CLAUDE.md", "rules"];

/** Under a project level's `.claude` (`projectLevels`): settings, commands, skills, agents. */
const DOT_PROJECT_NAMES = ["settings.json", "settings.local.json", "commands", "skills", "agents"];

/**
 * What an untrusted spawn in `cwd` leaves out that the folder actually has, nearest first, as
 * full paths (a directory ends in `/`): `CLAUDE.md`, `CLAUDE.local.md` and `.mcp.json` in `cwd`
 * and every folder above it, `.claude/CLAUDE.md` and `.claude/rules` there too except in the home
 * directory, and `.claude` settings, commands, skills and agents at each project level. All of
 * them are what `--setting-sources user` drops (probed on 2.1.339, see the top of this file).
 * One listing per folder, one at a time: on an ssh box each is a channel on the shared connection.
 */
export async function shippedConfig(
  box: FsBox,
  cwd: string,
  home?: string,
): Promise<Array<string>> {
  home ??= await homeAt(box).catch(() => "");
  const levels = new Set(await projectLevels(box, cwd, home));
  const found: Array<string> = [];
  /** The names in `dir`, or none when it cannot be read. */
  const names = (dir: string) => listNamesAt(box, dir).catch((): Array<string> => []);

  for (let dir = cwd; ; dir = dirname(dir)) {
    const here = await names(dir);

    for (const n of MEMORY_NAMES) {
      if (here.includes(n)) {
        found.push(join(dir, n));
      }
    }

    if (here.includes(".claude") && dir !== home) {
      const dot = await names(join(dir, ".claude"));

      const wanted = levels.has(dir)
        ? [...DOT_MEMORY_NAMES, ...DOT_PROJECT_NAMES]
        : DOT_MEMORY_NAMES;

      for (const n of wanted) {
        if (dot.includes(n)) {
          const path = join(dir, ".claude", n);
          found.push(n.includes(".") ? path : `${path}/`);
        }
      }
    }

    if (dir === dirname(dir)) {
      break;
    }
  }

  return found;
}
