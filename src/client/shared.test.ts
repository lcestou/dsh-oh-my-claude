// Offline self-check for the login mask: every surface that names the account runs through it.
import assert from "node:assert/strict";
import type { ClientCtx } from "./shared.js";
import {
  claudeProviderOf,
  groupSkillsByScope,
  maskEmail,
  numberOr,
  openHere,
  openSession,
  openSessionId,
  revive,
  parseSkillCosts,
  resumeCommand,
  retire,
  skillStateFromReply,
  sortSkillCosts,
  whenContextGone,
} from "./shared.js";
import { fakeClientCtx, notFaked } from "../test-context.js";

/** One row of dsh's session list as the client reads it. */
type ListRow = ReturnType<ClientCtx["sessions"]["list"]["getSnapshot"]>["byId"][string];

/** A row's model-selection projection, as dsh flattens it onto the list row. */
type ModelSelection = NonNullable<ListRow["projectionValues"]>["modelSelection"];

/** A model directory whose store answers `current`, and nothing to subscribe to. */
const directory = (
  current: { provider: string; model: string } | null,
): ReturnType<ClientCtx["modelDirectories"]["directoryFor"]> => ({
  store: { subscribe: notFaked("store.subscribe"), getSnapshot: () => ({ current }) },
});

/** dsh's `uiWorkspace` with `openSession` as given; the folder browser is not reached here. */
const workspaceFace = (openSessionFn: (id: string) => void) => ({
  listDirectory: notFaked("uiWorkspace.listDirectory"),
  createDirectory: notFaked("uiWorkspace.createDirectory"),
  openSession: openSessionFn,
});

/** A workspace list with nothing in it and nothing archived. */
const emptyWorkspaces: Partial<ClientCtx["workspaces"]> = {
  list: {
    getSnapshot: () => ({ items: [], archivedSessionIds: [] }),
    subscribe: notFaked("workspaces.list.subscribe"),
  },
};

/** A context whose session list is `byId` and whose directory lookup is `directoryFor`. */
const listed = (
  byId: Record<string, ListRow>,
  directoryFor: ClientCtx["modelDirectories"]["directoryFor"] = notFaked("directoryFor"),
): ClientCtx =>
  fakeClientCtx({
    sessions: { list: { getSnapshot: () => ({ byId }) } },
    modelDirectories: { directoryFor },
  });

assert.equal(maskEmail("someone@example.com"), "s******@example.com");

// Never fewer than three stars, so a short local part does not leak its length.
assert.equal(maskEmail("ab@x.io"), "a***@x.io");

// Not an address: the placeholders these callers pass through are left alone.
assert.equal(maskEmail("logged in"), "logged in");

assert.equal(maskEmail("@host"), "@host");

assert.equal(maskEmail(""), "");

// A session the tab has never opened has no model directory — dsh's `directoryFor` throws for it —
// so the provider has to come off the cold list row. dsh's `projectList` flattens the summary's
// projection block onto the row as `projectionValues`, and reading any other shape leaves a Claude
// session looking like a dsh one (the sidebar dot stays blue until the row is clicked).
const coldCtx = (modelSelection: ModelSelection): ClientCtx =>
  listed({ s1: { id: "s1", projectionValues: { modelSelection } } }, () => {
    throw new Error('ui-model-selection: session "s1" resolved no scope');
  });

// `next` is the pending pick; it answers first.
assert.equal(
  claudeProviderOf(coldCtx({ lastUsed: null, next: { provider: "claude-code-nova" } }), "s1"),
  "claude-code-nova",
);

// No pick pending: the last request's header still names the mount.
assert.equal(
  claudeProviderOf(coldCtx({ lastUsed: { provider: "claude-code" }, next: null }), "s1"),
  "claude-code",
);

// A session on another provider is not ours, and neither is a row with no selection at all.
assert.equal(
  claudeProviderOf(coldCtx({ lastUsed: { provider: "deepseek" }, next: null }), "s1"),
  undefined,
);

assert.equal(claudeProviderOf(coldCtx(undefined), "s1"), undefined);

