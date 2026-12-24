// Offline self-check: bun src/client/turn-sheet.test.ts. The running line's sheet goes into the
// page once. dsh draws a new running row on every tool step and each one asks for the sheet; each
// write of it made the browser style the whole page again, 740 to 1730 ms per sent message at phone
// speed while Claude was working (2026-12-22).
import { strict as assert } from "node:assert";

let writes = 0;
let appends = 0;

/** A `<style>` that counts what is written to it. */
class FakeStyle {
  id = "";
  tagName = "STYLE";
  nodeType = 1;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  #text = "";

  get textContent(): string {
    return this.#text;
  }

  set textContent(text: string) {
    writes++;
    this.#text = text;
  }
}

let inHead: FakeStyle | null = null;

Object.assign(globalThis, {
  Node: { ELEMENT_NODE: 1 },
  document: {
    getElementById: () => inHead,
    createElement: () => new FakeStyle(),
    head: {
      append: (el: FakeStyle) => {
        appends++;
        inHead = el;
      },
    },
  },
});

const { ensureTurnStatusStyle } = await import("./turn-status.js");

ensureTurnStatusStyle();

assert.deepEqual([writes, appends], [1, 1], "the first call puts the sheet in the page");

ensureTurnStatusStyle();

ensureTurnStatusStyle();

assert.deepEqual([writes, appends], [1, 1], "a later running row leaves the sheet alone");

// A hot reload finds the last bundle's sheet: same element, other rules.
const old = inHead as FakeStyle | null;

if (old) {
  old.textContent = "old rules";
}

ensureTurnStatusStyle();

assert.deepEqual([writes, appends], [3, 1], "rules of an older bundle are replaced in place");

// A `:has()` here makes Chrome style the conversation again for every element dsh inserts while
// Claude writes: 16 to 17 ms a piece on a desktop with one of them as the page's only such rule.
assert.ok(!(inHead as FakeStyle | null)?.textContent.includes(":has("), "no :has() in the sheet");

// A gradient sliding behind the text is painted by the page's thread, a full frame 60 times a second
// for as long as Claude works. `transform` and `opacity` are the two Chrome animates without it.
const frames = [
  ...((inHead as FakeStyle | null)?.textContent ?? "").matchAll(
    /@keyframes (omc-(?:glow|fade|verb-\w+|word))\{((?:[^{}]*\{[^{}]*\})+)\}/g,
  ),
];

assert.ok(frames.length > 0, "the running line has a sweep");

for (const [, name, body] of frames) {
  assert.match(
    body ?? "",
    /^(?:(?:from|to)\{(?:transform|opacity):[^;{}]*\})+$/,
    `${name} moves off the page's thread`,
  );
}

// A ramp's flat colour is set inline and means "slow" or "stuck": the lighter copy must not sweep it.
assert.match(
  (inHead as FakeStyle | null)?.textContent ?? "",
  /\[style\*="--omc-row-tint"\]>\[data-omc-glow\]\{display:none\}/,
  "a flat tint hides the sweep",
);

// Text drawn as a clipped background stayed behind in the wrong place on a phone, a second verb.
assert.doesNotMatch(
  (inHead as FakeStyle | null)?.textContent ?? "",
  /\[data-omc-turn-line\]\{[^}]*(?:background|transparent)/,
  "the running line is plain coloured text",
);

// The line starts as "…" and waits for the verb list; that seed is never seen.
assert.match(
  (inHead as FakeStyle | null)?.textContent ?? "",
  /\[data-omc-turn-line\]:not\(\[data-dsh-oh-my-claude-turn\]\)\{visibility:hidden\}/,
  "the seed text is hidden until the verb is in",
);

console.log("turn-sheet.test.ts: all checks passed");
