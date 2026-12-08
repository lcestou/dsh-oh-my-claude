// Settings → Lighter subagents: the hints the block writes, what a subagent's spawn reads from them (MCP
// servers, plugins switched off, the keeper's slice), and the route that lists the choices.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { join } from "node:path";

import { scopeArgv } from "../process.js";
import { STATE_DIR } from "../state.js";
import {
  MCP_CHOSEN,
  MCP_DSH_ONLY,
  MCP_MODE_KEY,
  MCP_SERVER_KEY,
  PLUGIN_OFF_KEY,
  SLICE_KEY,
  subagentIdleMs,
  subagentLimitsFrom,
  LIMITS_ON_KEY,
  SUBAGENT_IDLE_KEY,
} from "../subagent-hints.js";
import { fakePluginContext, fakeSession, userTurn } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { UNHANDLED } from "../routes/context.js";
import { serversFor, slicesWork, subagentLimitsRoutes } from "../routes/subagent-limits.js";
import { buildArgs } from "./cli.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { mcpAllowSettings, withPluginsOff } from "./mcp-allow.js";

// The hints as the adapter reads them.
assert.deepEqual(
  subagentLimitsFrom({}),
  { mcp: "inherit", pluginsOff: [], slice: "" },
  "an empty store changes nothing",
);

/** `subagentLimitsFrom` with the Subagents switch on, so each case tests one choice. */
const limitsOn = (h: Record<string, boolean | number>) =>
  subagentLimitsFrom({ [LIMITS_ON_KEY]: true, ...h });

assert.deepEqual(
  subagentLimitsFrom({
    [MCP_MODE_KEY]: MCP_DSH_ONLY,
    [`${PLUGIN_OFF_KEY}svelte@svelte`]: true,
    [`${SLICE_KEY}agents.slice`]: true,
  }),
  { mcp: "inherit", pluginsOff: [], slice: "" },
  "with the switch off, stored choices change nothing",
);

assert.equal(limitsOn({ [MCP_MODE_KEY]: MCP_DSH_ONLY }).mcp, "bridge-only");

assert.deepEqual(
  limitsOn({
    [MCP_MODE_KEY]: MCP_CHOSEN,
    [`${MCP_SERVER_KEY}zeta`]: true,
    [`${MCP_SERVER_KEY}alpha`]: true,
  }).mcp,
  ["alpha", "zeta"],
);

assert.deepEqual(
  limitsOn({ [MCP_MODE_KEY]: MCP_CHOSEN }).mcp,
  [],
  "Choose with nothing ticked keeps only the dsh server",
);

assert.equal(
  limitsOn({ [`${MCP_SERVER_KEY}alpha`]: true }).mcp,
  "inherit",
  "ticks kept from an earlier Choose do nothing under All",
);

assert.deepEqual(
  limitsOn({
    [`${PLUGIN_OFF_KEY}svelte@svelte`]: true,
    [`${PLUGIN_OFF_KEY}no-marketplace`]: true,
  }).pluginsOff,
  ["svelte@svelte"],
  "an id without @marketplace is dropped",
);

assert.equal(limitsOn({ [`${SLICE_KEY}agents.slice`]: true }).slice, "agents.slice");

assert.equal(
  limitsOn({ [`${SLICE_KEY}agents`]: true }).slice,
  "",
  "a name without .slice never reaches systemd-run",
);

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
// session header) is stubbed; what is under test is the choice made from the hints prepare saw.
/** An adapter that last read `hints`, where only session "sub" is a subagent's. */
const adapterSeeing = (hints: Record<string, boolean | number>) => {
  const a = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));

  a.isSubagentSession = (id) => id === "sub";
  a.boxHintsSeen = hints;

  return a;
};

const sliced = { [LIMITS_ON_KEY]: true, [`${SLICE_KEY}agents.slice`]: true } as const;

assert.equal(adapterSeeing(sliced).keeperSlice("sub"), "agents.slice");

assert.equal(adapterSeeing(sliced).keeperSlice("top"), undefined, "own sessions uncapped");

assert.equal(adapterSeeing({}).keeperSlice("sub"), undefined, "off: no slice");

// enabledPlugins: the list alone, with the MCP choice at All.
assert.equal(withPluginsOff(undefined, []), undefined, "off changes nothing");

assert.deepEqual(withPluginsOff(undefined, ["svelte@svelte"]), {
  enabledPlugins: { "svelte@svelte": false },
});

// Combined with the MCP choice: both sets of ids stay, the allowlist is untouched.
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

const side = buildArgs({ model: "m", config: new Config({}), mcpAllow, purpose: "session-title" });

