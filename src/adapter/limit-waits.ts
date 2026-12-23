// Sessions a usage limit or a throttled API stopped, and how they go on: each once, not all in the same second, a
// subagent before its lead, and earlier than announced when the limit is lifted earlier. Who may go
// on and the notice itself are the adapter's (`continueAfterLimit`); this file keeps the waits.
import type { StoredWait } from "../state.js";
import { SAME_RESET_MS } from "../usage.js";
import { TIMER_MAX_MS } from "./spawn-mode.js";
import { LIMIT_GRACE_MS } from "./turn.js";

/** Between two sessions that go on. Every one starts a Claude, and after a weekly limit all of them
 *  are due at the same instant (14 notices in 10 ms, 10 Claudes at once, seen 2026-12-23). */
export const LIMIT_PACE_MS = 5000;

/** Time for sessions due at the same instant to get in line before the line is put in order: each
 *  has a timer of its own. */
const GATHER_MS = 1000;

/** Wait `ms` without keeping dsh from exiting. */
const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

/** A notice that found no agent goes out again after this long, this many times: dsh can need a
 *  minute after its start before it hands one out. */
const UNSENT_RETRY_MS = 60_000;

const UNSENT_TRIES = 30;

/** A refusal that named no time ahead: the first try, doubled for each one after it. */
const BLIND_WAIT_MS = 15 * 60_000;

const BLIND_WAIT_MAX_MS = 6 * 60 * 60_000;

/** Tries without a time before the session is left to the person: about a week. */
const BLIND_TRIES = 32;

/** The API throttled the turn, and the CLI gave up after its own ten tries, a few minutes in all:
 *  the first wait, doubled for each throttled turn after it. */
const THROTTLE_WAIT_MS = 2 * 60_000;

const THROTTLE_WAIT_MAX_MS = 30 * 60_000;

/** Throttled turns in a row that are tried again, about an hour and a half in all. After that the
 *  session is left to the person. */
const THROTTLE_TRIES = 6;

/** The first look at the usage after a wait begins, and between two looks. */
const LOOK_FIRST_MS = 10_000;

const LOOK_EVERY_MS = 10 * 60_000;

/** The next look after one that did not show a limit not seen yet, and how many in a row come
 *  that soon: a limit lifted before it was seen is not noticed. */
const LOOK_AGAIN_MS = 3 * 60_000;

const LOOKS_AGAIN = 5;

/** What became of a session whose wait is over: its notice is `sent`, there is nothing to continue
 *  (`gone`), it `waits` again, a turn of its is running (`busy`), or no agent took the notice
 *  (`unsent`). */
export type LimitOutcome = "sent" | "gone" | "waits" | "busy" | "unsent";

/** What the waits need from the adapter they belong to. */
export interface LimitHost {
  /** False once a reload replaced this adapter: the new one has read the same waits from disk. */
  active: () => boolean;
  /** Whether the session was moved to another mount: its wait here is over. */
  elsewhere: (sessionId: string) => boolean;
  parentOf: (sessionId: string) => Promise<string | undefined>;
  proceed: (sessionId: string) => Promise<LimitOutcome>;
  /** The reset of a window that still holds the session, `open` when none does, or `unknown`.
   *  With `named`, the reset a refusal named, figures a little behind it count as full. */
  standing: (sessionId: string, named?: number) => Promise<number | "open" | "unknown">;
  /** Keep the wait for the next dsh, or forget it. */
  save: (sessionId: string, wait: StoredWait | undefined) => void;
  note: (line: string) => void;
}

interface Wait {
  resetAt: number;
  timer: NodeJS.Timeout;
  /** The time is over and the session is in line to go on. */
  due: boolean;
  /** The limit was seen to stand, so a later look that finds it gone means it was lifted. A wait
   *  whose limit the usage figures never show is left to its own time. */
  seen: boolean;
  /** The figures showed the limit at its cap, so from then on less than that means it was lifted. */
  full: boolean;
  /** `resetAt` is a guess: the refusal named no time. */
  blind: boolean;
  tries: number;
  /** Its lead already heard that it goes on. */
  named: boolean;
  /** Which throttled turn in a row this wait follows; 0 for a usage limit. */
  throttled: number;
}

type ArmOptions = { atLeastMs?: number } & Partial<
  Pick<Wait, "seen" | "full" | "blind" | "tries" | "named" | "throttled">
>;

/** The next free moment to continue a session, shared by all mounts and across a reload. */
const PACE = Symbol.for("dsh-oh-my-claude.limit-pace");

