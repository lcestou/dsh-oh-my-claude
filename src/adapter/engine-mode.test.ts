// Engine mode per agent preset: only a session under a preset ticked in Settings gets the engine
// config, every option applies until skipped, and every other session keeps the plugin's own
// config object, untouched.
import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Session, SessionStore } from "../dsh.js";
import { asSessionId } from "../dsh.js";
import { STATE_DIR } from "../state.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import {
  ENGINE_OPTIONS,
  engineOverlay,
  enginePresets,
  engineSendsDshPrompt,
  engineSkipKey,
  presetOfSession,
} from "./engine-mode.js";
import { engineDigest } from "./isolate.js";
import { denyCliFlag } from "./cli.js";
import { serverText } from "../locale.js";
import { fakePluginContext, fakeSession, notFaked } from "../test-context.js";

const base = new Config({});
const on = { engineOn: true, "enginePreset:engine": true } as const;

// The master switch off: nothing applies, whatever is ticked under it.
assert.equal(engineOverlay(base, { "enginePreset:engine": true }, "engine"), base, "master off");

// Off for the session's preset, no preset, or none ticked: the very same object comes back.
assert.equal(engineOverlay(base, {}, "engine"), base);

assert.equal(engineOverlay(base, on, "standard"), base, "another preset keeps the config");

assert.equal(engineOverlay(base, on, null), base, "no preset recorded");

assert.equal(engineOverlay(base, on, undefined), base);

// On: the whole bundle, and the defaults of every other key untouched.
const engine = engineOverlay(base, on, "engine");

assert.notEqual(engine, base);

assert.deepEqual(
  {
    systemPrompt: engine.systemPrompt,
    builtinTools: engine.builtinTools,
    toolLoading: engine.toolLoading,
    followToolSet: engine.followToolSet,
    verbatimPrompts: engine.verbatimPrompts,
    isolate: engine.isolate,
    thinkingDisplay: engine.thinkingDisplay,
  },
  {
    systemPrompt: "dsh",
    builtinTools: ["ToolSearch"],
    toolLoading: "dsh",
    followToolSet: true,
    verbatimPrompts: true,
    isolate: true,
    thinkingDisplay: "summarized",
  },
);

assert.equal(engine.command, base.command, "keys engine mode does not own stay as configured");

assert.equal(base.isolate, false, "the plugin's own config is not edited");

assert.notEqual(engineDigest(engine), undefined, "so the process spec keys a new process");

// A skipped option keeps the config's own value.
const noIsolate = engineOverlay(base, { ...on, "engineSkip:engine:isolate": true }, "engine");

assert.equal(noIsolate.isolate, false);

assert.equal(noIsolate.systemPrompt, "dsh");

const allSkipped = Object.fromEntries(
  ENGINE_OPTIONS.map((o) => [engineSkipKey(o, "engine"), true]),
);

assert.deepEqual(
  engineOverlay(base, { ...on, ...allSkipped }, "engine").builtinTools,
  base.builtinTools,
);

// Each ticked mode has its own set: one mode's skip never reaches another.
{
  const hints = {
    engineOn: true,
    "enginePreset:engine": true,
    "enginePreset:assistant": true,
    [engineSkipKey("isolate", "assistant")]: true,
    [engineSkipKey("thinkingDisplay", "engine")]: true,
  };

  const engineMode = engineOverlay(base, hints, "engine");
  assert.equal(engineMode.isolate, true, "engine keeps isolate");
  assert.equal(engineMode.thinkingDisplay, base.thinkingDisplay, "engine's own skip applies");
  const assistant = engineOverlay(base, hints, "assistant");
  assert.equal(assistant.isolate, false, "assistant's own skip applies");
  assert.equal(assistant.thinkingDisplay, "summarized", "engine's skip does not reach it");
  assert.equal(engineSkipKey("isolate", "assistant"), "engineSkip:assistant:isolate");
}

// The chat's row mask: dsh's prompt goes out only for a ticked mode, with the switch on and the
// mode's system-prompt box left in.
assert.equal(engineSendsDshPrompt(on, "engine"), true);

assert.equal(engineSendsDshPrompt({ "enginePreset:engine": true }, "engine"), false, "master off");

