// dsh's compaction of a Claude session answered by Claude Code's own: the route, the `/compact`
// run on the session's CLI, the reuse of a summary the CLI already made, and the sync after it.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ClaudeCodeAdapter, Config, registryKey } from "../adapter.js";
import { asSessionId } from "../dsh.js";
import type { ModelRoute, SessionEvent, SessionHeader } from "../dsh.js";
import type { ClaudeEvent, ClaudeProcess, ClaudeProcessSpec, RelayEvent } from "../process.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  notFaked,
} from "../test-context.js";
import type { PluginContextOverrides } from "../test-context.js";
import { cliMidTurn, compactionRoute } from "./cli-compaction.js";
import type { CompactionFacts } from "./cli-compaction.js";
import { projectDirName } from "./transcript-watch.js";
import { tempDir } from "../test-tmp.js";
import type { FoldedTurn } from "../transcript.js";
import { hub } from "../events.js";
import { setClientLocale } from "../locale.js";
import { setTimeout as sleep } from "node:timers/promises";

const facts = (o: Partial<CompactionFacts> = {}): CompactionFacts => ({
  enabled: true,
  pending: undefined,
  provider: "claude-code",
  ownProvider: "claude-code",
  exchange: false,
  stale: false,
  reachable: true,
  midTurn: false,
  justCompacted: false,
  switchPending: false,
  ...o,
});

const refusal = (o: Partial<CompactionFacts>) => {
  const route = compactionRoute(facts(o));

  return route.kind === "refuse" ? route : undefined;
};

assert.deepEqual(compactionRoute(facts()), { kind: "cli" });

assert.equal(compactionRoute(facts({ enabled: false, pending: "S" })).kind, "fallback");

assert.deepEqual(
  compactionRoute(
    facts({
      pending: "S",
      provider: "deepseek",
      exchange: true,
      stale: true,
      reachable: false,
      midTurn: true,
      justCompacted: true,
    }),
  ),
  { kind: "reuse", summary: "S" },
  "a pending summary serves any dsh compaction",
);

assert.equal(refusal({ midTurn: true })?.owe, true, "mid-turn: refused, compacted once idle");

assert.match(refusal({ midTurn: true })?.why ?? "", /mid-turn/);

assert.equal(refusal({ justCompacted: true })?.owe, false, "already compacted: nothing is owed");

assert.equal(refusal({ justCompacted: true, midTurn: true })?.owe, false);

assert.deepEqual(
  compactionRoute(facts({ midTurn: true, switchPending: true })),
  { kind: "fallback", why: "model switch pending" },
  "a failed compaction ahead of a switch fails the switch",
);

assert.equal(compactionRoute(facts({ justCompacted: true, switchPending: true })).kind, "fallback");

assert.deepEqual(
  compactionRoute(facts({ switchPending: true })),
  { kind: "cli" },
  "an idle CLI compacts ahead of a switch between Claude models",
);

assert.deepEqual(compactionRoute(facts({ provider: "deepseek", midTurn: true })), {
  kind: "fallback",
  why: "switching to deepseek",
});

assert.deepEqual(
  compactionRoute(facts({ provider: undefined })),
  { kind: "cli" },
  "an unreadable provider is not a switch",
);

assert.deepEqual(compactionRoute(facts({ exchange: true })), {
  kind: "fallback",
  why: "a terminal exchange is on its way into dsh",
});

assert.deepEqual(compactionRoute(facts({ stale: true })), {
  kind: "fallback",
  why: "the live process is due to be replaced",
});

// Both outlast the dsh turn they land in, so mid-turn they must not bring the one-shot back.
for (const terminal of [{ exchange: true }, { stale: true }]) {
  assert.equal(refusal({ ...terminal, midTurn: true })?.owe, true, "refused and owed");
  assert.equal(refusal({ ...terminal, justCompacted: true })?.say, "compactAlreadyDone");
}

assert.equal(compactionRoute(facts({ reachable: false })).kind, "fallback");

const idleCli = { busy: false, relays: { size: 0 }, parked: undefined, steerPending: false };

assert.equal(cliMidTurn(idleCli), false);

