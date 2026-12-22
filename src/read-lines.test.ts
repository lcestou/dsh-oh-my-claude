import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { readLines } from "./read-lines.js";

// A reset connection: the lines before it arrive, the input's own listener hears of it, and
// nothing is thrown past them.
const uncaught: Array<unknown> = [];

process.on("uncaughtException", (e) => uncaught.push(e));

const input = new PassThrough();
const lines: Array<string> = [];
const heard: Array<string> = [];

input.on("error", (e) => heard.push(e.message));

readLines(input, (line) => lines.push(line));

input.write("one\r\ntwo\n");

await setImmediate();

input.destroy(new Error("read ECONNRESET"));

await once(input, "close");

await setImmediate();

assert.deepEqual(lines, ["one", "two"]);

assert.deepEqual(heard, ["read ECONNRESET"]);

assert.deepEqual(uncaught, [], "the failed input is not thrown");
