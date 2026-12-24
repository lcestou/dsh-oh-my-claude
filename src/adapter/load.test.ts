// The load view: states, the pid match over a fake process table, a real OS read of a child this
// test starts, and the adapter's end guard, which never ends a process that is not idle unless forced.
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { platform } from "node:os";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import {
  argvSettled,
  buildLoadReply,
  descendants,
  loadState,
  matchPids,
  sessionArg,
} from "./load.js";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoadSource } from "./load.js";
import { registryKey } from "./types.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { hub } from "../events.js";

const quiet = { busy: false, claimed: false, parked: false, relays: 0, working: false };

assert.equal(loadState(quiet), "idle");

assert.equal(loadState({ ...quiet, claimed: true }), "busy", "a spawn still initializing is busy");

assert.equal(loadState({ ...quiet, busy: true, parked: true }), "busy", "mid-turn wins");

assert.equal(loadState({ ...quiet, relays: 1 }), "parked");

assert.equal(loadState({ ...quiet, working: true }), "background");

assert.equal(sessionArg(["claude", "-p", "--resume", "abc"]), "abc");

assert.equal(sessionArg(["claude", "--session-id", "def", "-p"]), "def");

assert.equal(sessionArg(["claude", "-p"]), undefined);

{
  // 10 wraps 11 with the same flags; 12 and 13 are MCP servers under 11; 20 is unrelated.
  const table = new Map([
    [10, { ppid: 1, args: ["node", "cli.js", "--resume", "s1"] }],
    [11, { ppid: 10, args: ["claude", "--resume", "s1"] }],
    [12, { ppid: 11, args: ["mcp-a"] }],
    [13, { ppid: 12, args: ["mcp-b"] }],
    [20, { ppid: 1, args: ["claude", "--session-id", "other"] }],
  ]);

  assert.deepEqual([...matchPids(table, new Set(["s1"]))], [["s1", 10]], "topmost match only");
  assert.deepEqual(
    descendants(table, 10).toSorted((a, b) => a - b),
    [11, 12, 13],
  );
}

const ctx = fakePluginContext({ on() {} });

{
  // A real child whose argv carries the flag: this box's own read finds it and its memory.
  const id = "load-test-0000";

  const child = spawn(process.execPath, [
    "-e",
    "setTimeout(() => {}, 30000)",
    "--",
    "--session-id",
    id,
  ]);

  await new Promise((r) => {
    setTimeout(r, 300);
  });

  const source: LoadSource = {
    sessionId: "dsh-1",
    claudeId: id,
    box: "",
    ...quiet,
    startedAt: Date.now() - 5000,
    lastUsed: Date.now() - 2000,
    subagent: true,
    keeper: false,
  };

  const remote: LoadSource = { ...source, sessionId: "dsh-2", box: "far" };
  const reply = await buildLoadReply([source, remote]);

  assert.equal(reply.ok, true);
  assert.ok(
    reply.memory.total > 0 && reply.memory.free > 0 && reply.memory.free <= reply.memory.total,
  );
  const [row, far] = reply.rows;
  assert.equal(row?.state, "idle");
  assert.ok((row?.ageMs ?? 0) >= 5000 && (row?.idleMs ?? 0) >= 2000);
  assert.equal(row?.subagent, true);

  if (platform() === "linux" || platform() === "darwin") {
    assert.equal(reply.memAvailable, true);
    assert.ok((row?.mem ?? 0) > 1_000_000, "a node child holds more than a megabyte");
    assert.equal(row?.childMem, 0);
    // Pss wherever this kernel has smaps_rollup for our own child; macOS has only RSS.
    assert.equal(row?.measure, platform() === "darwin" ? "rss" : "pss");

    // A second read within the cache window answers the same figure without a new read.
    const again = await buildLoadReply([source]);

    assert.equal(again.rows[0]?.mem, row?.mem, "cached per pid between polls");
  }

  assert.equal(far?.mem, undefined, "an SSH row is never matched against a local process");

  child.kill();
}

