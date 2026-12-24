// The computer sleeps while a session waits for its usage limit: the clock goes on, the timers do not.
import assert from "node:assert/strict";
import { onFakeClock } from "../test-clock.js";
import { LimitWaits } from "./limit-waits.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Minutes awake, after a sleep of `sleptMs`, until a session waiting `waitMs` goes on; Infinity when it has
 *  not in three hours. The usage address does not answer. */
async function awakeUntilOn(waitMs: number, sleptMs: number, throttled = false): Promise<number> {
  let after = Infinity;

  await onFakeClock(async (pass) => {
    const awake = Date.now;
    let slept = 0;
    let woke = Infinity;
    Date.now = () => awake() + slept;

    const waits: LimitWaits = new LimitWaits({
      active: () => true,
      elsewhere: () => false,
      parentOf: async () => undefined,
      modelOf: () => "claude-opus-5-6",
      standing: async () => "unknown",
      save: () => {},
      note: () => {},
      proceed: async (id) => {
        after = Math.min(after, (awake() - woke) / MINUTE);
        waits.clear(id);

        return "sent";
      },
    });

    if (throttled) {
      waits.throttled("s");
    } else {
      waits.refused("s", Date.now() + waitMs, undefined);
    }

    await pass(MINUTE);
    slept = sleptMs;
    woke = awake();
    await pass(3 * HOUR);
  });

  return after;
}

assert.ok((await awakeUntilOn(5 * HOUR, 8 * HOUR)) <= 10, "the reset passed in the night");

const early = await awakeUntilOn(2 * HOUR, HOUR);

assert.ok(early >= 59, "a reset still ahead is waited for");

assert.ok((await awakeUntilOn(2 * HOUR, -HOUR)) >= 118, "a clock set back sends nobody early");

assert.ok((await awakeUntilOn(0, 8 * HOUR, true)) <= 2, "a throttled session as before");

console.log("limit sleep ok");
