// The plugin's dsh contract (`src/client/contract.ts`) run against a live page: the probe list the
// Diagnostics tab tallies, read straight from the shipped list so the two cannot disagree.
//
//   bun tools/playwright/contract-live.ts <token>   # a finished session of PW_WORKSPACE
//
// A probe whose `needs` matches nothing, or a conversation probe on a page with no conversation,
// is skipped, exactly as in Diagnostics. Exit 1 on any miss.
import { resolve } from "node:path";
import { checkContract, contractMisses, DSH_CONTRACT } from "../../src/client/contract.js";
import type { ContractResult } from "../../src/client/contract.js";
import { dshUrl, launch } from "./pw.js";
import type { Page } from "./pw.js";

/** Runs in the page: each selector with the number of nodes it matches there. Serialised to the
 *  page, so it uses nothing from this module. */
const countEach = (all: ReadonlyArray<string>): Record<string, number> =>
  Object.fromEntries(all.map((s) => [s, document.querySelectorAll(s).length]));

/** How many nodes each probe selector and each `needs` selector matches on the page right now. */
const countOnPage = (p: Page, selectors: ReadonlyArray<string>): Promise<Record<string, number>> =>
  p.evaluate(countEach, selectors);

/** The contract's results on `p` as it stands; skipped and missing probes alike, in list order. */
export async function contractOnPage(p: Page): Promise<Array<ContractResult>> {
  const selectors = [
    ...new Set(DSH_CONTRACT.flatMap((c) => (c.needs ? [c.selector, c.needs] : [c.selector]))),
  ];

  const counts = await countOnPage(p, selectors);

  return checkContract({ querySelectorAll: (s) => ({ length: counts[s] ?? 0 }) });
}

/** One probe's line: `found`, `skip` or `MISS`, its count and what it guards. */
const contractLine = (r: ContractResult): string =>
  `${r.skipped ? "skip " : r.count > 0 ? "found" : "MISS "} ${r.id.padEnd(26)} ${String(r.count).padStart(4)}  ${r.breaks}`;

/** One line per probe, in list order. */
export const contractLines = (results: ReadonlyArray<ContractResult>): Array<string> =>
  results.map(contractLine);

/** Open the newest session under PW_WORKSPACE (default oh-my-claude) that shows a finished turn,
 *  trying up to eight rows from the top, so every conversation probe has something to read.
 *  Answers whether one was found; a workspace with none leaves the last row tried open. */
export async function openFinishedSession(p: Page): Promise<boolean> {
  const name = process.env.PW_WORKSPACE ?? "oh-my-claude";
  const folded = p.locator('[role="treeitem"][aria-expanded="false"]', { hasText: name }).first();

  if (await folded.count()) {
    await folded.click({ force: true });
    await p.waitForTimeout(800);
  }

  const rows = p.locator('[role="treeitem"]:not([aria-expanded])');
  const n = Math.min(await rows.count(), 8);

  for (let i = 0; i < n; i++) {
    await rows.nth(i).click({ force: true });
    await p.waitForTimeout(2500);

    if ((await p.locator("button[data-turn-process]").count()) > 0) {
      // Scrolled to the top, a conversation longer than the screen shows dsh's Back to bottom
      // button, which the to-bottom probe waits on; a short one skips that probe.
      await p.evaluate(() => {
        const scroller = document.querySelector("[data-conversation-scroll]");

        if (scroller) {
          scroller.scrollTop = 0;
        }
      });
      await p.waitForTimeout(800);

      return true;
    }
  }

  return false;
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const token = process.argv[2];
  const b = await launch();

  const p = await (
    await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" })
  ).newPage();

  await p.goto(dshUrl(token), { waitUntil: "load" });
  await p.waitForTimeout(3000);
  await openFinishedSession(p);
  const results = await contractOnPage(p);
  console.log(contractLines(results).join("\n"));
  await b.close();
  process.exit(contractMisses(results).length > 0 ? 1 : 0);
}
