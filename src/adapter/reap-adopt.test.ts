// The idle reaper runs without the cap evict() applies before a spawn and spares a process with a
// background task; adoption leaves another dsh's keeper alone, keeps its boot nudge for it, and
// tags an untagged keeper it takes (#241).
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asSessionId } from "../dsh.js";
import { markBusy, takeInterrupted } from "../state.js";
import type { LiveTask } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { RESTART_TEXT, WAKE_TEXT } from "./turn.js";
import { registryKey } from "./types.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";

const ctx = fakePluginContext({ on() {} });
const WEB = "/home/u/.dsh/profiles/web";

{
  // The constructor reads `get("profileContext")` and nothing else of it.
  const withProfile = fakePluginContext({ on() {}, services: { profileContext: { dir: WEB } } });
  const adapter = new ClaudeCodeAdapter(withProfile, Config({}));
  assert.equal(adapter.keeperOwner, WEB, "every instance takes the tag at construction");
}

{
  const adapter = new ClaudeCodeAdapter(ctx, Config({ maxProcesses: 2, processIdleMs: 10_000 }));

  /** A live process last used at `lastUsed`; `killed()` counts the kills it took. */
  const fake = (lastUsed: number, busy = false) => {
    let killed = 0;

    // reapIdle reads alive, busy, relays, parked and lastUsed, and calls kill.
    const proc = fakeClaudeProcess({
      busy,
      lastUsed,
      kill() {
        killed++;
      },
    });

    return { proc, killed: () => killed };
  };

  const stale = fake(Date.now() - 20_000);
  const busy = fake(Date.now() - 20_000, true);
  const tasked = fake(Date.now() - 20_000);
  const fresh = [fake(Date.now()), fake(Date.now()), fake(Date.now())];

  const put = (id: string, p: ReturnType<typeof fake>) =>
    adapter.processes.set(registryKey("claude-code", id), p.proc);

  put("stale", stale);
  put("busy", busy);
  put("tasked", tasked);
  fresh.forEach((p, i) => put(`fresh${i}`, p));

  // reapIdle reads endedAt only.
  const running: LiveTask = {
    id: "t1",
    description: "",
    backgrounded: true,
    status: "running",
    at: 1,
  };

  adapter.sessionTasks.set("tasked", new Map([["t1", running]]));
  adapter.reapIdle();
  assert.equal(stale.killed(), 1, "idle past processIdleMs: reaped");
  assert.equal(adapter.processes.has(registryKey("claude-code", "stale")), false);
  assert.equal(busy.killed(), 0, "mid-turn: kept however old");
  assert.equal(tasked.killed(), 0, "a background task still running: kept");
  assert.deepEqual(
    fresh.map((p) => p.killed()),
    [0, 0, 0],
    "no cap here: three live processes over maxProcesses 2 all stay",
  );
}

