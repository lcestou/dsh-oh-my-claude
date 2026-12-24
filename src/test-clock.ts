// A clock tests can move: timers, `Date.now` and `performance.now` follow it, nothing really waits.
import assert from "node:assert/strict";

/** Let what is ready run: promises, and the callbacks they lead to. */
const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** Put `value` in place of a property and answer how to put the old one back. */
function swap<T extends object, K extends keyof T>(on: T, name: K, value: T[K]): () => void {
  const old = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, { configurable: true, writable: true, value });

  return () => {
    if (old) {
      Object.defineProperty(on, name, old);
    } else {
      Reflect.deleteProperty(on, name);
    }
  };
}

/** Runs `script` on a clock of its own: `pass(ms)` moves it, firing what falls due on the way. */
export async function onFakeClock(
  script: (pass: (ms: number) => Promise<void>) => Promise<void>,
): Promise<void> {
  const start = Date.now();
  let now = start;
  let made = 0;
  const pending = new Map<number, { at: number; fire: () => void }>();

  /** `setTimeout` as the waits use it: an id, and no `unref`. */
  const set = (fire: () => void, delay = 0) => {
    assert.ok(delay <= 2 ** 31 - 1, "a delay one timer can hold");
    pending.set(++made, { at: now + delay, fire });

    return made;
  };

  const back = [
    swap(globalThis, "setTimeout", Object.assign(set, globalThis.setTimeout)),
    swap(globalThis, "clearTimeout", (id) => pending.delete(Number(id))),
    swap(Date, "now", () => now),
    swap(performance, "now", () => now - start),
  ];

  try {
    await script(async (ms) => {
      const until = now + ms;

      for (;;) {
        await settle();
        const next = [...pending].toSorted((a, b) => a[1].at - b[1].at)[0];

        if (!next || next[1].at > until) {
          break;
        }

        pending.delete(next[0]);
        now = Math.max(now, next[1].at);
        next[1].fire();
      }

      now = until;
      await settle();
    });
  } finally {
    Reflect.deleteProperty(globalThis, Symbol.for("dsh-oh-my-claude.limit-pace"));

    for (const undo of back) {
      undo();
    }
  }
}
