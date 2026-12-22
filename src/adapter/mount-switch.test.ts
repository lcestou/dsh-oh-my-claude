// A session whose turns move from one Claude account (or box) to another (#409). The old mount's
// process used to live on until its idle timeout, answer the shield's route with its own stale
// access mode, and keep the permission mode it was launched in.
import { strict as assert } from "node:assert";
import { ADAPTER_CURRENT, asSessionId } from "../dsh.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  fakeSession,
  fakeSubprocessHandle,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

/** An adapter for `providerId` whose session reads find a session, so the access mode can be read. */
const mount = (providerId: string): ClaudeCodeAdapter =>
  new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => fakeSession() },
      agents: { get: () => undefined },
    }),
    Config({ providerId }),
  );

const main = mount("claude-code");
const second = mount("claude-code-second");
// SAFETY: the registry symbol is this plugin's own key on globalThis

const g = globalThis as typeof globalThis & {
  [ADAPTER_CURRENT]?: Map<string, ClaudeCodeAdapter>;
};

const mounts = (g[ADAPTER_CURRENT] ??= new Map());

mounts.set("claude-code", main);

mounts.set("claude-code-second", second);

// Both mounts run the session: the one its selected model names answers, not the first in the map.
{
  main.processes.set(registryKey("claude-code-second", "both"), fakeClaudeProcess());
  main.processes.set(registryKey("claude-code", "both"), fakeClaudeProcess());
  main.sessionProvider = () => "claude-code";
  assert.equal(main.ownerIfLive("both"), main, "the selected provider's live process answers");
  assert.equal(main.ownerFor("both"), main, "ownerFor takes the selected provider's mount too");
  main.sessionProvider = () => "claude-code-second";
  assert.equal(main.ownerFor("both"), second);
  // The selected provider has no live process: the one that does still answers.
  main.sessionProvider = () => "claude-code-third";
  assert.equal(main.ownerFor("both"), second, "first live mount when the pick runs nothing");
  // One live mount needs no session read: the poll path stays a map walk.
  main.processes.delete(registryKey("claude-code", "both"));
  main.sessionProvider = () => {
    throw new Error("read the session with one live mount");
  };

  assert.equal(main.ownerIfLive("both"), second);
  main.processes.delete(registryKey("claude-code-second", "both"));
  main.sessionProvider = () => "claude-code";
}

// A process kept on the old account for its background task answers the Tasks routes, so its Stop
// reaches it; the permission routes still answer from the mount the turns run on.
{
  const kept = fakeClaudeProcess();

  main.processes.set(registryKey("claude-code-second", "keep"), kept);
  main.processes.set(registryKey("claude-code", "keep"), fakeClaudeProcess());
  second.sessionTasks.set(
    "keep",
    new Map([
      ["t1", { id: "t1", description: "build", backgrounded: true, status: "running", at: 1 }],
    ]),
  );
  main.sessionProvider = () => "claude-code";
  let reached: unknown;

  second.control = async (proc) => {
    reached = proc;

    return { ok: true };
  };

  assert.equal(main.ownerFor("keep"), second, "the working process's mount owns the tasks");
  assert.deepEqual(await main.ownerFor("keep").stopTask("keep", "t1"), { ok: true });
  assert.equal(reached, kept, "Stop reached the kept process");
  assert.equal(
    main.modeOwnerFor("keep"),
    main,
    "the permission mode answers from the turn's mount",
  );
  second.sessionTasks.delete("keep");
  main.processes.delete(registryKey("claude-code-second", "keep"));
  main.processes.delete(registryKey("claude-code", "keep"));
}

// A process still in its turn on the other mount keeps the session until that turn ends, so a
// steer or a relay reaches the loop running it, whichever model is selected now.
{
  const busy = fakeClaudeProcess({ busy: true });

  main.processes.set(registryKey("claude-code-second", "turn"), busy);
  main.processes.set(registryKey("claude-code", "turn"), fakeClaudeProcess());
  main.sessionProvider = () => "claude-code";
  assert.equal(main.ownerIfLive("turn"), second, "the mid-turn process's mount answers");
  busy.busy = false;
  assert.equal(main.ownerIfLive("turn"), main, "once idle, the selected provider's answers");
  main.processes.delete(registryKey("claude-code-second", "turn"));
  main.processes.delete(registryKey("claude-code", "turn"));
}

