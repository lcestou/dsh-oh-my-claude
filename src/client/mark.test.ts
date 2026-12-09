// Offline self-check for the sidebar row mark: which session rows `markRunningRow` marks as
// running Claude's work. A wrong answer paints the wrong running glyph orange.
import { strict as assert } from "node:assert";
import type { ClientCtx } from "./shared.js";
import { markRunningRow } from "./turn-status.js";
import { fakeClientCtx } from "../test-context.js";

// A cold ctx: `directoryFor` throws because the tab never opened these rows, so isClaudeSession
// falls back to the list projection, and running comes off each row.
const coldCtx = (
  byId: ReturnType<ClientCtx["sessions"]["list"]["getSnapshot"]>["byId"],
  projectionsBySession: Record<string, { values: Record<string, unknown> }> = {},
): ClientCtx =>
  fakeClientCtx({
    modelDirectories: {
      directoryFor: () => {
        throw new Error("cold row: no scope");
      },
    },
    sessions: { list: { getSnapshot: () => ({ byId, projectionsBySession }) } },
  });

/** Whether `markRunningRow` marks the row of `id` right away; the mark is cleared again after. */
const marked = (ctx: ClientCtx, id: string): boolean => {
  const attrs = new Map<string, string>();

  const off = markRunningRow(
    {
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
    },
    id,
    ctx,
  );

  const on = attrs.get("data-omc-claude") === "1";

  off();

  return on;
};

// Both running Claude rows are marked; the running non-Claude row and the idle Claude row are not.
{
  const ctx = coldCtx({
    a: {
      id: "a",
      running: true,
      projectionValues: { modelSelection: { next: { provider: "claude-code-nova" } } },
    },
    b: {
      id: "b",
      running: true,
      projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
    },
    c: {
      id: "c",
      running: true,
      projectionValues: { modelSelection: { next: { provider: "deepseek" } } },
    },
    d: {
      id: "d",
      running: false,
      projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
    },
  });

  assert.deepEqual(
    ["a", "b", "c", "d"].filter((id) => marked(ctx, id)),
    ["a", "b"],
    "only the running Claude rows are marked",
  );
}

// An idle Claude session whose Claude subagent still runs is marked too, since dsh spins its row
// for that subagent; one whose only running subagent is on another provider is not.
{
  const ctx = coldCtx(
    {
      p: {
        id: "p",
        running: false,
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
      q: {
        id: "q",
        running: false,
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
      c: {
        id: "c",
        running: true,
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
      l: {
        id: "l",
        running: true,
        projectionValues: { modelSelection: { next: { provider: "local" } } },
      },
    },
    {
      p: { values: { subagentCatalog: [{ id: "c", mode: "continuable" }] } },
      q: { values: { subagentCatalog: [{ id: "l", mode: "continuable" }] } },
    },
  );

  assert.equal(marked(ctx, "p"), true, "the parent of a running Claude subagent");
  assert.equal(marked(ctx, "q"), false, "not the parent of a running local subagent");
}

// The row-action mark: a sidebar row whose session is idle while its Claude subagent runs is marked,
// the mark goes when the subagent stops and the list store says so, and the cleanup clears it.
{
  const attrs = new Map<string, string>();

  const treeRow = {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  };

  let childRunning = true;
  let notify = () => {};

  const ctx = fakeClientCtx({
    modelDirectories: {
      directoryFor: () => {
        throw new Error("cold row: no scope");
      },
    },
    sessions: {
      list: {
        subscribe: (fn: () => void) => {
          notify = fn;

          return () => {
            notify = () => {};
          };
        },
        getSnapshot: () => ({
          byId: {
            p: {
              id: "p",
              running: false,
              projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
            },
            c: {
              id: "c",
              running: childRunning,
              projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
            },
          },
          projectionsBySession: {
            p: { values: { subagentCatalog: [{ id: "c", mode: "continuable" }] } },
          },
        }),
      },
    },
  });

  const off = markRunningRow(treeRow, "p", ctx);
  assert.equal(attrs.get("data-omc-claude"), "1", "marked while the Claude subagent runs");

  childRunning = false;
  notify();
  assert.equal(attrs.has("data-omc-claude"), false, "cleared once it stops");

  childRunning = true;
  notify();
  off();
  assert.equal(attrs.has("data-omc-claude"), false, "the cleanup clears the mark");
}

console.log("mark: ok");
