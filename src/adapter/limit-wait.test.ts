// A usage limit stops the request it refused, not always the turn.
import { strict as assert } from "node:assert";
import { Translator } from "../translator.js";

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

console.log("limit wait ok");

process.exit(0);