/** Take the next free moment: how long to wait for it. Counted from the process start, so that a
 *  clock set back does not hold the line up. */
function paceDelay(): number {
  const shared: typeof globalThis & { [PACE]?: number } = globalThis;
  const now = performance.now();
  const at = Math.max(now, shared[PACE] ?? 0);
  shared[PACE] = at + LIMIT_PACE_MS;

  return at - now;
}

/** `ids` family by family, a lead after its subagents: its notice then names the ones that already
 *  go on, and it does not start their work again. Families keep the order of their first member. */
export function familyOrder(
  ids: ReadonlyArray<string>,
  parents: ReadonlyMap<string, string>,
): Array<string> {
  const families = new Map<string, Array<string>>();

  for (const id of ids) {
    const root = parents.get(id) ?? id;
    families.set(root, [...(families.get(root) ?? []), id]);
  }

  return [...families].flatMap(([root, members]) => [
    ...members.filter((id) => id !== root),
    ...members.filter((id) => id === root),
  ]);
}

/** The waits of one adapter. */
export class LimitWaits {
  private waits = new Map<string, Wait>();
  /** Refusals in a row that named no time, by session. */
  private blindTries = new Map<string, number>();
  /** Throttled turns in a row, by session. */
  private throttles = new Map<string, number>();
  /** The time a session was let go on for, until its turn begins: refused after all, with no time
   *  named, it waits for that one again. */
  private wentFor = new Map<string, number>();
  /** The lead of each subagent that was throttled or stood in the line. */
  private parents = new Map<string, string>();
  private running = false;
  private look: NodeJS.Timeout | undefined;
  /** When the planned look comes; Infinity with none planned. */
  private lookAt = Infinity;
  /** Looks in a row that did not show a limit not seen yet. */
  private misses = 0;

  /** Holds nothing yet: the adapter arms what the last dsh left on disk. */
  constructor(private readonly host: LimitHost) {}

  /** Continue the session once `resetAt` (plus a grace) has passed, in place of any wait it had. */
  arm(sessionId: string, resetAt: number, options: ArmOptions = {}): void {
    const { atLeastMs = 0, seen = false, blind = false, tries = 0, named = false } = options;
    const { throttled = 0, full = false } = options;
    clearTimeout(this.waits.get(sessionId)?.timer);
    const delay = Math.max(resetAt - Date.now() + LIMIT_GRACE_MS, atLeastMs, 0);

    const timer = setTimeout(
      () => {
        if (delay > TIMER_MAX_MS) {
          this.arm(sessionId, resetAt, this.waits.get(sessionId));
        } else {
          this.fall(sessionId);
        }
      },
      Math.min(delay, TIMER_MAX_MS),
    );

    timer.unref?.();

    const wait: Wait = {
      resetAt,
      timer,
      due: false,
      seen,
      full,
      blind,
      tries,
      named,
      throttled,
    };

    this.waits.set(sessionId, wait);
    this.keep(sessionId, wait);

    if (throttled > 0) {
      this.throttles.set(sessionId, throttled);
    }

    // A limit not seen yet is looked at now, not when the look for an earlier wait comes round.
    const planned = this.lookAt !== Infinity;
    this.lookIn(planned && (seen || throttled > 0) ? LOOK_EVERY_MS : LOOK_FIRST_MS);
    this.host.note(
      `${sessionId}: armed for ${new Date(resetAt).toISOString()} (+${Math.round(delay / 1000)}s)`,
    );
  }

  /** Write the wait down for the next dsh, with what its look at the usage has to know. */
  private keep(sessionId: string, wait: Wait): void {
    const { resetAt: at, seen, full, blind, throttled } = wait;
    this.host.save(sessionId, { at, seen, full, blind, throttled });
  }

  /** How long the session would wait if its turn was throttled now; undefined when it would not go on
   *  by itself: it was tried often enough, or it waits for a usage limit already. */
  throttleDelay(sessionId: string): number | undefined {
    const n = this.throttles.get(sessionId) ?? 0;

    return n >= THROTTLE_TRIES || this.waits.get(sessionId)?.throttled === 0
      ? undefined
      : Math.min(THROTTLE_WAIT_MS * 2 ** n, THROTTLE_WAIT_MAX_MS);
  }

