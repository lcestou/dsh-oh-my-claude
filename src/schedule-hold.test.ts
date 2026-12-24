// What the CLI's stdout lines leave pending: CronCreate and ScheduleWakeup add a hold, a failed
// result takes it back, a successful CronDelete drops one, and each lapses at its bound.
import { strict as assert } from "node:assert";
import { ScheduleHolds } from "./schedule-hold.js";
import { CRON_EXPIRY_MS } from "./cron-time.js";

/** An assistant line carrying one tool call. */
const call = (id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });

/** A user line carrying the result of one tool call, with the CLI's text for it. */
const result = (id: string, failed = false, text = "ok") =>
  JSON.stringify({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: failed }],
    },
  });

/** The text CLI 2.1 answers a CronCreate with, naming the job. */
const scheduled = (job: string) =>
  `Scheduled recurring job ${job} (Every hour at :07). Next run: Dec 8 1:32pm. Session-only (not written to disk, dies when Claude exits).`;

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
  h.note(result("c2", false, scheduled("job-1")), now);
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
  // Two unnamed jobs, one delete: which one went is unknown, so both stay held.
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
  h.note(result("c8", false, scheduled("j")), now);
  h.note(call("d4", "CronDelete", { id: "j" }), now);
  h.note(result("d4"), now);
  assert.equal(h.pending(now), false, "one create, one delete");
}

