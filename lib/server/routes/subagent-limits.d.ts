import type { RouteHandler } from "./context.js";
import type { RouteCtx } from "../sessions.js";
import type { InstalledPlugin } from "../adapter/mcp-allow.js";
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
export declare function slicesWork(platform: NodeJS.Platform, runtimeDir: string | undefined, keeper: boolean): boolean;
/** The MCP servers configured for any of `cwds` (user scope once, local and project per folder),
 *  merged by name and sorted. A folder that cannot be read adds nothing. */
export declare function serversFor(cwds: ReadonlyArray<string>, claudeJson: string): Promise<Array<SubagentServer>>;
/** Every plugin installed in any of `homes`, one row per id sorted by id, with MCP when any home's
 *  install of it ships a server. The hints are box-wide, so a plugin only one account has is a
 *  choice too. */
export declare function pluginsAcross(homes: ReadonlyArray<string>): Array<InstalledPlugin>;
/** The Subagents block's route group: `GET /subagent-limits`. Returns `UNHANDLED` for anything
 *  else. Reads this box only; a remote box's subagents get the same hints but are not listed.
 *  `cwds` names the folders dsh has sessions in, whose project servers are offered too.
 *  `extraHomes` names the config dirs of the box's other local mounts (accounts), whose plugins are
 *  listed beside the default home's. */
export declare function subagentLimitsRoutes(c: Pick<RouteCtx, "ROUTE_PREFIX" | "json" | "spawnMode"> & {
    cwds: () => Promise<Array<string>>;
    extraHomes?: () => Array<string>;
}): RouteHandler;
