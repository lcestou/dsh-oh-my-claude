// The running marks in Claude's accent, read off a live turn: the sidebar row's running glyph, the
// session panel's job row and the panel toggle's glow (dsh 0.2.3-alpha.4; alpha.3 has a dot) must
// compute to `--omc-accent`, and a running glyph outside the open conversation must not. dsh redrew
// these marks without notice in alpha.3 and alpha.4, and the owner found both breaks by eye.
//
//   bun tools/playwright/running-marks.ts <token>   # one Haiku turn plus a 150 s background job
//
// It opens a new session under PW_WORKSPACE (default oh-my-claude), picks the Oh My Claude Haiku
// row, and asks Claude to start `sleep 150` through dsh's bash tool in the background, then run
// `sleep 25` itself, so a turn, a dsh job and the panel's running state overlap. Point it at a
// scratch dsh (DSH_ORIGIN) whose box has a Claude login. Exit 1 on any FAIL.
import { resolve } from "node:path";
import { contractLines, contractOnPage } from "./contract-live.js";
import { dshUrl, launch } from "./pw.js";
import type { Page } from "./pw.js";

/** One running mark as the page computes it. */
export interface Mark {
  /** `row` (sidebar or panel treeitem), `conversation` (inside the open conversation), `glow`
   *  (the panel toggle's alpha.4 glow), `dot` (alpha.3's toggle dot) or `outside`. */
  where: string;
  color: string;
}

/** What one look at the page found: every mark, and the accent the marks should take. */
interface Reading {
  accent: string;
  marks: Array<Mark>;
}

/** Every running mark on the page now, classified by where it sits, with its computed colour (the
 *  dot's background, since it is a filled disc), and the accent resolved to the same rgb form. */
export const readMarks = (p: Page): Promise<Reading> =>
  p.evaluate(() => {
    const swatch = document.createElement("span");
    swatch.style.color = "var(--omc-accent)";
    document.body.append(swatch);
    const accent = getComputedStyle(swatch).color;
    swatch.remove();
    const marks: Array<{ where: string; color: string }> = [];

    for (const el of document.querySelectorAll('[data-state="ongoing"][aria-hidden="true"]')) {
      const where = el.closest('[role="treeitem"][data-omc-claude]')
        ? "row"
        : el.closest('[data-slot="main.conversation"]') && !el.closest("[data-trajectory-scroll]")
          ? el.closest('[role="treeitem"]')
            ? "other-row"
            : "conversation"
          : "outside";

      marks.push({ where, color: getComputedStyle(el).color });
    }

    for (const el of document.querySelectorAll(
      '[data-session-panel-toggle][data-running] > [aria-hidden="true"]:last-child',
    )) {
      marks.push({ where: "glow", color: getComputedStyle(el).color });
    }

    for (const el of document.querySelectorAll("[data-jobs-running], [data-subagents-running]")) {
      marks.push({ where: "dot", color: getComputedStyle(el).backgroundColor });
    }

    return { accent, marks };
  });

/** A running glyph planted where no Claude work is (on the body, outside every conversation), read
 *  and removed: it must keep dsh's colour, as the Plugins page and Automation tasks loaders do. */
const outsideColour = (p: Page): Promise<{ planted: string; accent: string }> =>
  p.evaluate(() => {
    const el = document.createElement("span");
    el.setAttribute("data-state", "ongoing");
    el.setAttribute("aria-hidden", "true");
    const swatch = document.createElement("span");
    swatch.style.color = "var(--omc-accent)";
    document.body.append(el, swatch);
    const out = { planted: getComputedStyle(el).color, accent: getComputedStyle(swatch).color };
    el.remove();
    swatch.remove();

    return out;
  });

/** Start the overlapping turn and background job in a new Haiku session; the turn's own text is
 *  not read. Throws when the picker has no Oh My Claude Haiku row. */
