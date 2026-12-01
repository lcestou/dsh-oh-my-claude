// Offline self-check: bun src/client/history-search.test.ts. The match rule and the scope cycle
// without a DOM.
import assert from "node:assert/strict";
import { t } from "./i18n.js";
import {
  SCOPES,
  SCOPE_BUTTON,
  historyCombo,
  historyCountText,
  historyMatches,
  historyOptionId,
  nextScope,
  prevScope,
} from "./history-search.js";

const rows = [
  { text: "run the test then fix it", time: 3 },
  { text: "Fixture for the parser", time: 2 },
  { text: "write docs", time: 1 },
];

// Blank query: everything, in the order given.
assert.deepEqual(historyMatches(rows, "   "), rows);

// Every word must appear, any order, any case, as a substring.
assert.deepEqual(
  historyMatches(rows, "fix test").map((r) => r.time),
  [3],
);

assert.deepEqual(
  historyMatches(rows, "FIX").map((r) => r.time),
  [3, 2],
);

assert.deepEqual(historyMatches(rows, "nothing here"), []);

// Ctrl+S and Ctrl+Down walk the scopes round and round; Ctrl+Up walks them back.
assert.equal(nextScope("session"), "workspace");

assert.equal(nextScope("workspace"), "box");

assert.equal(nextScope("box"), "session");

assert.equal(prevScope("session"), "box");

assert.equal(prevScope("box"), "workspace");

assert.equal(prevScope("workspace"), "session");

assert.equal(SCOPES.length, 3);

console.log("history-search: ok");

// The scope button sizes to its label. At the list row's 100% it took the whole line beside the
// search field and squeezed the field to its padding, so typed text was hidden.
assert.equal(SCOPE_BUTTON.width, "auto");

assert.equal(SCOPE_BUTTON.flex, "none");

// The field is a combobox pointing at the picked row, so a screen reader hears the arrows move.
{
  const combo = historyCombo("list", 3, 1);
  assert.equal(combo.role, "combobox");
  assert.equal(combo["aria-controls"], "list");
  assert.equal(combo["aria-expanded"], true);
  assert.equal(combo["aria-activedescendant"], historyOptionId("list", 1));
  // A stale index after the rows shrink still names a row that exists.
  assert.equal(historyCombo("list", 2, 5)["aria-activedescendant"], "list-1");
  // No rows: collapsed, nothing active.
  const empty = historyCombo("list", 0, 0);
  assert.equal(empty["aria-expanded"], false);
  assert.equal(empty["aria-activedescendant"], undefined);
}

// The polite count line: silent while loading, the no-match line at zero, a count otherwise.
{
  assert.equal(historyCountText(false, 0), "");

  assert.equal(historyCountText(true, 0), "No prompt matches");

  assert.equal(historyCountText(true, 1), "1 prompt matches");

  assert.equal(historyCountText(true, 4), "4 prompts match");
}

// The scope button's accessible name starts with the text it shows (WCAG 2.5.3).
assert.ok(t("main.history.scopeLabel", { scope: "This session" }).startsWith("This session"));