// A side call keeps its plugins; its only setting turns off the CLI's own session title.
assert.deepEqual(JSON.parse(side[side.indexOf("--settings") + 1] ?? "{}"), {
  env: { CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1" },
});

// prepare: the hints are read at each spawn, for a subagent's session only. The store is the test's
// own (DSH_OMC_STATE_DIR), never the live box's.
const work = tempDir("omc-subagent-limits-work-");

mkdirSync(STATE_DIR, { recursive: true });

/** Writes the box's hints file. */
const setHints = (hints: Record<string, boolean | number>) =>
  writeFileSync(join(STATE_DIR, "hints.json"), JSON.stringify(hints));

/** An adapter whose every session has `origin` in its dsh header. */
const adapterFor = (origin?: "subagent") =>
  new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      agents: { get: () => undefined },
      sessions: { get: () => fakeSession({ header: { origin, cwd: work } }) },
    }),
    Config({}),
  );

/** The --settings JSON `prepare` gives session "s1", or {} when it passes none. */
const settingsOf = async (a: ClaudeCodeAdapter) => {
  const turn = await a.prepare(userTurn("s1", "hi", { model: "sonnet" }));
  const at = turn.args.indexOf("--settings");

  const parsed: {
    allowedMcpServers?: Array<{ serverName: string }>;
    enabledPlugins?: Record<string, boolean>;
  } = at < 0 ? {} : JSON.parse(turn.args[at + 1] ?? "{}");

  return parsed;
};

setHints({
  [LIMITS_ON_KEY]: true,
  [MCP_MODE_KEY]: MCP_DSH_ONLY,
  [`${PLUGIN_OFF_KEY}svelte@svelte`]: true,
  [`${SLICE_KEY}agents.slice`]: true,
});

const sub = adapterFor("subagent");
const subSettings = await settingsOf(sub);

assert.deepEqual(subSettings.allowedMcpServers, [{ serverName: "dsh" }], "a subagent is trimmed");

assert.equal(subSettings.enabledPlugins?.["svelte@svelte"], false);

sub.isSubagentSession = () => true;

assert.equal(sub.keeperSlice("s1"), "agents.slice", "the keeper takes the slice prepare read");

const top = await settingsOf(adapterFor());

assert.equal(top.allowedMcpServers, undefined, "a top-level session loads every server");

assert.equal(top.enabledPlugins, undefined, "and every plugin");

// The switch off with every choice still stored: the next spawn is untouched.
setHints({
  [MCP_MODE_KEY]: MCP_DSH_ONLY,
  [`${PLUGIN_OFF_KEY}svelte@svelte`]: true,
  [`${SLICE_KEY}agents.slice`]: true,
});

const switchedOff = await settingsOf(sub);

assert.equal(switchedOff.allowedMcpServers, undefined, "switch off: no MCP trim");

assert.equal(switchedOff.enabledPlugins, undefined, "switch off: no plugin switched off");

assert.equal(sub.keeperSlice("s1"), undefined, "switch off: no slice");

// A change in Settings reaches the next spawn with no restart.
setHints({});

const after = await settingsOf(sub);

assert.equal(after.allowedMcpServers, undefined, "back to All: the next spawn is not trimmed");

assert.equal(sub.keeperSlice("s1"), undefined, "the slice cleared too");

// An account with its own config dir switches off the MCP plugins installed there, not the default
// home's: its subagents run the CLI against that dir.
{
  const accountHome = tempDir("omc-subagent-limits-account-");
  const pluginDir = join(accountHome, "cache", "acct-only");

  mkdirSync(join(accountHome, "plugins"), { recursive: true });
  mkdirSync(join(pluginDir, ".claude-plugin"), { recursive: true });
  writeFileSync(join(pluginDir, ".mcp.json"), "{}");
  writeFileSync(
    join(accountHome, "plugins", "installed_plugins.json"),
    JSON.stringify({ plugins: { "acct-only@m": [{ installPath: pluginDir }] } }),
  );

  setHints({ [LIMITS_ON_KEY]: true, [MCP_MODE_KEY]: MCP_DSH_ONLY });

  const account = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      agents: { get: () => undefined },
      sessions: { get: () => fakeSession({ header: { origin: "subagent", cwd: work } }) },
    }),
    Config({ providerId: "claude-code-acct", configDir: accountHome }),
  );

  const own = await settingsOf(account);

  assert.equal(own.enabledPlugins?.["acct-only@m"], false, "the account's own MCP plugin is off");

  setHints({});
}

// The route: where a slice can work.
const runtime = tempDir("omc-subagent-limits-run-");

assert.equal(slicesWork("linux", runtime, true), false, "no user manager socket, no slice");

mkdirSync(join(runtime, "systemd"));

writeFileSync(join(runtime, "systemd", "private"), "");

