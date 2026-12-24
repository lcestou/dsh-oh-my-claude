// A hot reload of changed code loads this module again, while a turn of the old copy runs on. The
// pages connect to the new copy, and what the old turn publishes must still reach them.
import { strict as assert } from "node:assert";
import type { EventHub } from "./events.js";
import { recordingResponse } from "./test-context.js";

/** What the test uses of a copy of the module. */
interface Copy {
  hub: EventHub;
}

/** A fresh copy of the module, as a reload loads it. */
const load = async (copy: string): Promise<Copy> => {
  const module: Copy = await import(`./events.js?${copy}`);

  return module;
};

const before = await load("before");
const after = await load("after");

assert.notEqual(before.hub, after.hub, "two copies of the module");

// The order of a reload: the old route closes its streams, then the pages come back.
before.hub.close();

const { res, written } = recordingResponse();

after.hub.attach(res, "s", []);

before.hub.publish({ kind: "turns", session: "s", data: { n: 1 } });

assert.equal(written.at(-1), 'event: turns\ndata: {"session":"s","data":{"n":1}}\n\n');

after.hub.close();
