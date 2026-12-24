import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UsageCredits, UsageMemo } from "./usage.js";
import {
  backoffMs,
  createUsageReader,
  extraUsageOn,
  parseUsageMemo,
  parseBreakdownCache,
  parseUsageBreakdown,
  readUsage,
  registerUsageRoute,
  limitStanding,
  stillLimitedUntil,
  usageCredits,
  usageWindows,
} from "./usage.js";
import { tempDir } from "./test-tmp.js";
import { setTimeout as sleep } from "node:timers/promises";
import { fakePluginContext, objectOf, serveRoutes } from "./test-context.js";
import type { RouteHandler } from "./test-context.js";

/** Poll `cond` every 5 ms for up to 2 s; a fixed sleep flakes under a loaded suite. */
async function until(cond: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400 && !(await cond()); i++) {
    await sleep(5);
  }
}

// The endpoint names a slightly different instant on every read; both land on the same minute.
assert.deepEqual(
  usageWindows({
    limits: [
      { kind: "session", percent: 1, resets_at: "2026-09-29T16:59:59.602055+00:00" },
      { kind: "weekly_all", percent: 1, resets_at: "2026-09-29T17:00:00.246990+00:00" },
    ],
  }).map((x) => x.resetsAt),
  [Date.parse("2026-09-29T17:00:00Z"), Date.parse("2026-09-29T17:00:00Z")],
);

// limits shape: session + weekly + scoped model rows, a repeated kind taking the first only.
// `is_active` is deliberately not a filter: the endpoint sends false for windows that are running,
// so a row carrying it false is read like any other.
const w = usageWindows({
  limits: [
    { kind: "session", percent: 34.4, resets_at: "2026-09-05T12:00:00Z", is_active: false },
    { kind: "weekly_all", percent: 12, resets_at: 1_800_000_000, is_active: false },
    {
      kind: "weekly_scoped",
      percent: 140,
      is_active: true,
      scope: { model: { display_name: "Opus" } },
    },
    { kind: "weekly_scoped", percent: 5, is_active: false, scope: { surface: "code" } },
    { kind: "session", percent: 99 },
    { kind: "opus_daily", percent: 7, resets_at: null },
  ],
});

assert.deepEqual(
  w.map((x) => [x.label, x.usedPercent, x.resetsAt]),
  [
    ["5-hour", 34.4, Date.parse("2026-09-05T12:00:00Z")],
    ["Weekly", 12, 1_800_000_000_000],
    ["Opus weekly", 100, null],
    ["code weekly", 5, null],
    ["Opus daily", 7, null],
  ],
);

// The API's own grade and a scoped window's model name pass through; a window without them has neither.
{
  const graded = usageWindows({
    limits: [
      { kind: "weekly_all", percent: 74, severity: "normal" },
      {
        kind: "weekly_scoped",
        percent: 100,
        severity: "critical",
        scope: { model: { id: null, display_name: "Fable" }, surface: null },
      },
      { kind: "weekly_scoped", percent: 5, scope: { surface: "code" } },
    ],
  });

  assert.deepEqual(
    graded.map((x) => [x.label, x.severity, x.model]),
    [
      ["Weekly", "normal", undefined],
      ["Fable weekly", "critical", "Fable"],
      ["code weekly", undefined, undefined],
    ],
  );
}

// legacy shape
assert.deepEqual(usageWindows({ five_hour: { utilization: 50, resets_at: null }, seven_day: {} }), [
  { label: "5-hour", kind: "session", usedPercent: 50, resetsAt: null },
]);

assert.deepEqual(usageWindows(null), []);

assert.deepEqual(usageWindows({ limits: "nope" }), []);

// A fake login in a scratch home, so these reads never touch this box's own credentials: with the
// box logged out they stopped at "needs a Claude Code login" before the fake fetch was ever called.
const home = tempDir("omc-usage-");

writeFileSync(
  join(home, ".credentials.json"),
  JSON.stringify({
    claudeAiOauth: { accessToken: "sk-ant-your-token-here", expiresAt: Date.now() + 3_600_000 },
  }),
);

// A scratch home with no login in it.
const loggedOut = tempDir("omc-usage-none-");

// readUsage never throws
const dead = await readUsage(async () => {
  throw new Error("ECONNREFUSED");
}, home);

assert.equal(dead.ok, false);

