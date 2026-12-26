// The page that has a session open hears when its background work starts, moves or ends, and not
// for each token count; a session nobody has open publishes nothing.
import { strict as assert } from "node:assert";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { fakePluginContext } from "../test-context.js";
import { hub } from "../events.js";
import type { OmcEvent } from "../events.js";

const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
const publish = hub.publish.bind(hub);
const watched = hub.watched.bind(hub);
const sent: Array<OmcEvent> = [];

hub.publish = (e) => {
  if (e.kind === "live-tasks") {
    sent.push(e);
  }
};

hub.watched = (session) => session === "open";

try {
  const start = { description: "tests", backgrounded: true, status: "running" };
  adapter.noteTask("closed", "t", start);
  assert.equal(sent.length, 0, "nobody has it open");

  adapter.noteTask("open", "t", start);
  adapter.noteTask("open", "t", { tokens: 900 });
  assert.equal(sent.length, 1, "a token count alone is not sent");

  adapter.noteTask("open", "t", { status: "completed" });
  assert.deepEqual(sent.at(-1), {
    kind: "live-tasks",
    session: "open",
    data: { tasks: adapter.liveTasksFor("open") },
  });
  assert.notEqual(adapter.liveTasksFor("open")[0]?.endedAt, undefined);

  adapter.noteTask("open", "u", start);
  sent.length = 0;
  adapter.noteExitStopped("open", true);
  assert.equal(sent.length, 1, "work an exit ended is sent even when a person stopped it");

  assert.ok(
    adapter.snapshot("open").some((e) => e.kind === "live-tasks"),
    "a page that opens the session gets the list at once",
  );
} finally {
  hub.publish = publish;
  hub.watched = watched;
}

console.log("task-events ok");

process.exit(0);
