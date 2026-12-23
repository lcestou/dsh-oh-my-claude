// Which plan limits bind the session in front of the reader, and how badly. The API grades every
// window itself (`severity`) and names the model a scoped one belongs to, so this follows its
// grading rather than a threshold of ours, and a model or limit kind added later is covered by
// the same rule without an edit here.

import { bindsModel } from "../limit-model.js";

/** A usage window as the usage route sends it. */
export interface LimitWindow {
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  severity?: string;
  model?: string;
}

/** How loud a limit is: `critical` when the API says so, `warning` for any other grade that is
 *  not `normal`, so a grade the API adds later still shows rather than passing silently. */
export type LimitLevel = "critical" | "warning";

/** The part of a usage answer the limit warnings read. */
export interface LimitAnswer {
  ok: boolean;
  windows?: ReadonlyArray<LimitWindow>;
  /** The box's Claude Code talks to a router, not to Anthropic. */
  routed?: boolean;
}

/** The loudest window that binds `model`, with its level, or undefined when every binding window
 *  is normal or ungraded. Critical beats warning; between two at the same level, the one that
 *  resets later wins, since that is how long the session is held up. */
export function worstLimit(
  windows: ReadonlyArray<LimitWindow>,
  model: string | undefined,
): { level: LimitLevel; window: LimitWindow } | undefined {
  let found: { level: LimitLevel; window: LimitWindow } | undefined;

  for (const w of windows) {
    if (!w.severity || w.severity === "normal" || !bindsModel(w, model)) {
      continue;
    }

    const level: LimitLevel = w.severity === "critical" ? "critical" : "warning";
    const louder = !found || (level === "critical" && found.level === "warning");
    const longer = found?.level === level && (w.resetsAt ?? 0) > (found.window.resetsAt ?? 0);

    if (louder || longer) {
      found = { level, window: w };
    }
  }

  return found;
}

/** The limit to warn about for a session on `model`, read from a usage answer. Nothing when the
 *  answer failed, and nothing while the box's traffic goes to a router: those turns do not spend
 *  the plan, so a full window does not hold the session up, and a warning that names the Sonnet or
 *  weekly limit would be about a model the session is not using. */
export function limitFor(
  answer: LimitAnswer,
  model: string | undefined,
): ReturnType<typeof worstLimit> {
  return answer.ok && !answer.routed && answer.windows
    ? worstLimit(answer.windows, model)
    : undefined;
}

/** How long before a login ends its date starts to show. */
const LOGIN_END_NOTICE_MS = 14 * 86_400_000;

/** The moment a login ends, when that is worth saying: within two weeks, or already past. Undefined
 *  earlier than that and when the CLI reported no date, so the usage caption stays as short as it
 *  was for everyone whose login is not about to lapse. */
export const loginEndSoon = (endsAt: number | undefined, now = Date.now()): number | undefined =>
  endsAt !== undefined && endsAt - now <= LOGIN_END_NOTICE_MS ? endsAt : undefined;
