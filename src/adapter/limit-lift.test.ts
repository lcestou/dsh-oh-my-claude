// A usage limit that is lifted days before its printed reset: every waiting session goes on, once,
// whatever happened around that moment. The waits and the reading of the figures are the real ones;
// the API, the figures, dsh's restarts and the turns are played here.
import assert from "node:assert/strict";
import { onFakeClock } from "../test-clock.js";
import type { StoredWait } from "../state.js";
import { limitStanding, stillLimitedUntil } from "../usage.js";
import { LimitWaits } from "./limit-waits.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** When the limit is lifted, from the start of a case. */
const LIFT = HOUR;

/** The windows a session can be refused on, and how fast each filled up, in percent an hour. */
const KINDS = {
  week: { window: "week", model: "claude-opus-5-6", pace: 2 },
  "week of its model": { window: "fable", model: "claude-fable-5-2", pace: 2 },
  "five hours": { window: "session", model: "claude-opus-5-6", pace: 30 },
} as const;

interface Case {
  kind: keyof typeof KINDS;
  /** Minutes from the lift to the refusal: negative before it. */
  refused: number;
  /** Minutes the figures come late. */
  late: number;
  /** Minutes the API goes on refusing after the lift. */
  slow: number;
  /** Minutes from the lift to dsh's restart. */
  restart: number | undefined;
  /** Every reading fails for this many minutes after the refusal. */
  blind: number;
  /** What the windows that did not refuse it show, before and after; at 100 only another model's. */
  others: 40 | 97 | 100;
  /** What the first tries to go on meet, and how many of them. */
  first: readonly ["busy" | "unsent", number] | undefined;
  /** The lift gives the window a new reset, or leaves the old one. */
  moves: boolean;
}

/** Play one case: when the session went on for good, how often it was refused on the way, and how
 *  often it went on after that. */
async function play(c: Case) {
  const result = { doneAt: Infinity, early: 0, again: 0 };

  await onFakeClock(async (pass) => {
    const start = Date.now();
    const { window, model, pace } = KINDS[c.kind];
    const lift = start + LIFT;
    const refusedAt = lift + c.refused * MINUTE;
    const reset = start + (window === "session" ? 5 : 144) * HOUR;
    const stored = new Map<string, StoredWait>();
    let loaded = true;
    let waits: LimitWaits;
    let live = 0;
    let tries = 0;

    /** The figures as the account's page shows them now, rounded down. */
    const read = () => {
      const at = Date.now() - c.late * MINUTE;
      const over = at >= lift;
      const filled = Math.floor(Math.min(100, 100 - ((refusedAt - at) / HOUR) * pace));

      const rest = (label: string) => (c.others < 100 ? c.others : label === "fable" ? 100 : 40);

      // The two weeks reset together, as the real ones do.
      const shown = (label: string) => ({
        label,
        usedPercent: label !== window ? rest(label) : over ? 0 : filled,
        resetsAt:
          (label === "session") === (window === "session")
            ? reset + (over && c.moves && label === window ? 9 * HOUR : 0)
            : reset + 20 * HOUR,
      });

      return {
        ok: true as const,
        fetchedAt: Date.now(),
        windows: [shown("session"), shown("week"), { ...shown("fable"), model: "Fable" }],
      };
    };

    /** One turn of the session, as the adapter runs it. */
    const turn = () => {
      const before = waits.clear("s");
      loaded = true;

      if (Date.now() < lift + c.slow * MINUTE) {
        result.early += Date.now() > refusedAt ? 1 : 0;
        waits.refused("s", reset, before);
      } else {
        waits.answered("s");
        result.again += result.doneAt === Infinity ? 0 : 1;
        result.doneAt = Math.min(result.doneAt, (Date.now() - lift) / MINUTE);
      }
    };

    /** A dsh that starts now, with what the last one wrote down. */
    const boot = () => {
      const mine = ++live;

      waits = new LimitWaits({
        active: () => live === mine,
        elsewhere: () => false,
        parentOf: async () => undefined,
        modelOf: () => (loaded ? model : undefined),
        standing: async (_id, refusedOn, near) =>
          Date.now() < refusedAt + c.blind * MINUTE
            ? "unknown"
            : limitStanding(read(), (loaded ? model : undefined) ?? refusedOn, near),
        save: (id, wait) => {
          if (wait) {
            stored.set(id, wait);
          } else {
            stored.delete(id);
          }
        },
        note: () => {},
        proceed: async (id, holds) => {
          const until = stillLimitedUntil(read(), Date.now(), model, waits.near(id));

          if (until !== undefined) {
            waits.arm(id, until);

            return "waits";
          }

          if (c.first && tries++ < c.first[1]) {
            return c.first[0];
          }

          // The turn begins a moment after the notice is out, as in dsh.
          setTimeout(turn, 700);

          return holds() ? "sent" : "gone";
        },
      });

      for (const [id, { at, ...kept }] of new Map(stored)) {
        waits.arm(id, at, { since: 0, ...kept, atLeastMs: 15_000 });
      }
    };

    boot();
    const steps: Array<[number, () => void]> = [[refusedAt, turn]];

    if (c.restart !== undefined && c.restart > c.refused) {
      steps.push([
        lift + c.restart * MINUTE,
        () => {
          loaded = false;
          boot();
        },
      ]);
    }

    for (const [at, step] of steps) {
      await pass(at - Date.now());
      step();
    }

    await pass(lift + 4 * HOUR - Date.now());
  });

  return result;
}

