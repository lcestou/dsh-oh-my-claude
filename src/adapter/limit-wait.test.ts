// A usage limit stops the request it refused, not always the turn; and the wait for its reset can
// be longer than one timer holds.
import { strict as assert } from "node:assert";
import type { ClaudeEvent } from "../process.js";
import { Translator } from "../translator.js";
import { familyOrder, LimitWaits } from "./limit-waits.js";
import type { LimitHost } from "./limit-waits.js";
import type { StoredWait } from "../state.js";
import { onFakeClock } from "../test-clock.js";

const refused = {
  type: "rate_limit_event",
  rate_limit_info: { status: "rejected", resetsAt: Math.floor(Date.now() / 1000) + 3600 },
} as const;

/** A message starting to stream: the turn's own, or a subagent's under `parent`. */
const starting = (id: string, parent?: string) =>
  ({
    type: "stream_event",
    event: { type: "message_start", message: { id } },
    ...(parent === undefined ? {} : { parent_tool_use_id: parent }),
  }) as const;

// A subagent on another model hits that model's limit; the main model goes on and finishes.
{
  const t = new Translator({ continueAfterLimit: true });
  t.translate(starting("main-1"));
  t.translate(refused);
  t.translate(starting("main-2"));
  const end = t.translate({ type: "result", subtype: "success", is_error: false }).at(-1);
  assert.deepEqual(end, { type: "finish", reason: { kind: "stop" } }, "the turn is not a failure");
  assert.equal(t.limitResetAt, undefined, "and nothing waits for the reset");
}

// Another subagent answering says nothing about the turn itself, which is still refused.
{
  const t = new Translator({ continueAfterLimit: true });
  t.translate(starting("main-1"));
  t.translate(refused);
  t.translate(starting("sub-1", "toolu_task"));
  const end = JSON.stringify(t.translate({ type: "result", is_error: false }).at(-1));
  assert.ok(end.includes("RATE_LIMIT"), `a refused turn still ends on its limit: ${end}`);
}

// Refused again in the same process, the CLI names no reset: the result still says a limit did it.
{
  const t = new Translator({ continueAfterLimit: true });
  t.translate({ type: "result", is_error: true, api_error: "usage_limit_reached" });
  assert.equal(t.limitRefused, true);
  assert.equal(t.limitResetAt, undefined);
}

// Out of credits as well: the plan's window reopens first, and Claude goes on then.
{
  const t = new Translator({ continueAfterLimit: true });
  const plan = Math.floor(Date.now() / 1000) + 48 * 3600;

  t.translate({
    type: "rate_limit_event",
    rate_limit_info: {
      status: "rejected",
      resetsAt: plan,
      overageStatus: "rejected",
      overageResetsAt: plan + 7 * 24 * 3600,
    },
  });

  assert.equal(t.limitResetAt, plan * 1000);
}

assert.deepEqual(
  familyOrder(
    ["lead", "other", "kid-1", "kid-2"],
    new Map([
      ["kid-1", "lead"],
      ["kid-2", "lead"],
    ]),
  ),
  ["kid-1", "kid-2", "lead", "other"],
  "a lead goes on after its subagents",
);

/** Waits whose adapter is played by the test: `went` lists who went on and when, in seconds. */
const waitsOf = (over: Partial<LimitHost> = {}) => {
  const from = Date.now();
  const went: Array<string> = [];
  const saved = new Map<string, number>();
  const stored = new Map<string, StoredWait>();

  const waits = new LimitWaits({
    active: () => true,
    elsewhere: () => false,
    parentOf: async () => undefined,
    standing: async () => "unknown",
    modelOf: () => undefined,
    save: (id, wait) => {
      if (wait === undefined) {
        saved.delete(id);
        stored.delete(id);
      } else {
        saved.set(id, wait.at);
        stored.set(id, wait);
      }
    },
    note: () => {},
    proceed: async (id) => {
      went.push(`${id}@${Math.round((Date.now() - from) / 1000)}`);

      return "sent";
    },
    ...over,
  });

  return { waits, went, saved, stored };
};

const MINUTE = 60_000;

const HOUR = 60 * MINUTE;