assert.equal(cliMidTurn({ ...idleCli, busy: true }), true);

assert.equal(cliMidTurn({ ...idleCli, relays: { size: 1 } }), true);

assert.equal(cliMidTurn({ ...idleCli, parked: "steer" }), true);

// A steer on stdin that no tool result took: the CLI runs it as its own turn next (#411).
assert.equal(cliMidTurn({ ...idleCli, steerPending: true }), true);

const stateDir = tempDir("omc-cli-compaction-");
const resumeLog = () => readFile(join(stateDir, "resume.log"), "utf8").catch(() => "");

/** An adapter over a fake context carrying `ctx`, with `config`, writing its log under the suite's
 *  state dir. */
const adapterWith = (
  ctx: PluginContextOverrides = {},
  config: Parameters<typeof Config>[0] = {},
) => {
  const a = new ClaudeCodeAdapter(
    // No agent is registered unless a block hands one in.
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      agents: { get: () => undefined },
      ...ctx,
    }),
    Config(config),
  );

  a.stateDir = stateDir;

  return a;
};

/** A session store answering one session: its header and its log's events. */
const sessionsWith = (
  header: Partial<SessionHeader>,
  events: Array<SessionEvent> = [],
  ran: Partial<ModelRoute> = { provider: "claude-code", model: "claude-opus-5-5" },
) => ({
  get: () =>
    fakeSession({
      header,
      snapshotEvents: () => events,
      requestHeader: () => ({ version: 1, config: ran }),
    }),
});

/** A live, idle CLI that answers `/compact` with `events`, then a result. `killed()` says whether
 *  it was killed. */
const cliAnswering = (
  events: Array<ClaudeEvent>,
  o: Partial<Omit<ClaudeProcess, "spec">> & { spec?: Partial<ClaudeProcessSpec> } = {},
) => {
  const written: Array<string> = [];
  let queue: Array<ClaudeEvent> = [];
  let killed = false;

  const proc = fakeClaudeProcess({
    busy: false,
    resuming: true,
    parked: undefined,
    hasTurnOutput: () => false,
    lastUsed: 0,
    kill() {
      killed = true;
    },
    write(line: string) {
      written.push(line);

      if (line.includes("/compact")) {
        queue = [...events, { type: "result", subtype: "success" }];
      }

      return true;
    },
    async nextEvent(): Promise<ClaudeEvent | null> {
      return queue.shift() ?? null;
    },
    ...o,
    spec: { cwd: "/work", sessionId: "claude-1", ...o.spec },
  });

  // compactOnCli reads only the fields above.
  return { proc, written, killed: () => killed };
};

/** A relay waiting on dsh, which is all a mid-turn check counts. */
const waitingRelay = (id: string): RelayEvent => ({
  type: "dsh_relay",
  id,
  name: "bash",
  args: {},
  resolve: () => {},
  reject: () => {},
});

const boundary: ClaudeEvent = {
  type: "system",
  subtype: "compact_boundary",
  compact_metadata: { pre_tokens: 1234 },
};

const exchange: FoldedTurn = { id: "t1", time: 0, content: [], steps: [] };

/** What the terminal mirror leaves on a session: an exchange shown or waiting, or a process that
 *  has not read one. */
const terminalStates: Array<{
  name: string;
  proc?: Partial<ClaudeProcess>;
  put?: (a: ClaudeCodeAdapter) => void;
}> = [
  { name: "queued", put: (a) => a.mirrors.set("s1", { queue: [exchange] }) },
  {
    name: "in flight",
    put: (a) =>
      a.mirrors.set("s1", { queue: [], inFlight: { id: "m1", turn: exchange, at: Date.now() } }),
  },
  {
    name: "streaming",
    put: (a) =>
      a.streaming.set("s1", {
        id: "m1",
        path: "/t.jsonl",
        box: {},
        start: 0,
        shown: 0,
        done: false,
        startedAt: Date.now(),
      }),
  },
  { name: "stale", proc: { staleContext: true } },
];

