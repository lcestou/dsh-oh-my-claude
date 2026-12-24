// The access shield moved while Claude works, by any way dsh has (its menu, `/permission`, another
// tab, a preset of one's own). A turn on full access runs in bypassPermissions, where Claude asks
// for nothing, so until the CLI is told, every command goes on unasked to the end of the turn.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { hub } from "../events.js";
import { ADAPTER_CURRENT, asSessionId } from "../dsh.js";
import { fakeClaudeProcess, fakePluginContext, fakeSession } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const session = fakeSession({ id: asSessionId("s") });

let shield = { preset: "danger-full-access", mode: "danger-full-access", policy: "never" };

const listeners: Array<(...args: Array<unknown>) => void> = [];

/** Whether dsh holds the session yet; after a restart a kept Claude is there first. */
let loaded = false;

const created: Array<(...args: Array<unknown>) => void> = [];

const ctx = fakePluginContext({
  on: (event: string, listener: (...args: Array<unknown>) => void) => {
    if (event === "session/event") {
      listeners.push(listener);
    } else if (event === "session/created") {
      created.push(listener);
    }
  },
  sessions: { get: () => (loaded ? session : undefined) },
  approval: {
    request: async () => "rejected",
    overrideOf: () => (shield.policy === "never" ? "never" : "ask"),
  },
});

const adapter = new ClaudeCodeAdapter(ctx, Config({}));

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-follow-"));

adapter.permissionPresets = { current: () => shield.preset };

adapter.sandboxPolicy = { resolve: () => ({ mode: shield.mode }) };

/** Every mode written to the CLI, in order. */
const sent: Array<string> = [];

/** While on, the CLI gives no yes to a mode, as when its answer comes after the wait. */
let refusing = false;

const proc = fakeClaudeProcess({
  spec: { mode: "bypassPermissions" },
  liveMode: "bypassPermissions",
  kill() {},
});

proc.child.stdin.write = (line: string | Uint8Array) => {
  const { request_id, request } = JSON.parse(String(line));

  if (request?.subtype === "set_permission_mode") {
    sent.push(request.mode);

    if (refusing) {
      proc.controlListener?.({
        type: "control_response",
        request_id,
        response: { subtype: "error", request_id, error: "too late" },
      });

      return true;
    }

    proc.controlListener?.({
      type: "control_response",
      request_id,
      response: { subtype: "success", request_id, response: {} },
    });
  }

  return true;
};

adapter.hookProcess(proc, "s");

adapter.processes.set(registryKey(adapter.providerId, "s"), proc);

/** dsh applies a preset: the state moves, then one event per setting; answers what the CLI was told. */
const pick = async (next: typeof shield) => {
  shield = next;
  sent.length = 0;

  for (const [type, data] of [
    ["permission/preset", { preset: next.preset }],
    ["sandbox/mode", { mode: next.mode }],
    ["approval/policy", { policy: next.policy }],
  ]) {
    for (const listener of listeners) {
      listener(session, { type, data });
    }
  }

  await tick();
  await tick();

  return [...sent];
};

/** The CLI reports a mode of its own, as it does on EnterPlanMode and on an approved plan. */
const claudeMoves = async (mode: string) => {
  proc.liveMode = mode;
  proc.onMode?.();
  await tick();
  await tick();
};

const full = { preset: "danger-full-access", mode: "danger-full-access", policy: "never" };

const write = { preset: "workspace-write", mode: "workspace-write", policy: "ask" };

/** dsh loads the session, as it does some seconds after a restart. */
const load = async () => {
  loaded = true;
  sent.length = 0;

  for (const listener of created) {
    listener(session);
  }

  await tick();
  await tick();

  return [...sent];
};

// After a restart the kept Claude reports its mode before dsh has loaded the session. Nobody knows
// the shield then, so nothing is sent, neither narrower nor wider.
await claudeMoves("bypassPermissions");

assert.deepEqual(sent, []);