// All due at once: one every five seconds, across mounts too, a lead last in its family.
await onFakeClock(async (pass) => {
  const a = waitsOf({ parentOf: async (id) => (id === "kid" ? "lead" : undefined) });
  const b = waitsOf();
  const at = Date.now() + HOUR;

  for (const id of ["lead", "one", "kid"]) {
    a.waits.arm(id, at);
  }

  b.waits.arm("box", at);
  await pass(HOUR);
  assert.deepEqual([...a.went, ...b.went], [], "not before the reset and its grace");
  await pass(MINUTE);

  const all = [...a.went, ...b.went]
    .map((line) => Number(line.split("@")[1]))
    .toSorted((x, y) => x - y);

  assert.deepEqual(all, [3606, 3611, 3616, 3621]);
  assert.deepEqual(
    a.went.map((line) => line.split("@")[0]),
    ["kid", "lead", "one"],
  );
  assert.equal(a.saved.size, 0, "nothing is left for the next dsh");
});

// A lead that is written to before its own turn in line can name the subagents still to come.
await onFakeClock(async (pass) => {
  const { waits, went } = waitsOf({
    parentOf: async (id) => (id.startsWith("kid") ? "lead" : undefined),
  });

  for (const id of ["lead", "kid-1", "kid-2", "other"]) {
    waits.arm(id, Date.now() + HOUR);
  }

  await pass(HOUR);
  assert.deepEqual(waits.childrenInLine("lead"), [], "nobody is due yet");
  await pass(8000);
  assert.deepEqual(went, ["kid-1@3606"]);
  assert.deepEqual(waits.childrenInLine("lead"), ["kid-2"]);
  assert.deepEqual(waits.childrenInLine("other"), []);
  waits.name("kid-2");
  waits.name("kid-1");
  assert.deepEqual([waits.isNamed("kid-2"), waits.isNamed("kid-1")], [true, false]);
  assert.deepEqual(waits.childrenInLine("lead"), [], "told once");
  await pass(MINUTE);
  assert.deepEqual(waits.childrenInLine("lead"), [], "all of them went on");
  assert.equal(waits.isNamed("kid-2"), false, "at the next limit it is named again");
});

// A message during the limit: the turn it opens is refused with no time named, and the wait stays.
await onFakeClock(async (pass) => {
  const { waits, went } = waitsOf();
  waits.arm("s", Date.now() + HOUR);
  await pass(10 * MINUTE);
  waits.refused("s", undefined, waits.clear("s"));
  await pass(HOUR);
  assert.deepEqual(went, ["s@3606"], "once, at the time the first refusal named");
});

// Somebody writes while the session stands in line: its own turn is enough.
await onFakeClock(async (pass) => {
  const { waits, went } = waitsOf();
  waits.arm("first", Date.now() + MINUTE);
  waits.arm("second", Date.now() + MINUTE);
  await pass(MINUTE + 6000);
  waits.clear("second");
  await pass(HOUR);
  assert.equal(went.length, 1);
});

// A reload or a restart took over: the old copy says nothing and leaves the stored wait alone.
await onFakeClock(async (pass) => {
  let active = true;
  const { waits, went, saved } = waitsOf({ active: () => active });
  waits.arm("s", Date.now() + MINUTE);
  active = false;
  await pass(HOUR);
  assert.deepEqual([went, saved.size], [[], 1]);
});

// dsh had no agent ready: tried again each minute, and kept on disk until the notice is out.
await onFakeClock(async (pass) => {
  let tries = 0;
  const { waits, saved } = waitsOf({ proceed: async () => (++tries < 3 ? "unsent" : "sent") });
  waits.arm("s", Date.now());
  await pass(MINUTE);
  assert.deepEqual([tries, saved.size], [1, 1]);
  await pass(3 * MINUTE);
  assert.deepEqual([tries, saved.size], [3, 0]);
});

// Lifted before its time.
await onFakeClock(async (pass) => {
  let standing: number | "open" = Date.now() + 48 * HOUR;
  const { waits, went } = waitsOf({ standing: async () => standing });
  waits.arm("s", Date.now() + 48 * HOUR);
  await pass(HOUR);
  assert.deepEqual(went, []);
  standing = "open";
  await pass(11 * MINUTE);
  assert.equal(went.length, 1, "within one look");
});

