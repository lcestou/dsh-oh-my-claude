// Dev-only check, and it spends tokens on Haiku: the context card above the composer goes away
// as soon as dsh's own compaction of the session has run.
//
// dsh compacts a Claude session past its threshold by running Claude Code's `/compact`, and when
// the threshold is crossed mid-turn that compaction waits until the turn ends. The card read the
// context once, 1.5 s after the turn, while that `/compact` ran and the CLI still reported the old
// figure, so the card stayed up over a compacted session until the next turn (2026-12-03). The
// adapter now sends a `compacted` event when the compaction ends and the card drops on it.
//
// It opens a new session in the workspace dsh has open, on Claude Haiku 5.5 with a 200k window
// (an added model row), which puts dsh's threshold near 134,000 tokens. It sends a short turn, then
// a turn carrying about 93,000 tokens of log that calls one dsh tool: past dsh's threshold and under
// Claude Code's own (a bigger one has the CLI compact mid-turn by itself, and dsh reuses that), with
// the tool call splitting the turn so dsh's check runs mid-turn.
// It lowers the card's threshold (`compactNudgeAt`) to 50 % for the run and puts back what it found.
// It samples the card every second and reads the plugin's resume.log for the session's compaction
// lines, then fails unless the card showed after the turn and was gone within 3 s of the compaction
// ending. The session stays in the sidebar afterwards.
// Point PLAYWRIGHT_ROOT at any project with Playwright.
// Usage: bun tools/playwright/compact-card-live.ts <token> [/tmp/pw/compact-card]
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CustomModel } from "../../src/adapter/config.js";
import { loadCustomModels } from "../../src/adapter/custom-models.js";
import { dshUrl, launch } from "./pw.js";

const token = process.argv[2] ?? "";
const OUT = process.argv[3] ?? "/tmp/pw/compact-card";
const STATE = join(homedir(), ".local/state/dsh-oh-my-claude");
const LOG = join(STATE, "resume.log");
const ROUTE = "/dsh-oh-my-claude";

/** The picker row to run on: a 200k-window Claude model, so dsh's threshold is within reach. */
const MODEL = /Haiku 200k check/;

/** About 93,000 tokens of numbered lines (about 43 a line), each different, so nothing in it can
 *  be cached away. */
const big = (): string => {
  const words =
    "amber basalt cobalt delta ember fjord granite harbor indigo juniper kelp lumen".split(" ");

  const out: Array<string> = [];

  for (let i = 1; i <= 2150; i++) {
    const s = i % words.length;
    out.push(`log line ${i}: ${[...words.slice(s), ...words.slice(0, s)].join(" ")} ${i * 7919}`);
  }

  return `Here is a log for reference only; do not summarize it.\n${out.join("\n")}\n`;
};

/** This session's compaction lines in resume.log, oldest first. */
const compactionLines = (session: string): Array<string> =>
  readFileSync(LOG, "utf8")
    .split("\n")
    .filter((l) => l.includes(`compaction ${session}:`));

const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });
const p = await ctx.newPage();
let failed = 0;

