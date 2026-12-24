// Offline self-check: bun src/client/error-text.test.ts. The server's English "no live Claude
// process" refusal is shown through t(), and every other message passes through unchanged.
import assert from "node:assert/strict";
import { errorText, readJson } from "./shared.js";

assert.equal(
  errorText(new Error("no live Claude process for this session; send a prompt first")),
  "Claude isn't running for this session. Send a message first.",
);

assert.equal(errorText(new Error("disk full")), "disk full");

assert.equal(
  errorText({ rpcError: { message: "no live Claude process for this session" } }),
  "Claude isn't running for this session. Send a message first.",
);

// A request nothing answered: each browser words it in English of its own.
for (const words of [
  "Failed to fetch",
  "NetworkError when attempting to fetch resource.",
  "Load failed",
]) {
  assert.equal(
    errorText(new TypeError(words)),
    "dsh did not answer. Check that it is running, then try again.",
  );
}

// Only a request's own failure reads that way; a bug in our code keeps its message.
assert.equal(errorText(new TypeError("x is not a function")), "x is not a function");

assert.equal(
  errorText(new DOMException("signal is aborted without reason", "AbortError")),
  "This took too long and was stopped. Try again.",
);

/** What `readJson` throws for a reply, as the text a person reads. */
const refusal = (body: string, status: number): Promise<string> =>
  readJson(new Response(body, { status })).then(() => "no refusal", errorText);

assert.equal(await refusal('{"error":"disk full"}', 500), "disk full");

// dsh's own 401 is the bare word, a proxy's 502 is a page: neither is the route's JSON.
assert.equal(
  await refusal("unauthorized", 401),
  "dsh no longer accepts this browser (HTTP 401). Open dsh again with its sign-in link.",
);

assert.equal(
  await refusal("<html>Bad Gateway</html>", 502),
  "dsh could not do this (HTTP 502). Try again.",
);

console.log("error-text: ok");