assert.equal(engineSendsDshPrompt(on, "standard"), false);

assert.equal(engineSendsDshPrompt(on, null), false);

assert.equal(
  engineSendsDshPrompt({ ...on, [engineSkipKey("systemPrompt", "engine")]: true }, "engine"),
  false,
  "the mode's own skip",
);

/** A context whose preset service answers `presetForSession`, and whose store answers `get`.
 *  presetOfSession reads sessions.get and the preset service only. */
const withPresets = (
  presetForSession: (session: Session) => string | null,
  get: SessionStore["get"] = () => fakeSession(),
) =>
  fakePluginContext({
    on() {},
    sessions: { get },
    services: {
      agentPresets: { presetForSession, list: notFaked("agentPresets.list") },
    },
  });

// A preset service that throws, or none, reads as no preset.
assert.equal(
  presetOfSession(
    withPresets(() => {
      throw new Error("gone");
    }),
    "s1",
  ),
  null,
);

assert.equal(presetOfSession(undefined, "s1"), null);

assert.equal(
  presetOfSession(
    withPresets(
      () => "engine",
      (id) => (id === "s1" ? fakeSession({ header: { id } }) : undefined),
    ),
    "s1",
  ),
  "engine",
  "a loaded session reads its preset",
);

assert.equal(
  presetOfSession(
    withPresets(
      () => "engine",
      () => undefined,
    ),
    "s1",
  ),
  null,
  "a session not loaded has none",
);

assert.deepEqual(enginePresets({ "enginePreset:a": true, "enginePreset:b": true, other: true }), [
  "a",
  "b",
]);

// Through the adapter: the session's preset comes from dsh's preset service and the ticks from the
// hints store; a session in another mode keeps the plugin's own config, and the bridge's per-session
// reads (`configFor`) follow what the last turn worked out.
{
  await writeFile(
    join(STATE_DIR, "hints.json"),
    JSON.stringify({ engineOn: true, "enginePreset:engine": true }),
  );
  const presets: Record<string, string> = { s1: "engine", s2: "standard" };

  // sessionConfigOf reads sessions.get and the preset service only.
  const ctx = withPresets(
    (s) => presets[s.id] ?? null,
    (id) => fakeSession({ header: { id } }),
  );

  const a = new ClaudeCodeAdapter(ctx, Config({}));
  const s1 = await a.sessionConfigOf("s1");
  assert.equal(s1.isolate, true, "the engine preset's session runs in engine mode");
  assert.deepEqual(a.configFor("s1").builtinTools, ["ToolSearch"]);
  const s2 = await a.sessionConfigOf("s2");
  assert.equal(s2, a.config, "a session in another mode keeps the plugin's own config");
  assert.equal(a.configFor("s2"), a.config);
  assert.equal(a.configFor("never-seen"), a.config, "before a first turn: the plugin's own");
  // Unticked again: the next turn drops the session back to the plugin's config.
  await writeFile(join(STATE_DIR, "hints.json"), "{}");
  assert.equal(await a.sessionConfigOf("s1"), a.config);
  assert.equal(a.configFor("s1"), a.config);

  // A dsh with no preset service is engine mode off.
  const bare = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, sessions: { get: () => fakeSession() } }),
    Config({}),
  );

  await writeFile(
    join(STATE_DIR, "hints.json"),
    JSON.stringify({ engineOn: true, "enginePreset:engine": true }),
  );
  assert.equal(await bare.sessionConfigOf("s1"), bare.config);
}

// The environment follows the process, not the plugin's config: isolate's env goes only to a
// process whose spec says isolate, so a normal session started beside an engine one gets none.
{
  const a = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
  assert.equal(a.localEnvOverride(false, undefined, false, true)?.MCP_TOOL_TIMEOUT, "2000000000");
  assert.equal(a.localEnvOverride(false, undefined, false, false)?.MCP_TOOL_TIMEOUT, undefined);
  assert.equal(a.localEnvOverride(false)?.MCP_TOOL_TIMEOUT, undefined, "default: the config's off");
}

