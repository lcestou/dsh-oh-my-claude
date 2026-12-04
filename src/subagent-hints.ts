// Settings → Oh My Claude → Lighter subagents: how the three subagent limits live in the box-wide hints
// store, and how the adapter reads them back at each subagent spawn. The store holds only `true` and
// non-negative numbers, so a chosen server, a plugin switched off and the slice name each ride in a
// key of their own (`subagentPluginOff:svelte@svelte`), the way `hideModel:<id>` does. Imported by
// the client as well as the server, so nothing here may import a Node module.

/** Settings → Oh My Claude → Finished subagents: minutes a dsh subagent's or team member's Claude
 *  process stays after its last turn. Its own key, outside the Lighter subagents switch: it
 *  applies to every box, with or without the other limits. */
export const SUBAGENT_IDLE_KEY = "subagentIdleMin";

/** The minutes when the field was never set. A swarm of 20 finished workers held about 6 GB for
 *  the 30 minutes a session you work in keeps its process (2026-12-04). */
export const SUBAGENT_IDLE_DEFAULT_MIN = 1;

/** How long a finished child's process stays, in milliseconds, from the box's hints. The store
 *  keeps only `true` and non-negative numbers, so anything but a number above 0 reads as unset. */
export function subagentIdleMs(hints: Record<string, boolean | number>): number {
  const v = hints[SUBAGENT_IDLE_KEY];
  // `readHints` keeps only `true` and non-negative numbers, so anything else is a number.
  const min = v === undefined || v === true || v === false ? 0 : v;

  return (min > 0 ? min : SUBAGENT_IDLE_DEFAULT_MIN) * 60_000;
}

/** The Subagents switch. Off (absent) ignores every choice below, which stay stored so switching
 *  back on finds them as they were. */
export const LIMITS_ON_KEY = "subagentLimitsOn";

/** The MCP mode: absent loads every server, `MCP_DSH_ONLY` only the plugin's own dsh server,
 *  `MCP_CHOSEN` the servers ticked under `MCP_SERVER_KEY` beside it. */
export const MCP_MODE_KEY = "subagentMcpMode";

/** `MCP_MODE_KEY` value: only the plugin's dsh server. */
export const MCP_DSH_ONLY = 1;

/** `MCP_MODE_KEY` value: the ticked servers plus the dsh server. */
export const MCP_CHOSEN = 2;

/** Prefix of a ticked server's key: `subagentMcpServer:<name>`. Kept while the mode is not
 *  `MCP_CHOSEN`, so switching back to Choose finds the same ticks. */
export const MCP_SERVER_KEY = "subagentMcpServer:";

/** Prefix of a plugin switched off in subagents: `subagentPluginOff:<name@marketplace>`. */
export const PLUGIN_OFF_KEY = "subagentPluginOff:";

/** Prefix of the slice keepers start in: `subagentSlice:<name>.slice`. One at a time. */
export const SLICE_KEY = "subagentSlice:";

/** A systemd slice unit name (`agents.slice`, `user-agents.slice`). Anything else never reaches
 *  systemd-run, which would refuse the whole scope. */
export const SLICE_NAME = /^[A-Za-z0-9_.:@-]+\.slice$/;

/** A Claude Code `enabledPlugins` id: `name@marketplace`. */
const PLUGIN_ID = /^[^@\s]+@[^@\s]+$/;

/** What a subagent's spawn applies. `mcp` has the shape `mcpAllowSettings` takes. */
export interface SubagentLimits {
  mcp: "inherit" | "bridge-only" | Array<string>;
  pluginsOff: Array<string>;
  slice: string;
}

/** The names after `prefix` of every key set to `true`, sorted, empty names dropped. */
export function hintNames(hints: Record<string, boolean | number>, prefix: string): Array<string> {
  return Object.keys(hints)
    .filter((k) => k.startsWith(prefix) && hints[k] === true && k.length > prefix.length)
    .map((k) => k.slice(prefix.length))
    .toSorted();
}

/** The three limits as the hints store holds them. Every limit is off while the Subagents switch
 *  (`LIMITS_ON_KEY`) is off or its keys are absent, so an empty or unreadable store changes nothing. A plugin id or slice name that does not have the
 *  CLI's or systemd's shape (a hand edit) is dropped rather than passed on. When two slice keys are
 *  set, the first in sort order wins. */
export function subagentLimitsFrom(hints: Record<string, boolean | number>): SubagentLimits {
  if (hints[LIMITS_ON_KEY] !== true) {
    return { mcp: "inherit", pluginsOff: [], slice: "" };
  }

  const mode = hints[MCP_MODE_KEY];

  return {
    mcp:
      mode === MCP_DSH_ONLY
        ? "bridge-only"
        : mode === MCP_CHOSEN
          ? hintNames(hints, MCP_SERVER_KEY)
          : "inherit",
    pluginsOff: hintNames(hints, PLUGIN_OFF_KEY).filter((id) => PLUGIN_ID.test(id)),
    slice: hintNames(hints, SLICE_KEY).find((name) => SLICE_NAME.test(name)) ?? "",
  };
}
