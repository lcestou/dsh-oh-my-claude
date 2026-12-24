import type { JsonValue } from "./dsh.js";
/**
 * Where the server lands. `user` is global; `local` is private to one project and `project` is
 * that project's `.mcp.json`, so both of those are read relative to a directory and the route has
 * to run the CLI in the session's own cwd.
 */
declare const MCP_SCOPES: readonly ["user", "local", "project"];
export type McpScope = (typeof MCP_SCOPES)[number];
/** A scope other than `user` writes into a directory, so the route needs the session's cwd. */
export declare const scopeNeedsCwd: (scope: McpScope) => boolean;
/** True only for one of the MCP scopes the CLI accepts, `user`, `local` and `project`. */
export declare function isMcpScope(value: JsonValue | undefined): value is McpScope;
/**
 * A name for a new server, by the rule `claude mcp add-json` applies (2.1.355): letters, numbers,
 * hyphens and underscores. One that starts with a dash would be read as a flag.
 */
export declare const isMcpName: (name: JsonValue | undefined) => name is string;
/**
 * A name `claude mcp remove` can be handed. Wider than `isMcpName`: a server written by hand into
 * `.mcp.json` may be called `my.server`, and the CLI removes it by that name.
 */
export declare const isRemovableName: (name: JsonValue | undefined) => name is string;
/** One server as the CLI stores it. `env` and `headers` are left out when they are empty. */
export type McpServerJson = {
    type: "stdio";
    command: string;
    args: Array<string>;
    env?: Record<string, string>;
} | {
    type: "sse" | "http";
    url: string;
    headers?: Record<string, string>;
};
/** The form the browser posts. Every field arrives as text; nothing here is trusted. */
export interface AddServerForm {
    name?: JsonValue;
    scope?: JsonValue;
    transport?: JsonValue;
    command?: JsonValue;
    args?: JsonValue;
    env?: JsonValue;
    url?: JsonValue;
    headers?: JsonValue;
}
/**
 * The posted form as a server the CLI would accept, or the first thing wrong with it. A URL is
 * parsed rather than pattern-matched so `javascript:` and a bare hostname are both refused.
 */
export declare function buildAddServer(form: AddServerForm): {
    scope: McpScope;
    name: string;
    json: McpServerJson;
} | {
    error: string;
};
export {};