{
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));
  const kills: Array<string> = [];

  /** A live process for `id` that records its own kill. */
  const put = (id: string, fields: Parameters<typeof fakeClaudeProcess>[0] = {}) =>
    adapter.processes.set(
      registryKey("claude-code", id),
      fakeClaudeProcess({ lastUsed: Date.now(), ...fields, kill: () => kills.push(id) }),
    );

  put("idle");
  put("idle2");
  put("busy", { busy: true });
  put("parked", { parked: "steer" });

  const states = Object.fromEntries(adapter.loadSources().map((s) => [s.sessionId, loadState(s)]));
  assert.deepEqual(states, { idle: "idle", idle2: "idle", busy: "busy", parked: "parked" });

  // Every coalesced event key the adapter queues, so the processes event can be checked.
  const queued: Array<string> = [];
  const coalesce = hub.coalesce.bind(hub);
  hub.coalesce = (key, build, ms) => {
    queued.push(key);
    coalesce(key, build, ms);
  };

  assert.equal(adapter.endProcess("busy", false), "busy", "mid-turn refused without force");
  assert.equal(adapter.endProcess("parked", false), "busy", "parked refused without force");
  assert.equal(adapter.endProcess("gone", false), "missing");
  assert.deepEqual(kills, []);

  assert.deepEqual(queued, [], "a refused End changes nothing and announces nothing");
  assert.equal(adapter.endProcess("idle", false), "ended");
  assert.deepEqual(queued, ["processes"], "an End tells every tab");

  // The reaper's kill announces too.
  put("stale", { lastUsed: Date.now() - 10 * 60 * 60 * 1000 });
  queued.length = 0;
  adapter.reapIdle();
  assert.deepEqual(queued, ["processes"], "a reaped process tells every tab");
  hub.coalesce = coalesce;
  assert.equal(adapter.processes.has(registryKey("claude-code", "idle")), false);

  assert.equal(adapter.endIdleProcesses(), 1, "only idle2 is idle now");
  assert.deepEqual(kills, ["idle", "stale", "idle2"]);

  assert.equal(adapter.endProcess("busy", true), "ended", "a confirmed force ends a busy one");
  assert.deepEqual(kills, ["idle", "stale", "idle2", "busy"]);
}

{
  // A dsh child agent is done once idle: its process ends after the Finished subagents minutes (1
  // by default), while a top-level session idle as long keeps its own for `processIdleMs`. A swarm
  // of 20 finished workers held about 6 GB for the full 30 minutes before (2026-12-04).
  /** The sessions `reapIdle` ends among a child and a top-level session idle `idleMs`, plus a
   *  child idle 30 s, with the box's hints `hints`. */
  const reaped = (hints: Record<string, boolean | number>, idleMs: number) => {
    const adapter = new ClaudeCodeAdapter(ctx, Config({}));

    adapter.boxHintsSeen = hints;
    const ended: Array<string> = [];

    for (const [id, idle] of [
      ["child", idleMs],
      ["fresh-child", 30_000],
      ["top", idleMs],
    ] as const) {
      adapter.processes.set(
        registryKey("claude-code", id),
        fakeClaudeProcess({ lastUsed: Date.now() - idle, kill: () => ended.push(id) }),
      );
    }

    adapter.childKinds.set("child", { name: "worker" });
    adapter.childKinds.set("fresh-child", {});
    adapter.reapIdle();

    return ended.toSorted();
  };

  assert.deepEqual(reaped({}, 2 * 60_000), ["child"], "a child idle 2 min goes, the rest stay");
  assert.deepEqual(reaped({ subagentIdleMin: 5 }, 2 * 60_000), [], "a longer setting keeps it");
  assert.deepEqual(reaped({}, 31 * 60_000), ["child", "top"], "past 30 min both go");

  // The sweep's hints read is one at a time: a sweep that comes while it is out shares it.
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  assert.equal(adapter.refreshBoxHints(), adapter.refreshBoxHints(), "one read in flight");
  await adapter.refreshBoxHints();
}