{
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));
  adapter.keeperOwner = WEB;

  // A live keeper record (this test's own pid stands in for the keeper and for its Claude, so both
  // read as alive) in a directory of its own.
  const keeper = (
    name: string,
    sessionId: string,
    owner?: string,
    startedAt = Date.now(),
    prompted?: boolean,
    heard?: boolean,
  ) => {
    const dir = join(adapter.stateDir, "keepers", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "keeper.json"),
      JSON.stringify({
        pid: process.pid,
        claudePid: process.pid,
        sessionId,
        startedAt,
        exit: null,
        endedBy: null,
        prompted,
        heard,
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
        owner,
        procSpec: { cwd: "/tmp", effort: null, mode: "default", sessionId, temporary: false },
      }),
    );

    return dir;
  };

  const foreign = keeper("0123456789abcdef-a", "s-foreign", "/home/u/.dsh/profiles/desktop");
  const oldStart = Date.now() - 3_600_000;

  /** A keeper directory whose keeper has not started its Claude yet: a spec and no record. */
  const starting = (name: string, sessionId: string, owner: string, ageMs = 0) => {
    const dir = keeper(name, sessionId, owner);
    rmSync(join(dir, "keeper.json"));
    const at = (Date.now() - ageMs) / 1000;
    utimesSync(join(dir, "spec.json"), at, at);

    return dir;
  };

  const DESKTOP = "/home/u/.dsh/profiles/desktop";
  const theirs = starting("1123456789abcdef-c", "s-their-start", DESKTOP);
  const theirsOld = starting("2123456789abcdef-d", "s-their-dead", DESKTOP, 3_600_000);
  const lost = starting("3123456789abcdef-e", "s-lost-start", WEB);
  const served = starting("5123456789abcdef-0", "s-served", WEB);
  // The process that started this test stands in for the server: alive, and not this one.
  writeFileSync(join(served, "holder.json"), JSON.stringify({ pid: process.ppid, cmdline: "" }));
  const awaited = starting("4123456789abcdef-f", "s-reload", WEB);
  const reloaded = registryKey("claude-code", "s-reload");
  adapter.processes.set(reloaded, fakeClaudeProcess({ starting: true }));
  const old = keeper("fedcba9876543210-b", "s-old", undefined, oldStart);
  // s-running had a turn going when the last dsh went down; its keeper only turns up for a later pass.
  await markBusy("s-running", true, join(adapter.stateDir, "busy.json"));
  await markBusy("s-unheard", true, join(adapter.stateDir, "busy.json"));
  const left = await adapter.adoptKeepers();
  assert.equal(
    adapter.processes.has(registryKey("claude-code", "s-foreign")),
    false,
    "another dsh's keeper is not adopted",
  );
  assert.ok(existsSync(foreign), "and its directory stays");
  assert.ok(existsSync(theirs), "nor is one that still starts for it dropped");
  assert.ok(existsSync(awaited), "or one a process of ours still waits for, after a hot reload");
  assert.deepEqual([...left], [served], "looked at again: its server may be shutting down");
  assert.ok(existsSync(served), "or one the server of this same profile waits for");
  assert.equal(existsSync(theirsOld), false, "one that never came up is");
  assert.equal(existsSync(lost), false, "and one of ours whose dsh went down");
  adapter.processes.delete(reloaded);
  assert.ok(adapter.processes.has(registryKey("claude-code", "s-old")), "an untagged one is");
  assert.equal(
    adapter.processes.get(registryKey("claude-code", "s-old"))?.startedAt,
    oldStart,
    "the load view's age is the keeper's, not the adoption's",
  );
  assert.equal(
    JSON.parse(readFileSync(join(old, "spec.json"), "utf8")).owner,
    WEB,
    "and takes this dsh's tag",
  );

  // The boot resume takes the busy file at 10 s; adoption only read it.
  assert.deepEqual(
    await takeInterrupted(join(adapter.stateDir, "busy.json")),
    ["s-running", "s-unheard"],
    "the boot resume still finds its mark: adoption only reads it",
  );

  // Reattach wakes only a turn that was running at shutdown: the session whose turn ended (a
  // Stop, an abort) has no busy mark and stays idle, however long its keeper kept running. These
  // keepers are found by a readopt pass after the boot resume emptied the file, so the mark comes
  // from what the first adoption read.
  const running = keeper("1111111111111111-c", "s-running", undefined, Date.now(), true);
  const stopped = keeper("2222222222222222-d", "s-stopped");
  // Its dsh was killed while this Claude started: the prompt never left that dsh.
  keeper("3333333333333333-e", "s-unheard", undefined, Date.now(), false, false);
  const drained: Array<[string, string | undefined, boolean | undefined]> = [];
  adapter.drainAdopted = async (_proc, id, _every, _tries, text, ready) => {
    drained.push([id, text, ready?.()]);

    return false;
  };

  await adapter.adoptKeepers();
  assert.ok(adapter.processes.has(registryKey("claude-code", "s-stopped")), "still attached");
  assert.deepEqual(
    ["s-running", "s-stopped"].map(
      (id) => adapter.processes.get(registryKey("claude-code", id))?.cutPromptHanded,
    ),
    [true, false],
    "a keeper's word that Claude has the prompt is taken; an older one's silence proves nothing",
  );
  assert.deepEqual(
    drained
      .map(([id, text]) => [id, text])
      .toSorted((x, y) => String(x[0]).localeCompare(String(y[0]))),
    [
      ["s-running", undefined],
      ["s-stopped", WAKE_TEXT],
      ["s-unheard", RESTART_TEXT],
    ],
    "the running turn gets the reconnect drain; the stopped one waits only for a reply of its own",
  );
  assert.equal(
    drained.find(([id]) => id === "s-unheard")?.[2],
    true,
    "a Claude that never got its prompt is given it, not waited for",
  );
  assert.equal(
    drained.find(([id]) => id === "s-stopped")?.[2],
    false,
    "and an empty queue holds no such reply",
  );
  assert.ok(existsSync(running) && existsSync(stopped));

  // The boot nudge: the foreign session's turn runs under the other dsh, so it is neither woken
  // here nor dropped from the list that dsh reads at its own boot.
  const busyPath = join(adapter.stateDir, "busy.json");
  await markBusy("s-foreign", true, busyPath);
  let woken = 0;
  adapter.wake = async () => {
    woken++;

    return true;
  };

  await adapter.resumeInterrupted(busyPath);
  assert.equal(woken, 0, "the other dsh's session is not nudged from here");
  assert.deepEqual(await takeInterrupted(busyPath), ["s-foreign"], "and stays listed for it");

  // A busy session with no live keeper and no session here (the other dsh's, its keeper gone, or
  // that dsh running with the switch off): the wake finds nothing, and the id stays listed for the
  // dsh that owns it instead of being dropped.
  await markBusy("s-elsewhere", true, busyPath);
  // A second boot within a minute is the crash-loop backoff, which leaves busy.json untouched.
  rmSync(join(adapter.stateDir, "boot.json"), { force: true });
  adapter.wake = async () => false;
  await adapter.resumeInterrupted(busyPath);
  assert.deepEqual(await takeInterrupted(busyPath), ["s-elsewhere"], "an unwakeable nudge is kept");

  // A lead started before many Claudes that have ended since: it is picked up before their folders
  // are cleared, and neither the restart notice nor a turn starts a second Claude beside it.
  const lead = keeper("4444444444444444-f", "s-old-lead", undefined, oldStart, true);

  const gone = Array.from({ length: 30 }, (_, i) => {
    const dir = keeper(`${String(i).padStart(16, "5")}-g`, `s-gone-${i}`);

    const record = {
      pid: 2 ** 30,
      claudePid: 2 ** 30,
      sessionId: `s-gone-${i}`,
      startedAt: Date.now(),
    };

    writeFileSync(join(dir, "keeper.json"), JSON.stringify(record));

    return dir;
  });

  await markBusy("s-old-lead", true, busyPath);
  rmSync(join(adapter.stateDir, "boot.json"), { force: true });
  let nudged = 0;
  adapter.wake = async () => {
    nudged++;

    return true;
  };

  const pass = adapter.adoptKeepers();
  assert.ok(adapter.pickingUp, "turns wait from the first moment");

  // A message typed meanwhile looks at the lead only once it is registered, or the prompt the
  // restart cut would go out again beside it; a Stop ends that wait.
  const plan = adapter.continuationFor;
  let foundFirst: boolean | undefined;
  adapter.continuationFor = () => {
    foundFirst = adapter.processes.has(registryKey(adapter.providerId, "s-old-lead"));
    throw new Error("seen enough");
  };

  const typed = assert.rejects(
    adapter
      .turn({
        provider: "claude-code",
        model: "m",
        sessionId: asSessionId("s-old-lead"),
        messages: [],
      })
      .next(),
    /seen enough/,
  );

  const stop = new AbortController();

  const cut = adapter
    .turn({
      provider: "claude-code",
      model: "m",
      sessionId: asSessionId("s-gone-0"),
      messages: [],
      signal: stop.signal,
    })
    .next();

  stop.abort();
  await assert.rejects(cut, /aborted/);
  assert.ok(adapter.pickingUp, "the Stop did not have to wait for the pass");
  const uncleared = adapter.pickingUp.then(() => gone.filter((dir) => existsSync(dir)).length);
  await adapter.resumeInterrupted(busyPath);
  assert.equal(nudged, 0, "the old lead is found before the notices go out");
  assert.equal(await uncleared, gone.length, "ended ones are cleared after it");
  await typed;
  assert.equal(foundFirst, true, "the turn waited for its Claude");
  adapter.continuationFor = plan;
  await pass;
  assert.equal(adapter.pickingUp, undefined);
  assert.ok(existsSync(lead) && !gone.some((dir) => existsSync(dir)));
}

{
  // A process outlives a server hot reload; the new instance's control() must take its replies.
  const adapter = new ClaudeCodeAdapter(ctx, Config({}));
  const stale = () => false;
  const written: Array<string> = [];

  // control() sets controlListener and calls write.
  const fake = fakeClaudeProcess({
    controlListener: stale,
    write: (line: string) => {
      written.push(line);

      return true;
    },
  });

  // The reply never comes; only the listener swap and the write are checked.
  void adapter.control(fake, { subtype: "get_settings" }, 10);
  assert.notEqual(
    fake.controlListener,
    stale,
    "the newest instance answers this process's replies",
  );
  assert.equal(written.length, 1);
}

console.log("reap-adopt ok");

process.exit(0);
