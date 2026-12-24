// The one seat in `<body>` for this plugin's cards: made once, kept, and last.
import assert from "node:assert/strict";
import { bodyLayer } from "./body-layer.js";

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

console.log("body-layer ok");
