// With `resumeAfterRestart` off, a reply the keeper replays while its session is still being adopted
// opens no turn: dsh's session-auto-resume drops a session that starts a turn before its own.
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

/** The sessions woken when one keeper is adopted and its Claude's finished reply is replayed at once,
 *  before adoption gets to its last step. This process stands in for the keeper and its Claude. */
const wokenByReplay = async (resumeAfterRestart: boolean) => {
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({ on() {} }),
    Config({ resumeAfterRestart }),
  );

  // Its own id each time: live processes are shared by every adapter in this process.
  const sessionId = `s-${resumeAfterRestart}`;
  adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-resume-off-adopt-"));
  const dir = join(adapter.stateDir, "keepers", "0123456789abcdef-a");
  mkdirSync(dir, { recursive: true });

  writeFileSync(
    join(dir, "keeper.json"),
    JSON.stringify({
      pid: process.pid,
      claudePid: process.pid,
      sessionId,
      startedAt: Date.now(),
      exit: null,
      endedBy: null,
    }),
  );

  writeFileSync(
    join(dir, "spec.json"),
    JSON.stringify({
      command: "claude",
      args: [],
      cwd: "/tmp",
      env: {},
      sessionId,
      procSpec: { cwd: "/tmp", effort: null, mode: "default", sessionId, temporary: false },
    }),
  );

  const woken: Array<string> = [];
  adapter.wake = async (id) => {
    woken.push(id);

    return true;
  };

  adapter.reattachWake = () => {};

  adapter.sendInitialize = async (proc) => {
    proc.noteIdleResult('{"type":"result","subtype":"success"}');
  };

  await adapter.adoptKeepers();
  await sleep(20);
  rmSync(adapter.stateDir, { recursive: true, force: true });

  return woken;
};

assert.deepEqual(await wokenByReplay(true), ["s-true"], "on: the replayed reply opens a turn");

assert.deepEqual(await wokenByReplay(false), [], "off: it waits for the other plugin's turn");

console.log("resume-off-adopt ok");

process.exit(0);
