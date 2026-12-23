// Offline self-check: bun src/adapter/stand-in.test.ts. Which cwds are the stand-in of a removed
// remote workspace, and `isBelow` for paths of either kind.
import assert from "node:assert/strict";
import { join } from "node:path";
import { STATE_DIR } from "../state.js";
import { isBelow, isOrphanedStandIn, setRemoteWorkspaces } from "./config.js";

// src/adapter.test.ts checks the same three, but it fails further down on Windows, where a
// regression here would then turn nothing red.
const standIns = join(STATE_DIR, "remote-workspaces");
const kept = join(standIns, "devbox__kept");

setRemoteWorkspaces([
  { name: "kept", host: "devbox", remoteCwd: "/srv/kept", path: kept, workspaceId: "w-1" },
]);

assert.equal(isOrphanedStandIn(kept), false, "a stand-in with its row is a live remote workspace");

assert.equal(
  isOrphanedStandIn(join(standIns, "devbox__gone")),
  true,
  "a stand-in with no row is a removed one",
);

assert.equal(isOrphanedStandIn(standIns), false, "nor is the stand-ins' own parent");

assert.equal(isBelow("/s/remote-workspaces/gone", "/s/remote-workspaces"), true);

assert.equal(isBelow("/s/remote-workspaces", "/s/remote-workspaces"), false);

assert.equal(isBelow("/s/remote-workspaces-old/x", "/s/remote-workspaces"), false);

assert.equal(
  isBelow(String.raw`C:\s\remote-workspaces\gone`, String.raw`C:\s\remote-workspaces`),
  true,
);

assert.equal(
  isBelow(String.raw`C:\s\remote-workspaces-old\x`, String.raw`C:\s\remote-workspaces`),
  false,
);

console.log("stand-in ok");
