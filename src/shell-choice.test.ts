// Settings → Shell: the stored number, when the choice applies, and what each one puts on the
// command line of a session's Claude.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeCodeAdapter } from "./adapter/class.js";
import { buildArgs, dshToolsGuidance } from "./adapter/cli.js";
import { Config } from "./adapter/config.js";
import { SHELL_CHOICES, SHELL_KEY, shellChoiceFrom, shellFor, shellHint } from "./shell-choice.js";
import type { ShellChoice } from "./shell-choice.js";
import { isRec } from "./decode.js";
import { STATE_DIR } from "./state.js";
import { parseSettings } from "./switches.js";
import { fakePluginContext, fakeSession, userTurn } from "./test-context.js";
import { tempDir } from "./test-tmp.js";

/** The values after `flag`, up to the next flag. */
const valuesOf = (args: Array<string>, flag: string) => {
  const at = args.indexOf(flag);
  const rest = at === -1 ? [] : args.slice(at + 1);
  const end = rest.findIndex((arg) => arg.startsWith("--"));

  return end === -1 ? rest : rest.slice(0, end);
};

const argsFor = (shell: ShellChoice | undefined, config = {}, purpose?: "session-title") =>
  buildArgs({ model: "m", config: new Config(config), shell, purpose });

// The store.
for (const choice of SHELL_CHOICES) {
  assert.equal(shellChoiceFrom({ [SHELL_KEY]: shellHint(choice) ?? 0 }), choice);
}

assert.equal(shellHint("auto"), null, "Automatic clears the key");

for (const odd of [true, 0, 5, 1.5]) {
  assert.equal(shellChoiceFrom({ [SHELL_KEY]: odd }), undefined, `${odd} reads as Automatic`);
}

assert.equal(shellChoiceFrom({}), undefined);

// When it applies.
const plain = { builtinTools: ["default"], disallowedTools: [] };

assert.equal(shellFor("bash-only", plain), "bash-only");

assert.equal(shellFor("bash-only", { ...plain, builtinTools: ["Bash,PowerShell"] }), "bash-only");

assert.equal(shellFor("powershell-only", { ...plain, builtinTools: ["Bash"] }), undefined);

assert.equal(shellFor("bash-first", { ...plain, builtinTools: ["ToolSearch"] }), undefined);

for (const rule of [
  "Bash",
  "Bash(*)",
  "PowerShell(*)",
  "WebSearch Bash",
  "WebSearch,Bash",
  "B*",
  "*",
]) {
  for (const choice of SHELL_CHOICES) {
    const config = { ...plain, disallowedTools: [rule] };
    assert.equal(shellFor(choice, config), undefined, `${rule}: never without a shell`);
  }
}

for (const rule of ["Bash(rm *)", "PowerShell(git push -f*), WebSearch", "BashOutput", "Web*"]) {
  const config = { ...plain, disallowedTools: [rule] };
  assert.equal(shellFor("bash-only", config), "bash-only", `${rule}: both tools are still there`);
}

// The command line.
assert.deepEqual(argsFor(undefined), buildArgs({ model: "m", config: new Config({}) }));

assert.deepEqual(valuesOf(argsFor("bash-only"), "--disallowedTools"), ["PowerShell"]);

assert.deepEqual(
  valuesOf(argsFor("powershell-only", { disallowedTools: ["WebSearch"] }), "--disallowedTools"),
  ["WebSearch", "Bash"],
  "beside the config's own entries",
);

assert.equal(argsFor("bash-only").includes("--append-system-prompt"), false);

assert.deepEqual(valuesOf(argsFor("bash-only"), "--system-prompt-snapshot"), ["off"]);

// Refusing Bash alone makes the CLI drop PowerShell too: the variable always goes with it.
const envOf = (args: Array<string>) => {
  const env = parseSettings(valuesOf(args, "--settings")[0] ?? "{}").env;

  return isRec(env) ? env : undefined;
};

const POWERSHELL_ON = { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" };

assert.deepEqual(envOf(argsFor("powershell-only")), POWERSHELL_ON);

assert.deepEqual(envOf(argsFor("powershell-first")), POWERSHELL_ON);

assert.equal(envOf(argsFor("bash-only")), undefined);

const isolated = { isolate: true };

assert.deepEqual(
  envOf(argsFor("powershell-only", isolated)),
  { ...envOf(argsFor(undefined, isolated)), ...POWERSHELL_ON },
  "beside isolate's own",
);

const noSettings = buildArgs({
  model: "m",
  config: new Config({}),
  shell: "powershell-only",
  flags: new Set(["--append-system-prompt"]),
});

assert.equal(noSettings.includes("--disallowedTools"), false, "no --settings: Bash stays");

for (const [choice, start] of [
  ["bash-first", "Run commands with the Bash tool."],
  ["powershell-first", "Run commands with the PowerShell tool."],
] as const) {
  const args = argsFor(choice);
  assert.ok(valuesOf(args, "--append-system-prompt")[0]?.startsWith(start), choice);
  assert.equal(args.includes("--disallowedTools"), false, "both tools stay");
  assert.deepEqual(
    valuesOf(args, "--system-prompt-snapshot"),
    ["off"],
    "a conversation that was open before gets the line too",
  );
}

assert.deepEqual(
  argsFor("bash-first", {}, "session-title"),
  argsFor(undefined, {}, "session-title"),
  "a side call runs no command",
);

// The note on dsh's own shell tool names the shell Claude is meant to use for short commands.
const pwsh = [
  {
    name: "pwsh",
    description: "",
    parameters: { type: "object", properties: { run_in_background: {} } },
  },
];

const noted = (shell?: ShellChoice) => dshToolsGuidance(pwsh, ["default"], shell);

assert.ok(noted().includes("stay on the native shell tool;"));

assert.ok(noted("bash-only").includes("stay on native `Bash`;"));

assert.ok(noted("powershell-first").includes("stay on native `PowerShell`;"));

// A session's own turn: read from the box's hints each time, on Windows only.
const work = tempDir("omc-shell-choice-");

mkdirSync(STATE_DIR, { recursive: true });

writeFileSync(
  join(STATE_DIR, "hints.json"),
  JSON.stringify({ [SHELL_KEY]: shellHint("bash-only") }),
);

const prepared = async (platform: NodeJS.Platform, config = {}) => {
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      agents: { get: () => undefined },
      sessions: { get: () => fakeSession({ header: { cwd: work } }) },
    }),
    Config(config),
  );

  adapter.platform = platform;
  const turn = await adapter.prepare(userTurn("s1", "hi", { model: "sonnet" }));

  return { shell: turn.spec.shell, refused: valuesOf(turn.args, "--disallowedTools") };
};

assert.deepEqual(await prepared("win32"), { shell: "bash-only", refused: ["PowerShell"] });

assert.deepEqual(await prepared("linux"), { shell: undefined, refused: [] });

assert.deepEqual(
  await prepared("win32", { sshHost: "box" }),
  { shell: undefined, refused: [] },
  "an SSH box may have no PowerShell at all",
);
