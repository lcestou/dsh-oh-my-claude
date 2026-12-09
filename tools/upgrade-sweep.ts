#!/usr/bin/env bun
// Every check that answers "did this dsh upgrade break the plugin?", in one command, against a
// scratch dsh running the new version. Each one exists on its own; this runs them in order and
// prints one table:
//
//   DSH_ORIGIN=http://127.0.0.1:3086 PLAYWRIGHT_ROOT=/path/with/playwright \
//     bun tools/upgrade-sweep.ts <token> [--dsh <prefix>] [--turn]
//
// 1. notice sources: `probe-notice-source.ts`, the session-log rules dsh checks only at runtime.
// 2. mirrors: `mirror-check.ts`, the hand-written service mirrors against dsh's declarations.
// 3. contract: `playwright/contract-live.ts` on the newest session of PW_WORKSPACE with a
//    finished turn, the markup hooks Diagnostics tallies.
// 4. running marks (`--turn` only, which spends one Haiku turn): `playwright/running-marks.ts`,
//    the accent on the running glyphs and the panel toggle mark, and the contract once more while
//    they are on screen.
//
// `--dsh` names the scratch install's npm prefix for steps 1 and 2 (default: the `dsh` on PATH);
// the token and DSH_ORIGIN are the scratch web server's. Development check only, like the rest of
// `tools/`. Exit 1 when any step fails.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { opt } from "./dsh-prefix.ts";
import { contractLines, contractOnPage, openFinishedSession } from "./playwright/contract-live.js";
import { dshUrl, launch } from "./playwright/pw.js";
import { runningMarks } from "./playwright/running-marks.js";

/** One step's verdict and the lines it printed. */
interface Step {
  name: string;
  ok: boolean;
  lines: Array<string>;
}

/** Run one of the sibling scripts with `bun`, passing `--dsh` through; its exit code is its verdict. */
function script(name: string, file: string, dsh: string | undefined): Step {
  const args = [resolve(import.meta.dirname, file), ...(dsh ? ["--dsh", dsh] : [])];
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  const out = `${run.stdout}${run.stderr}`.trim();

  return { name, ok: run.status === 0, lines: out ? out.split("\n") : [] };
}

/** The contract on the newest finished session of PW_WORKSPACE, read in a dark headless tab;
 *  fails when the workspace shows no finished turn, since then nothing conversational was read. */
async function contract(token: string): Promise<Step> {
  const b = await launch();

  try {
    const p = await (
      await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" })
    ).newPage();

    await p.goto(dshUrl(token), { waitUntil: "load" });
    await p.waitForTimeout(3000);
    const opened = await openFinishedSession(p);
    const results = await contractOnPage(p);

    return {
      name: "contract",
      ok: opened && results.every((r) => r.skipped || r.count > 0),
      lines: opened
        ? contractLines(results)
        : ["no session with a finished turn in the first rows of PW_WORKSPACE"],
    };
  } finally {
    await b.close();
  }
}

const token = process.argv[2];

if (!token || token.startsWith("--")) {
  throw new Error("usage: bun tools/upgrade-sweep.ts <token> [--dsh <prefix>] [--turn]");
}

const dsh = opt("--dsh");

const steps: Array<Step> = [
  script("notice sources", "probe-notice-source.ts", dsh),
  script("mirrors", "mirror-check.ts", dsh),
  await contract(token),
];

if (process.argv.includes("--turn")) {
  const marks = await runningMarks(token);
  steps.push({ name: "running marks", ...marks });
}

for (const s of steps) {
  console.log(`\n${s.ok ? "PASS" : "FAIL"}  ${s.name}`);
  console.log(s.lines.map((l) => `  ${l}`).join("\n"));
}

console.log(`\n${steps.map((s) => `${s.ok ? "PASS" : "FAIL"} ${s.name}`).join(" | ")}`);

process.exit(steps.every((s) => s.ok) ? 0 : 1);
