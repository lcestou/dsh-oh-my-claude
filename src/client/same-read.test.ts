// Two parts drawn together cost one request and each read a whole answer; a later read is its own.
import assert from "node:assert/strict";
import { sameRead } from "./same-read.js";

let sent = 0;

Object.assign(globalThis, { fetch: () => Promise.resolve(Response.json({ n: ++sent })) });

const texts = async (reads: Array<Promise<Response>>) =>
  Promise.all((await Promise.all(reads)).map((r) => r.text()));

assert.deepEqual(await texts([sameRead("/a"), sameRead("/a")]), ['{"n":1}', '{"n":1}']);

assert.equal(sent, 1);

await new Promise((done) => {
  setTimeout(done, 0);
});

assert.deepEqual(await texts([sameRead("/a")]), ['{"n":2}'], "asked for later, read again");

assert.deepEqual(await texts([sameRead("/a"), sameRead("/b")]), ['{"n":2}', '{"n":3}']);

console.log("same-read ok");
