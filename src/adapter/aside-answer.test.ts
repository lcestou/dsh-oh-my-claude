// The answer to a side question, and a card closed in another tab, reach the session's open tabs at
// once. Only the question was pushed: the answer waited for the card's own read, up to 30 s later.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as settled } from "node:timers/promises";
import { hub } from "../events.js";
import type { AsideEntry } from "./types.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const dir = await mkdtemp(join(tmpdir(), "omc-aside-"));
const publish = hub.publish.bind(hub);
const a = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));

a.stateDir = dir;

/** The ring's first aside at each push, copied, since the entry is changed in place. */
const sent: Array<Partial<AsideEntry>> = [];

hub.publish = (e) => {
  if (e.kind === "asides" && e.session === "s1") {
    sent.push({ ...a.sideQuestions.get("s1")?.[0] });
  }
};

try {
  let asked = "";

  const proc = fakeClaudeProcess({
    alive: true,
    write: (line: string) => {
      asked = line;

      return true;
    },
  });

  a.processes.set("claude-code:s1", proc);
  a.askSideQuestion("s1", "why?");
  assert.deepEqual(
    sent.map((e) => e.pending),
    [true],
    "the question is pushed",
  );

  const id = String(JSON.parse(asked).request_id);
  a.resolveControl({
    type: "control_response",
    request_id: id,
    response: { request_id: id, subtype: "success", response: { response: "because" } },
  });
  await settled();
  assert.equal(sent.at(-1)?.answer, "because", "so is its answer");

  const entry = a.sideQuestions.get("s1")?.[0];
  assert.ok(entry);
  // What the dismiss route does with a card closed in one tab.
  entry.dismissed = true;
  a.persistAsides("s1");
  assert.equal(sent.at(-1)?.dismissed, true, "and its dismissal, for the other tabs");
} finally {
  hub.publish = publish;
  await rm(dir, { recursive: true, force: true });
}

console.log("aside answer ok");

process.exit(0); // the save to disk is not awaited by the adapter; nothing here needs it
