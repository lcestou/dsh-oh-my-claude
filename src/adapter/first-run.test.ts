// A box where `claude` is missing, installed late, or installed by a node manager: the command is
// looked up again until found, the manager folders are searched, a spawn failure names its cause,
// and the CLI's accept-program refusal is explained.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { ClaudeProcess, claudeDirs, shqCommand } from "../process.js";
import type { ClaudeProcessSpec, SubprocessHandle } from "../process.js";
import { cliProblem } from "../cli-problem.js";
import { claudeFound, statusProblem } from "../routes/status.js";
import type { RuntimeStatus } from "../sessions.js";
import { fakePluginContext } from "../test-context.js";
import { withAcceptProgram } from "./accept-program.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config, localConfig } from "./config.js";

const spec: ClaudeProcessSpec = {
  cwd: "",
  model: undefined,
  effort: null,
  mode: "",
  sessionId: null,
  temporary: false,
};

// Not installed at load: the name is looked up again on each read until it is found, then kept
// while the file is there, and looked up again once it is gone.
{
  let installed: string | undefined;
  let lookups = 0;
  const files = new Set<string>();

  const resolve = (name: string) => {
    lookups++;

    return installed ?? name;
  };

  const config = localConfig(
    { command: "claude", sshHost: "", spawn: "keeper" },
    "linux",
    resolve,
    (p) => files.has(p),
  );

  assert.equal(config.command, "claude", "nothing found yet: the bare name");
  const before = lookups;
  assert.equal(config.command, "claude");
  assert.ok(lookups > before, "a miss is looked up again on the next read");

  installed = "/home/u/.local/bin/claude";
  files.add(installed);
  assert.equal(config.command, installed, "installed after load: found without a restart");
  const found = lookups;
  assert.equal(config.command, installed);
  assert.equal(lookups, found, "a hit whose file is there is not looked up again");

  files.delete(installed);
  installed = "/opt/homebrew/bin/claude";
  files.add(installed);
  assert.equal(config.command, installed, "moved: the next read finds the new copy");
  assert.equal({ ...config }.command, installed, "a copy of the config carries the value");

  config.command = "/gone/claude";
  assert.equal(config.command, "/gone/claude", "a value set by hand stays, file or not");

  const remote = localConfig(
    { command: "claude", sshHost: "u@box", spawn: "keeper" },
    "linux",
    () => "/abs/claude",
  );

  assert.equal(remote.command, "claude", "a remote box's command is left as configured");
}

// The node managers' folders are searched, per platform; nvm's versions newest first.
{
  const versions = (dir: string) =>
    dir.endsWith("/.nvm/versions/node") ? ["v9.0.0", "v22.1.0"] : [];

  const linux = claudeDirs("/h", "linux", versions);

  for (const dir of [
    "/h/.local/share/pnpm",
    "/h/.local/share/mise/shims",
    "/h/.asdf/shims",
    "/h/.local/share/fnm/aliases/default/bin",
    "/h/.fnm/aliases/default/bin",
  ]) {
    assert.ok(linux.includes(dir), `linux searches ${dir}`);
  }

  assert.deepEqual(
    linux.filter((d) => d.includes(".nvm")),
    ["/h/.nvm/versions/node/v22.1.0/bin", "/h/.nvm/versions/node/v9.0.0/bin"],
  );

  const mac = claudeDirs("/h", "darwin", () => []);
  assert.ok(mac.includes("/h/Library/pnpm"));
  assert.ok(mac.includes("/h/Library/Application Support/fnm/aliases/default/bin"));
  assert.ok(!linux.some((d) => d.includes("Library")), "no macOS folders on Linux");
}

// A child that never started: the spawn error is the turn's account of why.
{
  const handle: SubprocessHandle = {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    done: Promise.resolve({ exitCode: -1, signal: null, error: "spawn /x/claude ENOENT" }),
    terminate: () => {},
  };

  const proc = new ClaudeProcess({ args: [], cwd: "/", spec, spawner: () => handle });
  await sleep(10);
  assert.equal(proc.exitCode, -1);
  assert.match(proc.stderr, /spawn \/x\/claude ENOENT/);
}