// The trust check is skipped under a preset's isolate: that spawn loads no setting source, so an
// untrusted folder's card would offer a Trust that changes nothing. A session in another mode in
// the same folder is checked, runs untrusted and gets the card. The config dir is a temp one, so
// no transcript or `.claude.json` outside it is read or written.
{
  const tmp = await mkdtemp(join(tmpdir(), "omc-engine-trust-"));

  try {
    const folder = join(tmp, "repo");
    await mkdir(join(folder, ".git"), { recursive: true });
    await writeFile(join(folder, ".mcp.json"), "{}");

    await writeFile(
      join(STATE_DIR, "hints.json"),
      JSON.stringify({ engineOn: true, "enginePreset:engine": true, trustCheck: true }),
    );

    const presets: Record<string, string> = { e1: "engine", n1: "standard", n2: "standard" };

    const ctx = withPresets(
      (s) => presets[s.id] ?? null,
      (id) => fakeSession({ header: { id, cwd: folder } }),
    );

    const a = new ClaudeCodeAdapter(ctx, Config({ configDir: join(tmp, "claude"), resume: false }));

    /** One turn's prep for `sessionId`, with a one-line prompt. */
    const prep = (sessionId: string) =>
      a.prepare({
        provider: "claude-code",
        model: "",
        sessionId: asSessionId(sessionId),
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      });

    const engine = await prep("e1");
    assert.equal(engine.spec.isolate, true);
    assert.equal(engine.spec.untrusted, undefined, "isolate skips the trust check");
    assert.equal(a.untrustedFolders.has("e1"), false, "and raises no card");

    const normal = await prep("n1");
    assert.equal(normal.spec.untrusted, true, "another mode in the same folder runs untrusted");
    assert.deepEqual(a.untrustedFolders.get("n1")?.ships, [".mcp.json"]);

    // Asked when a session opens, before any turn: the card is up with no spawn.
    await a.checkTrust("n2");
    assert.deepEqual(a.untrustedFolders.get("n2")?.ships, [".mcp.json"]);

    // The switch off (no hint: the default) is the plugin as it was: no flag, no card, and the
    // card a session already had goes at its next turn or open.
    await writeFile(
      join(STATE_DIR, "hints.json"),
      JSON.stringify({ engineOn: true, "enginePreset:engine": true }),
    );

    const off = await prep("n1");
    assert.equal(off.spec.untrusted, undefined);
    assert.ok(!off.args.includes("--setting-sources"), "no flag with the switch off");
    assert.equal(a.untrustedFolders.has("n1"), false);
    await a.checkTrust("n2");
    assert.equal(a.untrustedFolders.has("n2"), false);
  } finally {
    await writeFile(join(STATE_DIR, "hints.json"), "{}");
    await rm(tmp, { recursive: true, force: true });
  }
}

// Fail closed: a CLI that cannot take `--setting-sources` (not in its help, or refused once) is
// never started untrusted without it. The turn is refused with a reason instead.
{
  const tmp = await mkdtemp(join(tmpdir(), "omc-trust-noflag-"));

  try {
    const folder = join(tmp, "repo");
    await mkdir(join(folder, ".git"), { recursive: true });
    await writeFile(join(folder, ".mcp.json"), "{}");
    await writeFile(join(STATE_DIR, "hints.json"), JSON.stringify({ trustCheck: true }));
    const command = join(tmp, "no-such-claude");
    denyCliFlag(command, undefined, "--setting-sources");

    const a = new ClaudeCodeAdapter(
      withPresets(
        () => null,
        (id) => fakeSession({ header: { id, cwd: folder } }),
      ),
      Config({ command, configDir: join(tmp, "claude"), resume: false }),
    );

    await assert.rejects(
      a.prepare({
        provider: "claude-code",
        model: "",
        sessionId: asSessionId("old-cli"),
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      }),
      (e: unknown) => String(e).includes(serverText("untrustedNoFlag", { folder: "repo" })),
    );

    // With the switch off the same CLI starts as it always did.
    await writeFile(join(STATE_DIR, "hints.json"), "{}");

    const prep = await a.prepare({
      provider: "claude-code",
      model: "",
      sessionId: asSessionId("old-cli"),
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });

    assert.equal(prep.spec.untrusted, undefined);
  } finally {
    await writeFile(join(STATE_DIR, "hints.json"), "{}");
    await rm(tmp, { recursive: true, force: true });
  }
}

console.log("engine-mode: ok");
