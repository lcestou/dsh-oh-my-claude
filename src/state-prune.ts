// Keeps the plugin's state files from growing with every session ever made: turn cost rows of
// sessions dsh has deleted, and saved image copies nothing has used for a long time.

import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { errorText } from "./process.js";
import { headerOf } from "./session-heal.js";
import type { HealHost } from "./session-heal.js";
import { pruneTurnRecords } from "./state.js";

/** One day in milliseconds, the unit of the image-copy setting. */
const DAY_MS = 86_400_000;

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

/**
 * Delete the image copies under `dir` not used for `days` days. `keepImageCopy` touches a copy
 * each time a turn uses it, so the file time is the last use. A copy is needed past its turn only
 * when Claude opens the path its transcript names again; a turn that sends the image again writes
 * it back from dsh's own store. `days` of 0 or less keeps everything. Answers how many were
 * deleted; a missing dir or a file that will not stat or unlink is skipped.
 */
export async function pruneImageCopies(
  dir: string,
  days: number,
  now = Date.now(),
): Promise<number> {
  if (!(days > 0)) {
    return 0;
  }

  const names = await readdir(dir).catch(() => []);
  let deleted = 0;

  for (const name of names) {
    const path = join(dir, name);

    try {
      const info = await stat(path);

      if (info.isFile() && now - info.mtimeMs > days * DAY_MS) {
        await unlink(path);
        deleted++;
      }
    } catch {
      // Gone already or not ours to remove: leave it.
    }
  }

  return deleted;
}
