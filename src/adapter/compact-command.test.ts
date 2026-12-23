// The plugin's `/compact` in one session: what it queues for Claude Code, what it does on another
// provider, when it is mounted, and the context card's button, which queues the same line.
import assert from "node:assert/strict";
import { MessageId, ToolCallId } from "@deepseek-ai/dsh-llm";
import { ADAPTER_CURRENT, asSessionId } from "../dsh.js";
import type { Agent, CompactionService, OptionalServices, SessionEvent } from "../dsh.js";
import { serverText } from "../locale.js";
import type { RelayEvent } from "../process.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  notFaked,
  userTurn,
} from "../test-context.js";
import type { PluginContextOverrides } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

type Command = Parameters<OptionalServices["commands"]["register"]>[0];

const stateDir = tempDir("omc-compact-command-");

/** An agent and what the plugin did to it: the commands mounted under it and the lines queued.
 *  `services` is what the child context the override runs in answers. */
const seat = (
  id: string,
  over: Partial<Agent> = {},
  services: PluginContextOverrides["services"] = {},
) => {
  const commands: Array<Command> = [];
  const sent: Array<string> = [];

  const child = fakePluginContext({
    effect: (fn) => {
      fn();
    },
    commands: {
      register: (d) => {
        commands.push(d);

        return () => {};
      },
      find: notFaked("commands.find"),
    },
    services,
  });

  const agent = fakeAgent({
    id: asSessionId(id),
    followup: (m) => {
      const first = m.content[0];

      sent.push(first?.type === "text" ? first.text : "");
    },
    ctx: fakePluginContext({
      plugin: (def) => {
        def.apply(child);

        return {};
      },
    }),
    ...over,
  });

  /** Runs the mounted `/compact` the way dsh's executor does. */
  const run = async (rawInput: string) => {
    const command = commands[0];

    assert.ok(command, "the override is mounted");

    return command.handler({
      agent,
      rawInput,
      attachments: [],
      signal: new AbortController().signal,
    });
  };

  return { agent, commands, sent, run };
};

/** An adapter in a dsh holding `agents`, whose every session last ran on `provider`. `created`
 *  emits `agent/created` and answers what each listener returned. */
const adapterOn = (
  provider: string,
  agents: Array<Agent> = [],
  ctx: PluginContextOverrides = {},
  config: Parameters<typeof Config>[0] = {},
) => {
  const listeners: Array<(payload: unknown) => void> = [];
  const warned: Array<string> = [];

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on: (event, fn, options) => {
        if (event === "agent/created") {
          assert.equal(options?.global, true, "agents are created in their own scope");
          listeners.push(fn);
        }
      },
      logger: { info() {}, warn: (line) => warned.push(line) },
      agents: { get: (id) => agents.find((x) => x.id === id) },
      sessions: {
        get: () =>
          fakeSession({
            snapshotEvents: () => [],
            requestHeader: () => ({ version: 1, config: { provider, model: "m" } }),
          }),
      },
      ...ctx,
    }),
    Config(config),
  );

  a.stateDir = stateDir;

  return { a, warned, created: (payload: unknown) => listeners.map((fn) => fn(payload)) };
};

/** A compaction backend that counts its runs and finds nothing to compact. */
const backend = () => {
  const runs: Array<string> = [];

  const service: CompactionService = {
    compactNow: async (agent) => {
      runs.push(agent.id);

      return null;
    },
  };

  return { runs, service };
};

const prompt = { ...userTurn("s1"), sessionId: asSessionId("s1") };

/** The same request with dsh's result for the relayed call `t1`. */
const answered: typeof prompt = {
  ...prompt,
  messages: [
    ...prompt.messages,
    {
      id: MessageId("r-t1"),
      role: "tool",
      toolCallId: ToolCallId("t1"),
      source: { kind: "tool", callId: ToolCallId("t1") },
      content: [{ type: "text", text: "ok" }],
    },
  ],
};

const waitingRelay: RelayEvent = {
  type: "dsh_relay",
  id: "t1",
  name: "bash",
  args: {},
  resolve: () => {},
  reject: () => {},
};

// Instructions go to Claude Code with the command, once, and dsh's check before that turn is
// refused, so the CLI does not compact twice.
{
  const s = seat("s1");
  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  const reply = await s.run(" keep the paths ");
  assert.deepEqual(s.sent, ["/compact keep the paths"]);
  assert.equal(a.compactQueued.has("s1"), true);
  assert.deepEqual(reply, { kind: "success", text: serverText("compactSent") });
  await assert.rejects(a.compactionFromCli("s1"), /\/compact you typed/);
}

