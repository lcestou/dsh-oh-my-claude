/** `"inherit"` loads what the user's settings load; `"bridge-only"` keeps only the plugin's dsh
 *  server; a list keeps those user, project or --mcp-config server names beside it. */
export type SubagentMcp = "inherit" | "bridge-only" | ReadonlyArray<string>;
/** The name the plugin gives its own bridge in `--mcp-config` (`buildArgs`). Always allowed. */
export declare const BRIDGE_SERVER = "dsh";
/** The `enabledPlugins` ids (`name@marketplace`) of every installed plugin that ships an MCP
 *  server, read from `<claudeHome>/plugins/installed_plugins.json`. Answers [] when that file is
 *  missing or unreadable, so a box with no plugins needs nothing switched off. */
export declare function mcpPluginIds(claudeHome: string): Array<string>;
/** One installed Claude Code plugin as Settings → Lighter subagents lists it. */
export interface InstalledPlugin {
    /** The `enabledPlugins` id, `name@marketplace`. */
    id: string;
    /** Whether any of its installs declares an MCP server. */
    mcp: boolean;
}
/** Every plugin in `<claudeHome>/plugins/installed_plugins.json`, sorted by id. [] when the file is
 *  missing or unreadable (no plugins installed, or a Claude Code that keeps them elsewhere). */
export declare function installedPlugins(claudeHome: string): Array<InstalledPlugin>;
/** What `mcpAllowSettings` merges into `--settings`. */
export interface McpAllowSettings {
    allowedMcpServers?: Array<{
        serverName: string;
    }>;
    enabledPlugins?: Record<string, false>;
}
/** The `--settings` keys that hold a subagent to `mode`, or undefined under `"inherit"` (nothing
 *  changes). The bridge is always on the allowlist, whatever the list says; `pluginIds` are the
 *  plugins to switch off whole (`mcpPluginIds`), since their servers cannot be allowlisted. */
export declare function mcpAllowSettings(mode: SubagentMcp, pluginIds: ReadonlyArray<string>): McpAllowSettings | undefined;
/** `settings` with the plugins Settings switches off in subagents added to its `enabledPlugins` as
 *  false, beside the ones the MCP choice switched off (an id in both stays false). Works with the
 *  MCP choice "inherit" (`settings` undefined) too; undefined only when neither changes anything. */
export declare function withPluginsOff(settings: McpAllowSettings | undefined, ids: ReadonlyArray<string>): McpAllowSettings | undefined;