const SECONDS = 1 / 60;
const cases: Array<Case> = [];

/** Spread over the table: a full cross of every column would take minutes. */
const FIRST = [
  undefined,
  ["busy", 1],
  undefined,
  ["unsent", 2],
  undefined,
  undefined,
  ["unsent", 35],
] as const;

for (const kind of ["week", "week of its model", "five hours"] as const) {
  for (const refused of [-50, -9, -2, -4 * SECONDS, 1]) {
    for (const late of [0, 1, 5, 15]) {
      for (const slow of [0, 2, 15]) {
        for (const restart of [undefined, refused + 5 * SECONDS, refused + 3, -1, 1, 8]) {
          for (const blind of [0, 4]) {
            for (const others of [40, 97, 100] as const) {
              // Refused after the lift only by an API that is slower than the button.
              const real = refused < slow && !(others === 100 && kind === "week of its model");

              if (real) {
                const n = cases.length;
                const moves = n % 2 === 0;
                const first = FIRST[n % FIRST.length];
                cases.push({ kind, refused, late, slow, restart, blind, others, first, moves });
              }
            }
          }
        }
      }
    }
  }
}

let latest = 0;
let latestOnTime = 0;
let mostEarly = 0;

for (const c of cases) {
  const { doneAt, early, again } = await play(c);
  const name = JSON.stringify(c);
  assert.notEqual(doneAt, Infinity, `never: ${name}`);
  assert.equal(again, 0, `twice: ${name}`);

  // Only an API that still refuses while the figures are down can cost a turn.
  if (c.slow <= c.late) {
    assert.equal(early, 0, `too early: ${name}`);
  }

  if (c.slow === 0 && c.late === 0 && c.others !== 97 && !c.first) {
    latestOnTime = Math.max(latestOnTime, doneAt);
  }

  latest = Math.max(latest, doneAt);
  mostEarly = Math.max(mostEarly, early);
}

console.log(
  `${cases.length} cases, latest ${latest.toFixed(1)} min, ${latestOnTime.toFixed(1)} on time`,
);

assert.ok(latestOnTime <= 15, "with an API and figures that keep up, within a quarter of an hour");

assert.ok(latest <= 100, "late by minutes, never by days");

assert.ok(mostEarly <= 2, "an API slower than the figures costs two turns at most");

console.log("limit lift ok");