// Queued while a turn runs, the mark outlives that turn's later steps, so dsh's check before the
// `/compact` turn is refused; that turn's start clears it.
for (const step of ["relay", "steer"] as const) {
  const s = seat("s1", { status: "running" });
  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  a.acquire = async () => {
    throw new Error("a new turn");
  };

  const proc = fakeClaudeProcess(
    step === "relay" ? { relays: new Map([["t1", waitingRelay]]) } : { parked: "steer" },
  );

  a.processes.set(registryKey(a.providerId, "s1"), proc);

  try {
    await s.run("keep X");
    // The stand-in process has no turn state, which is where a continued step stops.
    await assert.rejects(
      a.turn(step === "relay" ? answered : prompt).next(),
      /lost its turn state/,
    );
    assert.equal(a.compactQueued.has("s1"), true, `${step}: still queued`);
    await assert.rejects(a.compactionFromCli("s1"), /\/compact you typed/, step);

    proc.relays.clear();
    proc.parked = undefined;
    await assert.rejects(a.turn(prompt).next(), /a new turn/);
    assert.equal(a.compactQueued.has("s1"), false, `${step}: cleared by the next turn`);
  } finally {
    a.processes.delete(registryKey(a.providerId, "s1"));
  }
}

// A `/compact` taken out of the queue blocks no longer than the next prompt, whether that finds
// Claude Code idle or drops a turn parked on a tool call dsh never answered.
for (const relays of [new Map<string, RelayEvent>(), new Map([["t1", waitingRelay]])]) {
  const s = seat("s1");
  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  a.acquire = async () => {
    throw new Error("a new turn");
  };

  a.processes.set(registryKey(a.providerId, "s1"), fakeClaudeProcess({ relays, kill() {} }));

  try {
    await s.run("");
    await assert.rejects(a.turn(prompt).next(), /a new turn/);
    assert.equal(a.compactQueued.has("s1"), false);
  } finally {
    a.processes.delete(registryKey(a.providerId, "s1"));
  }
}

// The composer completes a command that declares input instead of running it at once.
{
  const s = seat("s1");
  adapterOn("claude-code").a.mountCompactOverride(s.agent);
  assert.deepEqual(s.commands[0]?.input, { hint: "[instructions for the summary]" });
}

// Nothing but spaces is no instructions.
{
  const s = seat("s1");
  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  await s.run("   ");
  assert.deepEqual(s.sent, ["/compact"]);
  assert.equal(a.compactQueued.has("s1"), true);
}

// The mark is there before the line is queued, since an idle session's turn starts inside
// `followup`, and it does not outlive a line that was never queued.
{
  let markedFirst = false;

  const s = seat("s1", {
    followup: () => {
      markedFirst = a.compactQueued.has("s1");
      throw new Error("agent disposed");
    },
  });

  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  await assert.rejects(s.run("keep X"), /agent disposed/);
  assert.equal(markedFirst, true);
  assert.equal(a.compactQueued.has("s1"), false);
}

// A session moved to another Claude account keeps the override its first mount made; the mark goes
// to the mount its next turn runs on, which is the one dsh's check asks.
{
  // SAFETY: the registry symbol is the plugin's own key on globalThis, filled here as apply does
  const g = globalThis as typeof globalThis & {
    [ADAPTER_CURRENT]?: Map<string, ClaudeCodeAdapter>;
  };

  const mounts = (g[ADAPTER_CURRENT] ??= new Map());
  const s = seat("s1");
  const first = adapterOn("claude-code-work", [s.agent]).a;
  const work = adapterOn("claude-code-work", [], {}, { providerId: "claude-code-work" }).a;
  mounts.set(first.providerId, first);
  mounts.set(work.providerId, work);

  try {
    first.mountCompactOverride(s.agent);
    await s.run("");
    assert.equal(work.compactQueued.has("s1"), true);
    assert.equal(first.compactQueued.has("s1"), false);
  } finally {
    mounts.delete(first.providerId);
    mounts.delete(work.providerId);
  }
}

// On another provider dsh's own compaction runs, which takes no instructions.
{
  const root = backend();
  const s = seat("s1", {}, { compaction: root.service });
  adapterOn("deepseek", [s.agent]).a.mountCompactOverride(s.agent);
  const refused = await s.run("keep X");
  assert.equal(refused.kind, "error");
  assert.match(refused.text ?? "", /instructions only on Claude models/);
  assert.deepEqual(root.runs, [], "nothing is compacted");
  assert.equal((await s.run("")).kind, "success");
  assert.deepEqual(root.runs, ["s1"]);
  assert.deepEqual(s.sent, [], "nothing is sent");
}

