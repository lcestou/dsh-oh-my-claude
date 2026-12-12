// Offline self-check for which subagent glyphs count as Claude's work: a wrong answer paints a
// local-model subagent's row in the accent, or leaves a Claude one in dsh's grey.
import { strict as assert } from "node:assert";
import type { ClientCtx } from "./shared.js";
import {
  claudeWorkOn,
  labelNames,
  lineageRoot,
  markPanelSubagents,
  runningSubagentNames,
} from "./subagent-glyphs.js";
import { fakeClientCtx } from "../test-context.js";

type Snap = ReturnType<ClientCtx["sessions"]["list"]["getSnapshot"]>;

/** A session row on `provider`, running or not. */
const row = (id: string, running: boolean, provider: string) => ({
  id,
  running,
  projectionValues: { modelSelection: { next: { provider } } },
});

/** A ctx over a cold list (no row opened in this tab), so providers come off the projections. */
const coldCtx = (snap: Snap): ClientCtx =>
  fakeClientCtx({
    modelDirectories: {
      directoryFor: () => {
        throw new Error("cold row: no scope");
      },
    },
    sessions: { list: { getSnapshot: () => snap } },
  });

// Parent p (Claude, idle) runs a Claude subagent c1 and a local one l1; parent q (Claude, idle)
// runs only the local one; parent r (DeepSeek) runs its own turn with a Claude subagent under it.
const ctx = coldCtx({
  byId: {
    p: row("p", false, "claude-code"),
    q: row("q", false, "claude-code"),
    r: row("r", true, "deepseek"),
    c1: row("c1", true, "claude-code"),
    c2: row("c2", false, "claude-code"),
    l1: row("l1", true, "local"),
    l2: row("l2", true, "local"),
    rc: row("rc", true, "claude-code"),
    g1: row("g1", true, "claude-code-nova"),
  },
  projectionsBySession: {
    p: {
      values: {
        subagentCatalog: [
          { id: "c1", mode: "continuable", name: "agent-1" },
          { id: "c2", mode: "continuable", name: "agent-2" },
          { id: "l1", mode: "one-shot" },
          { id: "x", mode: "external", name: "agent-x" },
        ],
      },
    },
    q: { values: { subagentCatalog: [{ id: "l2", mode: "continuable", name: "agent-1" }] } },
    r: { values: { subagentCatalog: [{ id: "rc", mode: "continuable", name: "agent-1" }] } },
    c2: { values: { subagentCatalog: [{ id: "g1", mode: "continuable", name: "agent-9" }] } },
  },
});

assert.equal(claudeWorkOn(ctx, "p"), true, "an idle Claude parent with a running Claude subagent");

assert.equal(claudeWorkOn(ctx, "q"), false, "only a local subagent runs: dsh's grey stays");

assert.equal(claudeWorkOn(ctx, "r"), false, "the parent's own non-Claude turn owns the glyph");

assert.equal(claudeWorkOn(ctx, "c1"), true, "a running Claude session with no subagents");

assert.equal(claudeWorkOn(ctx, "c2"), true, "an idle subagent's own running Claude subagent");

assert.equal(claudeWorkOn(ctx, "missing"), false, "an unknown session is not Claude's work");

// The tree under p names each running subagent once, at any depth, with external rows left out
// and an idle one (c2) absent; the one-shot row goes by its id.
assert.deepEqual(
  [...runningSubagentNames(ctx, "p")].toSorted(([a], [b]) => a.localeCompare(b)),
  [
    ["agent-1", true],
    ["agent-9", true],
    ["l1", false],
  ],
);

// The name opens the label (no description) or sits right before the first ` · ` (with one),
// never inside a description or a longer name.
assert.equal(labelNames("agent-3 continuable · running", "agent-3"), true);

assert.equal(labelNames("Fix the bug agent-3 · continuable · running 1m", "agent-3"), true);

assert.equal(labelNames("Ask agent-3 to wait l1 · one-shot · running", "agent-3"), false);

assert.equal(labelNames("agent-31 continuable · running", "agent-3"), false);

assert.equal(labelNames("subagent-3 continuable", "agent-3"), false);

/** A stand-in for one tree row: its label, whether it holds a running glyph, and its attributes. */
const fakeRow = (label: string, ongoing: boolean) => {
  const attrs = new Map<string, string>([["aria-label", label]]);

  return {
    getAttribute: (k: string) => attrs.get(k) ?? null,
    hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
    querySelector: () => (ongoing ? {} : null),
  };
};

