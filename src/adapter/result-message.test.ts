// A failed turn always says something: dsh refuses a failure with an empty message and shows its
// own check ("LlmError message must be a non-empty string") in place of what went wrong.
import { strict as assert } from "node:assert";
import { finishReason, resultMessage } from "./turn.js";

/** The words a person sees for a failed result with these fields. */
const shown = (fields: { subtype?: string; result?: string; errors?: Array<string> }) => {
  const reason = finishReason({ is_error: true, ...fields });

  return reason.kind === "error" ? reason.failure.message : undefined;
};

assert.equal(shown({ subtype: "error_during_execution" }), "error_during_execution");

assert.equal(shown({ subtype: "error_max_turns", errors: [] }), "error_max_turns");

assert.equal(shown({ subtype: "success", result: "", errors: ["boom"] }), "boom");

assert.equal(shown({}), "no output", "nothing at all to go by");

assert.equal(shown({ result: "API Error: 500" }), "API Error: 500", "its own words come first");

assert.equal(resultMessage({ errors: ["a", "b"] }), "a; b");

console.log("result message ok");
