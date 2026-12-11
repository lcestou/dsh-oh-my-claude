// Dev-only check: the plugin's sheets hold no page-wide `:has()` and nothing it writes on the body
// is inherited by every element. Until 2026-12-11 three `body:has(...)` rules, a `_card` `:has()`
// and `--omc-dock-height` on the body made Chrome restyle the whole page on each button dsh drew and
// each time the dock strip came or went. Opens the running session (PW_SESSION names its row, else
// the first row dsh labels Running), scrolls it up so the strip and dsh's Back-to-bottom button
// show, and checks the marks that replaced those rules: `data-omc-dock-shown` on the body, the
// strip's height on dsh's slot, `data-omc-bottom-button` on the strip while the button is drawn,
// and `data-omc-cost-open` on the body while the cost dialog is open. Exits 1 on any FAIL. Point
// PLAYWRIGHT_ROOT at any project with Playwright installed; arg 1 is the dsh launch token.
import { dshUrl, launch } from "./pw.js";

const [token] = process.argv.slice(2);
const name = process.env.PW_SESSION;
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });
const p = await ctx.newPage();
let failed = false;

/** Print one result line and remember a failure for the exit code. */
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  failed ||= !ok;
};

await p.goto(dshUrl(token), { waitUntil: "load" });

await p.waitForTimeout(5000);

const sheets = await p.evaluate(() => {
  const found: Array<string> = [];

  for (const el of document.querySelectorAll("style")) {
    const owner = el.id || el.getAttribute("data-plugin") || "";

    if (!/omc|oh-my-claude/.test(owner) || !el.sheet) {
      continue;
    }

    for (const rule of el.sheet.cssRules) {
      // The whole rule's text: a declaration never holds `body:has(`, so a match is a selector.
      const sel = rule.cssText;

      if (/body:has\(|_card"\]:has\(/.test(sel)) {
        found.push(sel);
      }
    }
  }

  return found;
});

check(sheets.length === 0, `no page-wide :has() in the plugin's sheets ${sheets.join(" ; ")}`);

const rows = p.locator('[role="treeitem"]');

const row = name
  ? rows.filter({ hasText: name }).first()
  : rows.filter({ hasText: /Running|运行中/ }).first();

// A loaded box draws the sidebar late, so the row gets up to 15 s to show.
for (let waited = 0; waited < 15_000 && (await row.count()) === 0; waited += 500) {
  await p.waitForTimeout(500);
}

if ((await row.count()) === 0) {
  console.log("no running session to open; the dock checks need one");
  await b.close();
  process.exit(failed ? 1 : 0);
}

await row.click({ force: true });

await p.waitForTimeout(3000);

// Off the tail: dsh mounts its Back-to-bottom slot, and the strip shows once the running row is
// out of view.
await p.evaluate(() => {
  const port = document.querySelector("[data-conversation-scroll]");

  if (port) {
    port.scrollTop = 0;
  }
});

await p.waitForTimeout(2500);

const dock = await p.evaluate(() => {
  const strip = document.querySelector<HTMLElement>("[data-omc-dock-status]");
  const slot = document.querySelector<HTMLElement>('[class*="_toBottomSlot"]');

  return {
    strip: strip !== null,
    stripHeight: strip ? `${strip.offsetHeight}px` : "",
    slotHeight: slot?.style.getPropertyValue("--omc-dock-height") ?? "",
    button: slot?.querySelector("button") !== null && slot !== null,
    marked: strip?.hasAttribute("data-omc-bottom-button") ?? false,
    bodyShown: document.body.hasAttribute("data-omc-dock-shown"),
    bodyHeight: document.body.style.getPropertyValue("--omc-dock-height"),
  };
});

check(dock.bodyHeight === "", "the strip's height is not on the body");

if (dock.strip) {
  check(dock.bodyShown, "the body is marked while the strip is up");
  check(
    dock.slotHeight === dock.stripHeight,
    `the slot carries the strip's height (${dock.slotHeight})`,
  );
  check(dock.marked === dock.button, "the strip is marked exactly while dsh's button is drawn");
} else {
  console.log("the strip did not come up (the running row may still be on screen)");
}

const pill = p.locator("[data-omc-cost-pill]").first();

if (await pill.count()) {
  await pill.click({ force: true });
  await p.waitForTimeout(600);
  check(
    await p.evaluate(() => document.body.hasAttribute("data-omc-cost-open")),
    "the body is marked while the cost dialog is open",
  );
  await p.keyboard.press("Escape");
  await p.waitForTimeout(600);
  check(
    !(await p.evaluate(() => document.body.hasAttribute("data-omc-cost-open"))),
    "the mark leaves with the dialog",
  );
}

await b.close();

process.exitCode = failed ? 1 : 0;