// The panel open on p: its Claude subagent's row is marked, the local one's and an idle row are
// not, a stale mark on the idle row is cleared, and a hidden tab leaves every row as it was.
{
  const claudeRow = fakeRow("agent-1 continuable · running", true);
  const localRow = fakeRow("Build it l1 · one-shot · running", true);
  const idleRow = fakeRow("agent-2 continuable · inactive", false);
  idleRow.setAttribute("data-omc-claude", "1");

  const panel = {
    hidden: false,
    rows: [claudeRow, localRow, idleRow],
    activity: [] as Array<unknown>,
  };

  // The module reads `document` as a global; tests run without a DOM, so a stand-in is enough.
  Object.assign(globalThis, {
    document: {
      get hidden() {
        return panel.hidden;
      },
      body: { getAttribute: () => null },
      querySelectorAll: (s: string) =>
        s.includes("data-activity-row") ? panel.activity : panel.rows,
    },
  });

  const openP = coldCtx({
    byId: {
      p: { ...row("p", false, "claude-code"), retainedBy: { mainView: 1 } },
      c1: row("c1", true, "claude-code"),
      c2: row("c2", false, "claude-code"),
      l1: row("l1", true, "local"),
    },
    projectionsBySession: {
      p: {
        values: {
          subagentCatalog: [
            { id: "c1", mode: "continuable", name: "agent-1" },
            { id: "c2", mode: "continuable", name: "agent-2" },
            { id: "l1", mode: "one-shot" },
          ],
        },
      },
    },
  });

  markPanelSubagents(openP);
  assert.equal(claudeRow.getAttribute("data-omc-claude"), "1", "the Claude subagent's row");
  assert.equal(localRow.hasAttribute("data-omc-claude"), false, "the local subagent's row");
  assert.equal(idleRow.hasAttribute("data-omc-claude"), false, "a stale mark is cleared");

  // The header dropdown, opened on the child c1, shows the whole lineage from p.
  claudeRow.removeAttribute("data-omc-claude");

  const openChild = coldCtx({
    ...openP.sessions.list.getSnapshot(),
    byId: {
      ...openP.sessions.list.getSnapshot().byId,
      p: row("p", false, "claude-code"),
      c1: { ...row("c1", true, "claude-code"), parentId: "p", retainedBy: { mainView: 1 } },
    },
  });

  markPanelSubagents(openChild);
  assert.equal(claudeRow.getAttribute("data-omc-claude"), "1", "the lineage from the top parent");

  // dsh 0.3's session panel list: each row names its subagent's session id and status, so the
  // match is by id. A running Claude subagent is marked; a running local one, a Claude one shown
  // finished, and an id dsh does not know are not, and a stale mark is cleared.
  /** A stand-in for one activity row: its session id, its status, and its attributes. */
  const activityRow = (id: string, status: string) => {
    const attrs = new Map<string, string>([
      ["data-activity-row", id],
      ["data-activity-status", status],
    ]);

    return {
      getAttribute: (k: string) => attrs.get(k) ?? null,
      hasAttribute: (k: string) => attrs.has(k),
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
    };
  };

  const onClaude = activityRow("c1", "running");
  const onLocal = activityRow("l1", "running");
  const finished = activityRow("c2", "done");
  const unknown = activityRow("zz", "running");
  finished.setAttribute("data-omc-claude", "1");
  panel.activity = [onClaude, onLocal, finished, unknown];
  markPanelSubagents(openP);
  assert.equal(onClaude.getAttribute("data-omc-claude"), "1", "a running Claude subagent's row");
  assert.equal(onLocal.hasAttribute("data-omc-claude"), false, "a running local subagent's row");
  assert.equal(finished.hasAttribute("data-omc-claude"), false, "a finished row loses its mark");
  assert.equal(unknown.hasAttribute("data-omc-claude"), false, "an id dsh does not list");
  panel.activity = [];

  panel.hidden = true;
  claudeRow.removeAttribute("data-omc-claude");
  markPanelSubagents(openP);
  assert.equal(claudeRow.hasAttribute("data-omc-claude"), false, "a hidden tab is skipped");
}

// The climb stops at the top and at a cycle.
{
  const lineage = coldCtx({
    byId: {
      top: row("top", false, "claude-code"),
      mid: { ...row("mid", false, "claude-code"), parentId: "top" },
      leaf: { ...row("leaf", false, "claude-code"), parentId: "mid" },
      a: { ...row("a", false, "claude-code"), parentId: "b" },
      b: { ...row("b", false, "claude-code"), parentId: "a" },
    },
  });

  assert.equal(lineageRoot(lineage, "leaf"), "top");
  assert.equal(lineageRoot(lineage, "top"), "top");
  assert.equal(lineageRoot(lineage, "a"), "b");
}
