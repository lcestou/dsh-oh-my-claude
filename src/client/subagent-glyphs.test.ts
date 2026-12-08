// Offline self-check for which subagent glyphs count as Claude's work: a wrong answer paints a
// local-model subagent's row in the accent, or leaves a Claude one in dsh's grey.
import { strict as assert } from "node:assert";
import type { ClientCtx } from "./shared.js";
import { claudeWorkOn, labelNames, runningSubagentNames } from "./subagent-glyphs.js";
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

assert.equal(claudeWorkOn(ctx, "c2"), true, "a grandchild counts for its own parent's row");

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

// The name is a whole run in the label, never part of a longer name.
assert.equal(labelNames("agent-3 continuable · running", "agent-3"), true);

assert.equal(labelNames("Fix the bug agent-3 · continuable · running 1m", "agent-3"), true);

assert.equal(labelNames("Fix the bug agent-3", "agent-3"), true);

assert.equal(labelNames("agent-31 continuable · running", "agent-3"), false);

assert.equal(labelNames("subagent-3 continuable", "agent-3"), false);