// The mirror switch is for the whole box: on, with nothing from a terminal in this session (one
// already shown leaves its empty queue behind), the CLI compacts.
{
  const a = adapterWith();
  const { proc, written } = cliAnswering([boundary]);
  a.terminalSync = true;
  a.mirrors.set("s1", { queue: [] });
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  a.compactSummary = async () => "fresh summary";
  assert.equal(await a.compactionFromCli("s1"), "fresh summary");
  assert.match(written[0] ?? "", /"\/compact"/);
}

for (const { name, proc: state, put } of terminalStates) {
  // Idle: `/compact` would fork the transcript, so the one-shot answers and stdin stays quiet.
  const idle = adapterWith();
  const quiet = cliAnswering([boundary], state);
  idle.terminalSync = true;
  put?.(idle);
  idle.processes.set(registryKey(idle.providerId, "s1"), quiet.proc);
  idle.compactSummary = async () => "unused";
  assert.equal(await idle.compactionFromCli("s1"), undefined, name);
  assert.deepEqual(quiet.written, [], name);

  // Mid-turn: refused and owed, or dsh would run the one-shot before every step.
  const running = adapterWith();
  const busy = cliAnswering([boundary], { ...state, busy: true });
  running.terminalSync = true;
  put?.(running);
  running.processes.set(registryKey(running.providerId, "s1"), busy.proc);
  await assert.rejects(running.compactionFromCli("s1"), /mid-turn/, name);
  assert.equal(running.owedCompactions.has("s1"), true, name);
  assert.deepEqual(busy.written, [], name);
}

// A pending summary is handed over and taken; the CLI is not touched.
{
  const a = adapterWith();
  a.pendingCompactions.set("s1", "CLI summary");
  assert.equal(await a.compactionFromCli("s1"), "CLI summary");
  assert.equal(a.pendingCompactions.has("s1"), false, "taken once");
}

// Switched off: the one-shot summarizer answers, even with a summary pending.
{
  const a = adapterWith({}, { cliCompaction: false });
  a.pendingCompactions.set("s1", "CLI summary");
  assert.equal(await a.compactionFromCli("s1"), undefined);
}

// `/compact` on the live CLI: the boundary's preTokens pick the summary; the process ends idle.
{
  const a = adapterWith();

  const { proc, written, killed } = cliAnswering([
    { type: "system", subtype: "status", status: "compacting" },
    { type: "control_request", request_id: "r1", request: { subtype: "hook_callback" } },
    boundary,
  ]);

  a.processes.set(registryKey(a.providerId, "s1"), proc);
  const asked: Array<unknown> = [];
  a.compactSummary = async (...args) => {
    asked.push(args);

    return "fresh summary";
  };

  const publish = hub.publish.bind(hub);
  const told: Array<string | null> = [];

  hub.publish = (e) => {
    if (e.kind === "compacted") {
      told.push(e.session);
    }
  };

  try {
    assert.equal(await a.compactionFromCli("s1"), "fresh summary");
  } finally {
    hub.publish = publish;
  }

  // dsh runs this inside the turn its check precedes; the context nudge drops its old figure.
  assert.deepEqual(told, ["s1"], "the session's tabs hear the compaction ended");
  assert.match(written[0]!, /"\/compact"/, "the prompt is the CLI's own command");
  assert.match(written[1]!, /not supported while compacting/, "a control request is refused");
  assert.deepEqual(asked, [["/work", "claude-1", 1234]]);
  assert.equal(proc.busy, false);
  assert.equal(killed(), false, "the session's process stays for its next turn");

  // dsh still prices the prompt the last request reported, so it asks again in the same check:
  // refused until the next request reports the compacted one, and nothing is owed.
  await assert.rejects(a.compactionFromCli("s1"), /already compacted this session/);
  assert.equal(written.filter((l) => l.includes("/compact")).length, 1, "one /compact, not two");
  assert.equal(a.owedCompactions.has("s1"), false);
}