// a 429 surfaces retryAfterMs from the header (seconds), so the route can back off
const limited = await readUsage(
  async () => ({
    status: 429,
    headers: { get: (n: string) => (n === "retry-after" ? "120" : null) },
    json: async () => ({}),
  }),
  home,
);

assert.equal(limited.ok, false);

assert.equal(!limited.ok && limited.retryAfterMs, 120_000);

// a 429 with no header still backs off at the floor (60s), never 0
const noHeader = await readUsage(async () => ({ status: 429, json: async () => ({}) }), home);

assert.equal(!noHeader.ok && noHeader.retryAfterMs, 60_000);

// The other statuses: each is an error row with its own reason, a body that is not JSON included,
// and an empty 200 is a readable reply with nothing in it.
{
  const reply = (status: number, json: () => Promise<object> = async () => ({})) =>
    readUsage(async () => ({ status, json }), home);

  assert.deepEqual(await reply(401), {
    ok: false,
    loggedOut: true,
    error: "login expired: log in again under Settings, Oh My Claude, Boxes",
  });
  assert.deepEqual(await reply(503), {
    ok: false,
    error: "Anthropic answered with an error (HTTP 503)",
  });

  const html = await reply(200, async () => {
    throw new SyntaxError("Unexpected token <");
  });

  assert.equal(html.ok, false, "a proxy's HTML page on a 200 is an error row, never a throw");
  const empty = await reply(200);
  assert.ok(empty.ok);
  assert.deepEqual(empty.ok && empty.windows, []);
  assert.equal(empty.ok && empty.extraUsage, false);
  // No login at all stops before any request.
  let called = false;

  const none = await readUsage(async () => {
    called = true;

    return { status: 200, json: async () => ({}) };
  }, loggedOut);

  assert.equal(none.ok, false);
  assert.equal(called, false, "no request without a login");

  // A login whose token ran out is not a missing one: Claude renews it by itself.
  const over = tempDir("omc-usage-over-");
  const login = { accessToken: "made-up", refreshToken: "made-up", expiresAt: Date.now() - 1000 };
  writeFileSync(join(over, ".credentials.json"), JSON.stringify({ claudeAiOauth: login }));
  const ran = await readUsage(async () => ({ status: 200, json: async () => ({}) }), over);
  assert.ok(!ran.ok && ran.ranOut && !ran.loggedOut);
}

// Minute rounding of resets_at against the limit-wait re-check: a reset at 17:00:29 reads as
// 17:00:00, so a re-check at 17:00:05 finds the window's reset passed and nothing blocks, 24 s
// before the real reset. Pinned as current behaviour: a fix to the early wake flips the second
// assertion on purpose.
{
  const real = Date.parse("2026-11-10T17:00:29Z");

  const [win] = usageWindows({
    limits: [{ kind: "session", percent: 100, resets_at: real / 1000 }],
  });

  assert.equal(win?.resetsAt, Date.parse("2026-11-10T17:00:00Z"), "rounded to the nearest minute");

  const full = {
    ok: true as const,
    fetchedAt: 0,
    windows: win ? [win] : [],
    extraUsage: false,
    credits: { enabled: false, capped: false, canPurchase: false },
  };

  assert.equal(stillLimitedUntil(full, Date.parse("2026-11-10T17:00:05Z")), undefined);
  // Seconds and milliseconds both read as the same instant.
  const [ms] = usageWindows({ limits: [{ kind: "session", percent: 1, resets_at: real }] });
  assert.equal(ms?.resetsAt, win?.resetsAt);
}