// A pending pick of another provider wins over a Claude turn that already ran: the switch is the
// newer truth, and reading `lastUsed` past it kept the Claude control on a session moved to dsh.
assert.equal(
  claudeProviderOf(
    coldCtx({ lastUsed: { provider: "claude-code" }, next: { provider: "deepseek" } }),
    "s1",
  ),
  undefined,
);

// An opened session has a live model directory, and its current provider is the answer whether or
// not it is Claude: a non-Claude read must not fall through to a stale Claude `lastUsed`.
const liveCtx = (provider: string, modelSelection: ModelSelection): ClientCtx =>
  listed({ s1: { id: "s1", projectionValues: { modelSelection } } }, () =>
    directory({ provider, model: "m" }),
  );

assert.equal(
  claudeProviderOf(
    liveCtx("deepseek", { lastUsed: { provider: "claude-code" }, next: null }),
    "s1",
  ),
  undefined,
);

assert.equal(
  claudeProviderOf(liveCtx("claude-code-nova", { lastUsed: { provider: "deepseek" } }), "s1"),
  "claude-code-nova",
);

/** A tab with session `id` open on `provider` and nothing on its list row. */
const liveCtxFor = (id: string, provider: string): ClientCtx =>
  listed({ [id]: { id } }, () => directory({ provider, model: "m" }));

// After a reconnect dsh resyncs: the directory's `current` is null while the catalog loads and the
// list row arrives before its projections. Unknown keeps the last answer instead of reading as
// "not Claude", which flickered the open session to dsh's blue on a slow link.
const resyncing = (row: ListRow | undefined): ClientCtx =>
  listed(row ? { r1: row } : {}, () => directory(null));

assert.equal(claudeProviderOf(resyncing(undefined), "r1"), undefined, "never seen: no answer");

assert.equal(claudeProviderOf(liveCtxFor("r1", "claude-code"), "r1"), "claude-code");

assert.equal(
  claudeProviderOf(resyncing({ id: "r1" }), "r1"),
  "claude-code",
  "row without projections",
);

assert.equal(claudeProviderOf(resyncing(undefined), "r1"), "claude-code", "row not resent yet");

assert.equal(
  claudeProviderOf(
    resyncing({ id: "r1", projectionValues: { modelSelection: { lastUsed: null, next: null } } }),
    "r1",
  ),
  "claude-code",
  "the projection's empty initial state is not a switch",
);

// A real answer still moves it, both ways.
assert.equal(claudeProviderOf(liveCtxFor("r1", "deepseek"), "r1"), undefined);

assert.equal(
  claudeProviderOf(resyncing({ id: "r1" }), "r1"),
  undefined,
  "a known switch away holds",
);

assert.equal(
  claudeProviderOf(
    resyncing({
      id: "r1",
      projectionValues: {
        modelSelection: { lastUsed: null, next: { provider: "claude-code-nova" } },
      },
    }),
    "r1",
  ),
  "claude-code-nova",
  "a selection on the row answers even while the directory loads",
);

assert.equal(numberOr(5), 5);

assert.equal(numberOr(true), undefined);

assert.equal(numberOr(undefined), undefined);

assert.equal(resumeCommand("abc", undefined), "claude --resume abc");

assert.equal(resumeCommand("abc", "/w/a"), "cd '/w/a' && claude --resume abc");

assert.equal(resumeCommand("abc", "/w/it's"), String.raw`cd '/w/it'\''s' && claude --resume abc`);

assert.equal(resumeCommand("abc", "/w/a", "nova"), "ssh nova \"cd '/w/a' && claude --resume abc\"");

// Which session is on screen: the row the main view retains.
const listCtx = (snapshot: ReturnType<ClientCtx["sessions"]["list"]["getSnapshot"]>): ClientCtx =>
  fakeClientCtx({ sessions: { list: { getSnapshot: () => snapshot } } });

assert.equal(
  openSessionId(
    listCtx({
      byId: {
        s1: { id: "s1", retainedBy: { sidebar: 1 } },
        s2: { id: "s2", retainedBy: { mainView: 1 } },
      },
    }),
  ),
  "s2",
);

// A retention the main view has let go of is not a selection.
assert.equal(openSessionId(listCtx({ byId: { s1: { id: "s1", retainedBy: {} } } })), undefined);

assert.equal(openSessionId(listCtx({ byId: {} })), undefined);

