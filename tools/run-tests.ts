#!/usr/bin/env bun
/**
 * THE TEST RUNNER — `bun run test`, or `bun tools/run-tests.ts <file>...` for a few files.
 *
 * One `bun <file>` process per test file, eight at a time, so module state is shared only inside a
 * file. Each file gets a box of its own that it cannot see past:
 *
 *   - a throwaway `HOME`, so `~/.claude` (the login, settings, transcripts) is an empty directory
 *     and the catalog finds no credentials to send to Anthropic's Models API;
 *   - a `claude` stub first on `PATH` that exits 1, so code that resolves the default `command`
 *     never starts the installed CLI (it used to spawn `--help`, `--version` and lineup sessions);
 *   - no `ANTHROPIC_*`, `CLAUDE_CODE_*` or `CLAUDE_CONFIG_DIR` from the shell that ran the gate;
 *   - its own `DSH_OMC_STATE_DIR`, and a `TMPDIR` that goes with the box: a file that ends through
 *     `process.exit` or a kill leaves its scratch folders, dozens a run.
 *
 * A file that runs past `OMC_TEST_TIMEOUT_MS` (default 300 s) is killed with its process group and
 * fails, so one hung keeper or socket test cannot hang the gate. Output is buffered per file and
 * printed only for a file that failed, whole, so a failure is never cut off by other files' "ok"
 * lines.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath, not `.pathname`: a checkout under a folder with a space would read as %20.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PARALLEL = 8;
const TIMEOUT_MS = Number(process.env.OMC_TEST_TIMEOUT_MS) || 300_000;

/** Variables from the caller's shell that point a child at a real login, a real config dir or
 *  real CLI behaviour. Matched by prefix or by name. `XDG_RUNTIME_DIR` goes too: `process.ts`
 *  makes its ssh control folder under it at load, which would land in the real login's runtime dir. */
const SCRUB_PREFIXES = ["ANTHROPIC_", "CLAUDE_CODE_", "XDG_"];

const SCRUB_NAMES = new Set(["CLAUDE_CONFIG_DIR"]);

/** Every `*.test.ts` under `src/`, as paths relative to the repo root, sorted so runs line up. */
function allTestFiles(): Array<string> {
  return readdirSync(join(ROOT, "src"), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".test.ts"))
    .map((name) => join("src", name))
    .toSorted();
}

/** The environment one test file runs with: the caller's, minus the scrubbed names, plus the
 *  file's own HOME, stub-first PATH and state dir. */
function isolatedEnv(box: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (!SCRUB_NAMES.has(key) && !SCRUB_PREFIXES.some((p) => key.startsWith(p))) {
      env[key] = value;
    }
  }

  env.HOME = join(box, "home");
  env.PATH = `${join(box, "bin")}:${process.env.PATH ?? ""}`;
  env.DSH_OMC_STATE_DIR = join(box, "state");
  env.TMPDIR = join(box, "t");

  return env;
}

/** Makes `<box>/home`, `<box>/state`, `<box>/t` (short: socket paths have a limit) and `<box>/bin/claude`, a link to `false`, so a resolved
 *  `claude` exits 1 at once with no output. */
function makeBox(): string {
  const box = mkdtempSync(join(tmpdir(), "omc-test."));

  mkdirSync(join(box, "home"));
  mkdirSync(join(box, "state"));
  mkdirSync(join(box, "t"));
  mkdirSync(join(box, "bin"));
  symlinkSync("/bin/false", join(box, "bin", "claude"));

  return box;
}

/** Runs one file in its own box and resolves with its merged output; never rejects. The box is
 *  removed here rather than by the child, because a child killed on timeout runs no exit hooks. */
function runFile(file: string): Promise<{ file: string; ok: boolean; out: string; ms: number }> {
  const box = makeBox();
  const start = Date.now();

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], {
      cwd: ROOT,
      env: isolatedEnv(box),
      stdio: ["ignore", "pipe", "pipe"],
      // Own process group, so the timeout also kills keepers and shells the test started.
      detached: true,
    });

    let out = "";
    let timedOut = false;
    child.stdout.on("data", (b: Buffer) => (out += b.toString()));
    child.stderr.on("data", (b: Buffer) => (out += b.toString()));

    const timer = setTimeout(() => {
      timedOut = true;

      try {
        process.kill(-(child.pid ?? 0), "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, TIMEOUT_MS);

    child.on("close", (code) => {
      clearTimeout(timer);

      try {
        rmSync(box, { recursive: true, force: true });
      } catch {
        // A test that failed left a folder nobody can write in; its report matters more.
      }

      if (timedOut) {
        out += `\n[run-tests] killed after ${TIMEOUT_MS} ms (OMC_TEST_TIMEOUT_MS)\n`;
      }

      resolve({ file, ok: code === 0 && !timedOut, out, ms: Date.now() - start });
    });
  });
}

const files =
  process.argv.length > 2
    ? process.argv.slice(2).map((f) => relative(ROOT, resolvePath(f)))
    : allTestFiles();

const queue = [...files];
const failed: Array<string> = [];

/** Takes files off the shared queue until it is empty; `PARALLEL` of these run at once. */
async function worker(): Promise<void> {
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const r = await runFile(file);

    if (!r.ok) {
      failed.push(r.file);
      console.error(`\n─── FAIL ${r.file} (${r.ms} ms) ───\n${r.out.trim()}\n`);
    }
  }
}

await Promise.all(Array.from({ length: PARALLEL }, worker));

console.log(`${files.length - failed.length}/${files.length} test files passed`);

if (failed.length > 0) {
  console.error(`failed: ${failed.join(", ")}`);
  // exitCode, not exit(): exit() can drop stderr still queued for a pipe, the failure text itself.
  process.exitCode = 1;
}