// still at the cap: the latest reset among full windows; nothing when all have room, expired, or unreadable
{
  const now = 1_000_000;

  const win = (usedPercent: number, resetsAt: number | null) => ({
    label: "w",
    usedPercent,
    resetsAt,
  });

  const ok = (windows: Array<any>) => ({ ok: true as const, fetchedAt: now, windows });
  assert.equal(
    stillLimitedUntil(ok([win(100, now + 5000), win(100, now + 9000)]), now),
    now + 9000,
  );
  const fable = { ...win(100, now + 9000), model: "Fable" };
  assert.equal(stillLimitedUntil(ok([fable]), now, "claude-opus-5-6"), undefined);
  assert.equal(stillLimitedUntil(ok([fable]), now, "claude-fable-5-2"), now + 9000);
  assert.equal(stillLimitedUntil(ok([win(99, now + 5000)]), now), undefined);
  /** What a wait for `resetAt` asks for. */
  const near = (resetAt: number) => ({ resetAt, percent: 90 });
  // The refusal named this reset: figures a little behind still show that limit.
  assert.equal(stillLimitedUntil(ok([win(99, now + 5000)]), now, undefined, near(now)), now + 5000);
  assert.equal(stillLimitedUntil(ok([win(3, now + 5000)]), now, undefined, near(now)), undefined);
  assert.equal(stillLimitedUntil(ok([win(99, now + 5e6)]), now, undefined, near(now)), undefined);
  assert.equal(stillLimitedUntil(ok([win(100, now - 1)]), now), undefined);
  // A session not loaded yet names no model: a nearly full week of one may be what it waits for.
  const soon = Date.now() + 5000;
  const week = { ...win(99, soon), model: "Fable" };
  assert.equal(limitStanding(ok([week]), undefined, near(soon)), "unknown");
  assert.equal(limitStanding(ok([week]), undefined), "open");
  assert.equal(limitStanding(ok([week]), "claude-fable-5-2", near(soon)), soon);
  assert.equal(limitStanding(ok([week]), "claude-opus-5-6", near(soon)), "open");
  assert.equal(
    limitStanding({ ...ok([week]), extraUsage: true }, undefined, near(soon)),
    "unknown",
  );
  assert.equal(stillLimitedUntil(ok([win(100, null)]), now), undefined);
  assert.equal(stillLimitedUntil({ ok: false, error: "x" }, now), undefined);
  assert.equal(
    stillLimitedUntil({ ...ok([win(100, now + 5000)]), extraUsage: true }, now),
    undefined,
  );
  assert.equal(
    extraUsageOn({ extra_usage: { is_enabled: true, spend_limit_reached: false } }),
    true,
  );
  assert.equal(
    extraUsageOn({ extra_usage: { is_enabled: true, spend_limit_reached: true } }),
    false,
  );
  assert.equal(extraUsageOn({ extra_usage: { is_enabled: false, user_disabled: true } }), false);
  assert.equal(extraUsageOn({}), false);
  console.log("still-limited ok");
}

// credits, as the ✻ popover row reads them
{
  const disclaimer =
    "Usage credits cover you when you hit your plan limits. [Learn more](https://support.claude.com/articles/12429409)";

  // the live payload with credits off: zero spent, no limit, purchase not offered
  const off: UsageCredits = usageCredits({
    extra_usage: {
      is_enabled: false,
      monthly_limit: null,
      used_credits: null,
      user_disabled: true,
      spend_limit_reached: false,
      credits_ever_enabled: true,
    },
    spend: {
      used: { amount_minor: 0, currency: "USD", exponent: 2 },
      limit: null,
      percent: 0,
      severity: "normal",
      enabled: false,
      cap: null,
      disclaimer,
      can_purchase_credits: false,
      can_toggle: false,
    },
  });

  assert.deepEqual(off, { enabled: false, capped: false, canPurchase: false, note: disclaimer });

  // on with a cap: both amounts formatted from the payload's own currency and exponent
  const on = usageCredits({
    spend: {
      enabled: true,
      used: { amount_minor: 120, currency: "USD", exponent: 2 },
      limit: { amount_minor: 2500, currency: "USD", exponent: 2 },
      disclaimer,
      can_purchase_credits: true,
    },
  });

  assert.deepEqual(on, {
    enabled: true,
    capped: false,
    used: "$1.20",
    limit: "$25.00",
    canPurchase: true,
    note: disclaimer,
  });

  // `cap` stands in when no `limit` is set, and a currency other than the dollar keeps its symbol
  assert.equal(
    usageCredits({
      spend: {
        enabled: true,
        used: { amount_minor: 5, currency: "EUR", exponent: 2 },
        cap: {
          amount_minor: 1000,
          currency: "EUR",
          exponent: 2,
        },
      },
    }).limit,
    "€10.00",
  );

  // the cap reached, from the legacy flag and from the numbers alone
  assert.equal(usageCredits({ extra_usage: { spend_limit_reached: true } }).capped, true);
  assert.equal(
    usageCredits({
      spend: {
        enabled: true,
        used: { amount_minor: 2500, currency: "USD", exponent: 2 },
        limit: { amount_minor: 2500, currency: "USD", exponent: 2 },
      },
    }).capped,
    true,
  );

  // a payload old enough to carry only `extra_usage`: state without amounts
  assert.deepEqual(
    usageCredits({ extra_usage: { is_enabled: true, spend_limit_reached: false } }),
    {
      enabled: true,
      capped: false,
      canPurchase: false,
    },
  );
  assert.deepEqual(usageCredits(null), { enabled: false, capped: false, canPurchase: false });

  // the consequence: credits covering a full window still stop the limit wait from arming, and a
  // reached cap still arms it, whichever block the payload states them in
  const now = 2_000_000;
  const full = [{ label: "5-hour", usedPercent: 100, resetsAt: now + 7000 }];

  const reply = (payload: unknown) => ({
    ok: true as const,
    fetchedAt: now,
    windows: full,
    extraUsage: extraUsageOn(payload),
  });

  assert.equal(stillLimitedUntil(reply({ spend: { enabled: true } }), now), undefined);
  assert.equal(stillLimitedUntil(reply({ spend: { enabled: false } }), now), now + 7000);
  assert.equal(
    stillLimitedUntil(reply({ extra_usage: { is_enabled: true, spend_limit_reached: true } }), now),
    now + 7000,
  );
  console.log("credits ok");
}

