// Dev-only check: a double click never goes through a confirm or sends a request twice, and a
// Compact that dsh refuses says so. Every request it counts is answered here, so nothing on the
// box is ended or removed. Point PLAYWRIGHT_ROOT at any project that has Playwright and DSH_ORIGIN
// at a dsh with one idle Claude session.
// Usage: bun tools/playwright/double-click.ts <token> <session title>
import assert from "node:assert/strict";
import { dshUrl, launch } from "./pw.js";
import type { JsonDoc } from "./pw.js";

const [token, title = ""] = process.argv.slice(2);
const b = await launch();
const p = await b.newPage({ viewport: { width: 1400, height: 900 }, colorScheme: "dark" });

/** The paths of the counted requests, in the order they were sent. */
const sent: Array<string> = [];

/** Answers a path from here, a beat late, as a busy box would. */
const answer = (path: string, json: JsonDoc) =>
  p.route(new RegExp(`/dsh-oh-my-claude/${path}(\\?.*)?$`), async (route) => {
    sent.push(path);
    await new Promise((done) => {
      setTimeout(done, 400);
    });
    await route.fulfill({ json });
  });

/** One made-up process row for the list. */
const row = (sessionId: string, state: string) => ({
  sessionId,
  title: sessionId,
  box: "",
  state,
  ageMs: 1000,
  startedAt: 1,
  idleMs: 0,
  subagent: false,
  keeper: false,
});

await answer("claude-processes", {
  ok: true,
  rows: [row("working", "busy"), row("idle-a", "idle"), row("idle-b", "idle")],
  memAvailable: false,
  memory: { free: 1, total: 2 },
});

await answer("claude-processes/end", { ok: true });

await answer("claude-processes/end-idle", { ok: true, ended: 2 });

await answer("skills", {
  skills: [{ name: "sample", scope: "user", path: "/sample/SKILL.md", description: "A sample" }],
});

await answer("skills/remove", { live: false });

await answer("live-tasks", {
  ok: true,
  tasks: [{ id: "t1", description: "sample task", backgrounded: true, status: "running", at: 1 }],
});

await answer("live-tasks/stop", { ok: true });

await answer("context", { ok: true, percentage: 92, totalTokens: 184_000 });

await answer("compact", { ok: false, error: "session not reachable" });

await p.goto(dshUrl(token), { waitUntil: "load" });

await p.waitForTimeout(2500);

await p.getByText(title).first().click();

await p.waitForTimeout(3500);

const failures: Array<string> = [];

/** Records a failed expectation and goes on, so one run names every broken step. */
const expect = (what: string, got: string, want: string) => {
  console.log(`${got === want ? "ok  " : "FAIL"} ${what}: ${got}`);

  if (got !== want) {
    failures.push(what);
  }
};

/** How many times a path was asked for. */
const count = (path: string) => String(sent.filter((s) => s === path).length);

await p.locator("[data-omc-compact-now]").dblclick();

await p.waitForTimeout(1200);

expect("double click on Compact", count("compact"), "1");

expect(
  "the refused Compact says so",
  String(await p.locator('[data-omc-compact-card] [role="alert"]').count()),
  "1",
);

await p.locator("[data-omc-panel-trigger]").first().click();

await p.waitForTimeout(500);

await p.locator("#omc-tab-Diagnostics").click();

await p.waitForTimeout(1200);

await p.locator('[data-omc-claude-process-end="working"]').dblclick();

await p.waitForTimeout(900);

expect("double click on End of a working session", count("claude-processes/end"), "0");

await p.locator("[data-omc-claude-processes-end-idle]").dblclick();

await p.waitForTimeout(900);

expect("double click on End all idle", count("claude-processes/end-idle"), "1");

await p.locator("#omc-tab-Tasks").click();

await p.waitForTimeout(1200);

await p.locator("[data-omc-live-task-stop]").dblclick();

await p.waitForTimeout(900);

expect("double click on Stop", count("live-tasks/stop"), "1");

await p.locator("#omc-tab-Skills").click();

await p.waitForTimeout(1200);

const remove = p.locator('#omc-tabpanel button[aria-label*="sample"]').last();

await remove.dblclick();

await p.waitForTimeout(900);

expect("double click on Remove", count("skills/remove"), "0");

await remove.click();

await p.waitForTimeout(900);

expect("one more click after it", count("skills/remove"), "1");

await b.close();

assert.deepEqual(failures, []);
