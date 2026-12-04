// Dev-only check: how much restyling a running Claude turn costs the page, and whether any of it
// is the `:has()` re-check that a replaced text node sets off. Opens the running session (PW_SESSION
// names its row, else the first row dsh labels Running), traces 4 s with Chrome's style-invalidation
// tracking, and prints the restyle count, the elements restyled and the `:has()` invalidations.
// Exits 1 when any `:has()` invalidation came from script: on 2026-12-04 the spinner's
// `textContent` writes set off about 400 a second, each restyling a whole chat item of some 220
// elements. Point PLAYWRIGHT_ROOT at any project with Playwright installed; arg 1 is the dsh launch
// token.
import { dshUrl, launch } from "./pw.js";
import type { TraceEvent } from "./pw.js";

const [token] = process.argv.slice(2);
const name = process.env.PW_SESSION;
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });
const p = await ctx.newPage();

await p.goto(dshUrl(token), { waitUntil: "load" });

await p.waitForTimeout(5000);

const rows = p.locator('[role="treeitem"]');

const row = name
  ? rows.filter({ hasText: name }).first()
  : rows.filter({ hasText: /Running|运行中/ }).first();

if ((await row.count()) === 0) {
  await b.close();

  throw new Error("no running Claude session to trace");
}

await row.click({ force: true });

await p.waitForTimeout(6000);

const cdp = await ctx.newCDPSession(p);
const events: Array<TraceEvent> = [];

cdp.on("Tracing.dataCollected", (payload) => {
  events.push(...payload.value);
});

const complete = new Promise<void>((done) => {
  cdp.once("Tracing.tracingComplete", () => done());
});

await cdp.send("Tracing.start", {
  traceConfig: {
    includedCategories: [
      "devtools.timeline",
      "disabled-by-default-devtools.timeline.invalidationTracking",
      "disabled-by-default-devtools.timeline.stack",
    ],
  },
});

await p.waitForTimeout(4000);

await cdp.send("Tracing.end");

await complete;

let restyles = 0;
let elements = 0;
let fromScript = 0;

for (const e of events) {
  if (e.name === "UpdateLayoutTree" && e.ph === "X") {
    restyles += 1;
    elements += e.args?.elementCount ?? 0;
  }

  const data = e.args?.data;

  // A `:has()` invalidation names the pseudo it changed; one with a stack came from script.
  if (
    e.name === "ScheduleStyleInvalidationTracking" &&
    data?.changedPseudo === "has" &&
    (data.stackTrace?.length ?? 0) > 0
  ) {
    fromScript += 1;
  }
}

console.log(`restyles ${restyles} in 4 s, ${elements} elements, :has() from script ${fromScript}`);

await b.close();

process.exitCode = fromScript > 0 ? 1 : 0;