console.log("usage ok");

// /usage breakdown: parse the CLI's own text (2.1.x) into windows and driver groups.
{
  const text = [
    "You are currently using your subscription to power your Claude Code usage",
    "",
    "Current session: 6% used · resets Sep 19, 3am (America/New_York)",
    "Current week (all models): 53% used · resets Sep 22, 1pm (America/New_York)",
    "Current week (Fable): 84% used · resets Sep 22, 1pm (America/New_York)",
    "",
    "What's contributing to your limits usage?",
    "Approximate, based on local sessions on this machine — does not include other devices or claude.ai. Behaviors are independent characteristics, not a breakdown.",
    "",
    "Last 24h · 1195 requests · 29 sessions",
    "  91% of your usage was at >150k context",
    "  60% of your usage came from sessions active for 8+ hours",
    "  Top skills: /local-subagent 10%, /unslop 3%, /design-pass 1%",
    "  Top MCP servers: plugin:context-mode:context-mode 16%, dsh 13%",
    "",
    "Last 7d · 9432 requests · 154 sessions",
    "  77% of your usage was at >150k context",
    "  54% of your usage came from sessions active for 8+ hours",
    "  Top skills: /local-subagent 10%, /unslop 3%, /impeccable 2%, /codebase-design 2%, /divi5-skill 1%",
    "  Top MCP servers: dsh 11%, plugin:context-mode:context-mode 11%",
  ].join("\n");

  const wins = parseUsageBreakdown(text);
  assert.equal(wins.length, 2, "two windows parsed");
  const [day, week] = wins;

  if (!day || !week) {
    throw new Error("expected two windows");
  }

  assert.equal(week.label, "Last 7d", "second window label");
  assert.equal(week.requests, 9432, "7d requests");
  assert.equal(week.sessions, 154, "7d sessions");
  assert.deepEqual(
    week.groups.map((g) => g.label),
    ["Skills", "MCP servers"],
    "7d group labels, Title-cased",
  );
  const [skills, mcp] = week.groups;

  if (!skills || !mcp) {
    throw new Error("expected two groups");
  }

  assert.deepEqual(
    skills.drivers,
    [
      { name: "/local-subagent", pct: 10 },
      { name: "/unslop", pct: 3 },
      { name: "/impeccable", pct: 2 },
      { name: "/codebase-design", pct: 2 },
      { name: "/divi5-skill", pct: 1 },
    ],
    "7d skills drivers",
  );
  assert.deepEqual(
    mcp.drivers,
    [
      { name: "dsh", pct: 11 },
      { name: "plugin:context-mode:context-mode", pct: 11 },
    ],
    "7d MCP-server drivers",
  );
  // A behaviour line ("91% of your usage was at >150k context") makes no group.
  assert.equal(day.label, "Last 24h", "first window label");
  assert.equal(day.groups.length, 2, "24h has only the two Top groups, not the behaviour lines");
  assert.deepEqual(
    day.behaviours,
    [
      "91% of your usage was at >150k context",
      "60% of your usage came from sessions active for 8+ hours",
    ],
    "both behaviour sentences are kept verbatim, beside the groups rather than among them",
  );
  // Unrecognised text yields no windows, which the caller degrades to an empty section.
  assert.deepEqual(parseUsageBreakdown("nothing here"), [], "unknown text yields no windows");
}