/** One line per expectation; a miss counts toward the exit code. */
const expect = (label: string, ok: boolean, detail = "") => {
  if (!ok) {
    failed++;
  }

  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  ${detail}`);
};

/** Sessions the page asked the plugin's context route about, oldest first. */
const asked: Array<string> = [];

p.on("request", (r) => {
  const sid = new URL(r.url()).searchParams.get("session");

  if (r.url().includes(`${ROUTE}/context?`) && sid && asked.at(-1) !== sid) {
    asked.push(sid);
  }
});

await p.goto(dshUrl(token), { waitUntil: "load" });

await p.waitForTimeout(3000);

/** The card's threshold hint after an optional write, read or written through the page so the
 *  login cookie rides along; null when the box has none set. */
const nudgeAt = (write?: number | null) =>
  p.evaluate(
    async ([route, body]) => {
      const r = await fetch(`${route}/hints`, body ? { method: "POST", body } : undefined);
      // Read as text: the page's `json()` is untyped, and only this one number is wanted.
      const at = /"compactNudgeAt":(\d+(?:\.\d+)?)/.exec(await r.text())?.[1];

      return at === undefined ? null : Number(at);
    },
    [ROUTE, write === undefined ? undefined : JSON.stringify({ compactNudgeAt: write })] as const,
  );

/** Replace the `claude-code` mount's added models; the run adds one row to the box's own list and
 *  puts that list back after. */
const customModels = (models: ReadonlyArray<CustomModel>) =>
  p.evaluate(
    async ([route, body]) => {
      const r = await fetch(`${route}/custom-models`, { method: "PUT", body });

      return r.status;
    },
    [ROUTE, JSON.stringify({ provider: "claude-code", models })] as const,
  );

const restore = await nudgeAt();
const savedModels = (await loadCustomModels(STATE))["claude-code"] ?? [];

try {
  await nudgeAt(50);
  // Every Claude row on a box that talks to Anthropic is a 1M window, where dsh's threshold sits
  // at 800,000 tokens. An added row giving Haiku a 200k window brings it near 134,000.
  console.log(
    "custom model added:",
    await customModels([
      ...savedModels,
      { model: "claude-haiku-5-5", label: "Haiku 200k check", contextWindow: 200_000, efforts: [] },
    ]),
  );

  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(3000);

  await p.locator('button[aria-label="New session"]').first().click();
  await p.waitForTimeout(2000);

  // dsh's picker: the trigger opens Model and Effort, Model opens the provider groups.
  await p.locator('button[aria-label^="Select model"]').first().click();
  await p.waitForTimeout(500);
  await p.locator('[role="menu"] [role="menuitem"]', { hasText: "Model" }).first().click();
  await p.waitForTimeout(600);

  const rows = p.locator('[role="menuitemradio"]', { hasText: MODEL });

  if (!(await rows.count())) {
    const all = await p.locator('[role="menuitemradio"]').allInnerTexts();
    throw new Error(
      `no ${MODEL} row; picker lists: ${all.map((t) => t.split("\n")[0]).join(" | ")}`,
    );
  }

  await rows.first().click();
  await p.waitForTimeout(1200);

  const seat =
    (await p.locator('button[aria-label^="Select model"]').first().getAttribute("aria-label")) ??
    "";

  expect("model picked", MODEL.test(seat), seat);

  const composer = p.locator('textarea, [contenteditable="true"]').first();

  /** Send one prompt and wait for the turn's working line to come and go. */
  const turn = async (text: string) => {
    await composer.fill(text);
    await p.keyboard.press("Enter");
    const t0 = Date.now();
    let seen = false;
    let goneAt = 0;

    while (Date.now() - t0 < 300_000) {
      const up = (await p.locator("[data-omc-turn-line]").count()) > 0;
      seen ||= up;

      if (seen && !up) {
        goneAt ||= Date.now();

        if (Date.now() - goneAt > 3000) {
          return;
        }
      } else {
        goneAt = 0;
      }

      await p.waitForTimeout(500);
    }

    throw new Error("turn did not end in 5 minutes");
  };

  await turn("Reply with exactly: OK");
  await p.screenshot({ path: `${OUT}-turn1.png` });

  // dsh's URL names no session; the card's own context read does.
  const session = asked.at(-1) ?? "";
  console.log("session:", session);

  await turn(`${big()}Call the mcp__dsh__job_list tool exactly once. Then reply with exactly: OK`);
  const turnEnd = Date.now();

  await p.screenshot({ path: `${OUT}-turn2.png` });

  // Sample the card until 20 s after the compaction that ran once the turn was over.
  const samples: Array<{ at: number; card: string; log: number }> = [];
  let syncAt = 0;

  while (Date.now() - turnEnd < 360_000) {
    const card = p.locator("[data-omc-compact-card]");

    const text = (await card.count())
      ? (await card.first().innerText()).replaceAll(/\s+/g, " ")
      : "";

    const lines = compactionLines(session);

    samples.push({ at: Date.now() - turnEnd, card: text, log: lines.length });

    if (!syncAt && lines.some((l) => l.includes("sync ran"))) {
      syncAt = Date.now();
    }

    if (syncAt && Date.now() - syncAt > 20_000) {
      break;
    }

    await p.waitForTimeout(1000);
  }

  for (const l of compactionLines(session)) {
    console.log("log:", l.slice(25, 200));
  }

  let last = "";

  for (const s of samples) {
    if (s.card !== last) {
      console.log(`${(s.at / 1000).toFixed(0)}s card: ${s.card || "(none)"}`);
      last = s.card;
    }
  }

  const lines = compactionLines(session);
  expect(
    "dsh refused mid-turn and owed it",
    lines.some((l) => l.includes("owed until idle")),
  );
  expect("compaction ran once idle", syncAt > 0);
  expect(
    "card showed after the turn",
    samples.some((s) => s.card !== ""),
  );

  // No compaction, no verdict on what follows it: with `syncAt` at 0 every sample counted as after.
  const syncRel = syncAt - turnEnd;
  const after = syncAt > 0 ? samples.filter((s) => s.at > syncRel + 3000) : [];

  expect(
    "card gone within 3 s of the compaction ending",
    after.length > 0 && after.every((s) => s.card === ""),
    `${after.length} samples after`,
  );
} finally {
  await nudgeAt(restore);
  await customModels(savedModels);
  await b.close();
}

process.exit(failed ? 1 : 0);
