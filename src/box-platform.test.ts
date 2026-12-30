// Which SSH boxes count as Windows: the answers of a real Windows 11, of Linux and of macOS, then the
// Boxes row's probe through a stand-in ssh.
import { strict as assert } from "node:assert";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliPath, isNativeWindowsShell, unameIsWindows } from "./box-platform.js";
import { probeRuntime } from "./sessions.js";
import { tempDir } from "./test-tmp.js";

for (const out of ["MINGW64_NT-10.0-26100\n", "MSYS_NT-10.0-26100\n", "Hello!\nCYGWIN_NT-10.0\n"]) {
  assert.equal(unameIsWindows(out), true, out);
}

for (const out of ["Linux\n", "Darwin\n", "", "Not a MINGW\n"]) {
  assert.equal(unameIsWindows(out), false, out);
}

assert.equal(isNativeWindowsShell("Windows_NT $env:OS\r\n"), true, "cmd");

assert.equal(isNativeWindowsShell("%OS%\r\nWindows_NT\r\n"), true, "PowerShell");

assert.equal(isNativeWindowsShell("%OS% :OS\n"), false, "a POSIX shell, Git Bash included");

assert.equal(cliPath("/c/Users/me/.claude", "/d/work/app"), "D:/work/app");

assert.equal(cliPath("/c/Users/me/.claude", "/srv/app"), "/srv/app", "no drive letter");

assert.equal(cliPath("/home/me/.claude", "/c/Users/app"), "/c/Users/app", "a Linux box");

if (process.platform === "win32") {
  console.log("box probe skipped: the stand-in ssh needs a POSIX shell");
} else {
  const dir = tempDir("omc-box-platform-");
  const bin = tempDir("omc-box-platform-bin-");
  const path = process.env.PATH ?? "";

  /** Puts a stand-in `ssh` first on PATH: `body` gets the script it was sent as `$script`. */
  const standIn = (body: string) => {
    writeFileSync(join(bin, "ssh"), `#!/bin/sh\nfor script; do :; done\n${body}\n`);
    chmodSync(join(bin, "ssh"), 0o755);
  };

  // A box: runs what it is sent, with its own `uname` and `claude`.
  const box = (system: string) => {
    writeFileSync(join(dir, "uname"), `#!/bin/sh\necho ${system}\n`);
    writeFileSync(
      join(dir, "claude"),
      `#!/bin/sh\ncase "$1" in --version) echo "9.9.9 (Claude Code)";; auth) echo '{"loggedIn": true}';; esac\n`,
    );
    chmodSync(join(dir, "uname"), 0o755);
    chmodSync(join(dir, "claude"), 0o755);
    standIn(`PATH="${dir}:$PATH" exec sh -c "$script"`);
  };

  process.env.PATH = `${bin}:${path}`;

  try {
    box("MINGW64_NT-10.0-26100");
    const windows = await probeRuntime("", "claude", "winbox");
    assert.equal(windows.platform, "win32");
    assert.equal(windows.version, "9.9.9 (Claude Code)");
    assert.equal(windows.loggedIn, true);
    assert.equal(windows.binary, join(dir, "claude"));

    box("Linux");
    assert.equal((await probeRuntime("", "claude", "linbox")).platform, undefined);

    // cmd or PowerShell: every POSIX line fails, and only the question they understand is answered.
    standIn(
      `echo "$1 $2" >> "${dir}/calls"; case "$script" in "echo %OS%"*) echo Windows_NT;; *) echo "not recognized" >&2; exit 1;; esac`,
    );
    const native = await probeRuntime("", "claude", "cmdbox");
    assert.equal(native.platform, "win32");
    assert.equal(native.reach?.stage, "git-bash");
    assert.ok(
      readFileSync(join(dir, "calls"), "utf8").includes("-O exit"),
      "the connection holding the old shell is closed",
    );
  } finally {
    process.env.PATH = path;
  }
}

console.log("box platform ok");