// A message dsh splices while its `/compact` runs stays in dsh's inbox: written to stdin, the CLI
// would run it as a turn of its own after the compaction, with nobody reading.
{
  const handlers: Record<string, (session: unknown, event: unknown) => void> = {};

  const a = adapterWith({
    on(name: string, fn: (session: unknown, event: unknown) => void) {
      handlers[name] = fn;
    },
  });

  const { proc, written } = cliAnswering([boundary], { sent: new Set<string>() });
  const next = proc.nextEvent.bind(proc);
  let compactingSeen = false;
  proc.nextEvent = async () => {
    compactingSeen ||= proc.compacting;
    handlers["session/event"]?.(
      { id: "s1" },
      {
        type: "agent/inbox/spliced",
        data: {
          target: "next-step",
          inserted: [
            {
              role: "user",
              source: { kind: "user", rpcId: "r1" },
              content: [{ type: "text", text: "and the docs" }],
            },
          ],
        },
      },
    );

    return next();
  };

  a.processes.set(registryKey(a.providerId, "s1"), proc);
  a.compactSummary = async () => "fresh summary";
  assert.equal(await a.compactionFromCli("s1"), "fresh summary");
  assert.equal(compactingSeen, true);
  assert.equal(written.length, 1, "only /compact went to stdin");
  assert.equal(proc.compacting, false);
}

// A compaction the CLI reports failed, or one that never reached a boundary, is no summary.
const unfinished: Array<Array<ClaudeEvent>> = [
  [{ type: "system", subtype: "status", status: null, compact_result: "failed" }],
  [{ type: "assistant", message: { content: [] } }],
];

for (const events of unfinished) {
  const a = adapterWith();
  const { proc } = cliAnswering(events);
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  a.compactSummary = async () => "unused";
  const publish = hub.publish.bind(hub);
  const told: Array<string> = [];

  hub.publish = (e) => {
    told.push(e.kind);
  };

  try {
    assert.equal(await a.compactionFromCli("s1"), undefined);
  } finally {
    hub.publish = publish;
  }

  assert.equal(proc.busy, false);
  assert.ok(!told.includes("compacted"), "no compaction, no word to the tabs");
}

// A CLI mid-turn is left alone: the request is refused and owed until the session is idle.
const midTurn: Array<Partial<ClaudeProcess>> = [
  { busy: true },
  { relays: new Map([["t1", waitingRelay("t1")]]) },
  { parked: "steer" },
  // The turn ended with a steer still queued in the CLI: `/compact` would wait behind the turn the
  // CLI runs for it, and a dsh tool called there would wait on this compaction (#411).
  { steerPending: true },
];

for (const state of midTurn) {
  const a = adapterWith();
  const { proc, written } = cliAnswering([boundary], state);
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  await assert.rejects(a.compactionFromCli("s1"), /mid-turn/);
  assert.deepEqual(written, []);
  assert.equal(a.owedCompactions.has("s1"), true);
}

assert.match(await resumeLog(), /compaction s1: refused, owed until idle: Claude Code is mid-turn/);

// The row dsh draws reads the person's language; the log keeps its English.
{
  setClientLocale("zh");

  try {
    const a = adapterWith();
    const { proc } = cliAnswering([boundary], { busy: true });
    a.processes.set(registryKey(a.providerId, "s1"), proc);
    await assert.rejects(a.compactionFromCli("s1"), /这一轮结束后/);
  } finally {
    setClientLocale(undefined);
  }
}

// The refusal reaches dsh as a failed stream, so its compaction fails at once and the step goes on.
{
  const a = adapterWith();
  const { proc } = cliAnswering([boundary], { busy: true });
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  const chunks: Array<unknown> = [];

  const run = async () => {
    for await (const c of a.stream({
      provider: "claude-code",
      model: "m",
      messages: [],
      sessionId: asSessionId("s1"),
      purpose: "compaction",
    })) {
      chunks.push(c);
    }
  };

  await assert.rejects(run, /mid-turn/);
  assert.deepEqual(chunks, []);
}