  /** The API throttled the session's turn: try again after `throttleDelay`. Once there is none, the
   *  count starts over, for the turn a person's message opens. */
  throttled(sessionId: string): void {
    const delay = this.throttleDelay(sessionId);
    const n = this.throttles.get(sessionId) ?? 0;

    if (delay === undefined) {
      this.host.note(`${sessionId}: throttled again after ${n} tries, left alone`);
      this.throttles.delete(sessionId);

      return;
    }

    this.arm(sessionId, Date.now() + delay, { throttled: n + 1 });

    // Its lead hears that it failed within the next moments, and has to hear then that it goes on.
    this.meetLead(sessionId).catch((cause: unknown) =>
      this.host.note(`${sessionId}: no lead read: ${String(cause)}`),
    );
  }

  /** Note whose subagent the session is, for `childrenInLine`; nothing for any other session. */
  private async meetLead(sessionId: string): Promise<void> {
    const parent = await this.host.parentOf(sessionId);

    if (parent !== undefined) {
      this.parents.set(sessionId, parent);
    }
  }

  /** Whether the session waits for a throttled API and not for a usage limit. */
  isThrottled(sessionId: string): boolean {
    return (this.waits.get(sessionId)?.throttled ?? 0) > 0;
  }

  /** Wait again after a refusal. `resetAt` is the time it named; without one, `before` (the wait this
   *  turn replaced) still holds when it is ahead, and otherwise the session tries again after a
   *  while, later each time. */
  refused(sessionId: string, resetAt: number | undefined, before: number | undefined): void {
    // Refusals close together share one failed reading: each session gets its own quick looks.
    this.misses = 0;
    const known = resetAt ?? (before !== undefined && before > Date.now() ? before : undefined);

    if (known !== undefined) {
      this.blindTries.delete(sessionId);
      this.arm(sessionId, known);

      return;
    }

    const n = this.blindTries.get(sessionId) ?? 0;

    if (n >= BLIND_TRIES) {
      this.host.note(`${sessionId}: refused ${n} times with no reset named, left alone`);

      return;
    }

    this.blindTries.set(sessionId, n + 1);
    const delay = Math.min(BLIND_WAIT_MS * 2 ** n, BLIND_WAIT_MAX_MS);
    this.arm(sessionId, Date.now() + delay, { blind: true });
  }

  /** The time the session waits for, or was just let go on for; undefined when it does neither. */
  until(sessionId: string): number | undefined {
    return this.waits.get(sessionId)?.resetAt ?? this.wentFor.get(sessionId);
  }

  /** The reset the session waits for while the usage figures have not shown it at its cap yet. */
  lagging(sessionId: string): number | undefined {
    const wait = this.waits.get(sessionId);

    return wait === undefined || wait.full || wait.blind || wait.throttled > 0
      ? undefined
      : wait.resetAt;
  }

  /** Forget the session's wait and answer the time it was for, as `until` does. */
  clear(sessionId: string): number | undefined {
    const wait = this.waits.get(sessionId);
    const wentFor = this.wentFor.get(sessionId);
    this.wentFor.delete(sessionId);

    if (!wait) {
      return wentFor;
    }

    clearTimeout(wait.timer);
    this.waits.delete(sessionId);
    this.host.save(sessionId, undefined);

    return wait.resetAt;
  }

  /** The subagents of `leadId` that are in line to go on, or go on soon after a throttled turn, and
   *  that it has not been told of (`name`). */
  childrenInLine(leadId: string): Array<string> {
    return [...this.parents].flatMap(([id, parent]) =>
      parent === leadId && !this.isNamed(id) && (this.waits.get(id)?.due || this.isThrottled(id))
        ? [id]
        : [],
    );
  }

  /** The lead of this subagent in line has been told that it goes on. */
  name(sessionId: string): void {
    const wait = this.waits.get(sessionId);

    if (wait) {
      wait.named = true;
    }
  }

  /** Whether its lead was told already, so that the lead's next notice leaves this subagent out. */
  isNamed(sessionId: string): boolean {
    return this.waits.get(sessionId)?.named ?? false;
  }

  /** The session's turn was answered: the next refusal without a time, or throttled turn, starts from
   *  the first try. */
  answered(sessionId: string): void {
    this.blindTries.delete(sessionId);
    this.throttles.delete(sessionId);
  }

  /** The session is due: put it in line. */
  private fall(sessionId: string): void {
    const wait = this.waits.get(sessionId);

    if (!wait) {
      return;
    }

    clearTimeout(wait.timer);
    wait.due = true;
    this.run().catch((cause: unknown) => this.host.note(`line stopped: ${String(cause)}`));
  }