{
  // A Claude that ends by itself is in no list the reaper walks. What it told the adapter goes at
  // the next sweep once its turn is over, and a session whose Claude lives keeps its own.
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));

  const told = [
    adapter.sessionTools,
    adapter.sessionCommands,
    adapter.sessionPluginErrors,
    adapter.sessionPluginWarnings,
  ];

  const crashed = fakeClaudeProcess({ lastUsed: Date.now() });
  adapter.processes.clear();
  adapter.processes.set(registryKey("claude-code", "crashed"), crashed);
  adapter.processes.set(
    registryKey("claude-code", "alive"),
    fakeClaudeProcess({ lastUsed: Date.now() }),
  );

  for (const id of ["crashed", "alive"]) {
    adapter.childKinds.set(id, {});

    for (const map of told) {
      map.set(id, []);
    }
  }

  adapter.turnSignals.set("crashed", new AbortController().signal);
  adapter.processExited("crashed", registryKey("claude-code", "crashed"), crashed);
  adapter.reapIdle();
  assert.equal(adapter.sessionTools.has("crashed"), true, "its turn may still read it");

  adapter.turnSignals.delete("crashed");
  adapter.reapIdle();

  for (const map of [adapter.childKinds, ...told]) {
    assert.deepEqual([...map.keys()], ["alive"], "nothing is left of the one that crashed");
  }

  adapter.processes.clear();
}

{
  // memAvailable is the platform's answer, not whether a row matched: SSH-only and no-claudeId
  // lists still read per-process memory where /proc or ps exists.
  const base: LoadSource = {
    sessionId: "x",
    claudeId: null,
    box: "",
    ...quiet,
    startedAt: Date.now(),
    lastUsed: Date.now(),
    subagent: false,
    keeper: true,
  };

  const can = platform() === "linux" || platform() === "darwin";

  assert.equal(
    (await buildLoadReply([{ ...base, box: "far", claudeId: "s" }])).memAvailable,
    can,
    "SSH only",
  );
  assert.equal((await buildLoadReply([base])).memAvailable, can, "no claudeId");
  assert.equal((await buildLoadReply([])).memAvailable, can, "no rows");
}

