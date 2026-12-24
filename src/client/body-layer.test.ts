// The one seat in `<body>` for this plugin's cards: made once, kept, and last. And a card in it goes
// out of sight with the element it hangs on.
import assert from "node:assert/strict";
import { bodyLayer, hideWithAnchor } from "./body-layer.js";

const body: Array<{ id: string }> = [{ id: "root" }];

Object.assign(globalThis, {
  document: {
    getElementById: (id: string) => body.find((el) => el.id === id) ?? null,
    createElement: () => ({ id: "" }),
    body: { append: (el: { id: string }) => body.push(el) },
  },
});

const layer = bodyLayer();

assert.equal(body.length, 2);

assert.equal(body.at(-1), layer, "after dsh's page, so nothing of dsh's comes behind it");

assert.equal(
  bodyLayer(),
  layer,
  "a second card shares it: a new child of <body> each time would cost a restyle",
);

assert.equal(body.length, 2);

const resized: Array<() => void> = [];
const watched: Array<unknown> = [];

Object.assign(globalThis, {
  ResizeObserver: class {
    constructor(onResize: () => void) {
      resized.push(onResize);
    }

    observe(el: unknown) {
      watched.push(el);
    }

    disconnect() {
      watched.length = 0;
    }
  },
});

/** An element with only what the module reads: how many boxes it has, and its inline style. */
const el = (boxes: number) => {
  const fake = { boxes, style: { visibility: "" }, getClientRects: () => ({ length: fake.boxes }) };

  return fake;
};

const card = el(1);
const composer = el(1);
let anchor: ReturnType<typeof el> | null = composer;

const seat = hideWithAnchor(
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake above has all it touches
  card as unknown as HTMLElement,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above
  () => anchor as unknown as HTMLElement | null,
);

assert.equal(card.style.visibility, "");

composer.boxes = 0;

resized[0]?.();

assert.equal(card.style.visibility, "hidden", "an approval took the composer off the screen");

composer.boxes = 1;

resized[0]?.();

assert.equal(card.style.visibility, "", "the composer is back, and the card with it");

anchor = null;

seat.look();

assert.equal(card.style.visibility, "hidden", "nothing to hang on");

anchor = el(1);

seat.look();

assert.equal(card.style.visibility, "", "dsh drew the anchor anew");

assert.deepEqual(watched, [anchor], "the new element is the one watched");

seat.stop();

assert.deepEqual(watched, []);

console.log("body-layer ok");
