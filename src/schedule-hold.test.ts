// What the CLI's stdout lines leave pending: CronCreate and ScheduleWakeup add a hold, a failed
// result takes it back, a successful CronDelete drops one, and each lapses at its bound.
import { strict as assert } from "node:assert";
import { CRON_EXPIRY_MS, ScheduleHolds, pinnedFireAt } from "./schedule-hold.js";

/** An assistant line carrying one tool call. */
const call = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });

/** A user line carrying the result of one tool call. */
const result = (id: string, failed = false) =>
  JSON.stringify({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: id, content: "ok", is_error: failed }],
    },
  });

const now = new Date(2026, 11, 8, 10, 0).getTime();

{
  const h = new ScheduleHolds();
  assert.equal(h.pending(now), false, "nothing scheduled");
  h.note(call("w1", "ScheduleWakeup", { delaySeconds: 1200, prompt: "go" }), now);
  h.note(result("w1"), now);
  assert.equal(h.pending(now + 1_200_000), true, "held through the delay");
  assert.equal(h.pending(now + 1_200_000 + 3 * 60_000), false, "lapses once the wake is past");
}

{
  // The CLI clamps the delay to an hour, and so does the hold.
  const h = new ScheduleHolds();
  h.note(call("w2", "ScheduleWakeup", { delaySeconds: 99_999 }), now);
  assert.equal(h.pending(now + 3_600_000 + 3 * 60_000), false);
}

{
  const h = new ScheduleHolds();
  h.note(call("c1", "CronCreate", { cron: "7 * * * *", prompt: "check" }), now);
  h.note(result("c1"), now);
  assert.equal(h.pending(now + 10 * 24 * 3_600_000), true, "a recurring job holds for days");
  assert.equal(h.pending(now + CRON_EXPIRY_MS + 3 * 60_000), false, "not past the CLI's expiry");
}

{
  const h = new ScheduleHolds();
  h.note(call("c2", "CronCreate", { cron: "7 * * * *", prompt: "check" }), now);
  h.note(call("d1", "CronDelete", { id: "job-1" }), now);
  assert.equal(h.pending(now), true, "a delete counts only once it succeeded");
  h.note(result("d1"), now);
  assert.equal(h.pending(now), false, "deleted");
}

{
  const h = new ScheduleHolds();
  h.note(call("c3", "CronCreate", { cron: "7 * * * *", prompt: "check" }), now);
  h.note(call("d2", "CronDelete", { id: "job-1" }), now);
  h.note(result("d2", true), now);
  assert.equal(h.pending(now), true, "a failed delete leaves the job");
}

{
  const h = new ScheduleHolds();
  h.note(call("c4", "CronCreate", { cron: "7 * * * *", prompt: "check" }), now);
  h.note(result("c4", true), now);
  assert.equal(h.pending(now), false, "a refused create holds nothing");
}

{
  // A one-shot at 10:30 today holds until shortly after 10:30, not for 30 days.
  const h = new ScheduleHolds();
  h.note(call("c5", "CronCreate", { cron: "30 10 8 12 *", prompt: "x", recurring: false }), now);
  assert.equal(h.pending(now + 29 * 60_000), true);
  assert.equal(h.pending(now + 35 * 60_000), false);
}

{
  // Two jobs, one delete: the hold that ends soonest goes, so the recurring one still holds.
  const h = new ScheduleHolds();
  h.note(call("c6", "CronCreate", { cron: "30 10 8 12 *", prompt: "x", recurring: false }), now);
  h.note(call("c7", "CronCreate", { cron: "7 * * * *", prompt: "y" }), now);
  h.note(call("d3", "CronDelete", { id: "job-2" }), now);
  h.note(result("d3"), now);
  assert.equal(h.pending(now + 3_600_000), true);
}

{
  // Lines that are not schedule calls change nothing, a repeated frame counts once.
  const h = new ScheduleHolds();
  h.note('{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}', now);
  h.note("not json CronCreate", now);
  assert.equal(h.pending(now), false);
  const line = call("c8", "CronCreate", { cron: "7 * * * *", prompt: "y" });
  h.note(line, now);
  h.note(line, now);
  h.note(call("d4", "CronDelete", { id: "j" }), now);
  h.note(result("d4"), now);
  assert.equal(h.pending(now), false, "one create, one delete");
}

assert.equal(pinnedFireAt("30 10 8 12 *", now), new Date(2026, 11, 8, 10, 30).getTime());

assert.equal(
  pinnedFireAt("0 9 1 1 *", now),
  new Date(2027, 0, 1, 9, 0).getTime(),
  "a date already past is next year's",
);

assert.equal(pinnedFireAt("*/5 * * * *", now), undefined);

assert.equal(pinnedFireAt("garbage", now), undefined);
