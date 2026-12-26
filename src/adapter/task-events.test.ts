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

  adapter.noteTask("open", "v", { ...start, backgrounded: false });
  sent.length = 0;
  adapter.noteTask("open", "v", { backgrounded: true });
  assert.equal(sent.length, 1, "a move to the background is sent");

  // The session runs on another account or SSH box: that mount's list is the one to send, both to
  // a page that opens it and when this mount lets go of what it held.
  const other = new ClaudeCodeAdapter(
    fakePluginContext({ on() {} }),
    Config({ providerId: "claude-code-second" }),
  );

  other.noteTask("open", "theirs", start);
  adapter.ownerFor = () => other;
  sent.length = 0;
  adapter.forgetSession("open");

  for (const e of [sent.at(-1), adapter.snapshot("open").find((e) => e.kind === "live-tasks")]) {
    assert.deepEqual(e?.data, { tasks: other.liveTasksFor("open") });
  }

  assert.equal(other.liveTasksFor("open").length, 1);
} finally {
  hub.publish = publish;
  hub.watched = watched;
}

console.log("task-events ok");

process.exit(0);
