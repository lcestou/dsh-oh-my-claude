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
