// A setting that could not be saved: the page says so, and no other switch moves. Plain objects stand
// in for the page, as the test runner has no DOM.
import assert from "node:assert/strict";

const shown: Array<{ id: string; role: string; textContent: string }> = [];

/** The few parts of a page the line needs. */
const element = () => {
  const el = {
    id: "",
    role: "",
    textContent: "",
    style: {},
    setAttribute: (name: string, value: string) => {
      el.role = name === "role" ? value : el.role;
    },
    addEventListener: () => {},
    remove: () => {
      shown.splice(shown.indexOf(el), 1);
    },
  };

  return el;
};

Object.assign(globalThis, {
  window: new EventTarget(),
  document: {
    documentElement: { lang: "en" },
    activeElement: null,
    createElement: element,
    getElementById: (id: string) => shown.find((el) => el.id === id) ?? null,
    body: { append: (el: ReturnType<typeof element>) => void shown.push(el) },
  },
});

let answer = (): Response => Response.json({ costOff: true, budget: 5 });

Object.assign(globalThis, { fetch: async () => answer() });

const { HINTS_EVENT, loadHints, writeHints } = await import("./hints.js");

/** Write one hint and wait until the readers are told to read again. */
const write = async () => {
  const told = new Promise((resolve) => {
    window.addEventListener(HINTS_EVENT, resolve, { once: true });
  });

  writeHints({ costOff: null });
  await told;

  return loadHints();
};

assert.deepEqual(await loadHints(), { costOff: true, budget: 5 });

// dsh is away: the write and the read after it both fail.
answer = () => {
  throw new TypeError("Failed to fetch");
};

assert.deepEqual(await write(), { costOff: true, budget: 5 }, "every switch stays as last read");

assert.equal(shown.length, 1);

assert.equal(shown[0]?.role, "alert");

assert.match(shown[0]?.textContent ?? "", /^Not saved\. dsh did not answer/);

// The server refuses: its reason is shown in place of the line before.
answer = () => Response.json({ error: "disk full" }, { status: 500 });

await write();

assert.deepEqual(
  shown.map((el) => el.textContent),
  ["Not saved. disk full"],
);

// Saved: the store's own answer counts again.
answer = () => Response.json({ budget: 5 });

assert.deepEqual(await write(), { budget: 5 });

// Saved, and dsh is away for the read after it: the switch does not jump back.
let calls = 0;

answer = () => {
  if (++calls > 1) {
    throw new TypeError("Failed to fetch");
  }

  return Response.json({ budget: 7 });
};

assert.deepEqual(await write(), { budget: 7 }, "a saved switch stays");

console.log("not saved ok");

process.exit(0); // the line's own timer is still running
