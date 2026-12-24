// The settings files are asked for several times in one turn: an unchanged one is read from disk
// once, and an edit and a removal are each seen at the next ask.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const readFile = fsp.readFile;
let reads = 0;

const dir = mkdtempSync(join(tmpdir(), "omc-settings-reads-"));
const path = join(dir, "settings.json");

// Counts the reads of this test's settings.json and passes every call on.
fsp.readFile = new Proxy(readFile, {
  apply(target, _self, args: Parameters<typeof readFile>) {
    if (args[0] === path) {
      reads++;
    }

    return target(...args);
  },
});

syncBuiltinESMExports();

const { readPickerSettings, settingsEnvAt } = await import("./sessions.js");
const realNow = Date.now;

try {
  /** Write settings.json with one variable set to `value`. */
  const put = (value: string) => writeFileSync(path, JSON.stringify({ env: { A: value } }));

  /** The variable as the plugin reads it now. */
  const ask = async () => (await settingsEnvAt(path, null)).env.A;

  put("one");
  // A file written this very moment is read each time: a second write could share its clock tick.
  assert.equal(await ask(), "one");
  assert.equal(await ask(), "one");
  assert.equal(reads, 2, "a file still being written is not kept");

  // A minute later, as the read sees it.
  Date.now = () => realNow() + 60_000;
  reads = 0;
  assert.equal(await ask(), "one");
  assert.equal(await ask(), "one");
  await readPickerSettings(path);
  assert.equal(reads, 1, "an unchanged file is read once");

  // The real clock again: these edits are fresh, and the text kept above must not answer for them.
  Date.now = realNow;
  put("two");
  assert.equal(await ask(), "two", "an edit of the same size is seen at once");
  rmSync(path);
  assert.equal(await ask(), undefined, "a removed file says nothing");
  put("one");
  assert.equal(await ask(), "one", "and one put back is read again");
} finally {
  Date.now = realNow;
  fsp.readFile = readFile;
  syncBuiltinESMExports();
  rmSync(dir, { recursive: true, force: true });
}

console.log("settings-reads: ok");
