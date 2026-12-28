// Picks of a permission mode while the disk takes nothing, or does again: the file never ends on a
// wider mode than the last pick that counted. A folder where the file belongs refuses the write.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { hub } from "../events.js";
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

/** Waits for a save made in the background, up to 2 s: a busy machine takes longer than a fixed sleep. */
const until = async (done: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 100 && !(await done()); i++) {
    await sleep(20);
  }
};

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

const reply = await adapter.setPermissionMode("a", "acceptEdits");

// In force, and the person learns that it is not saved, in no field that reads as a refused pick.
assert.equal(reply.mode, "acceptEdits");

assert.equal(reply.error, undefined);

assert.match(reply.unsaved ?? "", /^This mode is in force, but not saved yet.*EISDIR/);

/** What the windows are told, event by event. */
const told: Array<string | undefined> = [];

const publish = hub.publish.bind(hub);

hub.publish = (e) => {
  if (e.kind === "permission-mode") {
    told.push(adapter.permissionModeReply(e.session ?? "").unsaved);
  }

  publish(e);
};

free();

await until(() => told.length > 0);

assert.deepEqual(told, [undefined], "the line goes away in every window once it is saved");

fill();

await adapter.setPermissionMode("a", "acceptEdits");

free();

block(30);

await adapter.setPermissionMode("a", "plan");

await until(async () => (await onFile("a")) === "plan");

assert.equal(await onFile("a"), "plan");

// Two picks at once, both refused by the disk: the later one is what gets written.
adapter.accessModes.set("b", "danger-full-access");

fill();

await Promise.all([
  adapter.setPermissionMode("b", "acceptEdits"),
  adapter.setPermissionMode("b", "plan"),
]);

free();

await until(async () => (await onFile("b")) === "plan");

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

await until(async () => (await onFile("c")) === "plan");

assert.equal(await onFile("c"), "plan");

assert.equal(adapter.permissionModeInfo("c").mode, "plan");

// The picker narrows the shield and then clears the session's own mode, to follow it. That holds
// Claude back too, so it counts on a full disk; where it would widen, it is refused as before.
adapter.accessModes.set("d", "danger-full-access");

free();

await adapter.setPermissionMode("d", "auto");

fill();

for (const [access, mode] of [
  ["workspace-write", "acceptEdits"],
  ["read-only", "plan"],
] as const) {
  adapter.accessModes.set("d", access);
  assert.equal((await adapter.setPermissionMode("d", null)).mode, mode);
}

free();

await sleep(80);

assert.equal(await onFile("d"), undefined, "written down once there is room");

adapter.accessModes.set("d", "danger-full-access");

await adapter.setPermissionMode("d", "plan");

fill();

await assert.rejects(adapter.setPermissionMode("d", null), "that would be Bypass");

assert.equal(adapter.permissionModeInfo("d").mode, "plan");

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("mode saves ok");