  /** Continue every session in line, one after the other. A second call while one runs only adds to
   *  the line. */
  private async run(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      // One pass per round of due sessions: those that fall due meanwhile are the next round.
      for (;;) {
        await pause(GATHER_MS);
        const due = [...this.waits].flatMap(([id, wait]) => (wait.due ? [id] : []));

        if (due.length === 0 || !this.host.active()) {
          return;
        }

        for (const id of due) {
          await this.meetLead(id).catch(() => {});
        }

        for (const id of familyOrder(due, this.parents)) {
          await this.next(id);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Continue one session when its moment comes, unless a message or a reload was quicker. */
  private async next(sessionId: string): Promise<void> {
    const wait = this.waits.get(sessionId);

    if (!wait?.due) {
      return;
    }

    if (this.host.elsewhere(sessionId)) {
      this.clear(sessionId);

      return;
    }

    const delay = paceDelay();

    if (delay > 0) {
      await pause(delay);
    }

    if (this.waits.get(sessionId) !== wait || !this.host.active()) {
      wait.due = false;

      return;
    }

    let outcome: LimitOutcome = "unsent";

    try {
      outcome = await this.host.proceed(sessionId);
    } catch (error) {
      this.host.note(`${sessionId}: ${String(error)}`);
    }

    wait.due = false;

    // Its turn has begun, or a new wait was armed: that one is not this one's to settle.
    if (this.waits.get(sessionId) !== wait) {
      return;
    }

    if (outcome === "busy" || (outcome === "unsent" && wait.tries < UNSENT_TRIES)) {
      this.arm(sessionId, Date.now(), {
        atLeastMs: UNSENT_RETRY_MS,
        seen: wait.seen,
        full: wait.full,
        named: wait.named,
        throttled: wait.throttled,
        tries: outcome === "busy" ? wait.tries : wait.tries + 1,
      });
    } else {
      this.clear(sessionId);

      if (outcome === "sent") {
        this.wentFor.set(sessionId, wait.resetAt);
      }
    }
  }

  /** Look at the usage in `ms`, unless a look is planned that comes sooner. */
  private lookIn(ms: number): void {
    const at = Date.now() + ms;

    if (this.lookAt <= at) {
      return;
    }

    clearTimeout(this.look);
    this.lookAt = at;

    this.look = setTimeout(() => {
      this.lookAt = Infinity;
      void this.lookAndPlan();
    }, ms);

    this.look.unref?.();
  }

  /** Look at the usage and plan the next look while a session still waits. Never rejects. */
  private async lookAndPlan(): Promise<void> {
    let missed = false;

    try {
      missed = await this.lookNow();
    } catch (error) {
      this.host.note(`usage look: ${String(error)}`);
    }

    this.misses = missed ? this.misses + 1 : 0;

    if (this.waits.size > 0 && this.host.active()) {
      this.lookIn(missed && this.misses <= LOOKS_AGAIN ? LOOK_AGAIN_MS : LOOK_EVERY_MS);
    }
  }

  /** Let sessions go on whose limit was lifted before its time, and give a guessed wait the real
   *  time once the usage figures name it. True when a limit not seen yet was not shown. */
  private async lookNow(): Promise<boolean> {
    let missed = false;

    if (!this.host.active()) {
      return missed;
    }

    for (const [id, wait] of this.waits) {
      // The usage figures say nothing about a throttled API.
      if (wait.due || wait.throttled > 0 || this.host.elsewhere(id)) {
        continue;
      }

      const atCap = await this.host.standing(id);

      const capped = atCap !== "open" && atCap !== "unknown";
      const full = wait.full || (capped && Math.abs(atCap - wait.resetAt) <= SAME_RESET_MS);
      const standing = full ? atCap : await this.host.standing(id, this.lagging(id));

      if (this.waits.get(id) !== wait || wait.due) {
        continue;
      }

      if (standing === "open" && wait.seen) {
        this.host.note(`${id}: the limit was lifted early`);
        this.fall(id);
      } else if (standing !== "open" && standing !== "unknown") {
        if (wait.blind) {
          this.arm(id, standing, { seen: true });
          continue;
        }

        // A window that reopens long before this wait ends is not the one it waits for.
        const seen = wait.seen || standing > wait.resetAt - SAME_RESET_MS;

        if (seen !== wait.seen || full !== wait.full) {
          wait.seen = seen;
          wait.full = full;
          // Written down: a limit lifted while dsh is down is noticed by the next one.
          this.keep(id, wait);
        }
      }

      missed ||= !wait.seen;
    }

    return missed;
  }
}
