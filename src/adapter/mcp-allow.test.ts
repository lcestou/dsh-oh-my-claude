// Settings → Lighter subagents' MCP choice: the settings each mode hands a subagent's Claude, the plugins it switches off, and
// how those settings reach --settings.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArgs } from "./cli.js";
import { Config } from "./config.js";
import { installedPlugins, mcpAllowSettings, mcpPluginIds } from "./mcp-allow.js";

assert.equal(mcpAllowSettings("inherit", ["x@y"]), undefined, "inherit changes nothing");

assert.deepEqual(mcpAllowSettings("bridge-only", []), {
  allowedMcpServers: [{ serverName: "dsh" }],
});

assert.deepEqual(
  mcpAllowSettings(
    ["headroom", "dsh", "plugin:context-mode:context-mode", "bad name"],
    ["context-mode@context-mode"],
  ),
  {
    allowedMcpServers: [{ serverName: "dsh" }, { serverName: "headroom" }],
    enabledPlugins: { "context-mode@context-mode": false },
  },
  "the bridge stays once, names the CLI would reject are dropped, MCP plugins go whole",
);

// Plugins on disk: one with .mcp.json, one with manifest mcpServers, one with neither, and one whose
// manifest says `mcpServers: null`, which declares no server.
const home = mkdtempSync(join(tmpdir(), "omc-mcp-allow-"));

assert.deepEqual(mcpPluginIds(home), [], "no installed_plugins.json, nothing to switch off");

const plugin = (name: string, files: Record<string, string>) => {
  const dir = join(home, "cache", name);

  mkdirSync(join(dir, ".claude-plugin"), { recursive: true });

  for (const [file, body] of Object.entries(files)) {
    writeFileSync(join(dir, file), body);
  }

  return [{ installPath: dir }];
};

mkdirSync(join(home, "plugins"));

writeFileSync(
  join(home, "plugins", "installed_plugins.json"),
  JSON.stringify({
    plugins: {
      "svelte@svelte": plugin("svelte", { ".mcp.json": "{}" }),
      "context-mode@context-mode": plugin("context-mode", {
        ".claude-plugin/plugin.json": JSON.stringify({ mcpServers: { "context-mode": {} } }),
      }),
      "caveman@caveman": plugin("caveman", { ".claude-plugin/plugin.json": "{}" }),
      "nulled@m": plugin("nulled", {
        ".claude-plugin/plugin.json": JSON.stringify({ mcpServers: null }),
      }),
    },
  }),
);

assert.deepEqual(mcpPluginIds(home).toSorted(), ["context-mode@context-mode", "svelte@svelte"]);

assert.deepEqual(
  installedPlugins(home),
  [
    { id: "caveman@caveman", mcp: false },
    { id: "context-mode@context-mode", mcp: true },
    { id: "nulled@m", mcp: false },
    { id: "svelte@svelte", mcp: true },
  ],
  "Settings lists every plugin, sorted, with whether it ships a server",
);

// buildArgs: merged into --settings beside other keys, never on a side call.
const mcpAllow = mcpAllowSettings("bridge-only", ["svelte@svelte"]);
const args = buildArgs({ model: "m", config: new Config({ fastMode: true }), mcpAllow });
const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}");

assert.deepEqual(settings.allowedMcpServers, [{ serverName: "dsh" }]);

assert.deepEqual(settings.enabledPlugins, { "svelte@svelte": false });

assert.equal(settings.fastMode, true);

assert.ok(!args.includes("--strict-mcp-config"), "settings, skills and hooks still load");

const side = buildArgs({ model: "m", config: new Config({}), mcpAllow, purpose: "session-title" });

const sideSettings = JSON.parse(side[side.indexOf("--settings") + 1] ?? "{}");

assert.equal(sideSettings.allowedMcpServers, undefined, "a side call keeps its own servers");

console.log("mcp-allow ok");
