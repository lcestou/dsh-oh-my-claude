// Dev-only check: the panel stays on screen when it is asked for while it is up or fading out, and
// keyboard focus stays in it when the control that has it switches itself off or goes away, and an
// Escape meant for an input method does not close it. Reads
// the page only: the one form it sends is refused by the server for its name. Point PLAYWRIGHT_ROOT
// at any project that has Playwright and DSH_ORIGIN at a dsh with one Claude session.
// Usage: bun tools/playwright/panel-focus.ts <token> <session title>
import assert from "node:assert/strict";
import { dshUrl, launch } from "./pw.js";

const [token, title = ""] = process.argv.slice(2);
const b = await launch();
const p = await b.newPage({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });

await p.goto(dshUrl(token), { waitUntil: "load" });

await p.waitForTimeout(2500);

await p.getByText(title).first().click();

await p.waitForTimeout(1200);

const failures: Array<string> = [];

/** Records a failed expectation and goes on, so one run names every broken step. */
const expect = (what: string, got: string, want: string) => {
  console.log(`${got === want ? "ok  " : "FAIL"} ${what}: ${got}`);

  if (got !== want) {
    failures.push(what);
  }
};

/** The panel's opacity, or "closed". */
const seen = () =>
  p.evaluate(() => {
    const dialog = document.querySelector("#omc-tabpanel")?.closest('[role="dialog"]');

    return dialog ? getComputedStyle(dialog).opacity : "closed";
  });

/** The focused element: its tab id, its first `data-omc-*` hook, or its tag and text. */
const focused = () =>
  p.evaluate(() => {
    const el = document.activeElement;
    const hook = [...(el?.attributes ?? [])].find((a) => a.name.startsWith("data-omc-"));

    return el === null || el === document.body
      ? "the page"
      : el.id || (hook?.name ?? `${el.tagName} ${el.textContent}`);
  });

/** What the test gate's Rewind button and Esc Esc in the composer send. */
const ask = () =>
  p.evaluate(() => {
    const event = Object.assign(new Event("omc-open-panel"), { detail: { tab: "Memory" } });
    window.dispatchEvent(event);
  });

const trigger = p.locator("[data-omc-panel-trigger]").first();

await trigger.click();

await p.waitForTimeout(500);

await ask();

await p.waitForTimeout(500);

expect("asked for while open", await seen(), "1");

await p.keyboard.press("Escape");

await ask();

await p.waitForTimeout(500);

expect("asked for while closing", await seen(), "1");

await p.locator("#omc-tab-MCP").click();

await p.waitForTimeout(800);

const add = p.locator("#omc-tabpanel button").first();

await add.evaluate((el) => el.focus());

await p.keyboard.press("Tab");

expect("Tab past the shut MCP form", await focused(), "omc-tab-MCP");

await add.click();

await p.waitForTimeout(300);

await p.locator("#omc-tabpanel input").first().fill("a b");

await p
  .locator("#omc-tabpanel button", { hasText: /^(Add|添加)$/ })
  .last()
  .evaluate((el) => {
    el.dataset.omcCheck = "";
    el.focus();
  });

await p.keyboard.press("Enter");

await p.waitForTimeout(1500);

expect("after a refused MCP server", await focused(), "data-omc-check");

/** How much of the refusal line the panel's scroller shows, in whole percent. */
const refusalShown = await p.evaluate(() => {
  const body = document.getElementById("omc-tabpanel")?.getBoundingClientRect();

  const line = [...document.querySelectorAll("#omc-tabpanel span")]
    .findLast((el) => /a name is letters/.test(el.textContent))
    ?.getBoundingClientRect();

  return body && line
    ? Math.round((100 * (Math.min(body.bottom, line.bottom) - line.top)) / line.height)
    : 0;
});

expect("percent of the refusal in view", String(refusalShown), "100");

await p.locator("#omc-tab-Skills").click();

await p.waitForTimeout(800);

await p.locator("[data-omc-skill-new]").evaluate((el) => el.focus());

await p.keyboard.press("Enter");

await p.waitForTimeout(400);

expect("New skill", await focused(), "data-omc-skill-name");

// What an input method sends when Escape only drops the word being composed.
await p.evaluate(() => {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
  );
});

await p.waitForTimeout(500);

expect("Escape while composing a word", await seen(), "1");

await p.locator("[data-omc-skill-cancel]").evaluate((el) => el.focus());

await p.keyboard.press("Enter");

await p.waitForTimeout(400);

expect("Cancel, which goes away", await focused(), "omc-tab-Skills");

await b.close();

assert.deepEqual(failures, []);
