// Offline self-check: bun src/host-path.test.ts. Pure functions, and a read of the sources.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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

// Every server file that can hold a box's path takes these functions from here. The ones listed
// build paths on this PC only; anything new that imports Node's own has to be one of them.
{
  const LOCAL_ONLY = new Set([
    "adapter.ts", // its own state files and this PC's project folders
    "adapter/accept-program.ts", // a program's path, joined on the local branch only
    "adapter/config.ts", // the stand-in folder under STATE_DIR
    "remote-fs.ts", // local branches and `localCrumbs`
    "routes/status.ts", // state files, and transcripts in this PC's folders
    "turn-repair.ts", // this PC's transcripts and its marker under STATE_DIR
    "usage.ts", // state files
  ]);

  const src = new URL(".", import.meta.url);

  const offenders = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("client/"))
    .filter((f) => !LOCAL_ONLY.has(f))
    .filter((f) => {
      const text = readFileSync(new URL(f, src), "utf8");

      return (
        /import \{[^}]*\b(?:join|dirname|basename|resolve)\b[^}]*\} from "node:path"/.test(text) &&
        /remote-fs\.js|\bsshHost\b|\bFsBox\b|\bMountBox\b/.test(text)
      );
    });

  assert.deepEqual(offenders, [], "these build a path that can be on a box with this PC's rules");
}

console.log("host-path ok");
