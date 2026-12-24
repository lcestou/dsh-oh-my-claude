// dsh runs a turn in an async context that holds the agent and its session. The watch on a session's
// transcript starts at a turn's end and stays, so started in that context it kept the whole session
// in memory after dsh had closed it.
import { strict as assert } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

/** Stands in for dsh's store of the agent a turn runs for. */
const turnOf = new AsyncLocalStorage<string>();

const dir = tempDir("omc-watch-context-");

const adapter = new ClaudeCodeAdapter(
  fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined, withoutInitiator: (operation) => turnOf.exit(operation) },
  }),
  Config({}),
);

adapter.stateDir = dir;

adapter.claudeHome = dir;

adapter.terminalSync = true;

const loc = await adapter.transcriptLocation("/w", "c1");

assert.ok(loc);

mkdirSync(dirname(loc.path), { recursive: true });

writeFileSync(loc.path, "");

await turnOf.run("agent", () => adapter.watchTranscript("s1", "/w", "c1"));

const seenIn = await new Promise<string | undefined>((resolve) => {
  adapter.scanTranscript = async () => resolve(turnOf.getStore());
  appendFileSync(loc.path, "{}\n");
});

assert.equal(seenIn, undefined, "the watch does not carry the turn that started it");

adapter.watchers.get("s1")?.fw?.close();