// A pick in the panel at that moment may narrow Claude, on what its last turn ran under, not widen it.
adapter.accessModes.set("s", "danger-full-access");

assert.equal((await adapter.setPermissionMode("s", "plan")).live, true);

assert.equal((await adapter.setPermissionMode("s", null)).live, false, "kept for the next turn");

assert.deepEqual(sent, ["plan"]);

assert.deepEqual(await load(), ["bypassPermissions"], "dsh has said so now");

assert.deepEqual(await load(), [], "already there");

// Narrowed while dsh was down: Claude hears it as soon as dsh can say it.
loaded = false;

assert.deepEqual(await pick(write), []);

assert.deepEqual(await load(), ["acceptEdits"]);

assert.deepEqual(await pick(full), ["bypassPermissions"]);

assert.deepEqual(await pick(write), ["acceptEdits"], "told once, not once per setting");

assert.equal(proc.liveMode, "acceptEdits");

assert.deepEqual(await pick(write), [], "nothing moved");

assert.deepEqual(await pick(full), ["bypassPermissions"]);

// A preset of one's own: dsh calls it by a name this plugin does not know.
assert.deepEqual(await pick({ ...full, preset: "custom", policy: "ask" }), ["acceptEdits"]);

assert.equal(adapter.permissionModeInfo("s").mode, "acceptEdits", "and the panel says the same");

assert.deepEqual(await pick({ preset: "custom", mode: "read-only", policy: "ask" }), ["plan"]);

// Widening stops at the mode the person set for the session.
adapter.permissionModes.set("s", "acceptEdits");

assert.deepEqual(await pick(full), ["acceptEdits"]);

adapter.permissionModes.delete("s");

await pick(write);

await pick(full);

// Claude is in plan mode by itself. Nothing throws it out, and once it leaves it lands on the shield.
await claudeMoves("plan");

assert.deepEqual(await pick(full), [], "an event that changes nothing");

assert.deepEqual(await pick(write), [], "plan is stricter already");

assert.equal(proc.liveMode, "plan");

await claudeMoves("bypassPermissions");

assert.deepEqual(sent, ["acceptEdits"], "the plan is approved: not back to the old shield");

// The plugin is hot-reloaded under a Claude nobody hooks again. The instance that hooked it still
// holds services that answer as they did; the narrowing is the mounted instance's to follow.
{
  await pick(full);

  const before = shield;
  adapter.permissionPresets = { current: () => before.preset };
  adapter.sandboxPolicy = { resolve: () => ({ mode: before.mode }) };

  const titles: Array<string> = [];
  const next = new ClaudeCodeAdapter(ctx, Config({}));
  next.stateDir = adapter.stateDir;
  next.permissionPresets = { current: () => shield.preset };
  next.sandboxPolicy = { resolve: () => ({ mode: shield.mode }) };
  next.renameDshSession = (_sessionId, title) => titles.push(title);
  Object.assign(globalThis, { [ADAPTER_CURRENT]: new Map([[next.providerId, next]]) });

  shield = write;
  sent.length = 0;
  next.followShields();
  await tick();
  await claudeMoves("acceptEdits");
  assert.deepEqual(sent, ["acceptEdits"], "narrowed, and not widened again by the old instance");

  proc.onTitle?.("new name");
  assert.deepEqual(titles, ["new name"]);

  Reflect.deleteProperty(globalThis, ADAPTER_CURRENT);
  adapter.permissionPresets = next.permissionPresets;
  adapter.sandboxPolicy = next.sandboxPolicy;
}

// A widening got no yes in time and lands after all. The narrowing that follows it is sent, though
// it is the mode Claude was in before, and so is the one a turn brings.
await pick(full);

await pick(write);

refusing = true;

assert.deepEqual((await pick(full))[0], "bypassPermissions");

refusing = false;

assert.deepEqual(await pick(write), ["acceptEdits"]);

refusing = true;

await pick(full);

shield = write;

refusing = false;

sent.length = 0;

assert.equal(await adapter.retarget(proc, { ...proc.spec, mode: "acceptEdits" }), true);