assert.deepEqual(
  parseUsageBreakdown("Last 7d · 12 requests · 3 sessions\n"),
  [],
  "a window with no Top rows is dropped, not shown empty",
);

console.log("usage-breakdown ok");

// The breakdown cache on disk is read by shape, not trusted by a version number. It has already
// crashed the panel once: a file written before the parser learned to keep the behaviour sentences
// was read by code that expected them. Each case below is a file the reader must refuse rather
// than serve, and refusing means the next open reads fresh.
{
  const reply = (windows: Array<unknown>) => ({ ok: true, fetchedAt: 1, windows });

  const window = {
    label: "Last 7d",
    requests: 10,
    sessions: 2,
    behaviours: ["78% of your usage was at >150k context"],
    groups: [{ label: "MCP servers", drivers: [{ name: "dsh", pct: 12 }] }],
  };

  const good = JSON.stringify({ entries: { box: { at: 1, reply: reply([window]) } } });

  const windowsOf = (file: string) => {
    const r = parseBreakdownCache(file)?.box?.reply;

    return r?.ok === true ? r.windows : undefined;
  };

  assert.equal(windowsOf(good)?.length, 1, "a well-formed file is read");

  // The file that crashed the panel: written before the behaviour field existed. It is read, and
  // the missing list comes back empty rather than absent, which is what makes it safe: the crash
  // was a `.map` on a list that was not there, and an empty list renders nothing.
  const { behaviours: _dropped, ...older } = window;
  const olderFile = JSON.stringify({ entries: { box: { at: 1, reply: reply([older]) } } });
  assert.deepEqual(
    windowsOf(olderFile)?.[0]?.behaviours,
    [],
    "an old file's missing list reads as empty, so nothing downstream can call .map on undefined",
  );
  assert.equal(parseBreakdownCache('{"entries": {"box": '), undefined, "a torn write is refused");
  // The validator would pass this entry as `{ at: 1, reply: {} }`; the reader must not serve it.
  assert.deepEqual(
    parseBreakdownCache(JSON.stringify({ entries: { box: { at: 1 } } })),
    {},
    "an entry with no reply is dropped rather than served as one",
  );
  assert.equal(parseBreakdownCache("not json"), undefined, "a file that is not JSON is refused");
  // A reply present but not ok must never be seeded as a real one. Measured: the validator rejects
  // `ok: false` outright, and it does not fill a missing `ok` in as true, so the hand check drops
  // that one. Either way nothing reaches the fold that is not a successful read.
  const withReply = (r: unknown) => JSON.stringify({ entries: { box: { at: 1, reply: r } } });
  assert.equal(
    parseBreakdownCache(withReply({ ok: false, error: "spawn failed" })),
    undefined,
    "a failed reply on disk is refused",
  );
  assert.deepEqual(
    parseBreakdownCache(withReply({ fetchedAt: 1, windows: [window] })),
    {},
    "a reply with no ok flag is dropped, not promoted to a success",
  );
}

console.log("breakdown-cache ok");