// A turn on the default mount ends the session's idle process on the second account; a process
// mid-turn there is left alone.
{
  main.prepare = async () => fakePrep({ input: "{}" });
  main.admitSpawn = async () => {};

  main.sendInitialize = async () => {};

  main.spawnerFor = () => () => fakeSubprocessHandle();
  const old = fakeClaudeProcess();
  let killed = 0;
  old.kill = () => {
    killed++;
  };

  main.processes.set(registryKey("claude-code-second", "moved"), old);
  await main.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("moved"),
  });
  assert.equal(killed, 1, "the second account's process is killed");
  assert.equal(main.processes.get(registryKey("claude-code-second", "moved")), undefined);
  assert.ok(main.processes.get(registryKey("claude-code", "moved")), "this mount's turn spawned");
  assert.equal(main.ownerFor("moved"), main, "the moved session's route answers from this mount");

  const running = fakeClaudeProcess({ busy: true });
  running.kill = () => {
    killed++;
  };

  main.processes.set(registryKey("claude-code-second", "mid"), running);
  await main.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("mid"),
  });
  assert.equal(killed, 1, "a process mid-turn on the other mount is not killed");
  assert.equal(main.processes.get(registryKey("claude-code-second", "mid")), running);
  main.processes.delete(registryKey("claude-code-second", "mid"));
  main.processes.delete(registryKey("claude-code", "mid"));
  main.processes.delete(registryKey("claude-code", "moved"));

  // A session cron or scheduled wake lives only in its process (#404): that process survives too.
  const held = fakeClaudeProcess();

  held.schedules.pending = () => true;
  held.kill = () => {
    killed++;
  };

  main.processes.set(registryKey("claude-code-second", "cron"), held);
  await main.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("cron"),
  });
  assert.equal(killed, 1, "a process holding a schedule on the other mount is not killed");
  assert.equal(main.processes.get(registryKey("claude-code-second", "cron")), held);
  main.processes.delete(registryKey("claude-code-second", "cron"));
  main.processes.delete(registryKey("claude-code", "cron"));

  // A running background task (a `run_in_background` Bash) is someone's job: that process stays.
  const job = fakeClaudeProcess();

  job.kill = () => {
    killed++;
  };

  second.sessionTasks.set(
    "job",
    new Map([
      [
        "t1",
        { id: "t1", description: "build", backgrounded: true, status: "running", at: Date.now() },
      ],
    ]),
  );
  main.processes.set(registryKey("claude-code-second", "job"), job);
  await main.acquire({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("job"),
  });
  assert.equal(killed, 1, "a process running a background task on the other mount is not killed");
  assert.equal(main.processes.get(registryKey("claude-code-second", "job")), job);
  main.processes.delete(registryKey("claude-code-second", "job"));
  main.processes.delete(registryKey("claude-code", "job"));
}

// The access mode a turn recorded on one mount is what every mount reports for the session.
{
  main.accessModes.set("acc", "workspace-write");
  assert.equal(second.currentAccessMode("acc"), "workspace-write");
}

// No mount has dsh's preset service: every mount reports the access mode the last turn recorded.
{
  main.accessModes.set("nosvc", "read-only");
  assert.equal(main.permissionPresets, undefined);
  assert.equal(second.permissionPresets, undefined);
  assert.equal(second.currentAccessMode("nosvc"), "read-only");
  assert.equal(main.currentAccessMode("nosvc"), "read-only");
}

// dsh hands its preset service to the default mount only; an account mount reads dsh's live
// preset through it instead of its last turn's snapshot.
{
  second.accessModes.set("live", "danger-full-access");
  main.permissionPresets = { current: () => "workspace-write" };
  assert.equal(second.currentAccessMode("live"), "workspace-write");
}

// A Bypass the process was not launched in is reported as a respawn on the next turn.
{
  main.permissionPresets = { current: () => "danger-full-access" };
  main.processes.set(
    registryKey("claude-code", "rs"),
    fakeClaudeProcess({ spec: { mode: "acceptEdits" }, liveMode: "acceptEdits" }),
  );
  const info = main.permissionModeInfo("rs");
  assert.equal(info.mode, "bypassPermissions");
  assert.equal(info.liveMode, "acceptEdits");
  assert.equal(info.respawns, true);
  main.processes.set(
    registryKey("claude-code", "rs"),
    fakeClaudeProcess({ spec: { mode: "bypassPermissions" }, liveMode: "bypassPermissions" }),
  );
  assert.equal(main.permissionModeInfo("rs").respawns, false, "a bypass launch needs no respawn");
  main.processes.delete(registryKey("claude-code", "rs"));
}

mounts.delete("claude-code-second");

mounts.delete("claude-code");

process.exit(0); // the fake never answers `list_models`, whose 10 s timer would hold the run open