// A limit the usage figures never show: tried early now and then, less and less often.
await onFakeClock(async (pass) => {
  const reset = Date.now() + 144 * HOUR;
  const tried: Array<number> = [];
  const from = Date.now();

  const { waits } = waitsOf({
    standing: async () => "open",
    proceed: async () => {
      tried.push(Math.round((Date.now() - from) / HOUR));
      waits.refused("s", reset, waits.clear("s"));

      return "sent";
    },
  });

  waits.refused("s", reset, undefined);
  await pass(24 * HOUR);
  assert.ok(tried.length <= 9, `${tried.length} tries on the first day`);
  await pass(110 * HOUR);
  assert.ok(tried.length <= 28, `${tried.length} tries in all`);
});

// The same when each start first finds a turn running or no agent.
for (const first of ["busy", "unsent"] as const) {
  await onFakeClock(async (pass) => {
    const reset = Date.now() + 144 * HOUR;
    let asked = 0;
    let tried = 0;

    const { waits } = waitsOf({
      standing: async () => "open",
      proceed: async () => {
        if (asked++ % 2 === 0) {
          return first;
        }

        tried++;
        waits.refused("s", reset, waits.clear("s"));

        return "sent";
      },
    });

    waits.refused("s", reset, undefined);
    await pass(24 * HOUR);
    assert.ok(tried > 3 && tried <= 9, `${tried} tries on the first day`);
  });
}

// A turn typed and answered while the adapter still reads the figures: the wait is over.
await onFakeClock(async (pass) => {
  const held: Array<boolean> = [];

  const { waits } = waitsOf({
    standing: async () => "open",
    proceed: async (id, holds) => {
      held.push(holds());
      waits.clear(id);
      waits.answered(id);
      held.push(holds());

      return "gone";
    },
  });

  waits.refused("s", Date.now() + 144 * HOUR, undefined);
  await pass(HOUR);
  assert.deepEqual(held, [true, false]);
});

// A plugin reload while a start is under way: the new adapter has the wait, the old one leaves it be.
for (const outcome of ["busy", "unsent", "sent"] as const) {
  await onFakeClock(async (pass) => {
    let active = true;
    const held: Array<boolean> = [];
    const saves: Array<string> = [];

    const { waits } = waitsOf({
      active: () => active,
      standing: async () => "open",
      save: (id, wait) => saves.push(wait ? `keep ${id}` : `forget ${id}`),
      proceed: async (_id, holds) => {
        active = false;
        held.push(holds());

        return outcome;
      },
    });

    waits.refused("s", Date.now() + 144 * HOUR, undefined);
    await pass(3 * HOUR);
    assert.deepEqual([held, saves], [[false], ["keep s"]]);
  });
}

// No agent from before the reset until some time after it: the tries before it do not count.
for (const [before, after] of [
  [29, 5],
  [25, 15],
  [31, 20],
  [2, 25],
] as const) {
  await onFakeClock(async (pass) => {
    const reset = Date.now() + 10 * HOUR;
    let sent = 0;

    const { waits } = waitsOf({
      standing: async () => (reset - Date.now() < before * MINUTE ? "open" : reset),
      proceed: async () => {
        const back = Date.now() > reset + after * MINUTE;
        sent += back ? 1 : 0;

        return back ? "sent" : "unsent";
      },
    });

    waits.refused("s", reset, undefined);
    await pass(12 * HOUR);
    assert.equal(sent, 1, `lifted ${before} min before, agent back ${after} min after`);
  });
}

// The same pause after a dsh restart, and none left once a turn was answered.
await onFakeClock(async (pass) => {
  const reset = Date.now() + 144 * HOUR;
  const { waits, went } = waitsOf({ standing: async () => "open" });
  waits.arm("s", reset, { since: Date.now(), early: 4 });
  await pass(75 * MINUTE);
  assert.deepEqual(went, []);
  await pass(20 * MINUTE);
  assert.equal(went.length, 1);
  waits.answered("s");
  waits.refused("s", reset, waits.clear("s"));
  await pass(13 * MINUTE);
  assert.equal(went.length, 2);
});

// The reading fails: asked again within minutes, and only a few times that soon.
await onFakeClock(async (pass) => {
  let looks = 0;

  const { waits } = waitsOf({
    standing: async () => {
      looks++;

      return "unknown";
    },
  });

  waits.refused("s", Date.now() + 144 * HOUR, undefined);
  await pass(10 * HOUR);
  assert.ok(looks > 55 && looks < 70, `${looks} looks in ten hours`);
});

