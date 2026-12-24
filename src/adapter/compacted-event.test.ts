// A compaction inside a turn tells the session's tabs, so the context nudge drops the figure it
// read before. dsh's own compaction runs inside the turn its check precedes, when the card cannot
// read again until the turn ends; without the event it kept 87% over a session at 12% for the
// whole turn (2026-12-04).
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent } from "../dsh.js";
import { hub } from "../events.js";
import type { OmcEvent } from "../events.js";
import type { ClaudeEvent } from "../process.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  fakeSpec,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const dir = await mkdtemp(join(tmpdir(), "omc-compacted-"));
const publish = hub.publish.bind(hub);
const sent: Array<OmcEvent> = [];

hub.publish = (e) => {
  sent.push(e);
};

try {
  const session = fakeSession({
    snapshotEvents: (): Array<SessionEvent> => [
      { type: "turn/start", seq: 0, time: 0, data: { turn: 1 } },
      { type: "step/start", seq: 1, time: 0, data: { step: 1 } },
    ],
    append: (type) => ({ type, seq: 1, time: 0, data: {} }),
  });

  const a = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: { get: () => session },
      agents: { get: () => undefined },
    }),
    Config({ resume: true }),
  );

  a.stateDir = dir;
  const queue: Array<ClaudeEvent> = [];

  const proc = fakeClaudeProcess({
    busy: false,
    alive: true,
    exitCode: 0,
    staleResults: 0,
    countStaleResults: () => 0,
    spec: { model: "m" },
    costSoFar: 0,
    apiMsSoFar: 0,
    promptSentAt: 0,
    write: () => true,
    nextEvent: async () => queue.shift() ?? null,
    kill: () => {},
  });

  const prep = { input: "go", spec: fakeSpec({ model: "m" }), cwd: "/tmp", args: [] };

  a.acquire = async () => ({ prep, proc });
  a.reconnectIfStale = async () => {};

  a.watchTranscript = async () => {};

  a.pumpMirror = async () => {};

  a.compactSummary = async () => undefined;

  /** Drain one turn whose CLI sends `events` and then a result. */
  const turn = async (events: Array<ClaudeEvent>) => {
    queue.push(...events, { type: "result", subtype: "success", is_error: false, duration_ms: 1 });

    for await (const _ of a.stream(userTurn("scompact"))) {
      // Drained for the events the turn publishes.
    }
  };

  /** The sessions every `compacted` event so far was sent to, in order. */
  const compacted = () => sent.flatMap((e) => (e.kind === "compacted" ? [e.session] : []));

  await turn([]);
  assert.deepEqual(compacted(), [], "a turn with no compaction says nothing");

  await turn([
    { type: "system", subtype: "status", status: "compacting" },
    { type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto" } },
  ]);
  assert.deepEqual(compacted(), ["scompact"], "the boundary reaches the session's tabs");

  await turn([
    { type: "system", subtype: "status", status: "compacting" },
    { type: "system", subtype: "status", status: null, compact_result: "failed" },
  ]);
  assert.deepEqual(compacted(), ["scompact"], "a failed compaction leaves the figure standing");
} finally {
  hub.publish = publish;
  await rm(dir, { recursive: true, force: true });
}

console.log("compacted event ok");

process.exit(0); // the fake never answers `list_models`, whose 10 s timer would hold the run open
