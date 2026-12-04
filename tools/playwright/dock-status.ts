// Dev-only: proves the working line repeats above the composer while the turn header's line is off
// screen or not drawn. Needs a Claude session running right now in the workspace PW_WORKSPACE names
// (default oh-my-claude); PW_SESSION names its sidebar row, else the first row dsh labels Running.
// Reads the dockStatusOff hint and reports it: with the switch off the dock never shows.
// Point PLAYWRIGHT_ROOT at any project with Playwright installed; arg 1 is the dsh launch token;
// arg 2 an optional screenshot path. Exits 1 when the dock line does not sit where dsh's running
// row's line sat at the bottom of the chat (same left edge and bottom, within 1px).
import z from "@deepseek-ai/schemastery";
import { dshUrl, fetchJson, launch } from "./pw.js";

const [token, out = "/tmp/pw/dock-status.png"] = process.argv.slice(2);
const name = process.env.PW_SESSION;

/** The verb alone: the text before the ellipsis, after the spinner's line. The spinner glyph
 *  leads both lines and each ticks on its own beat, so comparing whole lines failed at random. */
const verb = (line: string) => line.split("…")[0]?.split("\n").at(-1);
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });
const p = await ctx.newPage();

p.on("console", (m) => {
  if (/oh-my-claude/.test(m.text())) {
    console.log("PAGE:", m.text().slice(0, 200));
  }
});

await p.goto(dshUrl(token), { waitUntil: "networkidle" });

await p.waitForTimeout(2500);

// dsh's row says "Running" (运行中 in Chinese) while the session works. The workspace row is only
// clicked when no such row shows, since clicking an expanded workspace collapses it.
const runningRows = p.locator('[role="treeitem"]').filter({ hasText: /Running|运行中/ });

if ((await runningRows.count()) === 0) {
  const ws = p
    .locator('[role="treeitem"]')
    .filter({ hasText: process.env.PW_WORKSPACE ?? "oh-my-claude" })
    .first();

  if (await ws.count()) {
    await ws.click({ force: true });
  }

  await p.waitForTimeout(1500);
}

const row = name
  ? p.locator('[role="treeitem"]').filter({ hasText: name }).first()
  : runningRows.first();

console.log("running Claude row:", await row.count());

if ((await row.count()) === 0) {
  console.log("no running Claude session to check against");
  await b.close();
  process.exit(1);
}

await row.click();

await p.waitForTimeout(4000);

// An unset switch reads as off, the way the plugin reads it.
const hints = await fetchJson(
  p,
  "/dsh-oh-my-claude/hints",
  z.object({ dockStatusOff: z.boolean().default(false) }),
);

const off = hints.dockStatusOff;

console.log("dockStatusOff:", off);

const dock = p.locator("[data-omc-dock-status]");
const headerLine = p.locator("[data-dsh-oh-my-claude-turn]:not([data-omc-dock-status] *)");
const drawn = (await headerLine.count()) > 0;

console.log("header line drawn:", drawn);

/** Where one working line's box sits in the viewport, rounded to the pixel; null when none. */
const lineBox = async (selector: string) => {
  const line = p.locator(selector).first();
  const box = (await line.count()) > 0 ? await line.boundingBox() : null;

  return box === null ? null : { left: Math.round(box.x), bottom: Math.round(box.y + box.height) };
};

let rowBox: Awaited<ReturnType<typeof lineBox>> = null;

if (drawn) {
  await headerLine.first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(1200);
  console.log("dock with header visible:", await dock.count(), "(expect 0)");
  // dsh's running row at the bottom of the chat: where the dock line has to sit once it scrolls
  // away, so the line does not jump between the two (6px lower before 2026-12-04).
  rowBox = await lineBox("[data-chat-running] [data-omc-turn-line]");
  // Scroll the header out of view: past it to the bottom when it heads the turn (dsh 0.1.7), to
  // the top when it is dsh 0.2's running row, which sits under the turn's content.
  const below = (await p.locator("[data-chat-running] [data-omc-turn-line]").count()) > 0;
  await p.evaluate((toTop) => {
    const flows = document.querySelectorAll<HTMLElement>("[data-chat-flow]");
    let box: HTMLElement | null = flows.item(flows.length - 1)?.parentElement ?? null;

    while (box !== null && box.scrollHeight <= box.clientHeight) {
      box = box.parentElement;
    }

    if (box !== null) {
      box.scrollTop = toTop ? 0 : box.scrollHeight;
    }
  }, below);
  await p.waitForTimeout(1500);
}

const n = await dock.count();

console.log("dock with header away or absent:", n, off ? "(expect 0, switch off)" : "(expect 1)");

if (n > 0) {
  const text = await dock.first().innerText();
  console.log("dock text:", JSON.stringify(text.slice(0, 80)));

  if (drawn) {
    const headerText = await headerLine.first().innerText();
    console.log("same verb:", verb(text) === verb(headerText));
  }
}

await p.screenshot({ path: out });

const dockBox = n > 0 ? await lineBox("[data-omc-dock-status] [data-omc-turn-line]") : null;

// A card dsh or the plugin puts above the composer moves both lines, so only the pair counts.
const apart =
  rowBox !== null && dockBox !== null
    ? Math.max(Math.abs(rowBox.bottom - dockBox.bottom), Math.abs(rowBox.left - dockBox.left))
    : 0;

console.log("running row line:", rowBox, "dock line:", dockBox, `(apart ${apart}px, expect 0)`);

await b.close();

if (apart > 1) {
  process.exit(1);
}
