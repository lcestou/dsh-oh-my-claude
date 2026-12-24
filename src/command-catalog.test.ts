// Claude names its slash commands in the frame that opens every turn. The saved catalog is written
// when such a frame has news for it, not once a turn.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMAND_UNSEEN_MS, loadCommandCatalog, saveCommandCatalog } from "./state.js";

const dir = mkdtempSync(join(tmpdir(), "omc-command-catalog-"));
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

/** Which files are there now: each save renames a new one into place, so a write changes these. */
const files = () =>
  ["commands.json", "commands-seen.json"].map((name) => statSync(join(dir, name)).ino);

try {
  await saveCommandCatalog(dir, ["compact", "llama"], now);
  const first = files();

  await saveCommandCatalog(dir, ["compact", "llama"], now + 60_000);
  await saveCommandCatalog(dir, ["llama"], now + 120_000);
  assert.deepEqual(files(), first, "the same names a minute later write nothing");

  await saveCommandCatalog(dir, ["llama", "mint"], now + 180_000);
  assert.notDeepEqual(files(), first, "a new name is saved");
  assert.deepEqual(loadCommandCatalog(dir), ["compact", "llama", "mint"]);

  const second = files();
  await saveCommandCatalog(dir, ["compact", "llama", "mint"], now + 2 * DAY);
  assert.notDeepEqual(files(), second, "a stamp over a day old is renewed");

  // Named only at the start and two days in, so a month after that it is gone, and the other stays.
  const later = now + 2 * DAY + COMMAND_UNSEEN_MS;
  await saveCommandCatalog(dir, ["llama"], later - DAY / 2);
  await saveCommandCatalog(dir, ["llama"], later);
  assert.deepEqual(loadCommandCatalog(dir, later), ["llama"], "a name unseen for a month drops");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("command-catalog: ok");