// The route's reader: one endpoint read per cache life, the last good reply and the backoff on disk,
// and the last good reply (flagged stale) instead of an error while the endpoint is limited.
{
  const dir = tempDir("omc-usage-memo-");
  const file = join(dir, "usage-plan.json");
  let clock = 1_000_000;
  let calls = 0;
  let mode: "ok" | "limited" | "down" = "ok";

  const fake = async () => {
    calls++;

    if (mode === "limited") {
      return { status: 429, headers: { get: () => null }, json: async () => ({}) };
    }

    if (mode === "down") {
      throw new Error("ECONNREFUSED");
    }

    return {
      status: 200,
      json: async () => ({ limits: [{ kind: "session", percent: 40, resets_at: 1_900_000_000 }] }),
    };
  };

  const reader = () => createUsageReader(file, fake, () => clock);

  /** The `limitedUntil` the background save last put on disk for `home`: undefined before the
   *  first save lands, so a poll can wait for it. */
  const onDisk = (): number | undefined => {
    try {
      const entry = objectOf(objectOf(JSON.parse(readFileSync(file, "utf8"))).entries)[home];
      const until = objectOf(entry).limitedUntil;

      return typeof until === "number" ? until : undefined;
    } catch {
      return undefined;
    }
  };

  const first = reader();
  // many tabs asking at once share one read; later asks inside the cache life read nothing
  const all = await Promise.all([first(home), first(home), first(home)]);
  assert.equal(calls, 1);
  assert.ok(all.every((r) => r.ok && !r.stale));
  clock += 60_000;
  await first(home);
  assert.equal(calls, 1);
  await until(() => onDisk() !== undefined);

  // a restart (new reader, same file) with the endpoint limited: last good figures, not an error
  mode = "limited";
  clock += 10 * 60_000;
  const second = reader();
  const stale = await second(home);
  assert.equal(calls, 2);
  assert.ok(stale.ok && stale.stale === true && stale.windows.length === 1);
  // inside the backoff the endpoint is not touched, however often it is asked
  await second(home);
  await second(home);
  assert.equal(calls, 2);
  await until(() => (onDisk() ?? 0) > 0);

  // the backoff deadline survived a second restart too
  const third = reader();
  const still = await third(home);
  assert.equal(calls, 2);
  assert.ok(still.ok && still.stale === true);

  // after the deadline it tries again, and a success clears the limit and the staleness
  mode = "ok";
  clock += 60 * 60_000;
  const back = await third(home);
  assert.equal(calls, 3);
  assert.ok(back.ok && back.stale === undefined);
  await until(() => onDisk() === 0);
  assert.equal(onDisk(), 0);

  // any failure with a good reply known shows it, stale; another login's figures are never lent
  mode = "down";
  clock += 10 * 60_000;
  const failed = await third(home);
  assert.ok(failed.ok && failed.stale === true);
  // a failure is remembered for a minute, so polls inside it do not reach the endpoint
  const before = calls;
  clock += 30_000;
  await third(home);
  assert.equal(calls, before);
  clock += 31_000;
  await third(home);
  assert.equal(calls, before + 1);
  const other = await third(join(dir, "other-home"));
  assert.equal(other.ok, false);

  // a box logged out since: its old figures are not shown, the missing login is
  mode = "ok";
  const leaving = tempDir("omc-usage-leaving-");
  const creds = join(leaving, ".credentials.json");
  writeFileSync(creds, readFileSync(join(home, ".credentials.json")));
  assert.ok((await third(leaving)).ok);
  rmSync(creds);
  clock += 10 * 60_000;
  const loggedOut = await third(leaving);
  assert.ok(!loggedOut.ok && loggedOut.error === "needs a Claude Code login");
  mode = "down";

  // nothing known: the error is all there is
  const fresh = createUsageReader(
    join(dir, "none.json"),
    async () => ({
      status: 429,
      headers: { get: () => null },
      json: async () => ({}),
    }),
    () => clock,
  );

  const bare = await fresh(home);
  assert.match(bare.ok ? "" : bare.error, /^Anthropic limits how often/);

  // repeated 429s back off longer, up to a ceiling; a long Retry-After wins
  assert.equal(backoffMs(undefined, 1), 60_000);
  assert.equal(backoffMs(60_000, 3), 240_000);
  assert.equal(backoffMs(60_000, 20), 15 * 60_000);
  assert.equal(backoffMs(3_600_000, 1), 3_600_000);

  // saves run one at a time, so a slow first write cannot land over the newer second one
  {
    const second = tempDir("omc-usage-second-");
    writeFileSync(join(second, ".credentials.json"), readFileSync(join(home, ".credentials.json")));
    let disk = "";
    let writes = 0;
    let landed = 0;

    const slowFirst = async (_file: string, value: unknown) => {
      const text = JSON.stringify(value);
      await sleep(writes++ === 0 ? 50 : 0);
      disk = text;
      landed++;
    };

    const ok = async () => ({
      status: 200,
      json: async () => ({ limits: [{ kind: "session", percent: 1, resets_at: 1_900_000_000 }] }),
    });

    const both = createUsageReader(join(dir, "order.json"), ok, () => clock, slowFirst);
    await Promise.all([both(home), both(second)]);

    await until(() => landed > 1);

    assert.equal(writes, 2);
    // every login's reply, not just the slow first write's snapshot (which predates the second reply)
    const onDisk: Record<string, UsageMemo> = JSON.parse(disk).entries;
    assert.ok(onDisk[home]?.reply && onDisk[second]?.reply);
  }

  // a damaged file is no memo, not a crash
  assert.equal(parseUsageMemo("{not json"), undefined);
  assert.equal(parseUsageMemo('{"entries":[]}'), undefined);
  assert.deepEqual(parseUsageMemo('{"entries":{"h":{"reply":{"ok":false},"limitedUntil":5}}}'), {
    h: { at: 0, limitedUntil: 5, strikes: 0 },
  });
  console.log("usage reader ok");
}

