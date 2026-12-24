// A page left open over a dsh restart trusts its event stream for the turn costs, so the records
// read back from disk, and those the one-time repair corrects, must reach it as events. Only a
// session somebody has open gets one: a boot reads back every session at once.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { hub } from "../events.js";
import { STATE_DIR, TURNS_FILE } from "../state.js";
import { fakePluginContext, recordingResponse } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import type { ClaudeCodeAdapter } from "./class.js";
import type { TurnsReply } from "./turn.js";

// The repair looks for transcripts here, not in the login of whoever runs the suite.
process.env.CLAUDE_CONFIG_DIR = tempDir("omc-turns-publish-");

/** One stored turn that cost `costUsd`, took a minute and waited `apiMs` on the API. */
const row = (costUsd: number, apiMs = 1000) => ({
  at: 1,
  costUsd,
  durationMs: 60_000,
  apiMs,
  turns: 1,
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
});

mkdirSync(STATE_DIR, { recursive: true });

writeFileSync(
  TURNS_FILE(STATE_DIR),
  JSON.stringify({
    // The second is a running total: ten minutes of API time in a one minute turn.
    open: [row(2), row(20, 600_000)],
    closed: [row(3), row(30, 600_000)],
  }),
);

const { res, written } = recordingResponse();

hub.attach(res, "open", []);

const sent: Array<string | null> = [];
const publish = hub.publish.bind(hub);

hub.publish = (e) => {
  if (e.kind === "turns") {
    sent.push(e.session);
  }

  publish(e);
};

const { ClaudeCodeAdapter: Adapter } = await import("./class.js");
const { Config } = await import("./config.js");
const adapter: ClaudeCodeAdapter = new Adapter(fakePluginContext({ on() {} }), Config({}));

await adapter.turnsLoaded;

const frames = written
  .filter((text) => text.startsWith("event: turns\n"))
  .map((text) => {
    const body: { data: TurnsReply } = JSON.parse(text.slice(text.indexOf("data: ") + 6));

    return body.data.turns.map((turn) => turn.costUsd);
  });

assert.equal(frames[0]?.[1], 20, "the records read back reach the open page");

assert.ok((frames.at(-1)?.[1] ?? 20) < 20, "and so does the repaired figure");

assert.deepEqual(sent, ["open", "open"], "a session nobody has open is not published");

hub.close();