// A model picked mid-turn: dsh may be compacting ahead of the switch, which a refusal would fail,
// so the one-shot summarizer answers. A pick that only changes the effort is no switch.
{
  const pick = (model: string): Array<SessionEvent> => [
    { type: "request/header", seq: 0, time: 0, data: {} },
    { type: "model/selection", seq: 1, time: 0, data: { provider: "claude-code", model } },
  ];

  const a = adapterWith({ sessions: sessionsWith({}, pick("claude-sonnet-5-5")) });
  const { proc, written } = cliAnswering([boundary], { busy: true });
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  assert.equal(await a.compactionFromCli("s1"), undefined);
  assert.deepEqual(written, []);
  assert.equal(a.owedCompactions.has("s1"), false);

  const same = adapterWith({ sessions: sessionsWith({}, pick("claude-opus-5-5")) });
  same.processes.set(registryKey(same.providerId, "s1"), proc);
  await assert.rejects(same.compactionFromCli("s1"), /mid-turn/);
}

// A subagent or team member is refused mid-turn too, but owes nothing: dsh settles it as soon as it
// is idle, so its next turn's start compacts instead.
{
  const a = adapterWith({ sessions: sessionsWith({ origin: "subagent" }) });
  const { proc } = cliAnswering([boundary], { busy: true });
  a.processes.set(registryKey(a.providerId, "s1"), proc);
  await assert.rejects(a.compactionFromCli("s1"), /mid-turn/);
  assert.equal(a.owedCompactions.has("s1"), false);
}

// A Claude session that never finished a turn has nothing to compact and gets no prompt.
{
  const a = adapterWith();
  a.claudeHome = stateDir;

  const { proc, written, killed } = cliAnswering([boundary], {
    resuming: false,
    spec: { cwd: "/work", sessionId: "never-started" },
  });

  a.processes.set(registryKey(a.providerId, "s1"), proc);
  assert.equal(await a.compactionFromCli("s1"), undefined);
  assert.deepEqual(written, []);
  assert.equal(killed(), false, "a process that was already running is not this call's to end");
}

// stream(): a compaction request answered from the pending summary, as plain text.
{
  const a = adapterWith();
  a.pendingCompactions.set("s1", "CLI summary");
  const chunks = [];

  for await (const c of a.stream({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("s1"),
    purpose: "compaction",
  })) {
    chunks.push(c);
  }

  assert.ok(JSON.stringify(chunks).includes("CLI summary"), "the summary is the answer");
  assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "stop" } });
}

// Each request clears the just-compacted mark, since its usage is what dsh prices next. A new
// Claude turn also drops a pending summary and an owed compaction; a relay or steer step, still
// inside the turn they belong to, keeps them.
for (const mode of ["relay", "steer", "prompt"] as const) {
  const a = adapterWith();

  for (const id of ["s1", "s2"]) {
    a.pendingCompactions.set(id, "CLI summary");
    a.owedCompactions.add(id);
    a.compactedSinceRequest.add(id);
  }

  const { proc } = cliAnswering([]);

  const options = {
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("s1"),
  };

  // The fields turn() reads before it stops on the stand-in process.
  a.continuationFor = () =>
    mode === "relay"
      ? { mode, proc, options, results: [] }
      : mode === "steer"
        ? { mode, proc, options }
        : { mode, options };
  a.acquire = async () => {
    throw new Error("stop here");
  };

  await assert.rejects(a.turn(options).next(), /stop here|lost its turn state/);
  const newTurn = mode === "prompt";
  assert.equal(a.compactedSinceRequest.has("s1"), false, mode);
  assert.equal(a.pendingCompactions.has("s1"), !newTurn, mode);
  assert.equal(a.owedCompactions.has("s1"), !newTurn, mode);
  assert.equal(a.pendingCompactions.get("s2"), "CLI summary", "another session's is kept");
  assert.equal(a.compactedSinceRequest.has("s2"), true);
}

