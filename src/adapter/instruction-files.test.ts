// "Use dsh's instruction files": Claude Code loads none of its own, dsh's go into its system prompt
// whole with the memory index, and every session the switch does not cover runs as before.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { contextDrops, DSH_FILES_KEY } from "../context-sources.js";
import { join } from "../host-path.js";
import { autoMemoryDirAt } from "../sessions.js";
import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { buildArgs } from "./cli.js";
import { Config } from "./config.js";
import {
  CLAUDE_MDS_OFF,
  dshRules,
  hasPersonalFile,
  usesDshInstructions,
} from "./instruction-files.js";
import type { LooseMessage } from "./prompt.js";

const on = { [DSH_FILES_KEY]: true };

// Which turns the switch covers.
assert.equal(usesDshInstructions({}, { isolate: false }), false, "off by default");

assert.equal(usesDshInstructions(on, { isolate: false }), true);

assert.equal(usesDshInstructions(on, { isolate: true }), false, "isolate has its own arrangement");

assert.equal(usesDshInstructions(on, { isolate: false, targetHost: "u@box" }), false, "a box");

assert.equal(
  usesDshInstructions(on, { isolate: false, purpose: "session-title" }),
  false,
  "a side call",
);

// No context switch withholds the instructions of a session that has no others; skills still follow.
const switches: Array<Record<string, boolean>> = [
  {},
  { dshContextOn: true, dshContextInstructionsOff: true },
];

for (const hints of switches) {
  assert.ok(contextDrops(hints).has("instructions"));
  assert.ok(!contextDrops(hints, true).has("instructions"));
  assert.equal(contextDrops(hints, true).has("skills"), contextDrops(hints).has("skills"));
}

// Every instruction message of the conversation counts, CLAUDE.md sections included, and only the
// first is taken out of its turn.
const said = (kind: string, text: string): LooseMessage => ({
  role: "user",
  source: { kind },
  content: [{ type: "text", text }],
});

const first = said("agent-instructions", "Instructions from: CLAUDE.md\nuse tabs");
const later = said("agent-instructions", "Updated instructions from: AGENTS.md\nuse spaces");
const rules = dshRules([first, said("user", "hi"), later]);

assert.equal(rules.first, first);

assert.match(rules.text ?? "", /use tabs[^]*use spaces/);

assert.deepEqual(dshRules([said("user", "hi")]), { text: undefined, first: undefined });

// Both prompt modes carry the files, and a resumed conversation does not replay the prompt it had.
{
  const args = buildArgs({ model: "m", config: Config({}), files: "FILES", system: "sys" });
  assert.equal(args[args.indexOf("--append-system-prompt") + 1], "sys\n\nFILES");
  assert.equal(args[args.indexOf("--system-prompt-snapshot") + 1], "off");

  const dsh = buildArgs({ model: "m", config: Config({}), files: "FILES", dshSystem: "dsh" });
  assert.equal(dsh[dsh.indexOf("--system-prompt") + 1], "dsh\n\nFILES");

  const plain = buildArgs({ model: "m", config: Config({}), system: "sys" });
  assert.ok(!plain.includes("--system-prompt-snapshot"), "off: the prompt is kept as before");
}

// The variable reaches the child alone, without the rest of isolate's.
{
  const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));

  const env = (files?: typeof CLAUDE_MDS_OFF) =>
    adapter.localEnvOverride(false, undefined, false, false, files);

  assert.equal(env()?.CLAUDE_CODE_DISABLE_CLAUDE_MDS, undefined);
  assert.equal(env(CLAUDE_MDS_OFF)?.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
  assert.equal(env(CLAUDE_MDS_OFF)?.CLAUDE_CODE_DISABLE_AUTO_MEMORY, undefined);
}

const tmp = tempDir("omc-dsh-files-");

// A personal file with nothing in it is none.
{
  const home = join(tmp, "home");
  mkdirSync(join(home, ".dsh"), { recursive: true });
  assert.equal(await hasPersonalFile({}, home), false);
  writeFileSync(join(home, ".dsh", "AGENTS.md"), "\n");
  assert.equal(await hasPersonalFile({}, home), false, "an empty file");
  writeFileSync(join(home, ".dsh", "AGENTS.md"), "be brief\n");
  assert.equal(await hasPersonalFile({}, home), true);
  assert.equal(await hasPersonalFile({ DSH_HOME: tmp }, home), false, "dsh's home moved");
}

// Where the memory index is, and that a person who turned memory off gets none.
{
  const claude = join(tmp, "claude");
  const repo = join(tmp, "repo");
  mkdirSync(claude);
  mkdirSync(join(repo, ".claude"), { recursive: true });

  const at = (user: object, env = {}, settingsCwd: string | null = repo) => {
    writeFileSync(join(claude, "settings.json"), JSON.stringify(user));

    return autoMemoryDirAt(claude, repo, settingsCwd, env);
  };

  const usual = await at({});
  assert.ok(usual?.startsWith(join(claude, "projects")) && usual.endsWith("memory"));
  assert.equal(await at({ autoMemoryDirectory: join(tmp, "moved") }), join(tmp, "moved"));
  assert.equal(await at({ autoMemoryEnabled: false }), undefined, "off in the settings");
  assert.equal(await at({}, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }), undefined, "off by env");

  writeFileSync(
    join(repo, ".claude", "settings.json"),
    JSON.stringify({ autoMemoryEnabled: false, autoMemoryDirectory: "/elsewhere" }),
  );
  assert.equal(await at({}), undefined, "off for this workspace");
  assert.equal(await at({}, {}, null), usual, "an untrusted workspace's files do not count");
}

console.log("instruction-files ok");
