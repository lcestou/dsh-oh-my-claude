// Two windows pick a mode at once: events and answers cross, and each must end on the mode in force.
import assert from "node:assert/strict";
import type { PermissionModeState } from "../events.js";
import { followMode } from "./mode-follow.js";

/** The state the server gives while `mode` is in force. */
const at = (mode: string): PermissionModeState => ({
  mode,
  override: null,
  accessMode: "danger-full-access",
  ceiling: "bypassPermissions",
  liveMode: mode,
  respawns: false,
  modes: [],
});

/** A window: what it shows, and its reads, answered by hand in any order. */
function window() {
  const shown: Array<string> = [];
  const reads: Array<(state: PermissionModeState | null) => void> = [];

  const follow = followMode(
    () =>
      new Promise((resolve) => {
        reads.push(resolve);
      }),
    (state) => shown.push(state.mode),
  );

  return { follow, reads, on: () => shown.at(-1) };
}

// Plan here, then Auto there: the answer that still says Plan comes after the event for Auto.
{
  const w = window();
  const done = w.follow.look();
  w.follow.heard(at("auto"));
  w.reads[0]?.(at("plan"));
  await done;
  assert.equal(w.on(), "auto", "an answer older than the event is not shown");
}

// Two looks answered in the wrong order: the later one counts.
{
  const w = window();
  const all = [w.follow.look(), w.follow.look()];
  w.reads[1]?.(at("auto"));
  w.reads[0]?.(at("plan"));
  await Promise.all(all);
  assert.equal(w.on(), "auto");
}

// The pick failed and the server does not answer: back to the last mode heard, not to one from before.
{
  const w = window();
  w.follow.heard(at("plan"));
  w.follow.heard(at("auto"));
  const done = w.follow.look();
  w.reads[0]?.(null);
  await done;
  assert.equal(w.on(), "auto");
}

console.log("mode follow ok");
