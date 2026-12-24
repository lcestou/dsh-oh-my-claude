// One very long line from a box (a tool result with an image is megabytes) comes in hundreds of
// chunks. Looking for its end from the start again at every chunk held dsh up for seconds.
import { strict as assert } from "node:assert";
import { PassThrough } from "node:stream";
import { READY, holdHandle } from "./hold.js";
import { fakeSubprocessHandle } from "./test-context.js";

const out = new PassThrough();

const hold = holdHandle(
  () => ({ ...fakeSubprocessHandle(), stdout: out }),
  "h",
  { offset: 0, ahead: [] },
  () => {},
);

/** How far each search for a line's end had to look, summed over the whole line. */
let searched = 0;

const real = String.prototype.indexOf;

// oxlint-disable-next-line no-extend-native -- counts the searches; a timed test would fail on a busy box
Object.defineProperty(String.prototype, "indexOf", {
  configurable: true,
  writable: true,
  value(this: string, needle: string, from = 0) {
    const at = real.call(this, needle, from);

    if (needle === "\n") {
      searched += (at === -1 ? this.length : at) - from;
    }

    return at;
  },
});

const seen: Array<string> = [];

hold.stdout.on("data", (d) => seen.push(String(d)));

out.write(`${READY}\n`);

const chunk = "a".repeat(1000);

for (let i = 0; i < 200; i++) {
  out.write(chunk);
}

out.write("b\nnext\n");

assert.equal(seen.join(""), `${chunk.repeat(200)}b\nnext\n`);

assert.ok(searched < 300_000, `each byte is looked at once, not ${searched / 200_000} times`);

console.log("hold long line ok");

process.exit(0); // the fake attach never ends
