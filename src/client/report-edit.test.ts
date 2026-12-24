// Offline self-check: bun src/client/report-edit.test.ts. No DOM, no server.
import assert from "node:assert/strict";
import { reportAfter } from "./report-edit.js";

const without = "plugin 1\nState dir: ~/x\nMCP: secret-server\nLast error: <host> is gone";
const named = "plugin 1\nState dir: ~/x\nHost: den\nMCP: secret-server\nLast error: den is gone";

assert.equal(reportAfter(without, without, named), named, "untouched: the server's text");

const edited = "It broke.\nplugin 1\nState dir: ~/x\nLast error: <host> is gone";

assert.equal(
  reportAfter(edited, without, named),
  "It broke.\nplugin 1\nState dir: ~/x\nHost: den\nLast error: <host> is gone",
  "the line taken out stays out",
);

assert.equal(
  reportAfter("mine: den, a garden\nState dir: ~/x\nHost: den\n", named, without),
  "mine: <host>, a garden\nState dir: ~/x\n",
  "switched off, the name goes everywhere",
);

assert.equal(
  reportAfter("mine", without, named),
  "mine\nHost: den",
  "its neighbour gone: at the end",
);

assert.equal(reportAfter("mine\nHost: den", named, without), "mine", "and off again from there");

assert.equal(reportAfter("mine", without, without), "mine", "nothing about the host changed");

console.log("report edit ok");
