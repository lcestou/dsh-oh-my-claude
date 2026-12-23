// The plugin's `/compact` is put on a session a person types in, and not on a dsh child agent: each
// one added or taken down has every open page ask again for every session's commands.
import assert from "node:assert/strict";
import { ClaudeCodeAdapter, Config } from "../adapter.js";
import { asSessionId } from "../dsh.js";
import type { SessionHeader } from "../dsh.js";
import { fakeAgent, fakePluginContext, fakeSession } from "../test-context.js";

/** How many commands a turn of a session with this header puts on its agent. */
const mountsFor = (header: Partial<SessionHeader>, sshHost?: string): number => {
  let mounts = 0;

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, sessions: { get: () => fakeSession({ header }) } }),
    Config(sshHost === undefined ? {} : { sshHost }),
  );

  adapter.mountCompactOverride(
    fakeAgent({
      id: asSessionId("s1"),
      ctx: fakePluginContext({
        plugin: () => {
          mounts += 1;

          return {};
        },
      }),
    }),
  );

  return mounts;
};

assert.equal(mountsFor({}), 1, "a session of its own gets it");

assert.equal(mountsFor({}, "box"), 1, "one on another box too");

assert.equal(mountsFor({ origin: "subagent" }), 0, "a dsh child agent does not");

console.log("compact-child: ok");
