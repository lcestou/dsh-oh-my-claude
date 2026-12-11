// The late snapshot and the reply builders its kinds share with their routes. A throwaway state dir
// holds the run file and the hints; a stand-in context answers the session's preset.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginContext } from "../dsh.js";
import { ENGINE_ON_KEY, ENGINE_PRESET_PREFIX } from "./engine-mode.js";
import { lateSnapshot, runReply, starterReply, systemPromptMode } from "./late-snapshot.js";
import type { LateSnapshotDeps } from "./late-snapshot.js";

// The route's three answers: the mount's own dsh, engine mode, the mount's own claude.
assert.equal(systemPromptMode("dsh", false), "dsh");

assert.equal(systemPromptMode("claude", true), "dsh");

assert.equal(systemPromptMode("claude", false), "claude");

const starters = new Map([
  ["s1", "hello"],
  ["default", "hi"],
]);

assert.deepEqual(starterReply(starters, "s1"), { session: "hello", fallback: "hi" });

assert.deepEqual(starterReply(starters, "s2"), { session: "", fallback: "hi" });

assert.deepEqual(starterReply(undefined, "s1"), { session: "", fallback: "" });

const stateDir = await mkdtemp(join(tmpdir(), "omc-late-"));

await mkdir(join(stateDir, "test-gate"), { recursive: true });

await writeFile(
  join(stateDir, "test-gate", "s1.json"),
  JSON.stringify({ state: "passed", startedAt: 1, command: "bun run test" }),
);

assert.equal(await runReply(stateDir, "../s1"), undefined, "no path out of the run dir");

assert.equal((await runReply(stateDir, "s2"))?.run, null, "no run file reads as no run");

// A stand-in context whose sessions all run under the "code" preset.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stand-in carries the two members presetOfSession reads (sessions.get, get("agentPresets"))
const ctx = {
  sessions: { get: (id: string) => ({ id }) },
  get: (name: string) => (name === "agentPresets" ? { presetForSession: () => "code" } : undefined),
} as unknown as PluginContext;

/** The hints store the late snapshot reads; a case below turns engine mode on. */
let hints: Record<string, boolean> = {};

/** Deps for two mounts, one with its own `systemPrompt: dsh`. */
const deps: LateSnapshotDeps = {
  starters,
  stateDir,
  hints: async () => hints,
  ctx,
  mounts: () => [
    ["claude-code", undefined],
    ["claude-code-box", "dsh"],
  ],
};

assert.deepEqual(await lateSnapshot(deps, null), [], "the tab-wide stream gets none of these");

{
  const out = await lateSnapshot(deps, "s1");
  const kinds = out.map((e) => e.kind);
  assert.deepEqual(kinds, ["starter", "test-gate-run", "system-prompt"]);
  const prompt = out[2]?.data;
  assert.deepEqual(prompt, {
    modes: { "claude-code": "claude", "claude-code-box": "dsh" },
    fallback: "claude",
    exact: true,
  });
}

// Engine mode on for the session's preset: every mount and the fallback answer dsh.
hints = { [ENGINE_ON_KEY]: true, [`${ENGINE_PRESET_PREFIX}code`]: true };

{
  const out = await lateSnapshot(deps, "s1");
  const prompt = out.find((e) => e.kind === "system-prompt")?.data;
  assert.deepEqual(prompt, {
    modes: { "claude-code": "dsh", "claude-code-box": "dsh" },
    fallback: "dsh",
    exact: true,
  });
}

// An id that is not a session id gets no run frame, and the others still go out.
{
  const out = await lateSnapshot(deps, "../etc");
  assert.deepEqual(
    out.map((e) => e.kind),
    ["starter", "system-prompt"],
  );
}

// A blank session (no preset yet) under engine mode: the answer would be the mount's alone, so no
// frame goes and the row reads its route.
{
  const blank: LateSnapshotDeps = { ...deps, ctx: undefined };
  const out = await lateSnapshot(blank, "s1");
  assert.equal(
    out.some((e) => e.kind === "system-prompt"),
    false,
    "no frame for an answer that is not exact",
  );
  hints = {};
  const off = (await lateSnapshot(blank, "s1")).find((e) => e.kind === "system-prompt")?.data;
  assert.equal(off !== undefined && "exact" in off && off.exact, true, "engine mode off: exact");
}

console.log("late snapshot ok");
