// Offline self-check: bun src/client/error-text.test.ts. The server's English "no live Claude
// process" refusal is shown through t(), and every other message passes through unchanged.
import assert from "node:assert/strict";
import { errorText } from "./shared.js";

assert.equal(
  errorText(new Error("no live Claude process for this session; send a prompt first")),
  "Claude isn't running for this session. Send a message first.",
);

assert.equal(errorText(new Error("disk full")), "disk full");

assert.equal(
  errorText({ rpcError: { message: "no live Claude process for this session" } }),
  "Claude isn't running for this session. Send a message first.",
);

console.log("error-text: ok");
