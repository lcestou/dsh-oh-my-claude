// Picks of a permission mode while the disk takes nothing, or does again: the file never ends on a
// wider mode than the last pick that counted. A folder where the file belongs refuses the write.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadPermissionModes, PERMISSION_MODES_FILE } from "../state.js";
import { fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const adapter = new ClaudeCodeAdapter(fakePluginContext({}), Config({}));

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-modes-"));

const file = PERMISSION_MODES_FILE(adapter.stateDir);

/** The disk takes nothing from here on. */
const fill = () => {
  rmSync(file, { recursive: true, force: true });
  mkdirSync(file);
};

/** The disk takes writes again. */
const free = () => rmSync(file, { recursive: true, force: true });

/** The session's mode on file. */
const onFile = async (id: string) => (await loadPermissionModes(adapter.stateDir)).get(id);

/** Keep the process busy, so that every timer due by then fires at the next chance. */
const block = (ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    // nothing
  }
};

// The retry for Accept edits falls due while Plan is being saved: Plan stays the last word.
adapter.accessModes.set("a", "danger-full-access");

adapter.modeRetryMs = 20;

fill();

await adapter.setPermissionMode("a", "acceptEdits");

free();

block(30);

await adapter.setPermissionMode("a", "plan");

await sleep(80);

assert.equal(await onFile("a"), "plan");

// Two picks at once, both refused by the disk: the later one is what gets written.
adapter.accessModes.set("b", "danger-full-access");

fill();

await Promise.all([
  adapter.setPermissionMode("b", "acceptEdits"),
  adapter.setPermissionMode("b", "plan"),
]);

free();

await sleep(80);

assert.equal(await onFile("b"), "plan");

// A pick that is refused leaves the one that waits for the disk in place, through several failures.
adapter.accessModes.set("c", "danger-full-access");

fill();

await adapter.setPermissionMode("c", "acceptEdits");

await adapter.setPermissionMode("c", "plan");

await assert.rejects(adapter.setPermissionMode("c", "bypassPermissions"));

await sleep(60);

await assert.rejects(adapter.setPermissionMode("c", "auto"));

free();

await sleep(80);

assert.equal(await onFile("c"), "plan");

assert.equal(adapter.permissionModeInfo("c").mode, "plan");

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("mode saves ok");
