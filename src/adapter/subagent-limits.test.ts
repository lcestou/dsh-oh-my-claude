// `subagentSlice` and `subagentDisabledPlugins`: off by default, applied to dsh subagent sessions
// only, and what each puts on the keeper's systemd-run line or in Claude's --settings.
import { strict as assert } from "node:assert";

import { scopeArgv } from "../process.js";
import { fakePluginContext } from "../test-context.js";
import { buildArgs } from "./cli.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { mcpAllowSettings, withPluginsOff } from "./mcp-allow.js";

assert.equal(new Config({}).subagentSlice, "", "slice off by default");

assert.deepEqual(new Config({}).subagentDisabledPlugins, [], "plugin list off by default");

assert.equal(new Config({ subagentSlice: "agents.slice" }).subagentSlice, "agents.slice");

assert.throws(() => new Config({ subagentSlice: "agents" }), "a name without .slice is refused");

assert.throws(() => new Config({ subagentSlice: "a b.slice" }), "a space is refused");

assert.throws(() => new Config({ subagentDisabledPlugins: ["svelte"] }), "an id needs @");

assert.throws(() => new Config({ subagentDisabledPlugins: [""] }), "an empty id is refused");

// The keeper's systemd-run line.
const keeper = ["/usr/bin/node", "keeper.js", "/dir"];
const base = ["--user", "--scope", "--quiet", "--collect", "--unit=omc-keeper-x"];

assert.deepEqual(scopeArgv(keeper, "omc-keeper-x"), [...base, ...keeper], "no slice, no flag");

assert.deepEqual(scopeArgv(keeper, "omc-keeper-x", ""), [...base, ...keeper]);

assert.deepEqual(
  scopeArgv(keeper, "omc-keeper-x", "agents.slice"),
  [...base, "--slice=agents.slice", ...keeper],
  "the flag goes before the keeper's own argv, where systemd-run reads options",
);

assert.deepEqual(
  scopeArgv(keeper, "omc-keeper-x", "--wait; agents"),
  [...base, ...keeper],
  "a value that is not a slice name never reaches systemd-run",
);

// Which sessions get the slice: a subagent's, never a top-level one. `isSubagentSession` (dsh's
// session header) is stubbed; what is under test is the choice made from it.
const ctx = fakePluginContext({ on() {} });

/** An adapter with `subagentSlice` set to `slice`, where only session "sub" is a subagent's. */
const adapterWith = (slice: string) => {
  const a = new ClaudeCodeAdapter(ctx, Config({ subagentSlice: slice }));
  a.isSubagentSession = (id) => id === "sub";

  return a;
};

assert.equal(adapterWith("agents.slice").keeperSlice("sub"), "agents.slice");

assert.equal(adapterWith("agents.slice").keeperSlice("top"), undefined, "own sessions uncapped");

assert.equal(adapterWith("").keeperSlice("sub"), undefined, "off: no slice");

// enabledPlugins: the list alone, with subagentMcp "inherit".
assert.equal(withPluginsOff(undefined, []), undefined, "off changes nothing");

assert.deepEqual(withPluginsOff(undefined, ["svelte@svelte"]), {
  enabledPlugins: { "svelte@svelte": false },
});

// Combined with subagentMcp: both sets of ids stay, the allowlist is untouched.
const trimmed = mcpAllowSettings("bridge-only", ["context-mode@context-mode", "svelte@svelte"]);

assert.deepEqual(withPluginsOff(trimmed, ["svelte@svelte", "lsp@market"]), {
  allowedMcpServers: [{ serverName: "dsh" }],
  enabledPlugins: {
    "context-mode@context-mode": false,
    "svelte@svelte": false,
    "lsp@market": false,
  },
});

// Into --settings beside the plugin's other keys, never on a side call.
const mcpAllow = withPluginsOff(undefined, ["svelte@svelte"]);
const args = buildArgs({ model: "m", config: new Config({ fastMode: true }), mcpAllow });
const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}");

assert.deepEqual(settings, { fastMode: true, enabledPlugins: { "svelte@svelte": false } });

assert.ok(
  !buildArgs({ model: "m", config: new Config({}), mcpAllow, purpose: "session-title" }).includes(
    "--settings",
  ),
  "a side call keeps its plugins",
);

console.log("subagent-limits ok");
