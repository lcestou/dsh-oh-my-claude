// Which phone notices go out, shared by the notifier and the Settings block. Plain data and pure
// functions only: the client bundle imports this file, so it must not reach for `node:` modules.

/** The events a person can switch off one by one, in the order Settings lists them. */
export const NOTIFY_EVENTS = ["finished", "failed", "approval", "question", "plan"] as const;

/** One of NOTIFY_EVENTS. */
export type ChosenEvent = (typeof NOTIFY_EVENTS)[number];

/** Hint key that holds `true` when the person turned this event's notice off. Stored as an opt-out
 *  so a box that only ever had `notifyOn` reads every event as wanted: today's behaviour carries
 *  over with nothing to migrate, and a key absent from the store means "send". */
export const skipKey = (event: ChosenEvent): string =>
  `notifySkip${event.charAt(0).toUpperCase()}${event.slice(1)}`;

/** Hint key for the opt-in that adds the question, or the last line of Claude's reply, to a
 *  notice. Absent means off: that text leaves the box for the push service and the webhook. */
export const DETAIL_KEY = "notifyDetail";

/** True unless the hints switch `event` off. Takes the raw store, so a hand-edited non-boolean
 *  value reads as "send" rather than silently muting a notice. */
export const eventWanted = (
  hints: Readonly<Record<string, boolean | number | undefined>>,
  event: ChosenEvent,
): boolean => hints[skipKey(event)] !== true;

/** True for a host on this machine or a private network: loopback, RFC 1918 and link-local IPv4,
 *  IPv6 loopback, unique-local and link-local, `localhost`, and the `.local`, `.lan`, `.home.arpa`
 *  and `.internal` names home networks use. Used only to decide whether a plain-`http:` webhook
 *  earns a warning, so a name that resolves somewhere public anyway is not caught; that is fine for
 *  a hint and would be wrong for a security check. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replaceAll(/^\[|\]$/g, "");

  if (h === "localhost" || /\.(local|lan|home\.arpa|internal|localhost)$/.test(h)) {
    return true;
  }

  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);

  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);

    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      // Tailscale's CGNAT range: a tailnet address is private to the person's own devices.
      (a === 100 && b >= 64 && b <= 127)
    );
  }

  return h === "::1" || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}

/** True when `url` is a plain-`http:` address off this machine and its network, the one webhook
 *  setup where the notice crosses the internet unencrypted. False for `https:`, private hosts and
 *  anything that does not parse. */
export function webhookInClear(url: string): boolean {
  try {
    const u = new URL(url.trim());

    return u.protocol === "http:" && !isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}
