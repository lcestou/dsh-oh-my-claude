import { serverText } from "./locale.js";
/**
 * Where the server lands. `user` is global; `local` is private to one project and `project` is
 * that project's `.mcp.json`, so both of those are read relative to a directory and the route has
 * to run the CLI in the session's own cwd.
 */
const MCP_SCOPES = ["user", "local", "project"];
/** A scope other than `user` writes into a directory, so the route needs the session's cwd. */
export const scopeNeedsCwd = (scope) => scope !== "user";
/** True only for one of the MCP scopes the CLI accepts, `user`, `local` and `project`. */
export function isMcpScope(value) {
    return MCP_SCOPES.some((scope) => scope === value);
}
/**
 * A name for a new server, by the rule `claude mcp add-json` applies (2.1.355): letters, numbers,
 * hyphens and underscores. One that starts with a dash would be read as a flag.
 */
export const isMcpName = (name) => typeof name === "string" && /^\w[\w-]*$/.test(name);
/**
 * A name `claude mcp remove` can be handed. Wider than `isMcpName`: a server written by hand into
 * `.mcp.json` may be called `my.server`, and the CLI removes it by that name.
 */
export const isRemovableName = (name) => typeof name === "string" && name !== "" && !name.startsWith("-");
/** Whitespace-separated words, ignoring blank lines; the form takes one argument per line. */
const lines = (text) => typeof text === "string"
    ? text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
/**
 * `KEY=value` per line into an object, or the reason it is not one. The value keeps any `=` it
 * contains; an empty value is allowed, since an env var set to the empty string is a real setting.
 * The reason comes back as a bare string, so a key named `error` is just a key.
 */
const pairs = (text, split, malformed, key) => {
    const out = {};
    for (const line of lines(text)) {
        const at = line.indexOf(split);
        const name = at === -1 ? "" : line.slice(0, at).trim();
        if (!key.test(name)) {
            return serverText(malformed);
        }
        out[name] = line.slice(at + split.length).trim();
    }
    return out;
};
/**
 * The posted form as a server the CLI would accept, or the first thing wrong with it. A URL is
 * parsed rather than pattern-matched so `javascript:` and a bare hostname are both refused.
 */
export function buildAddServer(form) {
    const { name, scope, transport } = form;
    if (!isMcpName(name)) {
        return { error: serverText("mcpName") };
    }
    if (!isMcpScope(scope)) {
        return { error: "scope is user, local or project" };
    }
    if (transport === "stdio") {
        const command = typeof form.command === "string" ? form.command.trim() : "";
        if (!command) {
            return { error: serverText("mcpCommand") };
        }
        const env = pairs(form.env, "=", "mcpEnvLine", /^[A-Za-z_]\w*$/);
        if (typeof env === "string") {
            return { error: env };
        }
        const json = { type: "stdio", command, args: lines(form.args) };
        if (Object.keys(env).length > 0) {
            json.env = env;
        }
        return { scope, name, json };
    }
    if (transport !== "sse" && transport !== "http") {
        return { error: "transport is stdio, sse or http" };
    }
    const url = typeof form.url === "string" ? form.url.trim() : "";
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return { error: serverText("mcpUrl") };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { error: serverText("mcpUrl") };
    }
    const headers = pairs(form.headers, ":", "mcpHeaderLine", /^[\w-]+$/);
    if (typeof headers === "string") {
        return { error: headers };
    }
    const json = { type: transport, url };
    if (Object.keys(headers).length > 0) {
        json.headers = headers;
    }
    return { scope, name, json };
}
//# sourceMappingURL=mcp-add-remove.js.map