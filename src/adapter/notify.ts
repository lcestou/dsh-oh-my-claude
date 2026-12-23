// Phone notices: when a Claude turn finishes or a session stops for an approval, a question or a
// plan, wait the box's delay and, unless the person answered or started a new turn by then, send
// one notice through the webhook and Web Push. Off until `notifyOn` is set in the hints store;
// each event can then be switched off on its own (`notify-events.ts`).
import { serverText } from "../locale.js";
import { hub } from "../events.js";
import { errorText } from "../process.js";
import { isRec, stringOf } from "../decode.js";
import type { JsonValue } from "../dsh.js";
import {
  deviceId,
  readDevices,
  readNotifyConfig,
  removeDevices,
  serviceOf,
  vapidKeys,
} from "../notify-store.js";
import { encryptPayload, vapidAuthorization } from "./web-push.js";
import { DETAIL_KEY, eventWanted } from "../notify-events.js";
import { maskSecretText } from "../secret-text.js";

/** What a notice is about. `test` is the Settings button's, never scheduled. */
export type NotifyEvent = "finished" | "failed" | "approval" | "question" | "plan" | "test";

/** The delay used when the hints store holds none. */
export const NOTIFY_DELAY_MS = 60_000;

/** The delays Settings offers; anything else in the store reads as the default. */
export const NOTIFY_DELAY_CHOICES = [0, 30_000, 60_000, 300_000] as const;

/** The stored delay when it is one of the choices, else the default. A hand-edited 45000 reads as
 *  the default rather than as itself, so the select never shows a value it has no option for. */
export const notifyDelayIn = (stored: boolean | number | undefined): number =>
  NOTIFY_DELAY_CHOICES.find((ms) => ms === stored) ?? NOTIFY_DELAY_MS;

/** One notice, in the words the person reads. `session` is null for the test notice. `detail`
 *  is the question or the last line of Claude's reply, present only when the person opted in. */
export interface Note {
  event: NotifyEvent;
  session: string | null;
  title: string;
  message: string;
  tool?: string;
  detail?: string;
}

/** What one delivery did: the webhook's outcome (`none` when no webhook is set, `ok`, or the
 *  failure as text), and per device how many pushes went out, failed, or were dropped as gone. */
export interface DeliveryReport {
  webhook: string;
  sent: number;
  failed: number;
  removed: number;
}

/** The longest session title a notice carries; a push body must stay under 4 KB encrypted. */
const TITLE_MAX = 120;

/** The longest detail line a notice carries; with the title it keeps the push body far under 4 KB. */
const DETAIL_MAX = 200;

/** How much of a detail line is masked: a reply can end in a line of any length, and all but the
 *  first DETAIL_MAX characters are thrown away. */
const DETAIL_SCAN = 4096;

/** The longest workspace folder name the title carries, so the session title keeps most of it. */
const FOLDER_MAX = 40;

/** Webhook redirects taken before giving up; each must stay on the saved URL's host. */
const WEBHOOK_HOPS = 3;

/** No push or webhook call may hold a notice longer than this. */
const SEND_TIMEOUT_MS = 10_000;

/** Splits text into what a reader sees as one character each. */
const graphemes = new Intl.Segmenter();

/** How many characters `text` shows, counted as `cut` counts them. */
const shown = (text: string): number => [...graphemes.segment(text)].length;

/** `text` cut to `max` characters as a reader sees them, so an emoji is never split into half a
 *  surrogate pair or a broken joined sequence. */
const cut = (text: string, max: number): string =>
  [...graphemes.segment(text)]
    .slice(0, max)
    .map((g) => g.segment)
    .join("");

/** The start of a long line, ended before the word that crosses DETAIL_SCAN: half a token no longer
 *  looks like one, so it would go out unmasked. Only plain ASCII makes up a token, so text in a
 *  script without spaces is not thrown away with it. */