assert.deepEqual(sent, ["acceptEdits"], "the turn asks again");

proc.spec.mode = "bypassPermissions";

// The late widening can land behind the narrowing too: the CLI's report of it is answered.
await pick(full);

await pick(write);

sent.length = 0;

await claudeMoves("bypassPermissions");

assert.deepEqual(sent, ["acceptEdits"]);

assert.equal(proc.liveMode, "acceptEdits");

await claudeMoves("default");

assert.deepEqual(sent, ["acceptEdits"], "a narrower mode is Claude's own business");

// The person picked Plan and approves the plan: Claude leaves plan mode and is not sent back.
await pick(full);

await adapter.setPermissionMode("s", "plan");

for (const left of ["default", "bypassPermissions"]) {
  await claudeMoves("plan");
  sent.length = 0;
  await claudeMoves(left);
  assert.deepEqual(sent, [], `plan approved, on to ${left}`);
}

await adapter.setPermissionMode("s", null);

// Under a read-only shield it may go on asking for everything, not without asking.
await pick({ preset: "read-only", mode: "read-only", policy: "ask" });

sent.length = 0;

await claudeMoves("default");

assert.deepEqual(sent, []);

await claudeMoves("bypassPermissions");

assert.deepEqual(sent, ["plan"]);

await pick(write);

// A pick in the panel that got no yes leaves the same doubt.
refusing = true;

assert.ok((await adapter.setPermissionMode("s", "plan")).error);

refusing = false;

await adapter.setPermissionMode("s", null);

assert.equal(sent.at(-1), "acceptEdits");

// Launched in bypass, narrowed, then dsh restarted: a pick before the session is loaded is kept.
loaded = false;

adapter.accessModes.set("s", "danger-full-access");

sent.length = 0;

assert.equal((await adapter.setPermissionMode("s", "acceptEdits")).live, false);

assert.deepEqual(sent, []);

loaded = true;

await adapter.setPermissionMode("s", null);

// A process launched below bypass cannot be moved up to it; its next turn is a new launch.
proc.spec.mode = "acceptEdits";

assert.deepEqual(await pick(full), []);

// The turn after a narrowing names the narrower mode. Claude is in it already, and may be at work: a
// restart of dsh gives such a turn to a Claude in the middle of a command. It is kept.
proc.spec.mode = "bypassPermissions";

await pick(full);

await pick(write);

sent.length = 0;

assert.equal(await adapter.retarget(proc, { ...proc.spec, mode: "acceptEdits" }), true);

assert.deepEqual(sent, []);

// The pick and the turn can cross: then the turn sends it.
assert.equal(await adapter.retarget(proc, { ...proc.spec, mode: "plan" }), true);

assert.deepEqual(sent, ["plan"]);

assert.equal(proc.liveMode, "plan");

// Not in place: bypass, which only a launch gives, and a Claude that is planning by itself, which
// would fall back to its launch mode when it is done.
assert.equal(await adapter.retarget(proc, { ...proc.spec, mode: "bypassPermissions" }), false);

proc.askedMode = "acceptEdits";

assert.equal(await adapter.retarget(proc, { ...proc.spec, mode: "default" }), false);

// A window shows the mode in force also when there is nothing to tell Claude: it is not running, or
// Bypass waits for the next launch. Without an event it went on showing Plan on full access.
{
  const shown: Array<string> = [];
  const publish = hub.publish.bind(hub);

  hub.publish = (e) => {
    if (e.kind === "permission-mode") {
      shown.push(adapter.permissionModeReply("s").mode);
    }

    publish(e);
  };

  proc.spec.mode = "acceptEdits";
  await pick(full);
  assert.equal(shown.at(-1), "bypassPermissions", "Bypass waits for the next launch");

  adapter.processes.delete(registryKey(adapter.providerId, "s"));
  shown.length = 0;
  await pick(write);
  assert.equal(shown.at(-1), "acceptEdits", "no Claude runs");
}

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("follow shield ok");

process.exit(0);
