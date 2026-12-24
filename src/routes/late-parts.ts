// The routes' own parts of the event stream's connect snapshot, and the reply builders they share
// with the routes that answer the same questions, so a frame and a route body are one function's
// output. Each part is read after the connection is registered and written on its own
// (`EventHub.attach`); a part that has nothing certain to say writes nothing, and its widget then
// reads its route, as it did before these frames existed.
import { cardFor } from "../claude-update.js";
import type { ClaudeUpdateCard } from "../claude-update.js";
import type { OmcEvent } from "../events.js";
import type { RouteCtx } from "../sessions.js";
import { featureSwitches } from "../switches.js";
import type { FeatureSwitches } from "../switches.js";

/** A request URL with no query: the box a route reads when the browser names no provider. */
const NO_PROVIDER = new URL("http://plugin.invalid/");

/** A request URL that names mount `provider`, as the dock's read does with `&provider=`. */
const withProvider = (provider: string): URL => {
  const url = new URL(NO_PROVIDER);
  url.searchParams.set("provider", provider);

  return url;
};

/** The `GET /feature-switches` body for `cwd` (null: no project scope) on the box `url` names;
 *  `settingsPath` is this box's user settings file, which the route also requires. */
export async function featureSwitchesReply(
  c: RouteCtx,
  url: URL,
  cwd: string | null,
  settingsPath: string,
  session: string | null,
): Promise<{ ok: true } & FeatureSwitches> {
  const { box, cwd: at } = await c.targetOf(url, cwd);
  const texts = await c.settingsTexts(box, (await c.userSettingsPathOf(box)) ?? settingsPath, at);

  const isolated = session !== null && (await c.isolated?.(session)) === true;

  // The child inherits dsh's environment, so dsh's is where the disable would be. An absent option
  // means an adapter that did not pass one, so read the config default rather than reporting the
  // feature off.
  return {
    ok: true,
    ...featureSwitches(texts, process.env, c.continueAfterLimit ?? true),
    ...(isolated && { isolated }),
  };
}

/** The Claude update card `GET /side-questions` carries for session `sid` and the box `url`
 *  names, or null: none waiting, or the Settings switch off. Reads the updater without making one. */
export async function updateCardFor(
  c: RouteCtx,
  url: URL,
  sid: string,
): Promise<ClaudeUpdateCard | null> {
  const card = cardFor(c.updaters.get(c.updateBoxOf(url, sid).host)?.state());

  return card && !(await c.updatesOff()) ? card : null;
}

/** A mount id no mount has: the dock names one when its provider is not a plugin mount, and the
 *  route then answers for this box. */
const NO_SUCH_MOUNT = "\u0000none";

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
export function lateParts(
  c: RouteCtx,
  session: string | null,
): Array<() => Promise<Array<OmcEvent>>> {
  if (session === null) {
    return [];
  }

  const parts: Array<() => Promise<Array<OmcEvent>>> = [];

  const { settingsPath } = c;

  if (settingsPath) {
    parts.push(async () => {
      const cwd = await c.knownCwd(
        await c.sessionCwd(session, c.sessionPersistence),
        c.sessionPersistence,
      );

      // The box the session runs on, as the panel's own read names it.
      const provider = c.providerOf?.(session);
      const url = provider === undefined ? NO_PROVIDER : withProvider(provider);
      const body = await featureSwitchesReply(c, url, cwd, settingsPath, session);

      return [{ kind: "feature-switches", session, data: { ...body, cwd } }];
    });
  }

  parts.push(async () => {
    const ids = c.mountIds?.() ?? [];
    const cards = await Promise.all(ids.map((id) => updateCardFor(c, withProvider(id), session)));
    const byProvider = Object.fromEntries(ids.map((id, i) => [id, cards[i] ?? null]));

    const data = {
      byProvider,
      local: await updateCardFor(c, withProvider(NO_SUCH_MOUNT), session),
      unnamed: await updateCardFor(c, NO_PROVIDER, session),
    };

    return [{ kind: "claude-update", session, data }];
  });

  const { checkTrust, claudeSession } = c;

  if (checkTrust && claudeSession?.(session)) {
    parts.push(async () => {
      const r = await checkTrust(session);

      return r.ok ? [{ kind: "trust-checked", session, data: { ok: true } }] : [];
    });
  }

  return parts;
}