// The same snapshot object is scanned once; a new one (the list changed) is scanned again.
{
  let reads = 0;
  const rows = { a: { id: "a", retainedBy: { mainView: 1 } } };

  const snap = {
    get byId() {
      reads++;

      return rows;
    },
  };

  const ctx = listCtx(snap);
  assert.equal(openSessionId(ctx), "a");
  assert.equal(openSessionId(ctx), "a");
  assert.equal(reads, 1, "one scan per snapshot");
  assert.equal(
    openSessionId(listCtx({ byId: { b: { id: "b", retainedBy: { mainView: 1 } } } })),
    "b",
  );
}

// A new snapshot whose last open row still holds the main view answers that row without walking
// the others: a running turn changes the list several times a second over thousands of rows.
// Once the main view moves, the walk finds the new row.
{
  assert.equal(
    openSessionId(listCtx({ byId: { b: { id: "b", retainedBy: { mainView: 1 } } } })),
    "b",
  );
  let touched = 0;

  const other = {
    id: "z",
    get retainedBy() {
      touched++;

      return {};
    },
  };

  assert.equal(
    openSessionId(listCtx({ byId: { z: other, b: { id: "b", retainedBy: { mainView: 1 } } } })),
    "b",
  );
  assert.equal(touched, 0, "the other rows are not read");
  assert.equal(
    openSessionId(
      listCtx({
        byId: { b: { id: "b", retainedBy: {} }, c: { id: "c", retainedBy: { mainView: 1 } } },
      }),
    ),
    "c",
    "a switch walks the list",
  );
}

// A throw that is not a disposed context answers undefined and leaves the bundle live: the next
// read still works. It used to retire everything until a refresh (owner, 2026-09-22: new sessions
// lost the Claude look after switching languages back and forth).
{
  const flaky = fakeClientCtx({
    sessions: {
      list: {
        getSnapshot: () => {
          throw new Error("store is being rebuilt");
        },
      },
    },
  });

  assert.equal(openSessionId(flaky), undefined);
  assert.equal(
    openSessionId(listCtx({ byId: { s1: { id: "s1", retainedBy: { mainView: 1 } } } })),
    "s1",
    "still live after it",
  );
}

// A disposed context retires; `revive` (what apply runs first) brings the module back.
{
  const dead = fakeClientCtx({
    sessions: {
      list: {
        getSnapshot: () => {
          throw new Error('cannot get required service "sessions" in inactive context');
        },
      },
    },
  });

  assert.equal(openSessionId(dead), undefined);
  assert.equal(
    openSessionId(listCtx({ byId: { s1: { id: "s1", retainedBy: { mainView: 1 } } } })),
    undefined,
    "retired",
  );
  revive();
  assert.equal(
    openSessionId(listCtx({ byId: { s1: { id: "s1", retainedBy: { mainView: 1 } } } })),
    "s1",
    "live again",
  );
}

// Navigation goes through `uiWorkspace`, reached through `ctx.get` so a host without it mounts.
{
  const opened: Array<string> = [];

  const ctx = fakeClientCtx({
    services: {
      uiWorkspace: workspaceFace((id) => {
        opened.push(`uiWorkspace:${id}`);
      }),
    },
  });

  openSession(ctx, "s1");
  assert.deepEqual(opened, ["uiWorkspace:s1"]);
}

// A session that ran on a box is asked for under the folder dsh keeps it in: its transcript names the
// folder on the box, and the route refuses a Windows one (`C:\Users\me\app`).
{
  const asked: Array<unknown> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    asked.push(JSON.parse(typeof init?.body === "string" ? init.body : "null"));

    return new Response("{}");
  };

  const ctx = fakeClientCtx({
    sessions: { list: { getSnapshot: () => ({ byId: { s1: { id: "s1" } } }) } },
    services: { uiWorkspace: workspaceFace(() => {}) },
  });

  const there = String.raw`C:\Users\me\app`;
  await openHere(ctx, { id: "t1", cwd: there, dsh: { id: "s1", cwd: "/state/pc__app" } }, there);
  globalThis.fetch = realFetch;
  assert.deepEqual(asked, [{ cwd: "/state/pc__app", id: "t1" }]);
}