// dsh's web and desktop profiles mount compaction inside the agent's preset only.
{
  const preset = backend();
  const s = seat("s1");

  const { a } = adapterOn("deepseek", [s.agent], {
    services: {
      agentPresets: {
        serviceFor: () => preset.service,
        list: notFaked("agentPresets.list"),
        presetForSession: notFaked("agentPresets.presetForSession"),
      },
    },
  });

  a.mountCompactOverride(s.agent);
  assert.deepEqual(await s.run(""), { kind: "success", text: serverText("compactNothing") });
  assert.deepEqual(preset.runs, ["s1"]);
}

// A session dsh restores carries the plugin's `/compact` before its first turn. dsh awaits this
// listener and takes a returned value for an answer, so it returns nothing.
{
  const s = seat("s1");
  const { created } = adapterOn("claude-code", [s.agent]);
  assert.deepEqual(created({ agent: s.agent, source: "resume" }), [undefined]);
  assert.deepEqual(
    s.commands.map((c) => c.name),
    ["compact"],
  );

  for (const provider of ["deepseek", "claude-code-work"]) {
    const other = seat("s2");
    adapterOn(provider, [other.agent]).created({ agent: other.agent, source: "resume" });
    assert.deepEqual(other.commands, [], `${provider}: not this mount's session`);
  }
}

// So do the agents already live when the plugin loads.
{
  const own = seat("s1");
  adapterOn("claude-code", [], { agents: { list: () => [own.agent] } });
  assert.equal(own.commands.length, 1);
  const other = seat("s2");
  adapterOn("deepseek", [], { agents: { list: () => [other.agent] } });
  assert.deepEqual(other.commands, []);
}

// A throw in the listener would fail the agent's creation, so whatever breaks is only logged.
{
  const s = seat("s1");

  // A session no request has run in yet is on dsh's default model, and reading that one throws.
  const unreadable = adapterOn("claude-code", [s.agent], {
    agents: {
      get: () => s.agent,
      list: () => {
        throw new Error("registry gone");
      },
    },
    sessions: {
      get: () => fakeSession({ snapshotEvents: () => [], requestHeader: () => undefined }),
    },
    services: { agentDefaultModel: { currentSelection: notFaked("currentSelection") } },
  });

  assert.deepEqual(unreadable.created({ agent: s.agent }), [undefined]);
  assert.deepEqual(s.commands, []);
  assert.match(unreadable.warned.join("\n"), /registry gone/);
  assert.match(unreadable.warned.join("\n"), /not faked: currentSelection/);

  const broken = seat("s2", {
    ctx: fakePluginContext({
      plugin: () => {
        throw new Error("scope disposed");
      },
    }),
  });

  const mount = adapterOn("claude-code", [broken.agent]);
  assert.deepEqual(mount.created({ agent: broken.agent }), [undefined]);
  assert.match(mount.warned.join("\n"), /compact override: scope disposed/);
  assert.deepEqual(mount.created(undefined), [undefined], "nor does a payload without an agent");
}

// The context card's button queues the same line with the same mark.
{
  const s = seat("s1");
  const { a } = adapterOn("claude-code", [s.agent]);
  assert.deepEqual(await a.compactNow("s1"), { ok: true });
  assert.deepEqual(s.sent, ["/compact"]);
  assert.equal(a.compactQueued.has("s1"), true);
}

{
  const s = seat("s1", {
    followup: () => {
      throw new Error("agent disposed");
    },
  });

  const { a } = adapterOn("claude-code", [s.agent]);
  assert.deepEqual(await a.compactNow("s1"), { ok: false, error: "agent disposed" });
  assert.equal(a.compactQueued.has("s1"), false);
}

// With `resume: false` every turn is a one-shot, which never clears the mark: dsh's own `/compact`
// stays, and the button's line leaves nothing behind to refuse dsh's later compactions.
{
  const s = seat("s1");

  const { a, created } = adapterOn(
    "claude-code",
    [s.agent],
    { agents: { get: () => s.agent, list: () => [s.agent] } },
    { resume: false },
  );

  created({ agent: s.agent, source: "resume" });
  assert.deepEqual(s.commands, [], "dsh's own command stays");
  assert.deepEqual(await a.compactNow("s1"), { ok: true });
  assert.deepEqual(s.sent, ["/compact"]);
  assert.equal(a.compactQueued.has("s1"), false, "no turn would clear it");
  assert.equal(await a.compactionFromCli("s1"), undefined, "the one-shot answers");
}

