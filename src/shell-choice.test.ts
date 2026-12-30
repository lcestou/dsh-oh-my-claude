// The Shell choice of a computer: the stored number, when the choice applies, and what each one puts
// on the command line of a session's Claude, here and on an SSH box.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeCodeAdapter } from "./adapter/class.js";
import { boxRouteOf } from "./adapter/box-route.js";
import { buildArgs, dshToolsGuidance, probeCli } from "./adapter/cli.js";
import { Config, setRemoteWorkspaces } from "./adapter/config.js";
import { SHELL_CHOICES, shellChoiceOf, shellFor, shellHint, shellKey } from "./shell-choice.js";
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
  assert.equal(shellChoiceOf(shellHint(choice) ?? 0), choice);
}

assert.equal(shellHint("auto"), null, "Automatic clears the key");

for (const odd of [undefined, true, 0, 3, 1.5]) {
  assert.equal(shellChoiceOf(odd), undefined, `${odd} reads as Automatic`);
}

assert.equal(shellKey(), "claudeShell");

assert.equal(shellKey("me@pc"), "claudeShell:me@pc", "each box has its own");

// When it applies.
const plain = { builtinTools: ["default"], disallowedTools: [] };

assert.equal(shellFor("bash-only", plain), "bash-only");

assert.equal(shellFor("bash-only", { ...plain, builtinTools: ["Bash,PowerShell"] }), "bash-only");

assert.equal(shellFor("powershell-only", { ...plain, builtinTools: ["Bash"] }), undefined);

assert.equal(shellFor("bash-only", { ...plain, builtinTools: ["ToolSearch"] }), undefined);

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

assert.deepEqual(
  argsFor("bash-only", {}, "session-title"),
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

assert.ok(noted("powershell-only").includes("stay on native `PowerShell`;"));

// A session's own turn: the choice of the computer it runs on, read each time, on Windows only.
const work = tempDir("omc-shell-choice-");

mkdirSync(STATE_DIR, { recursive: true });

writeFileSync(
  join(STATE_DIR, "hints.json"),
  JSON.stringify({
    [shellKey()]: shellHint("bash-only"),
    [shellKey("winbox")]: shellHint("powershell-only"),
    [shellKey("linbox")]: shellHint("powershell-only"),
  }),
);

/** Answers the two questions a turn asks a box, as that box would, so no ssh runs: both answers are
 *  kept by host. */
const answerFor = async (host: string, system: string) => {
  await probeCli(
    (_cmd, args, _opts, cb) => {
      const script = args.at(-1) ?? "";
      cb(
        null,
        script.includes("--help")
          ? `Welcome\n${script.startsWith("uname -s; ") ? system : ""}\n--input-format --settings --append-system-prompt --disallowedTools`
          : "2.1.358 (Claude Code)",
      );
    },
    "claude",
    host,
  );
  await boxRouteOf(host, () => Promise.resolve(undefined));
};

await answerFor("winbox", "MINGW64_NT-10.0-26100");

await answerFor("newbox", "MINGW64_NT-10.0-26100");

await answerFor("linbox", "Linux");

// The system is printed first, so a box whose `--help` then failed or timed out still counts.
{
  const cut = await probeCli(
    (_cmd, _args, _opts, cb) => cb(new Error("timed out"), "MINGW64_NT-10.0-26100\n--partial"),
    "claude",
    "slowbox",
  );

  assert.equal(cut.windows, true);
  assert.equal(cut.flags, null, "what a failed --help printed is no flag list");
  assert.equal(cut.version, "unknown");
}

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

  return {
    shell: turn.spec.shell,
    refused: valuesOf(turn.args, "--disallowedTools"),
    child: turn.spec.child,
  };
};

assert.deepEqual(await prepared("win32"), {
  shell: "bash-only",
  refused: ["PowerShell"],
  child: "node",
});

assert.deepEqual(await prepared("linux"), { shell: undefined, refused: [], child: undefined });

assert.deepEqual(
  await prepared("linux", { sshHost: "winbox" }),
  { shell: "powershell-only", refused: ["Bash"], child: "node" },
  "a Windows box: its own choice, and a plain child, since Git Bash cannot run a hold",
);

assert.deepEqual(
  await prepared("linux", { sshHost: "newbox" }),
  { shell: undefined, refused: [], child: "node" },
  "this computer's choice is not the box's",
);

assert.deepEqual(
  await prepared("linux", { sshHost: "linbox" }),
  { shell: undefined, refused: [], child: undefined },
  "PowerShell only would leave a Linux box with no shell",
);

// The keep-running switch off: dsh's own way of starting a process works on a Windows box as it is.
assert.equal((await prepared("linux", { sshHost: "winbox", spawn: "dsh" })).child, "dsh");

// A workspace on the box, in a session of This box's own Claude.
setRemoteWorkspaces([
  { name: "app", host: "winbox", remoteCwd: "/c/Users/me/app", path: work, workspaceId: "w1" },
]);

assert.deepEqual(await prepared("linux"), {
  shell: "powershell-only",
  refused: ["Bash"],
  child: "node",
});

setRemoteWorkspaces([]);
