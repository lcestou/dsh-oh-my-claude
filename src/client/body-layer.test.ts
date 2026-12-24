// The one seat in `<body>` for this plugin's cards: made once, kept, and last. And a card in it goes
// out of sight with the element it hangs on.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { bodyLayer, hideWithAnchor, settle } from "./body-layer.js";

const body: Array<{ id: string }> = [{ id: "root" }];

Object.assign(globalThis, {
  document: {
    getElementById: (id: string) => body.find((el) => el.id === id) ?? null,
    createElement: () => ({ id: "", style: {} }),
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
const switched: Array<() => void> = [];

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
  MutationObserver: class {
    constructor(onSwitch: () => void) {
      switched.push(onSwitch);
    }

    observe() {}

    disconnect() {
      switched.length = 0;
    }
  },
});

/** An element with only what the module reads: how many boxes it has, whether dsh switched
 *  the page around it off, and its inline style. */
const el = (boxes: number) => {
  const fake = {
    boxes,
    off: false,
    inert: false,
    style: { visibility: "" },
    getClientRects: () => ({ length: fake.boxes }),
    closest: () => (fake.off ? fake : null),
    contains: () => false,
  };

  return fake;
};

const card = el(1);
let inert = false;
let writes = 0;

// As in the browser, each write of `inert` wakes the observer that is listening for it.
Object.defineProperty(card, "inert", {
  get: () => inert,
  set: (to: boolean) => {
    inert = to;
    writes += 1;
    assert.ok(writes < 10, "the card's own switch does not wake it for ever");
    switched[0]?.();
  },
});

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

composer.off = true;

switched[0]?.();

assert.equal(inert, true, "dsh's drawer opened over the conversation");

composer.off = false;

switched[0]?.();

assert.equal(inert, false);

anchor = null;

seat.look();

assert.equal(card.style.visibility, "hidden", "nothing to hang on");

anchor = el(1);

seat.look();

assert.equal(card.style.visibility, "", "dsh drew the anchor anew");

assert.deepEqual(watched, [anchor], "the new element is the one watched");

seat.stop();

assert.deepEqual(watched, []);

assert.deepEqual(switched, []);

// The marks outside the layer: after the card's fade on opening, a paint later on closing, and of
// several quick changes only the last.
const frames: Array<() => void> = [];
const heard: Array<boolean> = [];

Object.assign(globalThis, {
  requestAnimationFrame: (run: () => void) => frames.push(run),
  cancelAnimationFrame: (id: number) => {
    frames[id - 1] = () => {};
  },
});

settle(true, (open) => heard.push(open));

await sleep(100);

assert.equal(heard.length, 0, "not while the card fades in");

await sleep(300);

assert.deepEqual(heard, [true]);

settle(false, (open) => heard.push(open));

await sleep(20);

assert.deepEqual(heard, [true], "not before a frame");

frames.at(-1)?.();

assert.deepEqual(heard, [true], "nor in it, ahead of its paint");

await sleep(20);

assert.deepEqual(heard, [true, false]);

const cancels = [
  settle(true, (open) => heard.push(open)),
  settle(false, (open) => heard.push(open)),
];

for (const cancel of cancels) {
  cancel();
}

frames.at(-1)?.();

await sleep(400);

assert.deepEqual(heard, [true, false], "a change taken back is never told");

console.log("body-layer ok");