{
  // Two recurring jobs, the result names each: a delete drops exactly the one it names, even when
  // it is not the one that ends soonest.
  const h = new ScheduleHolds();
  h.note(call("c9", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  h.note(result("c9", false, scheduled("aaa111")), now);
  h.note(call("c10", "CronCreate", { cron: "9 * * * *", prompt: "b" }), now + 1000);
  h.note(result("c10", false, scheduled("bbb222")), now + 1000);
  h.note(call("d5", "CronDelete", { id: "bbb222" }), now);
  h.note(result("d5", false, "Cancelled job bbb222."), now);
  assert.equal(h.pending(now), true, "aaa111 still held");
  h.note(call("d6", "CronDelete", { id: "aaa111" }), now);
  h.note(result("d6", false, "Cancelled job aaa111."), now);
  assert.equal(h.pending(now), false, "both gone");
}

{
  // A process adopted after a restart is seeded from its transcript; past wakes and fired
  // one-shots are skipped, and a replayed create for a seeded job does not hold it twice.
  const h = new ScheduleHolds();
  h.seed(
    {
      jobs: [
        { id: "j1", cron: "7 * * * *", recurring: true, at: now - 60_000 },
        { id: "j2", cron: "30 9 8 12 *", recurring: false, at: now - 3_600_000 },
      ],
      wakes: [
        { at: now - 60_000, delaySeconds: 600 },
        { at: now - 7_200_000, delaySeconds: 600 },
      ],
    },
    now,
  );
  assert.equal(h.pending(now), true);
  assert.equal(h.pending(now + 13 * 60_000), true, "the recurring job outlasts the wake");
  h.note(call("c11", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  h.note(result("c11", false, scheduled("j1")), now);
  h.note(call("d7", "CronDelete", { id: "j1" }), now);
  h.note(result("d7", false, "Cancelled job j1."), now);
  assert.equal(h.pending(now + 13 * 60_000), false, "one delete clears the job, seeded or not");
}

{
  // stream-json puts the structured result on the line (`tool_use_result`); its id wins over the
  // text, so a create whose text names no job still matches its delete exactly.
  const h = new ScheduleHolds();

  const structured = (id: string, job: string) =>
    JSON.stringify({
      type: "user",
      tool_use_result: { id: job, recurring: true },
      message: { content: [{ type: "tool_result", tool_use_id: id, content: "Done." }] },
    });

  h.note(call("c12", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  h.note(structured("c12", "ee55"), now);
  h.note(call("c13", "CronCreate", { cron: "30 10 8 12 *", prompt: "b", recurring: false }), now);
  h.note(structured("c13", "ff66"), now);
  // Deleting the recurring job leaves the one-shot, though the one-shot ends sooner.
  h.note(call("d8", "CronDelete", { id: "ee55" }), now);
  h.note(result("d8", false, "Cancelled job ee55."), now);
  assert.equal(h.pending(now + 29 * 60_000), true, "the one-shot is still held");
  assert.equal(h.pending(now + 60 * 60_000), false, "and the recurring one is gone");
}

{
  // A delete the process wrote after the restart, read live before the transcript seed lands, is
  // not undone by the seed: the job it cancelled is not held again.
  const h = new ScheduleHolds();
  h.note(call("d9", "CronDelete", { id: "gg77" }), now);
  h.note(result("d9", false, "Cancelled job gg77."), now);
  h.seed(
    { jobs: [{ id: "gg77", cron: "7 * * * *", recurring: true, at: now - 60_000 }], wakes: [] },
    now,
  );
  assert.equal(h.pending(now), false, "the cancelled job stays cancelled");
}

{
  // Live: a durable create is kept on disk by the CLI and holds nothing; the structured result's
  // `maxAgeMs` caps a recurring hold.
  const h = new ScheduleHolds();

  const answered = (id: string, tur: Record<string, unknown>) =>
    JSON.stringify({
      type: "user",
      tool_use_result: tur,
      message: { content: [{ type: "tool_result", tool_use_id: id, content: "Done." }] },
    });

  h.note(call("c20", "CronCreate", { cron: "7 * * * *", prompt: "a", durable: true }), now);
  h.note(answered("c20", { id: "hh1", durable: true }), now);
  assert.equal(h.pending(now), false, "a durable job holds nothing");

  h.note(call("c21", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  h.note(answered("c21", { id: "hh2", durable: false, maxAgeMs: 3_600_000 }), now);
  assert.equal(h.pending(now + 3_600_000), true, "held through maxAgeMs");
  assert.equal(h.pending(now + 3_600_000 + 3 * 60_000), false, "not past it");
}

{
  // A seed under way counts as pending, for at most ten seconds.
  const h = new ScheduleHolds();
  h.seedStarted(now);
  assert.equal(h.pending(now + 5000), true);
  assert.equal(h.pending(now + 301_000), false, "a seed that never settles stops counting");
  h.seedStarted(now);
  h.seedSettled();
  assert.equal(h.pending(now), false, "settled with nothing found");
}

{
  // A delete naming an id no hold carries drops no hold: with a named live job beside it, with
  // one unnamed hold (its create never named the job) or with two, a live job is never let go.
  const named = new ScheduleHolds();
  named.note(call("c30", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  named.note(result("c30", false, scheduled("kk1")), now);
  named.note(call("d30", "CronDelete", { id: "zz9" }), now);
  named.note(result("d30", false, "Cancelled job zz9."), now);
  assert.equal(named.pending(now), true, "the named live job keeps its hold");

  const one = new ScheduleHolds();
  one.note(call("c31", "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
  one.note(result("c31", false, "Done."), now);
  one.note(call("d31", "CronDelete", { id: "zz8" }), now);
  one.note(result("d31", false, "Cancelled job zz8."), now);
  assert.equal(one.pending(now), true, "an unknown id drops no guessed hold");

  const two = new ScheduleHolds();

  for (const id of ["c32", "c33"]) {
    two.note(call(id, "CronCreate", { cron: "7 * * * *", prompt: "a" }), now);
    two.note(result(id, false, "Done."), now);
  }

  two.note(call("d32", "CronDelete", { id: "zz7" }), now);
  two.note(result("d32", false, "Cancelled job zz7."), now);
  two.note(call("d33", "CronDelete", { id: "zz6" }), now);
  two.note(result("d33", false, "Cancelled job zz6."), now);
  assert.equal(two.pending(now), true, "two unnamed holds: which one went is unknown, both stay");
}
