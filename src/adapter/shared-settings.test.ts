// What Settings and the session commands store holds for every mount, an account's or a box's too, and
// a dialog keeps its protection while another one of the same session is answered.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { STATE_DIR } from "../state.js";
import { asSessionId } from "../dsh.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  objectOf,
  parseJson,
  userTurn,
} from "../test-context.js";
import { Translator } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const mount = (providerId: string) =>
  new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, agents: { get: () => undefined } }),
    Config({ providerId }),
  );

/** A live process that keeps the lines written to it. */
const recorder = () => {
  const lines: Array<ReturnType<typeof objectOf>> = [];

  const proc = fakeClaudeProcess({
    alive: true,
    liveMode: "default",
    write(line: string) {
      lines.push(objectOf(parseJson(line)));

      return true;
    },
  });

  return { proc, lines };
};

const main = mount("claude-code");
const account = mount("claude-code-work");

assert.equal(main.stateDir, STATE_DIR);

assert.notEqual(
  account.stateDir,
  STATE_DIR,
  "an account keeps its sessions in a folder of its own",
);

// Settings writes one hints file.
{
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, "hints.json"), JSON.stringify({ promptSuggestionsOff: true }));

  for (const adapter of [main, account]) {
    const { proc, lines } = recorder();
    await adapter.sendInitialize(proc);
    assert.equal(objectOf(lines[0]?.request).promptSuggestions, false, adapter.providerId);
  }

  writeFileSync(join(STATE_DIR, "hints.json"), "{}");
}

// Tool rows and terminal sync are switched for every mount, and each finds the choice at its start.
{
  await main.setToolMode("rows");
  await main.setTerminalSync(true);
  const next = [mount("claude-code"), mount("claude-code-work")];

  for (let i = 0; i < 100 && next.some((a) => !a.terminalSync || !a.toolMode); i++) {
    await sleep(10);
  }

  assert.deepEqual(
    next.map((a) => [a.toolMode, a.terminalSync]),
    [
      ["rows", true],
      ["rows", true],
    ],
  );
  await main.setTerminalSync(false);
}

// `/ultracode` is registered by the default mount and applied by the one that starts the process.
{
  main.ultracode.set("s-ultra", { wanted: true });
  const { proc, lines } = recorder();
  void account.applyUltracode(proc, "s-ultra");
  assert.equal(lines.length, 1, "the account's process is told");
}

// The Compact button marks the session like a typed `/compact`, so dsh does not compact it as well.
{
  let marked: boolean | undefined;
  let fail = false;

  const agent = fakeAgent({
    id: asSessionId("s-compact"),
    followup() {
      marked = main.compactQueued.has("s-compact");

      if (fail) {
        throw new Error("gone");
      }
    },
  });

  main.agentFor = async () => ({ agent, how: "live" });
  assert.deepEqual(await main.compactNow("s-compact"), { ok: true });
  assert.equal(marked, true);
  main.compactQueued.clear();
  fail = true;
  assert.equal((await main.compactNow("s-compact")).ok, false);
  assert.equal(
    main.compactQueued.has("s-compact"),
    false,
    "a message that never went marks nothing",
  );
}

// Two dialogs open at once, the newer one answered: the other still waits for the person.
{
  const adapter = mount("claude-code");
  const { proc } = recorder();
  const settle = new Map<string, () => void>();
  adapter.decide = ({ toolUseId }) =>
    new Promise((resolve) => {
      settle.set(toolUseId, () =>
        resolve({
          behavior: "deny",
          message: "no",
          toolUseID: toolUseId,
          decisionClassification: "user_reject",
        }),
      );
    });

  const pending = new Map<string, AbortController>();

  for (const id of ["one", "two"]) {
    const asked = adapter.handleControl(
      {
        type: "control_request",
        request_id: id,
        request: { subtype: "can_use_tool", tool_name: "Bash", tool_use_id: id, input: {} },
      },
      { ...userTurn("s-two", "go"), sessionId: asSessionId("s-two") },
      fakePrep(),
      proc,
      pending,
      new Translator({}),
    );

    for await (const _ of asked) {
      // The row it draws is not what is asked here.
    }
  }

  assert.equal(adapter.awaitingInput.get("s-two")?.id, "two");
  settle.get("two")?.();
  await sleep(5);
  assert.deepEqual([...pending.keys()], ["one"]);
  assert.equal(adapter.awaitingInput.get("s-two")?.id, "one", "the open one keeps its mark");
  settle.get("one")?.();
  await sleep(5);
  assert.equal(adapter.awaitingInput.has("s-two"), false, "and both answered leave none");
}

console.log("shared settings ok");

process.exit(0);
