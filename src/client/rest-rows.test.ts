// Offline self-check: bun src/client/rest-rows.test.ts. Which parts of a conversation may be skipped
// off screen: only ones drawn at least once, never the one still growing, and none that changed.
import { strict as assert } from "node:assert";

/** A row or code block with the few members the module reads. */
class Part {
  marked = false;
  hidden = false;
  nodeType = 1;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  parentElement: Part | null;

  constructor(parent: Part | null = null) {
    this.parentElement = parent;
  }

  hasAttribute() {
    return this.marked;
  }

  setAttribute() {
    this.marked = true;
  }

  removeAttribute() {
    this.marked = false;
  }

  contains(other: Part | null): boolean {
    return other !== null && (other === this || this.contains(other.parentElement));
  }

  closest(selector: string): Part | null {
    const hit = selector === "[hidden]" ? this.hidden : this.marked;

    return hit ? this : (this.parentElement?.closest(selector) ?? null);
  }
}

let parts: Array<Part> = [];

/** Answers the module's two queries: everything that can rest, or what rests now. */
const querySelectorAll = (selector: string) =>
  selector === "[data-omc-rest]" ? parts.filter((p) => p.marked) : parts;

const flow = { clientWidth: 380, querySelectorAll };
const page = new Map<string, (event?: { target: unknown }) => void>();
let touch = true;
let hiddenTab = false;
let resized: (() => void) | undefined;
let report: ((records: Array<{ target: Part; addedNodes: Array<Part> }>) => void) | undefined;

Object.assign(globalThis, {
  Node: { ELEMENT_NODE: 1 },
  document: {
    get hidden() {
      return hiddenTab;
    },
    addEventListener: (name: string, run: () => void) => void page.set(name, run),
    fonts: { addEventListener: (name: string, run: () => void) => void page.set(name, run) },
    body: { append() {} },
    createElement: () => ({ setAttribute() {}, append() {}, dataset: {} }),
    querySelector: (selector: string) => (selector === "[data-chat-flow]" ? flow : null),
    querySelectorAll,
  },
  matchMedia: () => ({ matches: touch }),
  requestAnimationFrame: (run: () => void) => run(),
  ResizeObserver: class {
    constructor(run: () => void) {
      resized = run;
    }

    observe() {}
  },
  MutationObserver: class {
    constructor(run: typeof report) {
      report = run;
    }

    observe() {}
  },
});

const { REST_CSS, restRows, watchRests } = await import("./rest-rows.js");
const row = new Part();
const code = new Part(row);
const growing = new Part();
const growingCode = new Part(growing);

/** Which parts rest, by name. */
const resting = () =>
  Object.entries({ row, code, growing, growingCode })
    .filter(([, part]) => part.marked)
    .map(([name]) => name);

parts = [row, code, growing, growingCode];

watchRests();

restRows();

assert.deepEqual(resting(), [], "first seen: not drawn yet, so no size to keep");

restRows();

assert.deepEqual(
  resting(),
  ["row", "code"],
  "drawn since: the finished ones rest, the last does not",
);

report?.([{ target: code, addedNodes: [] }]);

assert.deepEqual(resting(), [], "a change wakes the block and the row around it");

restRows();

assert.deepEqual(resting(), [], "changed since the last pass: drawn again first");

restRows();

assert.deepEqual(resting(), ["row", "code"], "then it rests again");

flow.clientWidth = 700;

restRows();

assert.deepEqual(resting(), [], "another width: every remembered size is wrong");

restRows();

restRows();

assert.deepEqual(resting(), ["row", "code"], "drawn at the new width: they rest");

resized?.();

assert.deepEqual(resting(), [], "other text size or font, same width: every size is wrong too");

restRows();

assert.deepEqual(resting(), [], "and each part is drawn again before it rests");

/** Two passes: a part is seen drawn on the first and rests on the second. */
const settle = () => {
  restRows();
  restRows();
};

settle();

page.get("load")?.({ target: code });

assert.deepEqual(resting(), [], "a picture that arrived wakes the block and the row around it");

settle();

page.get("error")?.({ target: row });

assert.deepEqual(resting(), ["code"], "one that failed wakes its own row only");

settle();

page.get("loadingdone")?.();

assert.deepEqual(resting(), [], "a font that arrived late wakes all");

settle();

report?.(Array.from({ length: 5000 }, () => ({ target: growing, addedNodes: [] })));

assert.deepEqual(resting(), [], "a burst too long to keep wakes all, wherever it was");

hiddenTab = true;

settle();

assert.deepEqual(resting(), [], "a hidden tab draws nothing, so nothing can rest");

hiddenTab = false;

touch = false;

settle();

assert.deepEqual(resting(), [], "a desktop rests nothing");

touch = true;

row.hidden = true;

settle();

assert.deepEqual(resting(), [], "a folded row was never drawn, and nor was the block in it");

row.hidden = false;

settle();

assert.deepEqual(resting(), ["row", "code"], "unfolded: they rest");

assert.match(
  REST_CSS,
  /:is\([^)]*\)\{contain-intrinsic-size:auto \d+px\}/,
  "the size a part was drawn at is remembered, and before it carries the mark",
);

console.log("rest-rows.test.ts: all checks passed");
