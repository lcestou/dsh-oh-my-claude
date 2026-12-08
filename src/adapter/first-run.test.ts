// A box where `claude` is missing, installed late, or installed by a node manager: the command is
// looked up again until found, the manager folders are searched, a spawn failure names its cause,
// and the CLI's accept-program refusal is explained.
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { ClaudeProcess, claudeDirs, nodeSpawner } from "../process.js";
import type { ClaudeProcessSpec, SubprocessHandle } from "../process.js";
import { withAcceptProgram } from "./accept-program.js";
import { localConfig } from "./config.js";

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

  const failed = nodeSpawner("/nonexistent/omc-claude", [], "/");
  const outcome = await failed.done;
  assert.equal(outcome.exitCode, -1);
  assert.match(outcome.error ?? "", /ENOENT/, "node's spawner reports why");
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

console.log("ok first-run");