// Restoring an archived session waits for the workspace list to unarchive it before opening:
// dsh clears a main view whose session that list still calls archived.
{
  const events: Array<string> = [];
  let archivedIds = ["s1"];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}");
  setTimeout(() => {
    archivedIds = [];
    events.push("unarchived");
  }, 120);

  const ctx = fakeClientCtx({
    sessions: { list: { getSnapshot: () => ({ byId: { s1: { id: "s1" } } }) } },
    workspaces: {
      list: {
        getSnapshot: () => ({ items: [], archivedSessionIds: archivedIds }),
        subscribe: notFaked("workspaces.list.subscribe"),
      },
    },
    services: {
      uiWorkspace: workspaceFace(() => {
        events.push("opened");
      }),
    },
  });

  await openHere(ctx, { id: "t1", dsh: { id: "s1", archived: true } }, "/w");
  globalThis.fetch = realFetch;
  assert.deepEqual(events, ["unarchived", "opened"]);
}

// Importing a transcript the route just seeded refreshes dsh's list instead of calling create:
// dsh 0.2.1's create mints a new session for a named one whose log has turns.
{
  const events: Array<string> = [];
  let byId: Record<string, ListRow> = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}");

  const ctx = fakeClientCtx({
    sessions: {
      list: { getSnapshot: () => ({ byId }) },
      create: async () => {
        events.push("create");
      },
      refresh: async () => {
        byId = { t2: { id: "t2" } };
        events.push("refresh");
      },
    },
    workspaces: emptyWorkspaces,
    services: {
      uiWorkspace: workspaceFace((id) => {
        events.push(`opened:${id}`);
      }),
    },
  });

  await openHere(ctx, { id: "t2" }, "/w");
  globalThis.fetch = realFetch;
  assert.deepEqual(events, ["refresh", "opened:t2"]);
}

// A session dsh never lists after the route answered: the open throws for the row's error line
// instead of returning as if it had opened something (#246 review).
{
  const opened: Array<string> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}");

  const ctx = fakeClientCtx({
    sessions: { list: { getSnapshot: () => ({ byId: {} }) }, refresh: async () => {} },
    workspaces: emptyWorkspaces,
    services: {
      uiWorkspace: workspaceFace((id) => {
        opened.push(id);
      }),
    },
  });

  await assert.rejects(openHere(ctx, { id: "t3" }, "/w"), /did not list it/);
  globalThis.fetch = realFetch;
  assert.deepEqual(opened, [], "nothing opened");
}

// groupSkillsByScope sorts each scope into its bucket; an unknown scope falls to plugin.
{
  const g = groupSkillsByScope([
    { scope: "user", name: "a" },
    { scope: "project", name: "b" },
    { scope: "plugin:foo", name: "c" },
    { scope: "something-else", name: "d" },
  ]);

  assert.deepEqual(
    g.user.map((r) => r.name),
    ["a"],
  );
  assert.deepEqual(
    g.project.map((r) => r.name),
    ["b"],
  );
  assert.deepEqual(
    g.plugin.map((r) => r.name),
    ["c", "d"],
  );
}

// skillStateFromReply maps each /skill-doctor reply shape to its SkillState.
assert.deepEqual(skillStateFromReply({ ok: true, report: "Skills loaded" }), {
  kind: "report",
  text: "Skills loaded",
  partial: false,
});

assert.deepEqual(skillStateFromReply({ ok: true, report: "u only", partial: true }), {
  kind: "report",
  text: "u only",
  partial: true,
});

assert.deepEqual(skillStateFromReply({ ok: false, declined: true, error: "no_user_skills" }), {
  kind: "declined",
  text: "no_user_skills",
});

assert.deepEqual(skillStateFromReply({ ok: false, error: "boom" }), {
  kind: "error",
  text: "boom",
});