// Let go on too early and refused again with no time named: it waits for the time it had.
await onFakeClock(async (pass) => {
  let standing: number | "open" = Date.now() + 90 * HOUR;
  const { waits, went, saved } = waitsOf({ standing: async () => standing });
  const reset = Date.now() + 90 * HOUR;
  waits.arm("s", reset);
  await pass(MINUTE);
  standing = "open";
  await pass(11 * MINUTE);
  assert.equal(went.length, 1);
  waits.refused("s", undefined, waits.clear("s"));
  assert.equal(saved.get("s"), reset);
});

// A turn is running when the wait ends: it goes on after that turn, however long it takes.
await onFakeClock(async (pass) => {
  let busy = true;
  let sent = 0;

  const { waits, saved } = waitsOf({
    proceed: async () => {
      sent += busy ? 0 : 1;

      return busy ? "busy" : "sent";
    },
  });

  waits.arm("s", Date.now());
  await pass(2 * HOUR);
  assert.deepEqual([sent, saved.size], [0, 1]);
  busy = false;
  await pass(2 * MINUTE);
  assert.deepEqual([sent, saved.size], [1, 0]);
});

// Moved to another account: over here, on disk too, or a restart would bring it back.
await onFakeClock(async (pass) => {
  const { waits, went, saved } = waitsOf({ elsewhere: () => true });
  waits.arm("s", Date.now() + MINUTE);
  await pass(HOUR);
  assert.deepEqual([went, saved.size], [[], 0]);
});

// No time named and none known: the usage figures give it, else it tries later and later.
await onFakeClock(async (pass) => {
  const reset = Date.now() + 30 * HOUR;
  const { waits, went } = waitsOf({ standing: async () => reset });
  waits.refused("s", undefined, undefined);
  await pass(29 * HOUR);
  assert.deepEqual(went, []);
  await pass(2 * HOUR);
  assert.equal(went.length, 1);
  const blind = waitsOf();
  const at = () => Math.round(((blind.saved.get("s") ?? 0) - Date.now()) / MINUTE);
  const waited: Array<number> = [];

  for (let i = 0; i < 7; i++) {
    blind.waits.refused("s", undefined, undefined);
    waited.push(at());
  }

  assert.deepEqual(waited, [15, 30, 60, 120, 240, 360, 360]);
});

// A guessed wait gets the real time from the usage figures after a restart too.
await onFakeClock(async (pass) => {
  const reset = Date.now() + 30 * HOUR;
  const { waits, stored } = waitsOf({ standing: async () => reset });
  waits.arm("s", Date.now() + HOUR, { blind: true });
  assert.equal(stored.get("s")?.blind, true);
  await pass(MINUTE);
  assert.equal(stored.get("s")?.at, reset);
  assert.equal(stored.get("s")?.blind, false);
});

// It stays a guess when its try finds the session busy, so the figures can still correct it.
await onFakeClock(async (pass) => {
  const { waits, stored } = waitsOf({ proceed: async () => "busy" });
  waits.arm("s", Date.now() + MINUTE, { blind: true });
  await pass(3 * MINUTE);
  assert.equal(stored.get("s")?.blind, true);
});

// The API throttles: tried again after longer and longer, then left to the person.
await onFakeClock(async (pass) => {
  // The usage page has nothing to say about it, whatever it shows.
  const { waits, went, stored } = waitsOf({ standing: async () => "open" });
  const waited: Array<number | undefined> = [];

  for (let i = 0; i < 6; i++) {
    const delay = waits.throttleDelay("s");
    waited.push(delay === undefined ? undefined : delay / MINUTE);
    waits.throttled("s");
    assert.equal(waits.isThrottled("s"), true);
    assert.equal(stored.get("s")?.throttled, i + 1);
    await pass((delay ?? 0) - MINUTE);
    assert.equal(went.length, i, "not before its time");
    await pass(MINUTE + 7000);
    assert.equal(went.length, i + 1);
    waits.clear("s");
  }

  assert.deepEqual(waited, [2, 4, 8, 16, 30, 30]);
  assert.equal(waits.throttleDelay("s"), undefined, "the chat promises nothing more");
  waits.throttled("s");
  await pass(48 * HOUR);
  assert.deepEqual([went.length, stored.size], [6, 0], "it does not go on for ever");
  assert.equal(waits.throttleDelay("s"), 2 * MINUTE, "a message starts over");
  waits.throttled("s");
  waits.clear("s");
  waits.answered("s");
  assert.equal(waits.throttleDelay("s"), 2 * MINUTE, "so does an answer");
});

