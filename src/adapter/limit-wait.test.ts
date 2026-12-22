// A usage limit stops the request it refused, not always the turn; and the wait for its reset can
// be longer than one timer holds.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakePluginContext } from "../test-context.js";
import { Translator } from "../translator.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const DAY = 24 * 60 * 60 * 1000;

const refused = {
  type: "rate_limit_event",
  rate_limit_info: { status: "rejected", resetsAt: Math.floor(Date.now() / 1000) + 3600 },
} as const;

/** A message starting to stream: the turn's own, or a subagent's under `parent`. */
const starting = (id: string, parent?: string) =>
  ({
    type: "stream_event",
    event: { type: "message_start", message: { id } },
    ...(parent === undefined ? {} : { parent_tool_use_id: parent }),
  }) as const;

// A subagent on another model hits that model's limit; the main model goes on and finishes.
{
  const t = new Translator({ continueAfterLimit: true });
  t.translate(starting("main-1"));
  t.translate(refused);
  t.translate(starting("main-2"));
  const end = t.translate({ type: "result", subtype: "success", is_error: false }).at(-1);
  assert.deepEqual(end, { type: "finish", reason: { kind: "stop" } }, "the turn is not a failure");
  assert.equal(t.limitResetAt, undefined, "and nothing waits for the reset");
}

// Another subagent answering says nothing about the turn itself, which is still refused.
{
  const t = new Translator({ continueAfterLimit: true });
  t.translate(starting("main-1"));
  t.translate(refused);
  t.translate(starting("sub-1", "toolu_task"));
  const end = JSON.stringify(t.translate({ type: "result", is_error: false }).at(-1));
  assert.ok(end.includes("RATE_LIMIT"), `a refused turn still ends on its limit: ${end}`);
}

// Usage credits renew by the month, past the 24.8 days one timer can hold: a longer delay fires at
// once, and the "continue" went out into a limit that still stood.
{
  const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
  adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-limit-wait-"));
  const armed: Array<{ fire: () => void; delay: number }> = [];
  let continued = 0;

  adapter.continueAfterLimit = async () => {
    continued += 1;
  };

  const real = globalThis.setTimeout;

  Object.defineProperty(globalThis, "setTimeout", {
    configurable: true,
    writable: true,
    value: (fire: () => void, delay = 0) => {
      armed.push({ fire, delay });

      return real(() => {}, 0);
    },
  });

  try {
    adapter.armLimitWait("s", Date.now() + 30 * DAY);
    assert.ok((armed[0]?.delay ?? Infinity) <= 2 ** 31 - 1, "the delay is one a timer can hold");
    armed[0]?.fire();
    assert.equal(continued, 0, "the first stretch ends with the limit still standing");
    assert.equal(armed.length, 2, "and the rest of the wait is armed");
    adapter.armLimitWait("s", Date.now() + 1000);
    armed.at(-1)?.fire();
    assert.equal(continued, 1, "a wait that is over continues the session");
  } finally {
    globalThis.setTimeout = real;
  }

  rmSync(adapter.stateDir, { recursive: true, force: true });
}

console.log("limit wait ok");

process.exit(0);
