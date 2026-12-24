// dsh runs a turn in an async context that holds the agent and its session. A Claude outlives the
// turn that started it, so its process and pipes, made in that context, kept the whole session in
// memory for as long as the Claude idled after dsh had closed it. dsh's `withoutInitiator` starts it
// outside that context.
import { strict as assert } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { asSessionId } from "../dsh.js";
import { fakePluginContext, fakePrep, fakeSubprocessHandle } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

/** Stands in for dsh's store of the agent a turn runs for. */
const turnOf = new AsyncLocalStorage<string>();

/** The turn each Claude was started in, for one session `id` of a dsh whose `withoutInitiator` is
 *  the one given, and the error the start ended with. */
const startedIn = async (
  id: string,
  withoutInitiator: <T>(operation: () => T) => T,
  start = fakeSubprocessHandle,
) => {
  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => undefined },
      agents: { get: () => undefined, withoutInitiator },
    }),
    Config({}),
  );

  const seenIn: Array<string | undefined> = [];

  adapter.prepare = async () => fakePrep({ input: "{}" });

  adapter.admitSpawn = async () => {};

  adapter.sendInitialize = async () => {};

  adapter.spawnerFor = () => () => {
    seenIn.push(turnOf.getStore());

    return start();
  };

  const error = await turnOf.run("agent", () =>
    adapter
      .acquire({ provider: "claude-code", model: "m", messages: [], sessionId: asSessionId(id) })
      .then(() => undefined, String),
  );

  return { seenIn, error };
};

/** What dsh's own does: the operation runs with no agent. */
const clearing = <T>(operation: () => T): T => turnOf.exit(operation);

assert.deepEqual(
  await startedIn("spawn-context", clearing),
  { seenIn: [undefined], error: undefined },
  "the Claude does not carry the turn that started it",
);

assert.deepEqual(
  await startedIn("spawn-closing", () => {
    throw new Error("agent initiator scope is disposed");
  }),
  { seenIn: ["agent"], error: undefined },
  "a dsh that is closing the scope still gets its Claude",
);

assert.deepEqual(
  await startedIn("spawn-fails", clearing, () => {
    throw new Error("spawn failed");
  }),
  { seenIn: [undefined], error: "Error: spawn failed" },
  "a spawn that fails is not tried a second time",
);