const headOf = (line: string): string => {
  if (line.length <= DETAIL_SCAN) {
    return line;
  }

  let end = DETAIL_SCAN;

  while (end > 0 && /[!-~]/.test(line.charAt(end - 1))) {
    end--;
  }

  return line.slice(0, end);
};

/** The notice for `event`, in the server's stored language. The tool name is a code token and is
 *  never translated. What leaves the box is the session title (dsh often writes it from the
 *  first message) and this one event line, plus `detail` when given: the caller passes it only
 *  when the person opted in. Detail is folded to one line and cut at DETAIL_MAX characters; an
 *  empty one is dropped. Token shapes in the title and the detail read as `<token>`. `cwd` adds the workspace's last folder name to the title, so a phone
 *  with several workspaces says where; the rest of the path never leaves the box. */
export function noteFor(
  event: NotifyEvent,
  session: string | null,
  title: string | undefined,
  tool?: string,
  detail?: string,
  cwd?: string,
): Note {
  const message =
    event === "finished"
      ? serverText("notifyFinished")
      : event === "failed"
        ? serverText("notifyFailed")
        : event === "approval"
          ? serverText("notifyApproval", { tool: tool ?? "tool" })
          : event === "question"
            ? serverText("notifyQuestion")
            : event === "plan"
              ? serverText("notifyPlan")
              : serverText("notifyTest");

  // Token shapes are masked before the cut, so a token split at the limit cannot slip past, and
  // whatever `redactSecrets` says: a token Claude read from a file is no env value the box knows.
  const named =
    maskSecretText(title?.trim() ?? "") ||
    (event === "test" ? "Oh My Claude" : serverText("notifyUntitled"));

  // Split on either slash: a Windows workspace path reaches here too. A folder can be named
  // anything, a token included, so it is masked like the title.
  const folder = cut(
    maskSecretText(cwd?.split(/[\\/]/).findLast((p) => p !== "") ?? ""),
    FOLDER_MAX,
  );

  const tail = folder ? ` · ${folder}` : "";

  const note: Note = {
    event,
    session,
    title: cut(named, TITLE_MAX - shown(tail)) + tail,
    message,
  };

  if (tool !== undefined) {
    note.tool = tool;
  }

  const line = cut(
    maskSecretText(headOf(detail?.replaceAll(/\s+/g, " ").trim() ?? "")).trim(),
    DETAIL_MAX,
  );

  if (line) {
    note.detail = line;
  }

  return note;
}

/** The last non-blank line of a reply, Markdown list and heading marks stripped, or undefined
 *  for no text. A reply that ends in a code block gives the block's last line (the fence marks are
 *  skipped), which is still the last thing the person would have read. */
