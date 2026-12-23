import type { ClaudeUpdateCard } from "../claude-update.js";
import type { OmcEvent } from "../events.js";
import type { RouteCtx } from "../sessions.js";
import type { FeatureSwitches } from "../switches.js";
/** The `GET /feature-switches` body for `cwd` (null: no project scope) on the box `url` names;
 *  `settingsPath` is this box's user settings file, which the route also requires. */
export declare function featureSwitchesReply(c: RouteCtx, url: URL, cwd: string | null, settingsPath: string, session: string | null): Promise<{
    ok: true;
} & FeatureSwitches>;
/** The Claude update card `GET /side-questions` carries for session `sid` and the box `url`
 *  names, or null: none waiting, or the Settings switch off. Reads the updater without making one. */
export declare function updateCardFor(c: RouteCtx, url: URL, sid: string): Promise<ClaudeUpdateCard | null>;
/**
 * The snapshot parts for a stream that serves `session` (none for the tab-wide stream):
 * - the feature switches for the session's own folder, naming that folder so the client applies
 *   them only when its own list says the same (`cwd`), the way its read would have asked;
 * - the Claude update card for every mount, for a provider that is no mount, and for none, so the
 *   client picks with the provider it already resolves (`updateBoxOf`'s three cases);
 * - the trust check the dock runs when a Claude session opens: run here, and `trust-checked`
 *   written only when it ran for a session on one of the plugin's mounts and answered ok; its card,
 *   if any, comes as `asides`. Otherwise nothing, and the dock runs it itself.
 */
export declare function lateParts(c: RouteCtx, session: string | null): Array<() => Promise<Array<OmcEvent>>>;