/** Mounts the usage route on a host double with `identity` and the route options, and serves it
 *  over a loopback socket. The route reads the injected host's webServer and effect, nothing more. */
const mountUsage = async (
  identity: Parameters<typeof registerUsageRoute>[2],
  options?: Parameters<typeof registerUsageRoute>[3],
) => {
  let handler: RouteHandler | undefined;

  const host = fakePluginContext({
    webServer: {
      port: 0,
      register: (route) => {
        handler = route.handler;

        return () => {};
      },
    },
    effect: (fn) => {
      fn();
    },
  });

  registerUsageRoute(
    fakePluginContext({
      inject: (_deps, cb) => {
        cb(host);
      },
    }),
    () => {},
    identity,
    options,
  );

  return serveRoutes(() => handler);
};

/** A usage route's JSON reply, decoded to its `ok` and `history`. */
const usageReply = (text: string) => {
  const body = objectOf(JSON.parse(text));

  return { ok: body.ok, history: body.history };
};

/** An upstream usage answer of `percent` on the weekly window, as a real fetch Response. */
const weeklyAnswer = (percent: number, resetsAt: number) =>
  new Response(
    JSON.stringify({
      limits: [{ kind: "weekly_all", percent, resets_at: new Date(resetsAt).toISOString() }],
    }),
    { status: 200 },
  );

// dsh checks the login cookie before a plugin route runs; the route answers a wrong method itself.
{
  const { send } = await mountUsage(async () => ({ host: "h", email: null }));

  assert.equal((await send("POST", "/dsh-oh-my-claude/usage")).status, 405, "GET only");
  console.log("usage route method ok");
}

// The usage route folds a fresh reply into the login's history and sends the ended windows back,
// and records nothing for a box whose CLI names no email. A new block: the reply, the history file,
// its mode and the login key are what is checked here.
{
  const { existsSync, statSync, writeFileSync: put } = await import("node:fs");
  const home = tempDir("omc-history-");
  put(
    join(home, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "t", expiresAt: Date.now() + 3_600_000 } }),
  );
  const resetsAt = Date.now() + 86_400_000;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => weeklyAnswer(17, resetsAt);

  /** Mounts a fresh usage route whose identity names `email`, GETs it once and answers the body. */
  const get = async (email: string | null) => {
    const { send } = await mountUsage(async () => ({ host: "h", email }), {
      home,
      realHome: home,
    });

    return usageReply((await send("GET", "/dsh-oh-my-claude/usage")).text);
  };

  const file = join(process.env.DSH_OMC_STATE_DIR ?? "", "usage-history.json");
  const anonymous = await get(null);
  assert.equal(anonymous.ok, true);
  assert.equal(anonymous.history, undefined, "no email, no history");
  await sleep(50);
  assert.equal(existsSync(file), false, "no email, nothing written");
  const reply = await get("a@example.com");
  globalThis.fetch = realFetch;
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.history, { weekly: [] }, "a fresh login has a series and nothing ended");

  // The file lands under the login's email, written in the background, readable by the owner only.
  for (let i = 0; i < 200 && !existsSync(file); i++) {
    await sleep(5);
  }

  const saved = objectOf(JSON.parse(readFileSync(file, "utf8")));

  assert.deepEqual(Object.keys(objectOf(saved.logins)), ["a@example.com"]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  console.log("usage route history ok");
}

// A login change on a box: the usage memo still holds the old login's reading for CACHE_MS, and
// that reading must not be filed under the new email.
{
  const home = tempDir("omc-history-switch-");
  writeFileSync(
    join(home, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "t", expiresAt: Date.now() + 3_600_000 } }),
  );
  const resetsAt = Date.now() + 86_400_000;
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches++;

    return weeklyAnswer(40, resetsAt);
  };

  let email = "old@example.com";
  const { send } = await mountUsage(async () => ({ host: "h", email }), { home, realHome: home });

  /** GETs the mounted route once and answers the parsed body. */
  const get = async () => usageReply((await send("GET", "/dsh-oh-my-claude/usage")).text);

  await get();
  email = "new@example.com";
  const after = await get();
  globalThis.fetch = realFetch;
  assert.equal(fetches, 1, "the second read came from the memo");
  assert.deepEqual(after.history, {}, "the old login's reading is not filed under the new email");
  console.log("usage route login switch ok");
}
