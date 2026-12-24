// Every line Claude prints is asked whether it ends the turn, a tool result of a megabyte too. Only
// a line that could be a result is parsed for the answer; the reader parses each line once after.
import { strict as assert } from "node:assert";
import { mock } from "node:test";
import { isResultLine } from "./decode.js";

const parse = mock.method(JSON, "parse");

try {
  const output = JSON.stringify({ type: "user", message: { content: "a line\n".repeat(1000) } });
  assert.equal(isResultLine(output), false);
  assert.equal(
    parse.mock.callCount(),
    0,
    "a tool's output is not parsed to learn that it ends no turn",
  );

  assert.equal(isResultLine('{"type":"result","subtype":"success"}'), true);
  assert.equal(isResultLine('{ "type": "result" }'), true, "spacing does not matter");
  assert.equal(isResultLine('{"type":"assistant","text":"result"}'), false, "the word elsewhere");
  assert.equal(isResultLine('"result" and no JSON'), false);
} finally {
  parse.mock.restore();
}
