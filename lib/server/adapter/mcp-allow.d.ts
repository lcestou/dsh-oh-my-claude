/** `"inherit"` loads what the user's settings load; `"bridge-only"` keeps only the plugin's dsh
 *  server; a list keeps those user, project or --mcp-config server names beside it. */
export type SubagentMcp = "inherit" | "bridge-only" | ReadonlyArray<string>;
/** The name the plugin gives its own bridge in `--mcp-config` (`buildArgs`). Always allowed. */
export declare const BRIDGE_SERVER = "dsh";
/** The `enabledPlugins` ids (`name@marketplace`) of every installed plugin that ships an MCP
 *  server, read from `<claudeHome>/plugins/installed_plugins.json`. Answers [] when that file is
 *  missing or unreadable, so a box with no plugins needs nothing switched off. */
export declare function mcpPluginIds(claudeHome: string): Array<string>;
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
/** `settings` with `subagentDisabledPlugins`' ids added to its `enabledPlugins` as false, beside
 *  the ones `subagentMcp` switched off (an id in both stays false). Works with `subagentMcp`
 *  "inherit" (`settings` undefined) too; undefined only when neither has anything to change. */
export declare function withPluginsOff(settings: McpAllowSettings | undefined, ids: ReadonlyArray<string>): McpAllowSettings | undefined;
