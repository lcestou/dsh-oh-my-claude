import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { jsonLine, readLines } from "./read-lines.js";

// A reset connection: the lines before it arrive, the input's own listener hears of it, and
// nothing is thrown past them.
const uncaught: Array<unknown> = [];

const catchAll = (e: Error) => uncaught.push(e);

process.on("uncaughtException", catchAll);

const input = new PassThrough();
const lines: Array<string> = [];
const heard: Array<string> = [];

input.on("error", (e) => heard.push(e.message));

readLines(input, (line) => lines.push(line));

input.write("one\r\ntwo\n");

await setImmediate();

input.destroy(new Error("read ECONNRESET"));

// Not `once(input, "close")`: it rejects on the error above, and the file ended here, passing.
await setImmediate();

// Off again first: it would take a failed assertion below for one more stray error, and pass.
process.off("uncaughtException", catchAll);

assert.deepEqual(lines, ["one", "two"]);

assert.deepEqual(heard, ["read ECONNRESET"]);

assert.deepEqual(uncaught, [], "the failed input is not thrown");

// A prompt pasted from a web page can hold U+2028 or U+2029, where `readline` also ends a line.
const pasted = { t: "in", line: "left\u2028right\u2029end\n" };
const wire = new PassThrough();
const got: Array<string> = [];

readLines(wire, (line) => got.push(line));

wire.end(jsonLine(pasted));

await once(wire, "end");

await setImmediate();

assert.deepEqual(JSON.parse(got.join("|")), pasted, "one line, with the prompt as it was pasted");