{
  // Title order: dsh's session title, then the name dsh shows for a child agent (its last path
  // part), then the CLI's own; none of them leaves no title for the client to call untitled.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- loadSources reads only that a session exists and hands it back to sessionTitle.get
  const held = { header: {} } as never;

  /** A stand-in agent per session id; namesOf reads only which one it is. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake namesOf reads only `id`
  const agentOf = (id: string) => ({ id }) as never;

  const selfOf: Record<string, string> = {
    child: "lead/ui-review",
    "child-cli": "builder",
    unnamed: "unnamed",
    root: "lead",
  };

  const titled = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: (id) => (id === "named" || id === "dsh-only" ? held : undefined) },
      agents: { get: (id) => (id in selfOf ? agentOf(id) : undefined) },
      services: {
        sessionTitle: {
          rename() {},
          get: (s) => (s === held ? { title: "dsh name", source: { kind: "user" } } : undefined),
        },
        subagents: {
          sendMessage: async () => "",
          namesOf: (agent: { id: string }) => ({ self: selfOf[agent.id] ?? agent.id }),
        },
      },
    }),
    Config({}),
  );

  // The registry is shared by every adapter in this file; earlier blocks' processes stay in it.
  titled.processes.clear();

  const put = (id: string, title?: string) =>
    titled.processes.set(
      registryKey("claude-code", id),
      fakeClaudeProcess({ lastUsed: Date.now(), ...(title ? { title } : {}) }),
    );

  put("named", "cli name");
  put("dsh-only");
  put("cli-only", "cli name");
  put("child");
  put("child-cli", "cli name");
  put("unnamed");
  put("root");
  put("none");

  const titles = Object.fromEntries(titled.loadSources().map((s) => [s.sessionId, s.title]));

  assert.deepEqual(titles, {
    named: "dsh name",
    "dsh-only": "dsh name",
    "cli-only": "cli name",
    child: "ui-review",
    "child-cli": "builder",
    unnamed: undefined,
    root: undefined,
    none: undefined,
  });
}

{
  // A child agent's row keeps its name and subagent tag after dsh disposes the idle child: dsh
  // settles a child as soon as it is idle, and from then neither its session nor its agent answers
  // (seen live 2026-12-01: finished subagents read "Untitled session"). Recorded at spawn.
  let live = true;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- isSubagentSession reads only header.origin
  const childSession = { header: { origin: "subagent" } } as never;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake namesOf reads only `id`
  const childAgent = { id: "kid" } as never;

  const later = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: (id) => (live && id === "kid" ? childSession : undefined) },
      agents: { get: (id) => (live && id === "kid" ? childAgent : undefined) },
      services: {
        subagents: {
          sendMessage: async () => "",
          namesOf: () => ({ self: "lead/name-check" }),
        },
      },
    }),
    Config({}),
  );

  later.processes.clear();
  later.rememberChild("kid");
  later.processes.set(
    registryKey("claude-code", "kid"),
    fakeClaudeProcess({ lastUsed: Date.now() }),
  );
  live = false;

  const [kid] = later.loadSources();
  assert.equal(kid?.subagent, true, "still a subagent after dsh disposed it");
  assert.equal(kid?.title, "name-check", "still named after dsh disposed it");

  later.forgetSession("kid");
  later.processes.set(
    registryKey("claude-code", "kid"),
    fakeClaudeProcess({ lastUsed: Date.now() }),
  );
  assert.equal(later.loadSources()[0]?.subagent, false, "forgotten with its process");
  later.processes.clear();
}

assert.equal(argvSettled(100, 1000), true, "started 999 s ago");

assert.equal(argvSettled(99_950, 1000), false, "started half a second ago: maybe not exec'd yet");

assert.equal(argvSettled(100, Number.NaN), false, "no uptime: never cache");

if (platform() === "linux") {
  // A fake /proc: uptime 1000 s, and pids whose stat, cmdline and smaps_rollup the test writes.
  const fakeProc = (): string => {
    const root = mkdtempSync(join(tmpdir(), "omc-proc-"));

    writeFileSync(join(root, "uptime"), "1000.00 2000.00");

    return root;
  };

  /** One fake pid: stat with its starttime (field 22) under ppid 1, its argv, and 1 MiB of Pss. */
  const pid = (root: string, n: number, startTicks: number, argv: Array<string>) => {
    mkdirSync(join(root, String(n)), { recursive: true });
    writeFileSync(
      join(root, String(n), "stat"),
      `${n} (x) S 1 ${Array.from({ length: 17 }, () => "0").join(" ")} ${startTicks} 0`,
    );
    writeFileSync(join(root, String(n), "cmdline"), `${argv.join("\0")}\0`);
    writeFileSync(join(root, String(n), "smaps_rollup"), "Pss:    1024 kB\n");
  };

  const local = (claudeId: string): LoadSource => ({
    sessionId: claudeId,
    claudeId,
    box: "",
    busy: false,
    claimed: false,
    parked: false,
    relays: 0,
    working: false,
    startedAt: Date.now(),
    lastUsed: Date.now(),
    subagent: false,
    keeper: true,
  });

  // A young process first seen with its parent's argv is read again and matched once it exec'd.
  const young = fakeProc();

  pid(young, 50, 99_950, ["node", "keeper.js"]);
  assert.equal(
    (await buildLoadReply([local("s-young")], Date.now(), young)).rows[0]?.mem,
    undefined,
  );
  writeFileSync(join(young, "50", "cmdline"), "claude\0--session-id\0s-young\0");
  assert.equal(
    (await buildLoadReply([local("s-young")], Date.now(), young)).rows[0]?.mem,
    1_048_576,
    "a young pid's argv is not cached",
  );

  // A settled process's argv is kept: a later change to its cmdline is not read.
  const old = fakeProc();

  pid(old, 60, 100, ["claude", "--session-id", "s-old"]);
  assert.equal((await buildLoadReply([local("s-old")], Date.now(), old)).rows[0]?.mem, 1_048_576);
  writeFileSync(join(old, "60", "cmdline"), "something-else\0");
  assert.equal(
    (await buildLoadReply([local("s-old")], Date.now(), old)).rows[0]?.mem,
    1_048_576,
    "a settled pid's argv comes from the cache",
  );

  // Nothing read: an empty /proc, a missing one, or pids that all refuse. Not available, not 0.
  const empty = fakeProc();
  const refusing = fakeProc();

  mkdirSync(join(refusing, "70"));

  for (const root of [empty, join(empty, "missing"), refusing]) {
    const reply = await buildLoadReply([local("s-x")], Date.now(), root);

    assert.equal(reply.memAvailable, false, `failed read at ${root}`);
    assert.equal(reply.rows[0]?.mem, undefined);
  }
}

console.log("load ok");