assert.equal(slicesWork("linux", runtime, true), true);

assert.equal(slicesWork("linux", runtime, false), false, "no keeper, no scope to place");

assert.equal(slicesWork("darwin", runtime, true), false);

assert.equal(slicesWork("win32", undefined, true), false);

assert.equal(slicesWork("linux", undefined, true), false);

// The route: servers from user scope and each workspace, merged by name.
const claudeJson = join(work, "claude.json");

writeFileSync(
  claudeJson,
  JSON.stringify({ mcpServers: { github: { type: "http", url: "https://x" } } }),
);

const proj = join(work, "proj");

mkdirSync(proj);

writeFileSync(
  join(proj, ".mcp.json"),
  JSON.stringify({
    mcpServers: {
      svelte: { command: "x" },
      github: { command: "y" },
      "bad name": { command: "z" },
    },
  }),
);

assert.deepEqual(await serversFor([proj, "/no/such/dir"], claudeJson), [
  { name: "github", scopes: ["project", "user"] },
  { name: "svelte", scopes: ["project"] },
]);

// The route itself: one GET, nothing else.
let answer: { status: number; value: unknown } = { status: 0, value: null };

const route = subagentLimitsRoutes({
  ROUTE_PREFIX: "/dsh-oh-my-claude",
  json: (_res, status, value) => {
    answer = { status, value };
  },
  spawnMode: undefined,
  cwds: async () => [proj, proj],
});

/** One request through the group; the answer lands in `answer`. */
const hit = (method: string) => {
  const req = new IncomingMessage(new Socket());

  req.method = method;
  answer = { status: 0, value: null };

  return route(
    req,
    new ServerResponse(req),
    new URL("http://dsh/dsh-oh-my-claude/subagent-limits"),
  );
};

assert.notEqual(await hit("GET"), UNHANDLED);

assert.equal(answer.status, 200);

assert.match(JSON.stringify(answer.value), /"name":"svelte"/, "a workspace's project server");

assert.equal(await hit("POST"), UNHANDLED, "choices are written through /hints, not here");

// The plugin list joins every local mount's config dir, so a plugin installed only in an extra
// account's dir can be picked too; an id in two dirs is listed once, with MCP if either has it.
{
  const extra = tempDir("omc-subagent-limits-extra-");

  /** Installs `id` in `home` with an MCP server when `mcp`. */
  const install = (home: string, ids: Record<string, boolean>) => {
    mkdirSync(join(home, "plugins"), { recursive: true });

    const plugins: Record<string, Array<{ installPath: string }>> = {};

    for (const [id, mcp] of Object.entries(ids)) {
      const dir = join(home, "cache", id);

      mkdirSync(join(dir, ".claude-plugin"), { recursive: true });

      if (mcp) {
        writeFileSync(join(dir, ".mcp.json"), "{}");
      }

      plugins[id] = [{ installPath: dir }];
    }

    writeFileSync(join(home, "plugins", "installed_plugins.json"), JSON.stringify({ plugins }));
  };

  const second = tempDir("omc-subagent-limits-second-");

  install(extra, { "acct-only@m": true, "both@m": false });
  install(second, { "both@m": true });

  const merged = subagentLimitsRoutes({
    ROUTE_PREFIX: "/dsh-oh-my-claude",
    json: (_res, status, value) => {
      answer = { status, value };
    },
    spawnMode: undefined,
    cwds: async () => [],
    extraHomes: () => [extra, second, extra],
  });

  const req = new IncomingMessage(new Socket());

  req.method = "GET";
  await merged(
    req,
    new ServerResponse(req),
    new URL("http://dsh/dsh-oh-my-claude/subagent-limits"),
  );

  const text = JSON.stringify(answer.value);

  assert.match(text, /\{"id":"acct-only@m","mcp":true\}/, "an account's own plugin is listed");
  assert.match(text, /\{"id":"both@m","mcp":true\}/, "MCP when either dir's install has it");
  assert.equal(text.split('"both@m"').length, 2, "an id in two dirs is listed once");
}

// Finished subagents: minutes from the box's hints, 1 when unset, and a stored 0 or `true` (which
// the store can hold) reads as unset rather than ending a child at once.
assert.equal(subagentIdleMs({}), 60_000, "unset is one minute");

assert.equal(subagentIdleMs({ [SUBAGENT_IDLE_KEY]: 15 }), 15 * 60_000);

assert.equal(subagentIdleMs({ [SUBAGENT_IDLE_KEY]: 0 }), 60_000, "0 is unset");

assert.equal(subagentIdleMs({ [SUBAGENT_IDLE_KEY]: true }), 60_000, "a flag is unset");

console.log("subagent-limits ok");
