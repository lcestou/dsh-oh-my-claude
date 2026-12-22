// readJson's three outcomes: the body, the server's own error, and a 200 that is not JSON (a proxy's
// sign-in page), which has to be a failure and not an empty reply.
import assert from "node:assert/strict";
import { readJson } from "./shared.js";

assert.deepEqual(await readJson(Response.json({ files: [] })), { files: [] });

await assert.rejects(readJson(Response.json({ error: "disk full" }, { status: 500 })), {
  message: "disk full",
});

await assert.rejects(readJson(new Response("<html>", { status: 502 })), { message: "HTTP 502" });

await assert.rejects(readJson(new Response("<html>sign in</html>")), {
  message: "dsh's answer could not be read. Reload the page.",
});

console.log("read-json: ok");
