// Offline self-check for the spinner scan's title-match fallback (a dsh without the row-action
// slot): if it names the wrong rows the scan tints the wrong dots.
import { strict as assert } from "node:assert";
import type { ClientCtx } from "./shared.js";
import { claudeRunningTitles } from "./index.js";
import { markRunningRow } from "./turn-status.js";
import { fakeClientCtx } from "../test-context.js";

// A cold ctx: `directoryFor` throws because the tab never opened these rows, so isClaudeSession
// falls back to the list projection, and running + displayTitle come off each row.
const coldCtx = (
  byId: ReturnType<ClientCtx["sessions"]["list"]["getSnapshot"]>["byId"],
): ClientCtx =>
  fakeClientCtx({
    modelDirectories: {
      directoryFor: () => {
        throw new Error("cold row: no scope");
      },
    },
    sessions: { list: { getSnapshot: () => ({ byId }) } },
  });

// Both the running Claude rows contribute their title; the running non-Claude row and the idle
// Claude row do not, so the scan tints exactly the running Claude dots.
{
  const titles = claudeRunningTitles(
    coldCtx({
      a: {
        id: "a",
        running: true,
        displayTitle: "Recipe",
        projectionValues: { modelSelection: { next: { provider: "claude-code-nova" } } },
      },
      b: {
        id: "b",
        running: true,
        displayTitle: "Build",
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
      c: {
        id: "c",
        running: true,
        displayTitle: "Search",
        projectionValues: { modelSelection: { next: { provider: "deepseek" } } },
      },
      d: {
        id: "d",
        running: false,
        displayTitle: "Done",
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
    }),
  );

  assert.deepEqual(
    [...titles].toSorted(),
    ["Build", "Recipe"],
    "only the running Claude rows are named",
  );
}

// A running Claude row with no title contributes nothing, and no rows answer empty.
{
  const noTitle = claudeRunningTitles(
    coldCtx({
      s1: {
        id: "s1",
        running: true,
        projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
      },
    }),
  );

  assert.deepEqual([...noTitle], [], "a row without a title is skipped");
  assert.deepEqual([...claudeRunningTitles(coldCtx({}))], [], "no rows answers an empty set");
}

console.log("mark: ok");

// An idle Claude session whose Claude subagent still runs is named too, since dsh spins its row for
// that subagent; one whose only running subagent is on another provider is not.
{
  const titles = claudeRunningTitles(
    fakeClientCtx({
      modelDirectories: {
        directoryFor: () => {
          throw new Error("cold row: no scope");
        },
      },
      sessions: {
        list: {
          getSnapshot: () => ({
            byId: {
              p: {
                id: "p",
                running: false,
                displayTitle: "Parent",
                projectionValues: { modelSelection: { next: { provider: "claude-code" } } },
              },
              q: {
                id: "q",
                running: false,
                displayTitle: "Other",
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
            projectionsBySession: {
              p: { values: { subagentCatalog: [{ id: "c", mode: "continuable" }] } },
              q: { values: { subagentCatalog: [{ id: "l", mode: "continuable" }] } },
            },
          }),
        },
      },
    }),
  );

  assert.deepEqual([...titles], ["Parent"], "only the parent of a running Claude subagent");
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
