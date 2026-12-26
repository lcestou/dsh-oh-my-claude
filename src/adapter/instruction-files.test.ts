// "Use dsh's instruction files": Claude Code loads none of its own, dsh's go into its system prompt
// whole with the memory index, and every session the switch does not cover runs as before.
import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Message } from "@deepseek-ai/dsh-llm";
import { contextDrops, DSH_FILES_KEY } from "../context-sources.js";
import { join } from "../host-path.js";
import { autoMemoryDirAt } from "../sessions.js";
import { STATE_DIR } from "../state.js";
import { asSessionId } from "../dsh.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { registryKey } from "./types.js";
import { steerKey } from "./prompt.js";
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
import { claudeSessionId, projectDirName } from "./transcript-watch.js";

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

// Every instruction message of the conversation counts, CLAUDE.md sections included.
const said = (kind: string, text: string): LooseMessage => ({
  role: "user",
  source: { kind },
  content: [{ type: "text", text }],
});

const first = said("agent-instructions", "Instructions from: CLAUDE.md\nuse tabs");
const later = said("agent-instructions", "Updated instructions from: AGENTS.md\nuse spaces");

assert.match(dshRules([first, said("user", "hi"), later]) ?? "", /use tabs[^]*use spaces/);

assert.equal(dshRules([said("user", "hi")]), undefined);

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

// A turn as the CLI gets it: each instruction message reaches Claude once when its conversation
// starts, and one that comes later is never lost.
{
  const claude = join(tmp, "turns");
  mkdirSync(claude);
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, "hints.json"), JSON.stringify(on));

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined },
      workspaceRegistry: { list: () => [] },
    }),
    Config({ configDir: claude, command: join(tmp, "no-claude") }),
  );

  const answer: LooseMessage = {
    role: "assistant",
    source: { kind: "model", provider: "claude-code", model: "m" },
    content: [{ type: "text", text: "done" }],
  };

  const rule = said("agent-instructions", "use tabs");

  const transcript = (id: string) =>
    join(adapter.claudeHome, "projects", projectDirName(cwd), `${claudeSessionId(id)}.jsonl`);

  let cwd = "";

  /** dsh's message type lists only its own sources; the instruction plugin's is not among them. */
  const wire = (messages: Array<LooseMessage>) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the shape dsh sends, see above
    messages as unknown as Array<Message>;

  const turn = async (sessionId: string, messages: Array<LooseMessage>) => {
    const prep = await adapter.prepare({
      provider: "claude-code",
      model: "m",
      sessionId: asSessionId(sessionId),
      messages: wire(messages),
    });

    cwd = prep.cwd;

    return {
      spec: prep.spec,
      system: prep.args[prep.args.indexOf("--append-system-prompt") + 1] ?? "",
      input: prep.input ?? "",
    };
  };

  const start = await turn("start", [rule, said("user", "hi")]);
  assert.match(start.system, /use tabs/);
  assert.doesNotMatch(start.input, /use tabs/, "the first turn does not repeat it");
  assert.equal(start.spec.instructionEnv, CLAUDE_MDS_OFF);

  const talk = [said("user", "hi"), answer, said("user", "next")];
  const seeded = await turn("seeded", [rule, ...talk]);
  assert.match(seeded.system, /use tabs/);
  assert.doesNotMatch(readFileSync(transcript("seeded"), "utf8"), /use tabs/, "nor a rebuilt log");

  writeFileSync(transcript("late"), "{}\n");
  const late = await turn("late", [...talk, rule]);
  assert.match(late.input, /use tabs/, "a file made since reaches the Claude already running");

  // The keeper, which starts Claude on most computers, gets the variable and hides the prompt.
  const keeper = adapter.keeperStart(
    "k",
    start.spec,
    "claude",
    ["--append-system-prompt", "x"],
    cwd,
  );

  assert.equal(keeper.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
  assert.equal(keeper.args[0], "--append-system-prompt-file");

  // A Claude picked up after a dsh restart marks the turn's messages as received. One that replaces
  // it was told none of them.
  const marked = { ...rule, id: "r1" };
  const sessionId = asSessionId("replaced");
  adapter.processes.set(
    registryKey("claude-code", "replaced"),
    fakeClaudeProcess({ alive: true, sent: new Set([steerKey(marked) ?? ""]) }),
  );

  const next = adapter.continuationFor({
    provider: "claude-code",
    model: "m",
    sessionId,
    messages: wire([marked, ...talk]),
  });

  assert.equal(next.options.messages.length, talk.length, "the marked message leaves the turn");
  adapter.processes.clear();
  const replaced = await adapter.prepare(next.options);
  assert.match(
    replaced.args[replaced.args.indexOf("--append-system-prompt") + 1] ?? "",
    /use tabs/,
  );

  // A request with no session runs on a Claude of its own, which must not load its files either.
  let handed: Readonly<Record<string, string>> | undefined;

  adapter.spawner = (...spawn) => {
    handed = spawn[5];
    throw new Error("no spawn in a test");
  };

  await assert.rejects(async () => {
    for await (const chunk of adapter.oneShot({
      provider: "claude-code",
      model: "m",
      messages: wire([rule, said("user", "hi")]),
    })) {
      assert.fail(`no spawn, no ${chunk.type}`);
    }
  }, /no spawn in a test/);

  assert.equal(handed, CLAUDE_MDS_OFF);
}

console.log("instruction-files ok");
