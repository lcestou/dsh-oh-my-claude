// A system prompt too long for a Windows command line reaches Claude in a file: `promptArgsFor`
// swaps the flag for its `-file` form, and a local spawn hands the child the whole text.
import { strict as assert } from "node:assert";
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { denyCliFlag, unknownFlagIn } from "./cli.js";
import { Config } from "./config.js";
import { argsForLog, PROMPT_ARG_MAX, promptArgsFor } from "./prompt-file.js";

// 40,000 characters: over the 32,767 Windows takes for a whole command line.
const long = `You are "Sakina" — ação ✓\n${"x".repeat(40_000)}\nEND`;

const dir = join(tempDir("omc-prompt-file-"), "prompts");

for (const flag of ["--system-prompt", "--append-system-prompt"]) {
  const args = promptArgsFor(["-p", flag, long, "--verbose"], dir, false, "win32");
  const path = args[2] ?? "";

  assert.equal(args[1], `${flag}-file`);

  assert.deepEqual([args.length, args[0], args[3]], [4, "-p", "--verbose"]);

  assert.equal(readFileSync(path, "utf8"), long, "the file holds the exact text");
}

assert.equal(readdirSync(dir).length, 1, "the same text is one file, whichever flag carries it");

const short = ["-p", "--system-prompt", "x".repeat(PROMPT_ARG_MAX), "--verbose"];

assert.equal(
  promptArgsFor(short, dir, false, "win32")[1],
  "--system-prompt",
  "one that fits stays",
);

const onLinux = ["-p", "--system-prompt", long];

assert.equal(
  promptArgsFor(onLinux, dir, false, "linux")[1],
  "--system-prompt",
  "Linux takes far longer ones than Windows",
);

assert.equal(
  promptArgsFor(
    ["--append-system-prompt", "é".repeat(60 * 1024)],
    tempDir("omc-long-"),
    false,
    "linux",
  )[0],
  "--append-system-prompt-file",
  "but not one near its 128 KiB, counted in bytes",
);

assert.equal(
  promptArgsFor(["--append-system-prompt", "mine"], tempDir("omc-own-"), true, "linux")[0],
  "--append-system-prompt-file",
  "a personal one is never an argument, which other users of the computer can read",
);

// A file no spawn used for a week is dropped when a new one is written; one in use is kept.
const old = join(dir, "old.txt");
const week = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);

writeFileSync(old, "old");

utimesSync(old, week, week);

const [used = ""] = readdirSync(dir).filter((f) => f !== "old.txt");

utimesSync(join(dir, used), week, week);

promptArgsFor(["--system-prompt", long], dir, false, "win32");

promptArgsFor(["--system-prompt", `${long} changed`], dir, false, "win32");

assert.ok(!readdirSync(dir).includes("old.txt"));

assert.ok(readdirSync(dir).includes(used), "using a prompt again keeps its file");

assert.equal(readdirSync(dir).length, 2);

// An old entry that cannot be removed does not stop a start.
const stuck = tempDir("omc-prompt-stuck-");

mkdirSync(join(stuck, "old"));

utimesSync(join(stuck, "old"), week, week);

assert.equal(
  promptArgsFor(["--system-prompt", long], stuck, false, "win32")[0],
  "--system-prompt-file",
);

// The real spawn: a child started with that prompt gets all of it, on every platform.
const probe = join(tempDir("omc-prompt-probe-"), "probe.js");

writeFileSync(
  probe,
  `const a = process.argv, i = a.findIndex((x) => x.startsWith("--system-prompt"));
   const t = a[i].endsWith("-file") ? require("node:fs").readFileSync(a[i + 1], "utf8") : a[i + 1];
   process.stdout.write(t.length + " " + t.endsWith("END"));`,
);

const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
const child = adapter.spawner()(process.execPath, [probe, "--system-prompt", long], process.cwd());
let out = "";

child.stdout.on("data", (d: Buffer) => (out += d.toString()));

await child.done;

assert.equal(out, `${long.length} true`);

// A CLI that refused the `-file` form gets the plain flag back: the turn's retry reads the flag off
// its stderr.
assert.equal(unknownFlagIn("error: unknown option '--system-prompt-file'"), "--system-prompt-file");

denyCliFlag("claude", undefined, "--system-prompt-file");

assert.equal(promptArgsFor(["--system-prompt", long], dir, false, "win32")[0], "--system-prompt");

// The debug log names the arguments without the text of either prompt flag.
assert.equal(
  argsForLog(["-p", "--system-prompt", "my rule", "--append-system-prompt", "a note", "--verbose"]),
  "-p --system-prompt <7 characters> --append-system-prompt <6 characters> --verbose",
);

console.log("prompt-file ok");
