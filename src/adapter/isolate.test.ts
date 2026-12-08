// `isolate`: no user settings, hooks or MCP servers reach Claude Code, the plugin passes its own
// settings and privacy environment, two inherited names are removed, and the engine digest keys a
// process only when the config leaves its defaults.
import { strict as assert } from "node:assert";
import { childEnv } from "../process.js";
import { buildArgs } from "./cli.js";
import { Config } from "./config.js";
import { ISOLATED_ENV, engineDigest, engineConfigFor } from "./isolate.js";

/** The value after `flag`, or undefined when the flag is absent. */
const valueOf = (args: Array<string>, flag: string) => {
  const i = args.indexOf(flag);

  return i === -1 ? undefined : args[i + 1];
};

const plain = buildArgs({ model: "m", config: new Config({}) });

assert.ok(!plain.includes("--setting-sources") && !plain.includes("--strict-mcp-config"));

assert.equal(valueOf(plain, "--settings"), undefined, "the default passes no settings");

const isolated = buildArgs({ model: "m", config: new Config({ isolate: true, fastMode: true }) });

assert.equal(valueOf(isolated, "--setting-sources"), "", "no settings source at all");

assert.ok(isolated.includes("--strict-mcp-config"));

const settings = JSON.parse(valueOf(isolated, "--settings") ?? "{}");

// A side call under isolate keeps isolate's settings and adds the title switch to their env.
const sideIsolated = JSON.parse(
  valueOf(
    buildArgs({ model: "m", config: new Config({ isolate: true }), purpose: "compaction" }),
    "--settings",
  ) ?? "{}",
);

assert.equal(sideIsolated.autoMemoryEnabled, false, "isolate's settings stay on a side call");

assert.deepEqual(sideIsolated.env, { CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1" });

assert.equal(settings.autoMemoryEnabled, false);

assert.equal(settings.awaySummaryEnabled, false);

assert.deepEqual(settings.attribution, { commit: "", pr: "" });

assert.equal(settings.fastMode, true, "fast mode rides in the same settings");

const aux = buildArgs({
  model: "m",
  config: new Config({ isolate: true }),
  purpose: "session-title",
});

assert.ok(aux.includes("--strict-mcp-config"), "a side call reads no user settings either");

const env = childEnv(
  {
    CLAUDE_CODE_SIMPLE: "1",
    CLAUDE_CODE_EFFORT_LEVEL: "low",
    MCP_TOOL_TIMEOUT: "60000",
    HOME: "/h",
  },
  ISOLATED_ENV,
);

assert.equal(env.CLAUDE_CODE_SIMPLE, undefined, "removed, not emptied");

assert.equal(env.CLAUDE_CODE_EFFORT_LEVEL, undefined);

assert.equal(env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING, undefined);

assert.equal(env.MCP_TOOL_TIMEOUT, "2000000000");

assert.equal(env.DISABLE_TELEMETRY, "1");

assert.equal(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1");

assert.equal(env.HOME, "/h");

assert.ok(Number(ISOLATED_ENV.MCP_TOOL_TIMEOUT) < 2 ** 31, "under setTimeout's ceiling");

assert.equal(engineDigest(new Config({})), undefined, "defaults key as before");

const a = engineDigest(new Config({ isolate: true }));

assert.ok(a);

assert.notEqual(engineDigest(new Config({ isolate: true, builtinTools: ["ToolSearch"] })), a);

assert.notEqual(engineDigest(new Config({ toolLoading: "dsh" })), undefined);

// Local spawns only: a turn on a box builds its command line with isolate off, since the box CLI
// keeps its own settings and CLAUDE.md; a local turn keeps it, and a config without it is untouched.
{
  const on = new Config({ isolate: true });
  assert.equal(engineConfigFor(on, "u@box").isolate, false, "a box: off");
  assert.equal(engineConfigFor(on, undefined), on, "local: the same config");
  const off = new Config({});
  assert.equal(engineConfigFor(off, "u@box"), off, "nothing to switch off");
}

console.log("isolate: ok");