// parseSkillCosts turns the /skill-doctor raw report into one SkillCostRow per skill; a header that
// is not the six known columns returns null so the caller keeps the raw report instead of garbage.
const REPORT = [
  "Skills loaded this session",
  "",
  "  skill                            source          context  7d tokens   uses  last used",
  "  ask-matt                         userSettings          -          -     0×  never",
  "  n8n-node-configuration           userSettings       < 20          -     0×  never",
  "  llm-optim                        userSettings       ~100       1.9m     2×  3 days",
  "  local-subagent                   userSettings       ~270     188.5m    11×  1 day",
  "  unslop                           userSettings        ~20      54.3m    35×  today",
  "  caveman:caveman-evidence-review  plugin              ~35       2.1k     1×  2 days",
  "  writing-for-agents               userSettings        ~40       1.1m     2×  today",
  "",
  "  context = this skill's one-line listing in the system prompt, included every turn",
  "  (dash = not in the current listing, costs nothing; full SKILL.md loads only when it runs)",
  "  7d tokens = tokens attributed to the skill over the last 7 days of sessions on this machine",
  "",
  "42 skills loaded but never invoked. Each one adds to the system prompt every turn.",
].join("\n");

const WIDE = [
  "  skill                                      source           context  7d tokens   uses  last used",
  "  zz-a-very-long-skill-name-for-width-probe  projectSettings      ~30          -     0×  never",
].join("\n");

// 1. The report parses and holds exactly the seven skills under the header; the blank line stops the
//    table before the indented legend.
const parsed = parseSkillCosts(REPORT);

assert.notEqual(parsed, null);

const rows = parsed ?? [];

assert.equal(rows.length, 7);

// 2. The last row is the last skill, and no row's name ran past the blank line into the legend prose,
//    whose definition lines carry " = ".
assert.equal(rows.at(-1)?.skill, "writing-for-agents");

assert.ok(rows.every((r) => !r.skill.includes(" = ")));

// 3. The first row's cells, including the dash and never placeholders.
assert.deepEqual(rows[0], {
  skill: "ask-matt",
  source: "userSettings",
  context: "-",
  tokens: "-",
  uses: "0×",
  lastUsed: "never",
});

// 4. A cell that contains a space survives the fixed-column slice: "< 20" and "3 days".
assert.equal(rows[1]?.context, "< 20");

assert.equal(rows[2]?.lastUsed, "3 days");

// 5. A header whose columns no longer line up with the six names is not a table.
assert.equal(parseSkillCosts(REPORT.replace("7d tokens", "7d toks  ")), null);

// 6. A wide header shifts with its widest row and still parses to one row.
const wideRows = parseSkillCosts(WIDE) ?? [];

assert.equal(wideRows.length, 1);

assert.equal(wideRows[0]?.source, "projectSettings");

// 7. Uses sort by magnitude, so 35× beats 11×.
assert.equal(sortSkillCosts(rows, "uses", "desc")[0]?.skill, "unslop");

// 8. Token magnitude orders 188.5m above 54.3m, which a string sort gets backwards.
assert.equal(sortSkillCosts(rows, "tokens", "desc")[0]?.skill, "local-subagent");

// 9. `never` has the largest magnitude, so it sorts last ascending. ask-matt and n8n-node-configuration
//    are both `never`; a stable sort keeps input order, so n8n lands last. Assert the invariant the
//    order depends on (a never row is last) rather than one specific never row.
assert.equal(sortSkillCosts(rows, "lastUsed", "asc").at(-1)?.lastUsed, "never");

// Both `never` rows tie, and a tie must not be NaN: Infinity minus Infinity is, and no sort owes a
// NaN comparator an answer. Their order is the report's order, and a today row sorts to the front.
assert.equal(sortSkillCosts(rows, "lastUsed", "asc")[0]?.lastUsed, "today");

assert.deepEqual(
  sortSkillCosts(rows, "lastUsed", "asc")
    .filter((r) => r.lastUsed === "never")
    .map((r) => r.skill),
  ["ask-matt", "n8n-node-configuration"],
);

console.log("✓ All login mask checks pass");

// A watcher whose owner stopped on its own unregisters, so the bundle's Set does not keep it (and the
// dsh row it closes over) alive; a watcher still registered runs once on retirement.
{
  let kept = 0;
  let dropped = 0;
  whenContextGone(() => kept++);
  const off = whenContextGone(() => dropped++);
  off();
  retire();
  assert.equal(kept, 1, "registered watcher runs");
  assert.equal(dropped, 0, "unregistered watcher does not");
  retire();
  assert.equal(kept, 1, "the Set was cleared");
  revive();
}
