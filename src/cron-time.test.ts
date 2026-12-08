// The time rules for session cron jobs: when a pinned one-shot fires, and when a job ends.
import { strict as assert } from "node:assert";
import { CRON_EXPIRY_MS, jobEndsAt, jobIdOf, pinnedFireAt } from "./cron-time.js";

assert.equal(
  pinnedFireAt("30 10 8 12 *", new Date(2026, 11, 8, 10, 0).getTime()),
  new Date(2026, 11, 8, 10, 30).getTime(),
);

assert.equal(
  pinnedFireAt("0 9 1 1 *", new Date(2026, 11, 8, 10, 0).getTime()),
  new Date(2027, 0, 1, 9, 0).getTime(),
  "a date already past when the job was made is next year's",
);

assert.equal(pinnedFireAt("*/5 * * * *", 0), undefined);

assert.equal(pinnedFireAt("garbage", 0), undefined);

{
  const madeAt = new Date(2026, 11, 8, 10, 0).getTime();

  assert.equal(
    jobEndsAt({ cron: "30 10 8 12 *", recurring: false, at: madeAt }),
    new Date(2026, 11, 8, 10, 30).getTime(),
    "a pinned one-shot ends when it fires",
  );
  assert.equal(
    jobEndsAt({ cron: "7 * * * *", recurring: true, at: madeAt }),
    madeAt + CRON_EXPIRY_MS,
  );
  assert.equal(
    jobEndsAt({ cron: "*/5 * * * *", recurring: false, at: madeAt }),
    madeAt + CRON_EXPIRY_MS,
    "an open one-shot is kept to the expiry",
  );
}

assert.equal(jobIdOf("Scheduled recurring job d582ba0b (Every hour at :07)."), "d582ba0b");

assert.equal(jobIdOf("Done."), undefined);

// Fields out of range are no pinned time: Feb 31 does not roll over into March.
{
  const madeAt = new Date(2026, 0, 10, 10, 0).getTime();

  assert.equal(pinnedFireAt("0 9 31 2 *", madeAt), undefined, "Feb 31");
  assert.equal(pinnedFireAt("60 9 1 3 *", madeAt), undefined, "minute 60");
  assert.equal(pinnedFireAt("0 24 1 3 *", madeAt), undefined, "hour 24");
  assert.equal(pinnedFireAt("0 9 0 3 *", madeAt), undefined, "day 0");
  assert.equal(pinnedFireAt("0 9 1 13 *", madeAt), undefined, "month 13");
  assert.equal(pinnedFireAt("0 9 29 2 *", madeAt), undefined, "Feb 29 in 2026, not a leap year");
  assert.equal(pinnedFireAt("0 9 1 3 *", madeAt), new Date(2026, 2, 1, 9, 0).getTime());
}
