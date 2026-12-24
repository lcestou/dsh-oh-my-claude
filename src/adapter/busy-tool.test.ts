// A turn that waits in a dsh tool (`job_output`, `wait_agent`) has no step streaming, and its mark in
// busy.json was gone: the next boot took the session for idle and never continued it. Its Claude went
// on alone, looked idle to the process cap, and was killed at work by the next start.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asSessionId } from "../dsh.js";
import type { ClaudeEvent } from "../process.js";
import { LineQueue } from "../process.js";
import { peekInterrupted } from "../state.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  fakeSpec,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const listeners: Array<(...args: Array<unknown>) => void> = [];

const session = fakeSession({ id: asSessionId("s") });

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    agents: { get: () => undefined },
    sessions: { get: () => session },
    on: (event: string, listener: (...args: Array<unknown>) => void) => {
      if (event === "session/event") {
        listeners.push(listener);
      }
    },
  }),
  Config({ maxProcesses: 1, processIdleMs: 600_000 }),
);

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-busy-"));

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

adapter.reconnectIfStale = async () => {};

/** Whether busy.json lists the session. The read stands in line behind the writes. */
const marked = async () =>
  (await peekInterrupted(join(adapter.stateDir, "busy.json"))).includes("s");

/** One dsh step whose Claude calls a dsh tool, up to where dsh runs the tool. */
const stepIntoTool = async (signal: AbortSignal) => {
  const queue: Array<ClaudeEvent> = [
    {
      type: "assistant",
      message: {
        id: "m1",
        role: "assistant",
        content: [{ type: "tool_use", id: "d1", name: "mcp__dsh__job_output", input: {} }],
      },
    },
    { type: "dsh_relay", id: "r1", name: "job_output", args: {}, resolve() {}, reject() {} },
  ];

  const proc = fakeClaudeProcess({
    queue: new LineQueue(),
    write: () => true,
    nextEvent: async (ms?: number) =>
      queue.shift() ?? (ms === undefined ? null : { type: "timeout" }),
    kill() {},
  });

  const prep = { input: "go", spec: fakeSpec(), cwd: "/tmp", args: [] };
  adapter.acquire = async () => ({ prep, proc });

  const kinds: Array<string> = [];

  for await (const chunk of adapter.stream(userTurn("s", "go", { signal }))) {
    kinds.push(chunk.type);
  }

  assert.equal(kinds.at(-1), "finish");

  assert.equal(proc.relays.size, 1, "dsh runs the tool now");
};

/** dsh logs the end of the turn. */
const turnEnds = (reason: object = { kind: "aborted", reason: { kind: "user" } }) => {
  for (const listener of listeners) {
    listener(session, { type: "turn/end", data: { reason } });
  }
};

await stepIntoTool(new AbortController().signal);

assert.equal(await marked(), true, "the turn goes on while dsh runs the tool");

turnEnds();

assert.equal(await marked(), false, "over, or stopped by a person in the tool");

await stepIntoTool(new AbortController().signal);

// A hot reload while dsh runs the tool: the instance that hears the Stop never saw the turn.
adapter.turnSignals.clear();

turnEnds();

assert.equal(await marked(), false, "stopped after a hot reload");

const shutdown = new AbortController();

await stepIntoTool(shutdown.signal);

shutdown.abort({ kind: "disposed" });

turnEnds({ kind: "aborted", reason: { kind: "disposed" } });

turnEnds({ kind: "interrupted" });

assert.equal(await marked(), true, "dsh went down in the tool: the next boot continues it");

// The process cap makes room for the next start. A Claude at work without a dsh turn is not idle.
const kills: Array<string> = [];

/** A process no dsh turn is attached to. */
const put = (id: string, turnOpen: boolean, silentMs = 0) => {
  const proc = fakeClaudeProcess({
    turnOpen,
    lastUsed: Date.now() - silentMs,
    kill() {
      kills.push(id);
    },
  });

  adapter.processes.set(registryKey(adapter.providerId, id), proc);
};

put("working", true, 120_000);

adapter.childKinds.set("working", {});

put("idle", false);

adapter.evict();

assert.deepEqual(kills, ["idle"], "two minutes into a silent command, as a subagent");

put("stuck", true, 700_000);

adapter.reapIdle();

assert.deepEqual(kills, ["idle", "stuck"], "an end nobody saw does not keep it for good");

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("busy tool ok");

process.exit(0);
