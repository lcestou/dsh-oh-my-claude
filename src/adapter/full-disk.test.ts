// What the plugin writes down while the disk takes nothing. A folder where the file belongs refuses
// the write the same way at its last step, and is there for any user on any system.
import { strict as assert } from "node:assert";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadPermissionModes, PERMISSION_MODES_FILE, saveWatch, writeJson } from "../state.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const dir = mkdtempSync(join(tmpdir(), "omc-full-"));

const lost: Array<unknown> = [];

process.on("unhandledRejection", (reason) => lost.push(reason));

// The terminal mirror saves how far it read without waiting for it. dsh ends on a rejection nobody
// took, and with it every running turn.
mkdirSync(join(dir, "watch.json"));

void saveWatch(dir, "s", { path: "/t.jsonl", seen: 1 });

await sleep(50);

assert.deepEqual(lost, [], "a failed save of the mirror's place ends nothing");

// A save that failed leaves nothing behind, or each one tried would fill the disk a little more.
await assert.rejects(writeJson(join(dir, "watch.json"), { a: 1 }));

assert.deepEqual(readdirSync(dir), ["watch.json"]);

// The picker's lineup is put in place in one step: written over the old one, a full disk emptied it.
const adapter = new ClaudeCodeAdapter(fakePluginContext({}), Config({}));

adapter.stateDir = dir;

await writeJson(join(dir, "cli-models.json"), [{ value: "old" }]);

linkSync(join(dir, "cli-models.json"), join(dir, "as-it-was"));

const proc = fakeClaudeProcess({
  spec: { mode: "bypassPermissions" },
  liveMode: "bypassPermissions",
  kill() {},
});

/** Every mode Claude was told. */
const sent: Array<string> = [];

proc.child.stdin.write = (line: string | Uint8Array) => {
  const { request_id, request } = JSON.parse(String(line));

  if (request?.subtype === "set_permission_mode") {
    sent.push(request.mode);
  }

  proc.controlListener?.({
    type: "control_response",
    request_id,
    response: {
      subtype: "success",
      request_id,
      response: { models: [{ value: "claude-new-1", displayName: "New" }] },
    },
  });

  return true;
};

adapter.hookProcess(proc, "s");

adapter.processes.set(registryKey(adapter.providerId, "s"), proc);

assert.equal(await adapter.refreshCliModels(proc), true);

for (
  let i = 0;
  i < 40 && !readFileSync(join(dir, "cli-models.json"), "utf8").includes("new");
  i++
) {
  await sleep(25);
}

assert.match(readFileSync(join(dir, "cli-models.json"), "utf8"), /claude-new-1/);

assert.match(readFileSync(join(dir, "as-it-was"), "utf8"), /old/, "not written in place");

// A person who holds Claude back is obeyed, saved or not. A wider mode that cannot be saved is not
// given, and once the disk takes it the stricter one is on file.
const modes = PERMISSION_MODES_FILE(dir);

mkdirSync(modes);

adapter.accessModes.set("s", "danger-full-access");

adapter.modeRetryMs = 20;

assert.equal((await adapter.setPermissionMode("s", "plan")).mode, "plan");

assert.deepEqual(sent, ["plan"], "Claude was told");

await assert.rejects(adapter.setPermissionMode("s", "bypassPermissions"));

await assert.rejects(adapter.setPermissionMode("s", null));

assert.equal(adapter.permissionModeInfo("s").mode, "plan", "still held back");

rmSync(modes, { recursive: true });

for (let i = 0; i < 40 && !existsSync(modes); i++) {
  await sleep(25);
}

assert.equal((await loadPermissionModes(dir)).get("s"), "plan", "saved once the disk took it");

rmSync(dir, { recursive: true, force: true });

console.log("full disk ok");
