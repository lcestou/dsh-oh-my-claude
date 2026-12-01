// Keeps the plugin's state files from growing with every session ever made: drops the turn cost
// rows of sessions dsh has deleted.

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { errorText } from "./process.js";
import { headerOf } from "./session-heal.js";
import type { HealHost } from "./session-heal.js";
import { pruneTurnRecords } from "./state.js";

/**
 * Drop the turn rows of sessions dsh no longer lists, in `stateDir`'s `turns.json` and in each
 * per-route state dir beside it. A list that throws, or answers no sessions at all, prunes
 * nothing: an empty answer is what a failed or not-yet-ready store looks like. Answers the
 * sessions dropped, or undefined when the list could not be read.
 */
export async function pruneDeletedSessions(
  host: Pick<HealHost, "stateDir" | "log"> & { persistence: Pick<HealHost["persistence"], "list"> },
): Promise<number | undefined> {
  let live: Set<string>;

  try {
    live = new Set((await host.persistence.list()).map((item) => headerOf(item).id));
  } catch (error) {
    host.log("warn", `state prune skipped: dsh's session list failed: ${errorText(error)}`);

    return undefined;
  }

  // Route state dirs (`stateDir(providerId)`) sit one level down; a dir without turns.json reads
  // as an empty map and is left alone.
  const subdirs = await readdir(host.stateDir, { withFileTypes: true }).catch(() => []);

  const dirs = [
    host.stateDir,
    ...subdirs.filter((d) => d.isDirectory()).map((d) => join(host.stateDir, d.name)),
  ];

  let dropped = 0;

  for (const dir of dirs) {
    dropped += await pruneTurnRecords(dir, live).catch(() => 0);
  }

  if (dropped > 0) {
    host.log("info", `state prune: dropped the turn rows of ${dropped} deleted sessions`);
  }

  return dropped;
}
