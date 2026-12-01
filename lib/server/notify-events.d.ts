/** The events a person can switch off one by one, in the order Settings lists them. */
export declare const NOTIFY_EVENTS: readonly ["finished", "failed", "approval", "question", "plan"];
/** One of NOTIFY_EVENTS. */
export type ChosenEvent = (typeof NOTIFY_EVENTS)[number];
/** Hint key that holds `true` when the person turned this event's notice off. Stored as an opt-out
 *  so a box that only ever had `notifyOn` reads every event as wanted: today's behaviour carries
 *  over with nothing to migrate, and a key absent from the store means "send". */
export declare const skipKey: (event: ChosenEvent) => string;
/** Hint key for the opt-in that adds the question, or the last line of Claude's reply, to a
 *  notice. Absent means off: that text leaves the box for the push service and the webhook. */
export declare const DETAIL_KEY = "notifyDetail";
/** True unless the hints switch `event` off. Takes the raw store, so a hand-edited non-boolean
 *  value reads as "send" rather than silently muting a notice. */
export declare const eventWanted: (hints: Readonly<Record<string, boolean | number | undefined>>, event: ChosenEvent) => boolean;
/** True for a host on this machine or a private network: loopback, RFC 1918 and link-local IPv4,
 *  IPv6 loopback, unique-local and link-local, `localhost`, and the `.local`, `.lan`, `.home.arpa`
 *  and `.internal` names home networks use. Used only to decide whether a plain-`http:` webhook
 *  earns a warning, so a name that resolves somewhere public anyway is not caught; that is fine for
 *  a hint and would be wrong for a security check. */
export declare function isPrivateHost(hostname: string): boolean;
/** True when `url` is a plain-`http:` address off this machine and its network, the one webhook
 *  setup where the notice crosses the internet unencrypted. False for `https:`, private hosts and
 *  anything that does not parse. */
export declare function webhookInClear(url: string): boolean;