// The CLI's refusal is explained, with its own words kept; anything else passes unchanged.
{
  const refusal =
    "git: not installed, or the copy Claude Code saved has moved or cannot run (install it, or run claude accept-program with the full path of a copy you installed, then restart)";

  const shown = withAcceptProgram(refusal, "box1");
  assert.notEqual(shown, refusal);
  assert.ok(shown.includes("box1"), "names the machine");
  assert.ok(shown.includes(refusal), "keeps the CLI's text");
  assert.equal(withAcceptProgram("claude exited 1: boom", "box1"), "claude exited 1: boom");
}

// A status probe: an SSH box that answered with no CLI (`no-cli`) has none; one that could not be
// reached is not known to lack it.
{
  const base: RuntimeStatus = {
    host: "box",
    plugin: "x",
    binary: null,
    version: null,
    configDir: "",
    loggedIn: false,
    authMethod: null,
  };

  assert.equal(claudeFound(base), false);
  assert.equal(claudeFound({ ...base, reach: { stage: "no-cli", hint: "", detail: "" } }), false);
  assert.equal(claudeFound({ ...base, reach: { stage: "route", hint: "", detail: "" } }), true);
  assert.equal(claudeFound({ ...base, version: "2.1.339" }), true);
  assert.deepEqual(statusProblem(base), { kind: "missing" });
  assert.deepEqual(
    statusProblem({ ...base, binary: "/b/claude", problem: { kind: "broken", detail: "x" } }),
    {
      kind: "broken",
      detail: "x",
    },
  );
  assert.equal(statusProblem({ ...base, binary: "/b/claude" }), undefined);
}

// Exit 127 names what was not found: `claude` itself is missing, anything else it needs is broken.
{
  assert.deepEqual(cliProblem({ missing: true }, "/x/claude"), { kind: "missing" });
  assert.equal(cliProblem({ exit: 1, error: "not logged in" }, "claude"), undefined);

  for (const line of [
    "sh: 1: claude: not found",
    "bash: line 1: claude: command not found",
    "zsh:1: command not found: claude",
    "bash: line 1: /home/u/.local/bin/claude: No such file or directory",
    "",
  ]) {
    assert.deepEqual(cliProblem({ exit: 127, error: line }, "claude"), { kind: "missing" }, line);
  }

  assert.deepEqual(
    cliProblem(
      { exit: 127, error: "/usr/bin/env: 'node': No such file or directory" },
      "/u/claude",
    ),
    {
      kind: "broken",
      detail: "/usr/bin/env: 'node': No such file or directory",
    },
  );
  assert.deepEqual(cliProblem({ exit: 127, error: "env: node: not found" }, "claude"), {
    kind: "broken",
    detail: "env: node: not found",
  });
}

// The picker names the problem while logged out, and a login clears it.
{
  const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
  adapter.setLoggedIn(false, { kind: "missing" });
  assert.match(adapter.providerInfo("claude-code").name, /\(Claude Code not found\)$/);
  adapter.setLoggedIn(false, { kind: "broken", detail: "env: node: not found" });
  assert.match(adapter.providerInfo("claude-code").name, /\(Claude Code cannot start\)$/);
  adapter.setLoggedIn(false);
  assert.match(adapter.providerInfo("claude-code").name, /\(not logged in\)$/);
  adapter.setLoggedIn(true, { kind: "missing" });
  assert.doesNotMatch(adapter.providerInfo("claude-code").name, /\(/, "logged in: no tag");

  // A turn ended on the accept-program refusal: the card's need names the program; other errors
  // leave it alone, and nothing is recorded for a text that is not the refusal.
  adapter.noteAcceptProgram("s-acc", "claude exited 1: boom");
  assert.equal(adapter.asidesReply("s-acc").acceptNeeded, null);
  adapter.noteAcceptProgram(
    "s-acc",
    "If you installed it, run claude accept-program /opt/new/git and restart.",
  );
  assert.equal(adapter.asidesReply("s-acc").acceptNeeded?.path, "/opt/new/git");
}

// A box's `~/` path keeps its home expansion; the rest is quoted.
{
  assert.equal(shqCommand("~/.local/bin/claude"), "~/'.local/bin/claude'");
  assert.equal(shqCommand("/a b/claude"), "'/a b/claude'");
  assert.equal(shqCommand("claude"), "'claude'");
}

console.log("ok first-run");
