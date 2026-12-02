// Settings → Lighter subagents: which MCP servers a dsh subagent's Claude loads, short of `isolate`'s all-or-nothing.
//
// Probed on Claude Code 2.1.333, `claude -p "say ok" --max-turns 1 --output-format stream-json
// --verbose`, reading the `system/init` frame, with a `dsh` http server in --mcp-config:
// - `--strict-mcp-config --mcp-config <file>`: mcp_servers = [dsh] only. Plugin MCP servers
//   (context-mode, svelte) go too, but `plugins` still lists every plugin, hooks and all.
// - `--settings '{"allowedMcpServers":[{"serverName":"dsh"},{"serverName":"context-mode"}]}'`:
//   mcp_servers = [dsh] only. The flag-settings allowlist is honoured (user-scope servers and
//   claude.ai connectors are blocked), but a plugin's server is not admitted by its short name, and
//   its full name (`plugin:context-mode:context-mode`) fails the entry's name pattern, which the CLI
//   answers by enforcing an empty list. So a plugin's server cannot be allowlisted by name.
// A plugin left loaded without its server is a trap: context-mode's hooks deny large Reads and point
// at its ctx_execute tool, which would not exist. So every installed plugin that ships an MCP server
// is switched off whole (`enabledPlugins: { id: false }`), its hooks and skills with it, and the
// child keeps the other plugins, settings, hooks, skills and CLAUDE.md.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import z from "@deepseek-ai/schemastery";

import { parsedWith } from "../schema-fits.js";

/** `"inherit"` loads what the user's settings load; `"bridge-only"` keeps only the plugin's dsh
 *  server; a list keeps those user, project or --mcp-config server names beside it. */
export type SubagentMcp = "inherit" | "bridge-only" | ReadonlyArray<string>;

/** The name the plugin gives its own bridge in `--mcp-config` (`buildArgs`). Always allowed. */
export const BRIDGE_SERVER = "dsh";

/** The CLI's own pattern for an `allowedMcpServers` serverName (2.1.333 binary). */
const SERVER_NAME = /^[a-zA-Z0-9_-]+$/;

/** `installed_plugins.json`: each plugin id with the places it is installed. */
const Installed = z.object({
  plugins: z.dict(z.array(z.object({ installPath: z.string() }))).default({}),
});

/** A plugin manifest; only whether it declares `mcpServers` matters here. */
const Manifest = z.object({ mcpServers: z.any() });

/** Reads `path` as text, or undefined when it cannot be read. */
function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** True when `dir` (a plugin's install path) declares an MCP server, in `.mcp.json` or in its
 *  manifest's `mcpServers`. A manifest that cannot be read, or whose `mcpServers` is null, counts as none. */
function shipsMcpServer(dir: string): boolean {
  if (existsSync(join(dir, ".mcp.json"))) {
    return true;
  }

  const text = readText(join(dir, ".claude-plugin", "plugin.json"));
  const manifest = text === undefined ? undefined : parsedWith(Manifest, text);

  return manifest?.mcpServers !== undefined && manifest.mcpServers !== null;
}

/** The `enabledPlugins` ids (`name@marketplace`) of every installed plugin that ships an MCP
 *  server, read from `<claudeHome>/plugins/installed_plugins.json`. Answers [] when that file is
 *  missing or unreadable, so a box with no plugins needs nothing switched off. */
export function mcpPluginIds(claudeHome: string): Array<string> {
  return installedPlugins(claudeHome).flatMap((p) => (p.mcp ? [p.id] : []));
}

/** One installed Claude Code plugin as Settings → Lighter subagents lists it. */
export interface InstalledPlugin {
  /** The `enabledPlugins` id, `name@marketplace`. */
  id: string;
  /** Whether any of its installs declares an MCP server. */
  mcp: boolean;
}

/** Every plugin in `<claudeHome>/plugins/installed_plugins.json`, sorted by id. [] when the file is
 *  missing or unreadable (no plugins installed, or a Claude Code that keeps them elsewhere). */
export function installedPlugins(claudeHome: string): Array<InstalledPlugin> {
  const text = readText(join(claudeHome, "plugins", "installed_plugins.json"));
  const installed = text === undefined ? undefined : parsedWith(Installed, text);

  return Object.entries(installed?.plugins ?? {})
    .map(([id, installs]) => ({
      id,
      mcp: installs.some((one) => shipsMcpServer(one.installPath)),
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
}

/** What `mcpAllowSettings` merges into `--settings`. */
export interface McpAllowSettings {
  allowedMcpServers?: Array<{ serverName: string }>;
  enabledPlugins?: Record<string, false>;
}

/** The `--settings` keys that hold a subagent to `mode`, or undefined under `"inherit"` (nothing
 *  changes). The bridge is always on the allowlist, whatever the list says; `pluginIds` are the
 *  plugins to switch off whole (`mcpPluginIds`), since their servers cannot be allowlisted. */
export function mcpAllowSettings(
  mode: SubagentMcp,
  pluginIds: ReadonlyArray<string>,
): McpAllowSettings | undefined {
  if (mode === "inherit") {
    return undefined;
  }

  // A name outside the CLI's pattern makes it enforce an empty allowlist, the bridge included, so
  // such a name (a plugin server's `plugin:a:b`, a typo) is dropped here instead.
  const listed = mode === "bridge-only" ? [] : mode.filter((name) => SERVER_NAME.test(name));
  const names = new Set([BRIDGE_SERVER, ...listed]);

  const settings: McpAllowSettings = {
    allowedMcpServers: [...names].map((serverName) => ({ serverName })),
  };

  if (pluginIds.length > 0) {
    settings.enabledPlugins = Object.fromEntries(pluginIds.map((id) => [id, false]));
  }

  return settings;
}

/** `settings` with the plugins Settings switches off in subagents added to its `enabledPlugins` as
 *  false, beside the ones the MCP choice switched off (an id in both stays false). Works with the
 *  MCP choice "inherit" (`settings` undefined) too; undefined only when neither changes anything. */
export function withPluginsOff(
  settings: McpAllowSettings | undefined,
  ids: ReadonlyArray<string>,
): McpAllowSettings | undefined {
  if (ids.length === 0) {
    return settings;
  }

  return {
    ...settings,
    enabledPlugins: {
      ...settings?.enabledPlugins,
      ...Object.fromEntries(ids.map((id) => [id, false as const])),
    },
  };
}