// syncCompaction: once idle, dsh compacts its copy; nothing left to shadow drops the summary,
// `busy` waits for the next idle, any other failure drops it.
{
  type Compacted = { shadowedSeqs: Array<number>; shadowedTokenCount: number } | null;

  const calls: Array<string> = [];
  let answer: () => Promise<Compacted> = async () => ({ shadowedSeqs: [1], shadowedTokenCount: 9 });
  const agent = fakeAgent({ whenIdle: async () => {} });

  const compaction = {
    compactNow: async () => {
      calls.push("compactNow");

      return answer();
    },
  };

  const a = adapterWith({
    agents: { get: () => agent },
    services: { compaction },
  });

  const busy = Object.assign(new Error("busy"), { code: "busy" });

  /** Waits for the retry a `busy` answer starts in the background. The retry marks the session as
   *  syncing before its first await and holds it until its log line is written, so it is done
   *  once the mark is gone. A fixed sleep lost that race under the parallel suite: a retry still
   *  writing its log line made the next block's sync return at once (a slow `whenIdle` would miss
   *  the retry's own call instead). */
  const retried = async () => {
    for (let i = 0; i < 1000 && a.syncingCompactions.has("s1"); i++) {
      await sleep(5);
    }

    assert.equal(a.syncingCompactions.has("s1"), false, "the retry finished");
  };

  await a.syncCompaction("s1");
  assert.deepEqual(calls, [], "nothing pending, nothing to sync");

  a.pendingCompactions.set("s1", "S");
  answer = async () => {
    a.pendingCompactions.delete("s1"); // compactionFromCli takes it during compactNow

    return { shadowedSeqs: [1], shadowedTokenCount: 9 };
  };

  await a.syncCompaction("s1");
  assert.deepEqual(calls, ["compactNow"]);

  a.pendingCompactions.set("s1", "S");
  answer = async () => null;
  await a.syncCompaction("s1");
  assert.equal(a.pendingCompactions.has("s1"), false, "dsh had nothing to compact");

  a.pendingCompactions.set("s1", "S");
  let first = true;
  answer = async () => {
    if (first) {
      first = false;
      throw busy;
    }

    a.pendingCompactions.delete("s1");

    return { shadowedSeqs: [1], shadowedTokenCount: 9 };
  };

  calls.length = 0;
  await a.syncCompaction("s1");
  await retried();
  assert.deepEqual(calls, ["compactNow", "compactNow"], "busy retries after the next idle");

  // An agent that stays busy is retried once, not spun on; the summary waits for dsh's own trigger.
  a.pendingCompactions.set("s1", "S");
  answer = async () => {
    throw busy;
  };

  calls.length = 0;
  await a.syncCompaction("s1");
  await retried();
  assert.deepEqual(calls, ["compactNow", "compactNow"]);
  assert.equal(a.pendingCompactions.get("s1"), "S");

  answer = async () => {
    throw new Error("summary rejected");
  };

  await a.syncCompaction("s1");
  assert.equal(a.pendingCompactions.has("s1"), false, "a failure drops the summary");

  // A compaction refused mid-turn is run once idle, then forgotten whatever its outcome.
  a.owedCompactions.add("s1");
  answer = async () => ({ shadowedSeqs: [1], shadowedTokenCount: 9 });
  calls.length = 0;
  await a.syncCompaction("s1");
  assert.deepEqual(calls, ["compactNow"]);
  assert.equal(a.owedCompactions.has("s1"), false);

  a.owedCompactions.add("s1");
  answer = async () => {
    throw new Error("summary rejected");
  };

  await a.syncCompaction("s1");
  assert.equal(a.owedCompactions.has("s1"), false, "a failure drops what was owed");
}

// Nothing runs on an idle subagent or team member: dsh is settling it, and its parent waits on that.
{
  const calls: Array<string> = [];

  const a = adapterWith({
    agents: { get: () => fakeAgent({ whenIdle: async () => {} }) },
    sessions: sessionsWith({ origin: "subagent" }),
    services: {
      compaction: {
        compactNow: async () => {
          calls.push("compactNow");

          return null;
        },
      },
    },
  });

  a.pendingCompactions.set("s1", "S");
  a.owedCompactions.add("s1");
  await a.syncCompaction("s1");
  assert.deepEqual(calls, []);
  assert.equal(a.pendingCompactions.get("s1"), "S", "kept for its next turn's start");
}