export function lastLine(text: string | undefined): string | undefined {
  const lines = (text ?? "").split("\n").map((l) => l.replace(/^\s*(?:[-*>#]+\s*)+/, "").trim());

  return lines.findLast((l) => l !== "" && !/^(?:`{3,}|~{3,})/.test(l));
}

/** The first question of an AskUserQuestion input (`{ questions: [{ question }] }`), or undefined
 *  for any other shape: the input comes straight off the CLI's wire. */
export function questionOf(input: Readonly<Record<string, JsonValue>>): string | undefined {
  const first: unknown = Array.isArray(input.questions) ? input.questions[0] : undefined;

  return isRec(first) ? stringOf(first.question) : undefined;
}

/** `detail` read through the env-value mask when `redactSecrets` is on, the question as much as
 *  the reply: the line leaves the box for a push service, a webhook and a lock screen. Unchanged
 *  when that switch is off or there is no detail; `noteFor` masks token shapes either way. */
export function maskedDetail(
  detail: (() => string | undefined) | undefined,
  redact: ((s: string) => string) | undefined,
): (() => string | undefined) | undefined {
  if (!detail || !redact) {
    return detail;
  }

  return () => {
    const text = detail();

    return text === undefined ? undefined : redact(text);
  };
}

/** The link a notice opens: the saved origin with the session the plugin's client opens on load,
 *  or null when no form was ever saved (the box cannot know the address a phone reaches it by). */
export const clickUrl = (openUrl: string | null, session: string | null): string | null =>
  openUrl === null
    ? null
    : session === null
      ? `${openUrl}/`
      : `${openUrl}/?omc-open=${encodeURIComponent(session)}`;

/** An endpoint's host for a log line, or "?" when it does not parse; never the path, which is the
 *  subscription's secret. */
const hostOf = (endpoint: string): string => URL.parse(endpoint)?.host ?? "?";

/** The push `Topic` header: a later notice for the same session replaces one the phone has not
 *  fetched yet. RFC 8030 allows 32 base64url characters. */
const topicOf = (session: string | null): string =>
  session === null ? "omc-test" : session.replaceAll(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "omc";

/** What a receiver that prints one text field shows: the event line, then the detail on a line of
 *  its own when the person opted in. The push body and the webhook's `message` both carry it, so
 *  ntfy's `m={{.message}}` shows the detail too; the webhook also keeps `detail` as its own field. */
const shownText = (note: Note): string =>
  note.detail === undefined ? note.message : `${note.message}\n${note.detail}`;

/** A user or password out of an address, its `%40` style escapes undone. One with a `%` that is no
 *  escape is taken as written: a URL keeps such a password as it was typed. */
const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** POST `note` to the webhook as JSON; resolves `ok`, or the failure as text (after one `warn`
 *  line). Never rejects. Redirects are followed by hand, at most WEBHOOK_HOPS, and only to the
 *  saved URL's own host and port (an `http:` to `https:` upgrade on default ports, a moved path;
 *  another port is another service), never from `https:`
 *  down to `http:`: a redirect to another host would hand the session title and the dsh address to
 *  a receiver the person never named, so it ends the send as `HTTP 3xx`. */
async function sendWebhook(
  url: string,
  note: Note,
  click: string | null,
  log: (level: "info" | "warn", msg: string) => void,
  fetchImpl: typeof fetch,
): Promise<string> {
  const headers = new Headers({ "content-type": "application/json" });

  // ntfy opens `click` on a tap; other receivers ignore an unknown header.
  if (click !== null) {
    headers.set("click", click);
  }

  let outcome: string;

  try {
    const body = JSON.stringify({
      source: "dsh-oh-my-claude",
      ...note,
      message: shownText(note),
      click,
      at: Date.now(),
    });

    const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
    // `host` leaves out a scheme's default port, so https://h and https://h:443 are one host.
    const hook = new URL(url);
    const host = hook.host;

    // fetch refuses an address with a user and password in it, and its error quotes them.
    if (hook.username !== "" || hook.password !== "") {
      const pair = `${decoded(hook.username)}:${decoded(hook.password)}`;
      headers.set("authorization", `Basic ${Buffer.from(pair).toString("base64")}`);
      hook.username = "";
      hook.password = "";
    }

    let target = hook.href;

    let res = await fetchImpl(target, {
      method: "POST",
      headers,
      body,
      signal,
      redirect: "manual",
    });

    for (let hop = 0; hop < WEBHOOK_HOPS && res.status >= 300 && res.status < 400; hop++) {
      const location = res.headers.get("location");
      const next = location === null ? null : new URL(location, target);

      // Same host only, and never from https down to http: a webhook saved as https must not
      // post the title and the detail in clear because its server answered with an http Location.
      const downgrade = new URL(target).protocol === "https:" && next?.protocol !== "https:";

      if (next === null || next.host !== host || !/^https?:$/.test(next.protocol) || downgrade) {
        break;
      }

      target = next.href;
      res = await fetchImpl(target, { method: "POST", headers, body, signal, redirect: "manual" });
    }

    outcome = res.ok ? "ok" : `HTTP ${res.status}`;
  } catch (error) {
    outcome = errorText(error);
  }

  if (outcome !== "ok") {
    log("warn", `phone notice: webhook failed: ${outcome}`);
  }

  return outcome;
}

/**
 * Send `note` everywhere the box is set to send: the webhook as JSON and each device as Web Push,
 * all at once, so a webhook that hangs for its 10 s does not hold the pushes. Never throws; a
 * failure is in the report and in one `warn` line. A device whose push service answers 404 or 410
 * has unsubscribed or expired: it is removed from the list and every open Settings tab is told
 * (`notify` event). Any other failure keeps it, since a 5xx or a timeout says nothing about the
 * subscription. Push requests never follow a redirect: a 3xx counts as failed.
 */
export async function deliver(
  dir: string,
  note: Note,
  log: (level: "info" | "warn", msg: string) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<DeliveryReport> {
  const report: DeliveryReport = { webhook: "none", sent: 0, failed: 0, removed: 0 };
  const config = await readNotifyConfig(dir);
  const click = clickUrl(config.openUrl, note.session);

  const webhook =
    config.webhookUrl === null
      ? Promise.resolve("none")
      : sendWebhook(config.webhookUrl, note, click, log, fetchImpl);

  const devices = await readDevices(dir);

  if (devices.length === 0) {
    report.webhook = await webhook;

    return report;
  }

  const keys = await vapidKeys(dir);

  const payload = Buffer.from(
    JSON.stringify({
      title: note.title,
      body: shownText(note),
      session: note.session,
    }),
  );

  const gone = new Set<string>();
  await Promise.all(
    devices.map(async (d) => {
      // A row saved before the allowlist was tightened (any host under the old suffixes) is never
      // posted to; it stays in the list, by its host, so Settings can still remove it.
      if (serviceOf(d.endpoint) === null) {
        report.failed++;
        log(
          "warn",
          `phone notice: skipped a device off the push-service list: ${hostOf(d.endpoint)}`,
        );

        return;
      }

      try {
        const res = await fetchImpl(d.endpoint, {
          method: "POST",
          headers: {
            authorization: vapidAuthorization(d.endpoint, keys),
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: "3600",
            urgency: note.event === "finished" || note.event === "test" ? "normal" : "high",
            topic: topicOf(note.session),
          },
          body: new Uint8Array(encryptPayload(payload, d.p256dh, d.auth)),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          redirect: "manual",
        });

        if (res.ok) {
          report.sent++;
        } else if (res.status === 404 || res.status === 410) {
          gone.add(deviceId(d.endpoint));
        } else {
          report.failed++;
          log("warn", `phone notice: push to ${new URL(d.endpoint).host} answered ${res.status}`);
        }
      } catch (error) {
        report.failed++;
        log("warn", `phone notice: push failed: ${errorText(error)}`);
      }
    }),
  );

  if (gone.size > 0) {
    await removeDevices(dir, gone);
    report.removed = gone.size;
    hub.publish({ kind: "notify", session: null, data: {} });
  }

  report.webhook = await webhook;

  return report;
}

/** One event handed to the notifier by the adapter. `still` answers, at send time, whether the
 *  thing is still true (the prompt with this request id is still open); `isChild` whether the
 *  session is a subagent's. A child's finished turn is skipped (its parent's turn goes on), but its
 *  approval, question or plan is sent: the parent sits blocked inside the subagent call and raises
 *  no event of its own, so the child's prompt is the only signal. */
export interface NotifyRequest {
  sessionId: string;
  event: Exclude<NotifyEvent, "test">;
  /** The tool an approval is for; undefined for every other event. */
  tool: string | undefined;
  /** The question asked, or the last line of Claude's reply, read only when the person opted in
   *  to detail; absent where the event has none (an approval, a plan). */
  detail?: () => string | undefined;
  still: () => boolean;
  title: () => string | undefined;
  /** The session's workspace path; only its last folder name reaches the notice. */
  cwd: () => string | undefined;
  isChild: () => Promise<boolean>;
  log: (level: "info" | "warn", msg: string) => void;
}

/** What the notifier needs from the box: the state dir, a hints read, and (for the test) a stand-in
 *  for `deliver` and the clock. */
export interface NotifierDeps {
  dir: string;
  hints: () => Promise<Record<string, boolean | number>>;
  send?: (dir: string, note: Note, log: NotifyRequest["log"]) => Promise<DeliveryReport>;
}

/** True when the master switch is on and this event is not switched off. */
const sends = (h: Record<string, boolean | number>, event: NotifyRequest["event"]): boolean =>
  h.notifyOn === true && eventWanted(h, event);

/**
 * Holds at most one pending notice per session. A new event for the session replaces the pending
 * one; `cancel` (a prompt sent, a steer written) drops it. Each schedule and cancel bumps the
 * session's generation, and a notice checks its generation after every await, so a cancel that
 * lands while the hints read is still in flight is not undone by the timer that read arms.
 *
 * The rule gets one case wrong on purpose: someone reading a long reply at the desk for longer than
 * the delay gets a phone notice for a turn they watched end. Telling "at the desk" from "away" would
 * need the tab to report focus to the box; the delay is the cheap stand-in, and 0 to 5 minutes is
 * the person's to pick.
 */
export class Notifier {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly gen = new Map<string, number>();

  /** @param deps the box's state dir and hints reader; `send` defaults to `deliver`. */
  constructor(private readonly deps: NotifierDeps) {}

  /** Bump and return the session's generation, dropping any pending timer. */
  private bump(sessionId: string): number {
    const t = this.timers.get(sessionId);

    if (t !== undefined) {
      clearTimeout(t);
    }

    this.timers.delete(sessionId);
    const next = (this.gen.get(sessionId) ?? 0) + 1;
    this.gen.set(sessionId, next);

    return next;
  }

  /** Drop the session's pending notice, if any. Cheap enough to call on every prompt. */
  cancel(sessionId: string): void {
    if (this.timers.has(sessionId) || this.gen.has(sessionId)) {
      this.bump(sessionId);
    }
  }

  /** Arm a notice for `req` after the box's delay. Does nothing while `notifyOn` is not set or the
   *  event is switched off; the hints are read again at send time, so turning either off also
   *  stops a pending one. */
  schedule(req: NotifyRequest): void {
    const mine = this.bump(req.sessionId);

    // Fire and forget: arming is synchronous for the caller; an unreadable hints file is logged.
    void (async () => {
      const h = await this.deps.hints();

      if (!sends(h, req.event) || this.gen.get(req.sessionId) !== mine) {
        return;
      }

      // A send that throws (a key file that cannot be written, say) is logged, not left to
      // reject with nothing listening.
      const timer = setTimeout(
        () =>
          void this.fire(req, mine).catch((cause: unknown) =>
            req.log("warn", `phone notice: send failed: ${errorText(cause)}`),
          ),
        notifyDelayIn(h.notifyDelayMs),
      );

      // A pending notice must not keep a test process or a shutting-down dsh alive.
      timer.unref?.();
      this.timers.set(req.sessionId, timer);
    })().catch((cause: unknown) =>
      req.log("warn", `phone notice: hints unreadable: ${errorText(cause)}`),
    );
  }

  /** Send `req`'s notice if nothing superseded it: same generation, still true, switch still on,
   *  and not a subagent's finished turn. */
  private async fire(req: NotifyRequest, mine: number): Promise<void> {
    this.timers.delete(req.sessionId);
    const current = () => this.gen.get(req.sessionId) === mine;

    if (!current() || !req.still()) {
      return;
    }

    const h = await this.deps.hints();

    if (!sends(h, req.event) || !current()) {
      return;
    }

    if ((req.event === "finished" && (await req.isChild())) || !current()) {
      return;
    }

    const send = this.deps.send ?? deliver;
    const detail = h[DETAIL_KEY] === true ? req.detail?.() : undefined;
    await send(
      this.deps.dir,
      noteFor(req.event, req.sessionId, req.title(), req.tool, detail, req.cwd()),
      req.log,
    );
  }
}
