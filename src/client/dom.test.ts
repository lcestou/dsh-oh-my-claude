// setText changes a text node in place and writes nothing when the text already reads so. A
// replaced text node makes Chrome re-check every `:has()` rule above it, so the in-place path is
// the one that matters; plain objects stand in for nodes, as the test runner has no DOM.
import assert from "node:assert/strict";
import { pageIsDark, setText } from "./dom.js";

/** What every stand-in below carries. */
type FakeNode = { nodeType: number };

/** A stand-in as the `Node` setText takes. */
const asNode = (fake: FakeNode): Node =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stand-ins carry every member setText reads off a Node (nodeType, data, firstChild, lastChild, textContent)
  fake as Node;

/** A text node as `setText` reads one, counting writes to its data. */
const textNode = (data: string) => {
  let writes = 0;

  const node = {
    nodeType: 3,
    get data() {
      return data;
    },
    set data(v: string) {
      writes += 1;
      data = v;
    },
    get writes() {
      return writes;
    },
  };

  return node;
};

/** An element holding `children`, counting `textContent` writes. */
const element = (children: Array<{ nodeType: number }>) => {
  let replaced = 0;

  return {
    nodeType: 1,
    firstChild: children[0] ?? null,
    lastChild: children.at(-1) ?? null,
    get textContent() {
      return "";
    },
    set textContent(_v: string) {
      replaced += 1;
    },
    get replaced() {
      return replaced;
    },
  };
};

// An element with one text node: the node's data changes, nothing is replaced.
{
  const t = textNode("✻");
  const el = element([t]);

  setText(asNode(el), "✶");

  assert.equal(t.data, "✶");
  assert.equal(t.writes, 1);
  assert.equal(el.replaced, 0, "no textContent write");

  setText(asNode(el), "✶");

  assert.equal(t.writes, 1, "the same text writes nothing");
}

// A text node handed directly is changed in place.
{
  const t = textNode("(1s)");

  setText(asNode(t), "(2s)");

  assert.equal(t.data, "(2s)");
}

// An empty element, or one holding more than a text node, falls back to textContent.
{
  const empty = element([]);

  setText(asNode(empty), "x");

  assert.equal(empty.replaced, 1);

  const mixed = element([textNode("a"), { nodeType: 1 }]);

  setText(asNode(mixed), "b");

  assert.equal(mixed.replaced, 1);
}

// pageIsDark answers from dsh's inline colour scheme and never calls getComputedStyle for it: that
// call forces a style recalc, and it ran while dsh drew a session just switched to.
{
  const g: { document?: unknown; getComputedStyle?: unknown } = globalThis;
  const saved = { document: g.document, getComputedStyle: g.getComputedStyle };
  let computed = 0;
  g.getComputedStyle = () => {
    computed += 1;

    return { backgroundColor: "rgb(255, 255, 255)" };
  };

  /** A page whose root carries `scheme` inline, as dsh writes it. */
  const page = (scheme: string) => ({
    documentElement: { style: { colorScheme: scheme } },
    body: {},
  });

  g.document = page("dark");
  assert.equal(pageIsDark(), true);
  g.document = page("light");
  assert.equal(pageIsDark(), false);
  assert.equal(computed, 0);

  // No inline scheme (an older page state): the painted background decides.
  g.document = page("");
  assert.equal(pageIsDark(), false);
  assert.equal(computed, 1);

  g.document = saved.document;
  g.getComputedStyle = saved.getComputedStyle;
}

console.log("dom setText ok");