// dsh's web and desktop profiles mount compaction inside the agent's preset and disable the root
// seam: syncCompaction asks the preset first, and still logs why when there is neither.
{
  const calls: Array<string> = [];
  const agent = fakeAgent({ whenIdle: async () => {} });

  const compaction = {
    compactNow: async () => {
      calls.push("preset compactNow");

      return { shadowedSeqs: [1], shadowedTokenCount: 9 };
    },
  };

  const a = adapterWith({
    agents: { get: () => agent },
    services: {
      agentPresets: {
        serviceFor: () => compaction,
        list: notFaked("agentPresets.list"),
        presetForSession: notFaked("agentPresets.presetForSession"),
      },
    },
  });

  a.owedCompactions.add("s1");
  await a.syncCompaction("s1");
  assert.deepEqual(calls, ["preset compactNow"], "the preset's compaction runs the owed one");

  const none = adapterWith({ agents: { get: () => agent } });
  none.owedCompactions.add("s2");
  await none.syncCompaction("s2");
  const log = await readFile(join(stateDir, "resume.log"), "utf8");
  assert.match(log, /compaction s2: sync skipped, no compaction service/);
}

// A typed /compact on its way to the CLI: dsh's check before that turn's step is refused, so the
// CLI compacts once, and the turn's start clears the mark.
{
  const a = adapterWith();
  a.compactQueued.add("s1");
  await assert.rejects(a.compactionFromCli("s1"), /\/compact you typed/);
}

// A turn the CLI started on its own (output queued, no dsh turn reading): /compact is not written
// behind it.
{
  const a = adapterWith();
  let wrote = 0;

  // compactOnCli reads alive, busy, the queue and spec before it writes.
  const proc = fakeClaudeProcess({
    busy: false,
    hasTurnOutput: () => true,
    spec: { cwd: "/tmp", sessionId: "c1" },
    write: () => {
      wrote++;

      return true;
    },
  });

  a.revive = async () => proc;
  assert.equal(await a.compactOnCli("s1"), undefined);
  assert.equal(wrote, 0, "nothing written behind the CLI's own turn");
}

// A turn that ended with a steer still on the CLI's stdin: the CLI runs the steer next, so the owed
// sync's /compact is not written behind it either (#411).
{
  const a = adapterWith();
  let wrote = 0;

  const proc = fakeClaudeProcess({
    busy: false,
    steerPending: true,
    hasTurnOutput: () => false,
    spec: { cwd: "/tmp", sessionId: "c1" },
    write: () => {
      wrote++;

      return true;
    },
  });

  a.revive = async () => proc;
  assert.equal(await a.compactOnCli("s1"), undefined);
  assert.equal(wrote, 0, "nothing written behind the steer the CLI is about to run");
}

// A terminal's turn, or a dsh turn, can reach the process while it is revived and while the
// transcript is looked up. `/compact` is not written then, and the process is left to its turn.
{
  const claudeHome = join(stateDir, "home");
  const project = join(claudeHome, "projects", projectDirName("/work"));
  await mkdir(project, { recursive: true });
  await writeFile(join(project, "claude-1.jsonl"), "");

  const arrivals: Array<(proc: ClaudeProcess) => void> = [
    (proc) => {
      proc.staleContext = true;
    },
    (proc) => {
      proc.steerPending = true;
    },
    (proc) => {
      proc.claimed = true;
      proc.claimedAt = Date.now();
    },
  ];

  for (const [i, arrive] of arrivals.entries()) {
    for (const when of ["revive", "lookup"]) {
      const a = adapterWith();
      a.claudeHome = claudeHome;
      a.compactSummary = async () => "unused";
      const { proc, written, killed } = cliAnswering([boundary], { resuming: false });

      a.revive = async () => {
        if (when === "revive") {
          arrive(proc);
        }

        return proc;
      };

      const running = a.compactOnCli("s1");

      if (when === "lookup") {
        // Two turns of the microtask queue settle `revive`; the lookup reads files, so it is
        // still waiting.
        await Promise.resolve();
        await Promise.resolve();
        arrive(proc);
      }

      assert.equal(await running, undefined, `${when} ${i}`);
      assert.deepEqual(written, [], `${when} ${i}`);
      assert.equal(killed(), false, `${when} ${i}`);
    }
  }
}

console.log("cli-compaction ok");
