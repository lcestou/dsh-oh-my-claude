// Offline self-check: bun src/client/model-size.test.ts. No DOM, no server.
import assert from "node:assert/strict";
import { windowOf, WINDOWS, windowLabel } from "./model-size.js";

for (const n of WINDOWS) {
  assert.equal(windowOf(windowLabel(n)), n, "the list's own spelling can be typed");
}

assert.equal(windowOf(" 262144 "), 262_144);

assert.equal(windowOf("1.5M"), 1_500_000);

for (const refused of ["", "500", "200kb", "-1", "20000000", "big"]) {
  assert.equal(windowOf(refused), undefined, refused);
}

console.log("model size ok");