async function startRunningTurn(p: Page): Promise<void> {
  const name = process.env.PW_WORKSPACE ?? "oh-my-claude";
  const ws = p.locator('[role="treeitem"]', { hasText: name }).first();

  if (await ws.count()) {
    await ws.click({ force: true });
  }

  await p.waitForTimeout(800);
  await p
    .locator('button[aria-label="New session"], button[aria-label="新建会话"]')
    .first()
    .click();
  await p.waitForTimeout(2000);

  // The first click on the workspace can fold it; its session rows must show for the row mark.
  const folded = p.locator('[role="treeitem"][aria-expanded="false"]', { hasText: name }).first();

  if (await folded.count()) {
    await folded.click({ force: true });
  }

  const tip = p.locator("[data-omc-spark-tip] button").first();

  if (await tip.count()) {
    await tip.click();
  }

  await p
    .locator('button[aria-label^="Select model"], button[aria-label^="选择模型"]')
    .first()
    .click();
  await p.waitForTimeout(500);
  await p
    .locator('[role="menu"] [role="menuitem"]', { hasText: /^(Model|模型)/ })
    .first()
    .click();
  await p.waitForTimeout(600);

  const row = p
    .locator('[role="group"]:not(:has([role="group"]))', { hasText: "Oh My Claude" })
    .first()
    .locator('[role="menuitemradio"]', { hasText: "Haiku" })
    .first();

  if ((await row.count()) === 0) {
    throw new Error("no Oh My Claude Haiku row in the model picker");
  }

  await row.click();
  await p.waitForTimeout(1500);
  await p
    .locator('textarea, [contenteditable="true"]')
    .first()
    .fill(
      "Do exactly this, no commentary. 1) Call the dsh tool mcp__dsh__bash with command `sleep 150` and run_in_background true. 2) Then run the built-in Bash tool with `sleep 25`. 3) Reply DONE.",
    );
  await p.keyboard.press("Enter");
}

/**
 * Run the whole check on a dsh `token` opens: start the turn, sample the marks every 2 s for up
 * to a minute, run the contract once a running row is on screen, then check the planted glyph.
 * Returns the report lines and whether every check passed.
 */
export async function runningMarks(token: string): Promise<{ ok: boolean; lines: Array<string> }> {
  const b = await launch();
  const lines: Array<string> = [];
  let ok = true;

  /** Record one verdict line and fold it into the overall result. */
  const verdict = (pass: boolean, what: string, detail: string) => {
    ok &&= pass;
    lines.push(`${pass ? "PASS" : "FAIL"}  ${what}: ${detail}`);
  };

  try {
    const p = await (
      await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" })
    ).newPage();

    await p.goto(dshUrl(token), { waitUntil: "load" });
    await p.waitForTimeout(3000);
    await startRunningTurn(p);

    const seen = new Map<string, Set<string>>();
    let accent = "";
    let contractDone = false;

    for (let i = 0; i < 30; i++) {
      await p.waitForTimeout(2000);
      const reading = await readMarks(p);
      accent = reading.accent;

      for (const m of reading.marks) {
        seen.set(m.where, (seen.get(m.where) ?? new Set()).add(m.color));
      }

      // Once the row runs and the toggle's glow shows (or four seconds pass, for alpha.3's dot
      // that shows only with the panel shut), so the running probes have their state to read.
      const glowing = reading.marks.some((m) => m.where === "glow");

      if (!contractDone && reading.marks.some((m) => m.where === "row") && (glowing || i >= 1)) {
        contractDone = true;
        const results = await contractOnPage(p);
        const missing = results.filter((r) => !r.skipped && r.count === 0);
        verdict(missing.length === 0, "contract while running", `${missing.length} missing`);
        lines.push(...contractLines(results).map((l) => `      ${l}`));
      }

      if (i >= 15 && seen.has("row") && (seen.has("glow") || seen.has("dot"))) {
        break;
      }
    }

    // dsh 0.2.3-alpha.3 draws its toggle dot only while the panel is shut; alpha.4's glow shows
    // either way. Shut it for a look when neither has shown, then open it again.
    const toggle = p.locator("[data-session-panel-toggle]").first();

    if (!seen.has("glow") && !seen.has("dot") && (await toggle.count())) {
      await toggle.click();
      await p.waitForTimeout(2000);

      for (const m of (await readMarks(p)).marks) {
        seen.set(m.where, (seen.get(m.where) ?? new Set()).add(m.color));
      }

      await toggle.click();
    }

    verdict(contractDone, "the contract ran while a row was running", String(contractDone));
    verdict(seen.has("row"), "a running sidebar row was seen", seen.has("row") ? "yes" : "never");

    for (const where of ["row", "conversation", "glow", "dot"]) {
      const colours = [...(seen.get(where) ?? [])];

      if (colours.length > 0) {
        verdict(
          colours.every((c) => c === accent),
          `${where} mark in the accent ${accent}`,
          colours.join(", "),
        );
      }
    }

    verdict(
      seen.has("glow") || seen.has("dot"),
      "a panel toggle mark was seen",
      [...seen.keys()].join(" "),
    );
    const outside = await outsideColour(p);
    verdict(
      outside.planted !== outside.accent,
      "a running glyph outside the conversation keeps dsh's colour",
      outside.planted,
    );
  } finally {
    await b.close();
  }

  return { ok, lines };
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const { ok, lines } = await runningMarks(process.argv[2] ?? "");
  console.log(lines.join("\n"));
  process.exit(ok ? 0 : 1);
}
