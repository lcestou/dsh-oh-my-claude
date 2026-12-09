// Settings → Oh My Claude → Lighter subagents: what the block can offer on this box. The choices themselves
// are hints (src/subagent-hints.ts), written through `/hints` like every other switch; this route
// only lists the MCP servers and plugins to tick and says whether a slice can work here.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { UNHANDLED } from "./context.js";
import type { RouteHandler } from "./context.js";
import type { RouteCtx } from "../sessions.js";
import { listConfiguredMcp } from "../mcp-config.js";
import { installedPlugins } from "../adapter/mcp-allow.js";
import type { InstalledPlugin } from "../adapter/mcp-allow.js";
import { CLAUDE_HOME } from "../state.js";

/** How many workspaces' project servers are read per request, in dsh's session-list order. */
// shortcut: a box with sessions in more folders lists only these folders' project servers; a
// server ticked earlier still shows from its hint. Raise or page it if that is ever too few.
const WORKSPACES_MAX = 40;

/** The CLI's own pattern for an `allowedMcpServers` serverName. A name outside it cannot be
 *  allowed, so it is not offered. */
const SERVER_NAME = /^[a-zA-Z0-9_-]+$/;

/** One MCP server the block offers, with every scope it was found in. */
export interface SubagentServer {
  name: string;
  scopes: Array<"user" | "local" | "project">;
}

/** The route's answer. */
export interface SubagentLimitsInfo {
  servers: Array<SubagentServer>;
  plugins: Array<InstalledPlugin>;
  /** True when keepers start under a systemd user manager here, so a slice can take effect. */
  slices: boolean;
}

/** True on Linux when the systemd user manager's private socket is there, which is what
 *  `systemd-run --user` talks to, and the plugin runs Claude under a keeper (a slice places the
 *  keeper's scope). macOS and Windows have no systemd; a Linux box without a user session (a
 *  container, WSL without systemd) has no socket. Neither can use a slice. */
export function slicesWork(
  platform: NodeJS.Platform,
  runtimeDir: string | undefined,
  keeper: boolean,
): boolean {
  return (
    platform === "linux" &&
    keeper &&
    Boolean(runtimeDir) &&
    existsSync(join(runtimeDir ?? "", "systemd", "private"))
  );
}

/** The MCP servers configured for any of `cwds` (user scope once, local and project per folder),
 *  merged by name and sorted. A folder that cannot be read adds nothing. */
export async function serversFor(
  cwds: ReadonlyArray<string>,
  claudeJson: string,
): Promise<Array<SubagentServer>> {
  const byName = new Map<string, Set<SubagentServer["scopes"][number]>>();

  const lists = await Promise.all(
    [homedir(), ...cwds].map((cwd) => listConfiguredMcp(cwd, claudeJson).catch(() => [])),
  );

  for (const row of lists.flat()) {
    if (!SERVER_NAME.test(row.name)) {
      continue;
    }

    const scopes = byName.get(row.name) ?? new Set();

    scopes.add(row.scope);
    byName.set(row.name, scopes);
  }

  return [...byName]
    .map(([name, scopes]) => ({ name, scopes: [...scopes].toSorted() }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Every plugin installed in any of `homes`, one row per id sorted by id, with MCP when any home's
 *  install of it ships a server. The hints are box-wide, so a plugin only one account has is a
 *  choice too. */
export function pluginsAcross(homes: ReadonlyArray<string>): Array<InstalledPlugin> {
  const byId = new Map<string, boolean>();

  for (const home of new Set(homes)) {
    for (const p of installedPlugins(home)) {
      byId.set(p.id, (byId.get(p.id) ?? false) || p.mcp);
    }
  }

  return [...byId].map(([id, mcp]) => ({ id, mcp })).toSorted((a, b) => a.id.localeCompare(b.id));
}

/** The Subagents block's route group: `GET /subagent-limits`. Returns `UNHANDLED` for anything
 *  else. Reads this box only; a remote box's subagents get the same hints but are not listed.
 *  `cwds` names the folders dsh has sessions in, whose project servers are offered too.
 *  `extraHomes` names the config dirs of the box's other local mounts (accounts), whose plugins are
 *  listed beside the default home's. */
export function subagentLimitsRoutes(
  c: Pick<RouteCtx, "ROUTE_PREFIX" | "json" | "spawnMode"> & {
    cwds: () => Promise<Array<string>>;
    extraHomes?: () => Array<string>;
  },
): RouteHandler {
  const { ROUTE_PREFIX, json, spawnMode, cwds } = c;

  return async (req, res, url) => {
    if (req.method !== "GET" || url.pathname !== `${ROUTE_PREFIX}/subagent-limits`) {
      return UNHANDLED;
    }

    const folders = [...new Set(await cwds().catch(() => []))];

    // Where the CLI keeps .claude.json: inside an exported config dir, else beside the home's
    // .claude, the rule the MCP tab's configured list follows.
    const claudeJson = process.env.CLAUDE_CONFIG_DIR
      ? join(CLAUDE_HOME, ".claude.json")
      : join(homedir(), ".claude.json");

    const mode = spawnMode?.info();

    const info: SubagentLimitsInfo = {
      servers: await serversFor(folders.slice(0, WORKSPACES_MAX), claudeJson),
      plugins: pluginsAcross([CLAUDE_HOME, ...(c.extraHomes?.() ?? [])]),
      // A `spawn: node` or `spawn: dsh` config runs no keeper, so no scope for the slice to hold.
      slices: slicesWork(
        process.platform,
        process.env.XDG_RUNTIME_DIR,
        mode === undefined || (mode.keeper && mode.configured === null),
      ),
    };

    return json(res, 200, info);
  };
}