// Many throttled in the same second go on one after the other, and a restart keeps the count.
await onFakeClock(async (pass) => {
  const { waits, went, stored } = waitsOf();
  const ids = Array.from({ length: 12 }, (_, i) => `s${i}`);
  ids.forEach((id) => waits.throttled(id));
  await pass(5 * MINUTE);
  const times = went.map((line) => Number(line.split("@")[1]));
  assert.equal(times.length, 12);
  assert.ok(times.every((at, i) => i === 0 || at - (times[i - 1] ?? 0) === 5));
  assert.equal(stored.size, 0);
  const next = waitsOf().waits;
  next.arm("s", Date.now(), { throttled: 6 });
  assert.equal(next.throttleDelay("s"), undefined);
});

// A message during the wait takes its place. A usage limit that stands outlasts a throttled turn.
await onFakeClock(async (pass) => {
  const { waits, went } = waitsOf();
  waits.throttled("s");
  waits.clear("s");
  waits.arm("full", Date.now() + 5 * HOUR);
  waits.throttled("full");
  await pass(HOUR);
  assert.deepEqual([went, waits.isThrottled("full")], [[], false]);
});

// The lead of a throttled subagent can say that it goes on, before it does.
await onFakeClock(async (pass) => {
  const { waits } = waitsOf({ parentOf: async () => "lead" });
  waits.throttled("kid");
  await pass(0);
  assert.deepEqual(waits.childrenInLine("lead"), ["kid"]);
  waits.name("kid");
  assert.deepEqual(waits.childrenInLine("lead"), [], "told once");
  waits.clear("kid");
  assert.deepEqual(waits.childrenInLine("lead"), []);
});

// How the CLI (2.1.357) ends a turn on each refusal, taken from it against a stand-in API.
{
  const said =
    "API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited.";

  /** The end of a turn, and whether the session is tried again. */
  const end = (frame: Partial<Extract<ClaudeEvent, { type: "result" }>>, via?: string) => {
    const options = { continueAfterLimit: true, throttleDelay: () => 4 * MINUTE };
    const t = new Translator(via === undefined ? options : { ...options, via });
    t.translate({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });

    const last = JSON.stringify(
      t.translate({ type: "result", subtype: "success", is_error: true, ...frame }).at(-1),
    );

    assert.equal(last.includes("in about 4 min"), t.throttled, last);

    return t.throttled;
  };

  assert.equal(end({ api_error_status: 429, result: said }), true);
  assert.equal(end({ api_error_status: 529, result: "API Error: 529 Overloaded." }), true);

  const others: Array<Parameters<typeof end>[0]> = [
    { api_error_status: 429, api_error: "usage_limit_reached", result: "You've hit your limit" },
    { api_error_status: 429, result: "You've hit your weekly limit" },
    { api_error_status: 429, api_error: "long_context_credits_required", result: "Usage credits" },
    { api_error_status: 400, result: "API Error: 400 messages.0: bad" },
    { api_error_status: 400, result: "Credit balance is too low" },
    { api_error_status: 401, result: "Failed to authenticate. API Error: 401 invalid" },
    { api_error_status: 402, result: "API Error: 402 billing" },
    { api_error_status: 403, api_error: "request_forbidden", result: "API Error: 403 no access" },
    { api_error_status: 500, result: "API Error: 500 Internal server error." },
    { api_error: "unexpected_response", result: "API Error: malformed response" },
    { is_error: false, result: said },
  ];

  for (const frame of others) {
    assert.equal(end(frame), false, JSON.stringify(frame));
  }

  assert.equal(
    end({ api_error_status: 429, result: said }, "router:8080"),
    false,
    "a router's own",
  );
}

// Usage credits renew by the month, past the 24.8 days one timer can hold.
await onFakeClock(async (pass) => {
  const { waits, went } = waitsOf();
  waits.arm("s", Date.now() + 30 * 24 * HOUR);
  await pass(25 * 24 * HOUR);
  assert.deepEqual(went, []);
  await pass(6 * 24 * HOUR);
  assert.equal(went.length, 1);
});

console.log("limit wait ok");

process.exit(0);