// dsh compacts ahead of a model switch and gives up the switch when that fails, so a `/compact`
// still queued does not refuse it: no Claude turn would start to clear the mark.
for (const pick of [
  { provider: "claude-code", model: "other" },
  { provider: "deepseek", model: "m" },
]) {
  const s = seat("s1");
  const events: Array<SessionEvent> = [{ type: "request/header", seq: 0, time: 0, data: {} }];

  const { a } = adapterOn("claude-code", [s.agent], {
    sessions: {
      get: () =>
        fakeSession({
          snapshotEvents: () => events,
          requestHeader: () => ({ version: 1, config: { provider: "claude-code", model: "m" } }),
        }),
    },
  });

  a.mountCompactOverride(s.agent);
  await s.run("");
  await assert.rejects(a.compactionFromCli("s1"), /\/compact you typed/, "no pick: refused");
  events.push({ type: "model/selection", seq: 1, time: 0, data: pick });
  assert.equal(await a.compactionFromCli("s1"), undefined, pick.provider);
}

// The registration outlives the instance that made it, so its handler asks the one mounted now:
// here only that one sees the session on another provider, and has dsh's compaction to run.
{
  // SAFETY: the registry symbol is the plugin's own key on globalThis, filled here as apply does
  const g = globalThis as typeof globalThis & {
    [ADAPTER_CURRENT]?: Map<string, ClaudeCodeAdapter>;
  };

  const mounts = (g[ADAPTER_CURRENT] ??= new Map());
  const root = backend();
  const s = seat("s1");
  adapterOn("claude-code", [s.agent]).a.mountCompactOverride(s.agent);
  const live = adapterOn("deepseek", [s.agent], { services: { compaction: root.service } }).a;
  mounts.set(live.providerId, live);

  try {
    assert.equal((await s.run("")).text, serverText("compactNothing"));
    assert.deepEqual(root.runs, ["s1"]);
    assert.deepEqual(s.sent, []);
  } finally {
    mounts.delete(live.providerId);
  }
}

// A `/compact` that got no reply (a Stop took it back, its turn failed) does not go out in one prompt
// with what the person types next: Claude Code would read that as instructions for the summary.
{
  const { a } = adapterOn("claude-code");

  /** A user message as dsh hands it over. */
  const typed = (id: string, text: string) => ({
    id: MessageId(id),
    role: "user" as const,
    source: { kind: "user" as const },
    content: [{ type: "text" as const, text }],
  });

  /** The ids that go to Claude out of `messages`. */
  const sentOf = (...messages: Array<ReturnType<typeof typed> | typeof notice>) =>
    a.continuationFor({ ...prompt, messages }).options.messages?.map((m) => String(m.id));

  const notice = {
    ...typed("n", "a notice"),
    source: { kind: "plugin:dsh-oh-my-claude", form: "notice", summary: "" } as const,
  };

  const compact = typed("c", "/compact keep X");
  const question = typed("q", "why does it fail?");
  assert.deepEqual(sentOf(compact, question), ["q"]);
  a.takenBack.set("s1", new Set(["c"]));
  assert.deepEqual(sentOf(compact, question), ["q"], "taken back by a Stop");
  a.takenBack.delete("s1");
  assert.deepEqual(sentOf(compact), ["c"], "alone it runs");
  assert.deepEqual(sentOf(compact, notice), ["c", "n"], "a notice stays with it");
  assert.deepEqual(sentOf(typed("d", "/compact"), compact), ["d", "c"]);
}

// Behind a prompt that waited ahead of it, a `/compact` keeps its mark until its own turn.
{
  const line = {
    id: MessageId("c"),
    role: "user" as const,
    source: { kind: "user" as const },
    content: [{ type: "text" as const, text: "/compact keep X" }],
  };

  const nextTurn = [line];
  const inbox = { nextStep: [], nextTurn, replace: () => false, remove: () => false };
  const s = seat("s1", { inbox });
  const { a } = adapterOn("claude-code", [s.agent]);
  a.mountCompactOverride(s.agent);
  a.acquire = async () => {
    throw new Error("a new turn");
  };

  await s.run("keep X");
  await assert.rejects(a.turn(prompt).next(), /a new turn/);
  assert.equal(a.compactQueued.has("s1"), true, "its turn is still to come");
  nextTurn.pop();
  await assert.rejects(a.turn(prompt).next(), /a new turn/);
  assert.equal(a.compactQueued.has("s1"), false, "cleared by its own turn");
}

console.log("compact command ok");
