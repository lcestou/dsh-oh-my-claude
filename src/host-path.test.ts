// Offline self-check: bun src/host-path.test.ts. Pure functions.
import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import { hostPath } from "./host-path.js";

// From a Windows PC, a box's path keeps its slashes and a local one its backslashes.
{
  const p = hostPath(win32);
  assert.equal(p.join("/home/x", ".claude", "projects"), "/home/x/.claude/projects");
  assert.equal(p.join(String.raw`C:\Users\x`, ".claude"), String.raw`C:\Users\x\.claude`);
  assert.equal(p.dirname("/home/x/a.md"), "/home/x");
  assert.equal(p.dirname("/"), "/", "a walk up a box's folders ends at its root");
  assert.equal(p.dirname(String.raw`C:\Users\x`), String.raw`C:\Users`);
  assert.equal(p.basename("/home/x/a.jsonl", ".jsonl"), "a");
  assert.equal(p.resolve("/home/x", "../y"), "/home/y", "no drive letter on a box's path");
  assert.equal(p.resolve(String.raw`C:\a`, "b"), String.raw`C:\a\b`);
}

// On Linux and macOS nothing changes.
{
  const p = hostPath(posix);
  assert.equal(p.join("a", "..", "b"), "b");
  assert.equal(p.join("/a", "b"), "/a/b");
}

console.log("host-path ok");
