// Offline self-check: bun src/state.test.ts. No CLI, no network.
import { livingModelId } from "./model-ids.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  loadSessionRepairs,
  recordRepair,
  saveSessionRepairs,
  SESSION_REPAIRS_FILE,
  pendingSelection,
  loadPermissionModes,
  savePermissionMode,
  modesUpTo,
  PERMISSION_MODES_FILE,
  loadTurnRecords,
  saveTurnRecords,
  TURNS_FILE,
  loadLimitWaits,
  saveLimitWait,
  loadAsides,
  saveAsides,
  loadStarters,
  saveStarter,
  loadStarted,
  rememberStarted,
  ASIDES_FILE,
  STATE_DIR,
  loadTerminalSync,
  saveTerminalSync,
  TERMINAL_SYNC_FILE,
  loadWorkspaceModels,
  saveWorkspaceModel,
  writeJson,
  countsForWorkspaceMemory,
  loadContextSizes,
  saveContextSizes,
  trace,
  authHeaders,
  markBusy,
  takeInterrupted,
} from "./state.js";
import { tempDir } from "./test-tmp.js";
import { objectOf, parseJson } from "./test-context.js";

const dir = tempDir("omc-state-");

// Nothing saved yet: empty map, no throw.
assert.deepEqual(await loadPermissionModes(dir), new Map());

// Set, overwrite, clear; concurrent saves serialize instead of losing one.
await Promise.all([
  savePermissionMode(dir, "s1", "plan"),
  savePermissionMode(dir, "s2", "acceptEdits"),
]);

assert.deepEqual(
  await loadPermissionModes(dir),
  new Map([
    ["s1", "plan"],
    ["s2", "acceptEdits"],
  ]),
);

await savePermissionMode(dir, "s1", "bypassPermissions");

await savePermissionMode(dir, "s2", null);

assert.deepEqual(await loadPermissionModes(dir), new Map([["s1", "bypassPermissions"]]));

assert.equal(await readFile(PERMISSION_MODES_FILE(dir), "utf8"), '{"s1":"bypassPermissions"}');

// Turn records: write two sessions, read back, assert deep equality.
// Under the repo's own .cache so the records land on the same filesystem the plugin uses;
// a fresh checkout has no .cache yet, so make it rather than fail on the first run.
const cacheDir = join(process.cwd(), ".cache");

await mkdir(cacheDir, { recursive: true });

const turnsDir = await mkdtemp(join(cacheDir, "omc-turns-"));

await saveTurnRecords(turnsDir, "ts1", [
  {
    at: 1000,
    costUsd: 0.01,
    durationMs: 500,
    input: 100,
    output: 50,
    cacheRead: 20,
    cacheWrite: 10,
    apiMs: 300,
    turns: 1,
  },
  {
    at: 2000,
    costUsd: 0.02,
    durationMs: 600,
    input: 150,
    output: 80,
    cacheRead: 30,
    cacheWrite: 15,
    apiMs: 400,
    turns: 2,
  },
]);

await saveTurnRecords(turnsDir, "ts2", [
  {
    at: 3000,
    costUsd: 0.03,
    durationMs: 700,
    input: 200,
    output: 100,
    cacheRead: 40,
    cacheWrite: 20,
    apiMs: 500,
    turns: 3,
  },
]);

// A turn a router answered keeps its tag across a restart. Dropped on the way back in, the turn
// read as one of Claude's and its figure went back into the session's money.
await saveTurnRecords(turnsDir, "ts-routed", [
  {
    at: 4000,
    costUsd: 0.08,
    durationMs: 900,
    input: 15_639,
    output: 22,
    cacheRead: 0,
    cacheWrite: 0,
    apiMs: 800,
    turns: 1,
    via: "127.0.0.1:15721",
  },
]);

assert.equal((await loadTurnRecords(turnsDir)).get("ts-routed")?.[0]?.via, "127.0.0.1:15721");

assert.equal(
  (await loadTurnRecords(turnsDir)).get("ts2")?.[0]?.via,
  undefined,
  "a turn with no tag gets none",
);

const loadedTurns = await loadTurnRecords(turnsDir);

assert.deepEqual(loadedTurns.get("ts1"), [
  {
    at: 1000,
    costUsd: 0.01,
    durationMs: 500,
    input: 100,
    output: 50,
    cacheRead: 20,
    cacheWrite: 10,
    apiMs: 300,
    turns: 1,
  },
  {
    at: 2000,
    costUsd: 0.02,
    durationMs: 600,
    input: 150,
    output: 80,
    cacheRead: 30,
    cacheWrite: 15,
    apiMs: 400,
    turns: 2,
  },
]);

assert.deepEqual(loadedTurns.get("ts2"), [
  {
    at: 3000,
    costUsd: 0.03,
    durationMs: 700,
    input: 200,
    output: 100,
    cacheRead: 40,
    cacheWrite: 20,
    apiMs: 500,
    turns: 3,
  },
]);

// Malformed entry: write a bad record into ts1's array and assert the loader drops it but keeps ts2.
const raw = objectOf(parseJson(await readFile(TURNS_FILE(turnsDir), "utf8")));
const ts1 = raw.ts1;

assert.ok(Array.isArray(ts1), "ts1's turns are a list");

ts1.push({
  at: "not-a-number",
  costUsd: 0.01,
  durationMs: 500,
  input: 100,
  output: 50,
  cacheRead: 20,
  cacheWrite: 10,
});

await writeFile(TURNS_FILE(turnsDir), JSON.stringify(raw));

const dropped = await loadTurnRecords(turnsDir);

assert.equal(dropped.get("ts1")?.length, 2);

assert.deepEqual(dropped.get("ts2"), [
  {
    at: 3000,
    costUsd: 0.03,
    durationMs: 700,
    input: 200,
    output: 100,
    cacheRead: 40,
    cacheWrite: 20,
    apiMs: 500,
    turns: 3,
  },
]);

assert.deepEqual(modesUpTo("plan"), ["plan"]);

assert.deepEqual(modesUpTo("acceptEdits"), ["default", "acceptEdits", "plan"]);

assert.equal(modesUpTo("bypassPermissions").length, 6);

console.log("turns-state ok");

// The dir is test litter: 2,354 of them (62 MB) had piled up in .cache by 2026-10-22.
await rm(turnsDir, { recursive: true, force: true });

// Limit waits: set two, forget one, reload; concurrent saves serialize.
assert.deepEqual(await loadLimitWaits(dir), new Map());

await Promise.all([
  saveLimitWait(dir, "s1", { at: 1000 }),
  saveLimitWait(dir, "s2", { at: 2000, since: 0, early: 0, blind: false, throttled: 0 }),
]);

await saveLimitWait(dir, "s1", undefined);

assert.deepEqual(await loadLimitWaits(dir), new Map([["s2", { at: 2000 }]]));

// A plain time stays a number, as older versions wrote and read it; what a look needs is kept too.
assert.deepEqual(JSON.parse(await readFile(join(dir, "limit-waits.json"), "utf8")), { s2: 2000 });

const fullWait = { at: 3000, since: 9, early: 2, model: "m", blind: false, throttled: 0 };

await saveLimitWait(dir, "s3", fullWait);

assert.deepEqual(
  await loadLimitWaits(dir),
  new Map<string, object>([
    ["s2", { at: 2000 }],
    ["s3", fullWait],
  ]),
);

await writeFile(join(dir, "limit-waits.json"), '{"a":null,"b":{"seen":true},"c":"9","d":5}');

assert.deepEqual(await loadLimitWaits(dir), new Map([["d", { at: 5 }]]));

console.log("limit-waits ok");

// Asides: save a ring, reload; pending and malformed entries drop on load; concurrent saves serialize.
const asidesDir = tempDir("omc-asides-");

assert.deepEqual(await loadAsides(asidesDir), new Map());

await Promise.all([
  saveAsides(asidesDir, "a1", [
    { id: "q1", question: "why?", answer: "because", pending: false, at: 100 },
    { id: "q2", question: "how?", error: "no live process", pending: false, at: 200 },
  ]),
  saveAsides(asidesDir, "a2", [
    { id: "q3", question: "when?", pending: true, at: 300 }, // still spinning; must not restore
  ]),
  saveAsides(asidesDir, "a4", [
    // A closed card: dismissed, not deleted, so the Asides tab can still show the answer.
    { id: "q4", question: "where?", answer: "here", pending: false, at: 400, dismissed: true },
  ]),
]);

const asides = await loadAsides(asidesDir);

assert.equal(asides.get("a1")?.length, 2);

assert.equal(asides.get("a1")?.[0]?.answer, "because");

assert.equal(asides.get("a1")?.[1]?.error, "no live process");

assert.equal(asides.get("a2"), undefined); // the lone pending entry dropped, so no key survives

assert.equal(asides.get("a4")?.[0]?.dismissed, true); // the dismissed flag survives a reload

// A file with junk entries keeps only the well-formed, resolved ones.
await writeFile(
  ASIDES_FILE(asidesDir),
  JSON.stringify({
    a3: [
      { id: "ok", question: "q", pending: false, at: 1 },
      { question: "no id", pending: false, at: 2 },
      { id: "no-at", question: "q", pending: false },
      "not-an-object",
    ],
  }),
);

const cleaned = await loadAsides(asidesDir);

assert.deepEqual(cleaned.get("a3"), [{ id: "ok", question: "q", pending: false, at: 1 }]);

console.log("asides ok");

// Starters: save per-session and default openers, reload, and clear one with a blank text.
const startersDir = tempDir("omc-starters-");

assert.deepEqual(await loadStarters(startersDir), new Map());

await saveStarter(startersDir, "s1", "review the diff");

await saveStarter(startersDir, "default", "what changed?");

await saveStarter(startersDir, "s2", "   "); // blank never becomes an opener

let starters = await loadStarters(startersDir);

assert.equal(starters.get("s1"), "review the diff");

assert.equal(starters.get("default"), "what changed?");

assert.equal(starters.get("s2"), undefined);

await saveStarter(startersDir, "s1", ""); // clearing drops the key

starters = await loadStarters(startersDir);

assert.equal(starters.get("s1"), undefined);

assert.equal(starters.get("default"), "what changed?");

console.log("starters ok");

// Workspace models: remember which Claude model a workspace last ran; cleared when blank or absent.
const wsDir = tempDir("omc-ws-");

// A remembered id the CLI has since renamed lands on the form the lineup still has.
{
  const offered = [
    "default",
    "opus[1m]",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "claude-haiku-4-5",
  ];

  assert.equal(livingModelId("claude-fable-5-1", offered), "claude-fable-5-1", "offered as it is");
  assert.equal(livingModelId("opus[1m]", offered), "opus[1m]", "a 1M alias still offered stays");
  assert.equal(
    livingModelId("claude-fable-5-1[1m]", offered),
    "claude-fable-5-1",
    "the 1M row the CLI dropped lands on the plain id",
  );
  assert.equal(
    livingModelId("claude-haiku-4-5-20251001", offered),
    "claude-haiku-4-5",
    "a dated id lands on the undated one",
  );
  assert.equal(
    livingModelId("sonnet[1m]", offered),
    "claude-sonnet-5",
    "a retired 1M alias lands on its family's newest id",
  );
  assert.equal(
    livingModelId("claude-opus-4-1", offered),
    undefined,
    "a 200k id never widens to the 1M alias",
  );
  assert.equal(
    livingModelId("claude-opus-4-1[1m]", offered),
    "opus[1m]",
    "a retired 1M id takes the family's 1M alias",
  );
  assert.equal(
    livingModelId("claude-fable-4-20250101", offered),
    "claude-fable-5-1",
    "a retired dated id takes the family's first offered id",
  );
  assert.equal(livingModelId("claude-gone-9", offered), undefined, "unknown family: nothing");
  assert.equal(livingModelId("default", ["sonnet"]), undefined, "`default` is no family");
}

let wsModels = await loadWorkspaceModels(wsDir);

assert.equal(wsModels.size, 0, "empty dir loads empty map");

await saveWorkspaceModel(wsDir, "/w/a", "claude-opus-5", 10);

await saveWorkspaceModel(wsDir, "/w/b", "haiku", 20);

wsModels = await loadWorkspaceModels(wsDir);

assert.deepEqual(wsModels.get("/w/a"), { model: "claude-opus-5", at: 10 });

// The mount rides with the model when given, and a row without one still loads as before.
await saveWorkspaceModel(wsDir, "/w/c", "claude-opus-5", 30, "claude-code-lilly");

wsModels = await loadWorkspaceModels(wsDir);

assert.deepEqual(wsModels.get("/w/c"), {
  model: "claude-opus-5",
  provider: "claude-code-lilly",
  at: 30,
});

assert.equal(wsModels.get("/w/a")?.provider, undefined, "older rows carry no provider");

// The effort rides along too, and a later turn on the model's own default clears it.
await saveWorkspaceModel(wsDir, "/w/c", "claude-opus-5-5", 31, "claude-code", "high");

wsModels = await loadWorkspaceModels(wsDir);

assert.equal(wsModels.get("/w/c")?.effort, "high", "the effort is remembered");

await saveWorkspaceModel(wsDir, "/w/c", "claude-opus-5-5", 32, "claude-code");

wsModels = await loadWorkspaceModels(wsDir);

assert.equal(wsModels.get("/w/c")?.effort, undefined, "a turn on the default clears it");

assert.equal(wsModels.get("/w/a")?.effort, undefined, "older rows carry no effort");

await saveWorkspaceModel(wsDir, "/w/c", undefined); // back to the two rows the rest expects

assert.deepEqual(wsModels.get("/w/b"), { model: "haiku", at: 20 });

await saveWorkspaceModel(wsDir, "/w/b", undefined);

wsModels = await loadWorkspaceModels(wsDir);

assert.equal(wsModels.size, 1, "undefined model forgets it");

await saveWorkspaceModel(wsDir, "/w/a", "");

wsModels = await loadWorkspaceModels(wsDir);

assert.equal(wsModels.size, 0, "blank model forgets it");

// A subagent child shares its parent's cwd and must not move the workspace onto its model.
assert.equal(
  countsForWorkspaceMemory({ model: "claude-opus-5-5", temporary: false, origin: undefined }),
  true,
);

assert.equal(
  countsForWorkspaceMemory({ model: "claude-sonnet-5-5", temporary: false, origin: "subagent" }),
  false,
);

assert.equal(
  countsForWorkspaceMemory({ model: "claude-opus-5-5", temporary: true, origin: undefined }),
  false,
);

assert.equal(
  countsForWorkspaceMemory({ model: undefined, temporary: false, origin: undefined }),
  false,
);

// A store file a hand edit broke is kept beside the new one, not written over.
{
  const { readdir: rd, writeFile: wf, readFile: rf } = await import("node:fs/promises");
  const bad = join(wsDir, "broken.json");
  await wf(bad, '{"a": 1,,}');
  await writeJson(bad, { a: 2 });
  const kept = (await rd(wsDir)).filter((f) => f.startsWith("broken.json.corrupt-"));
  assert.equal(kept.length, 1, "the unreadable text is set aside");
  assert.equal(await rf(join(wsDir, kept[0]!), "utf8"), '{"a": 1,,}', "byte for byte");
  assert.deepEqual(JSON.parse(await rf(bad, "utf8")), { a: 2 }, "and the write still lands");
  await writeJson(bad, { a: 3 });
  assert.equal(
    (await rd(wsDir)).filter((f) => f.startsWith("broken.json.corrupt-")).length,
    1,
    "a good file is not copied",
  );
}

// So is one its reader could not take: JSON of another shape, or a file it may not read.
{
  const { chmod, readdir: rd, writeFile: wf, readFile: rf } = await import("node:fs/promises");
  const isList = (v: unknown) => Array.isArray(v);
  const other = join(wsDir, "shape.json");
  await wf(other, '{"boxes": ["one"]}');
  await writeJson(other, ["two"], { fits: isList });
  const kept = (await rd(wsDir)).filter((f) => f.startsWith("shape.json.corrupt-"));
  assert.equal(kept.length, 1, "a shape the reader refuses is set aside");
  assert.equal(await rf(join(wsDir, kept[0]!), "utf8"), '{"boxes": ["one"]}');
  await writeJson(other, ["three"], { fits: isList });
  assert.equal((await rd(wsDir)).filter((f) => f.startsWith("shape.json.corrupt-")).length, 1);

  // Root reads anything, and Windows has no such mode.
  if (process.getuid && process.getuid() !== 0) {
    const locked = join(wsDir, "locked.json");
    await wf(locked, '{"a": 1}');
    await chmod(locked, 0o000);
    await writeJson(locked, { b: 2 });
    const [aside] = (await rd(wsDir)).filter((f) => f.startsWith("locked.json.corrupt-"));
    assert.ok(aside, "a file that cannot be read is set aside");
    await chmod(join(wsDir, aside), 0o600);
    assert.equal(await rf(join(wsDir, aside), "utf8"), '{"a": 1}');
    assert.deepEqual(JSON.parse(await rf(locked, "utf8")), { b: 2 }, "and the write still lands");
  }
}

console.log("workspace models ok");

// Context sizes: per-workspace character cost of each dsh context block.
const csDir = tempDir("omc-cs-");
let csMap = await loadContextSizes(csDir);

assert.equal(csMap.size, 0, "empty dir loads empty map");

await saveContextSizes(csDir, "/w/a", { instructions: 100, skills: 200 }, 42);

csMap = await loadContextSizes(csDir);

assert.deepEqual(csMap.get("/w/a"), { sizes: { instructions: 100, skills: 200 }, at: 42 });

// Merge, not replace: a resumed turn carries no instruction bundle and no skill catalog.
await saveContextSizes(csDir, "/w/a", { skills: 0, tools: 50 }, 99);

csMap = await loadContextSizes(csDir);

assert.deepEqual(csMap.get("/w/a"), { sizes: { instructions: 100, skills: 0, tools: 50 }, at: 99 });

await saveContextSizes(csDir, "/w/a", undefined);

csMap = await loadContextSizes(csDir);

assert.equal(csMap.get("/w/a"), undefined, "undefined sizes forgets the row");

// A hand-written file with a non-number size drops that key and keeps the rest.
await writeFile(
  join(csDir, "context-sizes.json"),
  JSON.stringify({ "/w/b": { sizes: { instructions: 10, skills: "bad", runtime: 30 }, at: 1 } }),
);

csMap = await loadContextSizes(csDir);

assert.deepEqual(csMap.get("/w/b"), { sizes: { instructions: 10, runtime: 30 }, at: 1 });

console.log("context sizes ok");

// Started ids: what another writer put in the file between two of ours survives, which it did not
// while the set was read once and cached for the life of the process.
const startedFile = join(tempDir("omc-started-"), "sessions.json");

await rememberStarted("a", true, startedFile);

await writeFile(startedFile, JSON.stringify(["a", "other-process"]));

await rememberStarted("b", true, startedFile);

assert.deepEqual([...(await loadStarted(startedFile))], ["a", "other-process", "b"]);

await rememberStarted("a", false, startedFile);

assert.deepEqual([...(await loadStarted(startedFile))], ["other-process", "b"]);

console.log("started ids ok");

// Every store lands through a temp file and a rename, so a crash mid-write cannot leave a half
// file the next read would treat as empty and the next save would write back from. Nothing of that
// is left behind afterwards.
for (const d of [dir, startersDir, asidesDir]) {
  assert.deepEqual(
    (await readdir(d)).filter((n) => n.includes(".tmp-")),
    [],
    "no temp file survives a save",
  );
}

console.log("atomic writes ok");

// The suite runs under DSH_OMC_STATE_DIR (package.json sets it): every store must be under it, or
// a test rewrites the running plugin's files.
if (process.env.DSH_OMC_STATE_DIR !== undefined) {
  assert.equal(STATE_DIR, process.env.DSH_OMC_STATE_DIR, "STATE_DIR follows the env for tests");
}

// Holds: a respawn writes the new record before the old hold's exit arrives, and that exit drops
// only its own name.
{
  const { loadHolds, saveHold, dropHold } = await import("./state.js");
  const dir = tempDir("omc-holds-");
  await saveHold(dir, "s", { name: "old", offset: 1 });
  await saveHold(dir, "s", { name: "new", offset: 0 });
  await dropHold(dir, "s", "old");
  assert.deepEqual(await loadHolds(dir), { s: { name: "new", offset: 0 } }, "old exit keeps new");
  await dropHold(dir, "s", "new");
  assert.deepEqual(await loadHolds(dir), {}, "the named hold drops");
  await dropHold(dir, "missing", "x");
}

console.log("state.test: ok");

// The terminal mirror: only a stored choice answers here. No file, or an unreadable one, answers
// undefined so the caller keeps its own default rather than having one asserted over it — the read
// is asynchronous, and answering a value used to overwrite one set while it was in flight.
{
  const dir = tempDir("omc-sync-");
  assert.equal(await loadTerminalSync(dir), undefined, "no file: no stored choice");
  await saveTerminalSync(dir, false);
  assert.equal(await loadTerminalSync(dir), false, "off once stored false");
  await saveTerminalSync(dir, true);
  assert.equal(await loadTerminalSync(dir), true, "on once stored true");
  await writeFile(TERMINAL_SYNC_FILE(dir), "not json");
  assert.equal(await loadTerminalSync(dir), undefined, "a corrupt file is no choice either");
  console.log("terminal sync state ok");
}

// The last model/selection wins, read from the tail: an older selection and every other event
// type are passed over, and a log with none answers undefined.
{
  const events = [
    { type: "turn/start", data: { turn: 1 } },
    { type: "model/selection", data: { provider: "local-llm", model: "x" } },
    { type: "model/selection", data: { provider: "claude-code", model: "claude-fable-5-1" } },
    { type: "model/selection", data: { provider: 42 } },
    { type: "assistant/message", data: {} },
  ];

  assert.deepEqual(
    pendingSelection(events),
    { provider: "claude-code", model: "claude-fable-5-1" },
    "the newest selection with a string provider",
  );
  assert.equal(pendingSelection(events.slice(0, 1)), undefined, "no selection: undefined");
  assert.equal(pendingSelection([]), undefined);
  assert.equal(
    pendingSelection([...events, { type: "request/header", data: {} }]),
    undefined,
    "a pick a request has run on is spent",
  );
  assert.deepEqual(
    pendingSelection([{ type: "model/selection", data: { provider: "claude-code" } }]),
    { provider: "claude-code", model: undefined },
    "a pick without a model still names its provider",
  );
  console.log("last-selected-provider ok");
}

// The repairs record: two entries written one at a time and read back, a corrupt file reads as
// the default, and an entry missing its verdict is skipped.
{
  const dir = tempDir("omc-repairs-");
  assert.deepEqual(await loadSessionRepairs(dir), { version: 1, lastSweepAt: 0, logs: {} });
  await recordRepair(dir, "s1", { path: "/a", mtimeMs: 1, size: 2, verdict: "fine", at: 10 });
  await recordRepair(dir, "s2", {
    path: "/b",
    mtimeMs: 3,
    size: 4,
    verdict: "healed",
    bak: "/b.bak",
    did: { droppedCalls: 2, addedHead: false, closedCalls: 0 },
    at: 11,
  });
  const read = await loadSessionRepairs(dir);
  assert.deepEqual(Object.keys(read.logs), ["s1", "s2"]);
  assert.deepEqual(read.logs.s2, {
    path: "/b",
    mtimeMs: 3,
    size: 4,
    verdict: "healed",
    bak: "/b.bak",
    did: { droppedCalls: 2, addedHead: false, closedCalls: 0 },
    at: 11,
  });
  await saveSessionRepairs(dir, { ...read, lastSweepAt: 99 });
  assert.equal((await loadSessionRepairs(dir)).lastSweepAt, 99);
  await writeFile(SESSION_REPAIRS_FILE(dir), "{not json");
  assert.deepEqual(await loadSessionRepairs(dir), { version: 1, lastSweepAt: 0, logs: {} });
  await writeFile(
    SESSION_REPAIRS_FILE(dir),
    JSON.stringify({
      version: 1,
      lastSweepAt: 5,
      logs: { bad: { path: "/x", at: 1 }, ok: { path: "/y", verdict: "unknown", at: 2 } },
    }),
  );
  assert.deepEqual(Object.keys((await loadSessionRepairs(dir)).logs), ["ok"]);
  console.log("session-repairs ok");
}

{
  // An aside asked from a selection keeps its passage and its blank question across a reload,
  // so the card still shows what was asked about after a restart.
  const dir = tempDir("omc-asides-quote-");
  await saveAsides(dir, "s", [
    { id: "q1", question: "", quote: "> hi", answer: "a", pending: false, at: 1 },
  ]);
  const back = (await loadAsides(dir)).get("s")?.[0];
  assert.equal(back?.quote, "> hi", "the quote survives a reload");
  assert.equal(back?.question, "", "the blank question survives a reload");
  console.log("asides quote ok");
}

// The trace file is trimmed to its newest bytes once it passes the cap; the check runs on every
// 256th append, so the test writes past that count.
{
  const dir = tempDir("omc-trace-");
  const file = join(dir, "resume.log");
  const big = "x".repeat(20_000);

  for (let i = 0; i < 300; i++) {
    await trace(file, `${i} ${big}`);
  }

  const text = await readFile(file, "utf8");
  assert.ok(text.length < 4 * 1024 * 1024, "trimmed under the cap");
  assert.ok(text.length > 1024 * 1024, "but a good tail kept");
  assert.ok(text.startsWith("20"), "the cut lands on a line start");
  assert.ok(text.includes(" 299 "), "the newest line survives");
  assert.ok(!text.includes(" 0 x"), "the oldest is gone");
  await rm(dir, { recursive: true, force: true });
  console.log("trace cap ok");
}

// The OAuth login: the file leads, and a missing or expired one falls back to the Keychain reader
// (handed in here, so the box's own login is never read). A scratch home gets no Keychain at all.
{
  const apiKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const home = tempDir("omc-auth-");

  const login = (token: string, expiresAt: number) =>
    JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt } });

  const bearer = (token: string) => ({
    Authorization: `Bearer ${token}`,
    "anthropic-beta": "oauth-2025-04-20",
  });

  let asked = 0;

  const keychain = async () => {
    asked++;

    return login("from-keychain", Date.now() + 3_600_000);
  };

  assert.equal(await authHeaders(home), null, "no file and no Keychain for a non-default home");
  assert.deepEqual(await authHeaders(home, keychain), bearer("from-keychain"), "no file: Keychain");
  assert.equal(await authHeaders(home, async () => null), null, "no file and no Keychain entry");

  await writeFile(join(home, ".credentials.json"), login("stale", Date.now() - 1000));
  assert.deepEqual(
    await authHeaders(home, keychain),
    bearer("from-keychain"),
    "an expired file falls back to the Keychain",
  );

  await writeFile(join(home, ".credentials.json"), login("from-file", Date.now() + 3_600_000));
  asked = 0;
  assert.deepEqual(await authHeaders(home, keychain), bearer("from-file"), "a live file wins");
  assert.equal(asked, 0, "the Keychain is not asked when the file answers");

  if (apiKey !== undefined) {
    process.env.ANTHROPIC_API_KEY = apiKey;
  }

  await rm(home, { recursive: true, force: true });
  console.log("auth headers ok");
}

{
  // A write that fails rejects for its own caller only: the next mark still runs. A directory
  // where the file should be makes the rename throw.
  const dir = tempDir("omc-busy-");
  const path = join(dir, "busy.json");
  await mkdir(path);
  await assert.rejects(markBusy("a", true, path));
  await rm(path, { recursive: true });
  await markBusy("b", true, path);
  assert.deepEqual(await takeInterrupted(path), ["b"], "the mark after a failed write is kept");
  await rm(dir, { recursive: true, force: true });
  console.log("busy chain ok");
}

{
  // takeInterrupted queues on markBusy's chain. Called in the same tick as a mark, it runs strictly
  // before or after it, never between the mark's read and its write: a take called first leaves
  // the live mark in the file, and a take called second sees the mark already made.
  const dir = tempDir("omc-busy-take-");

  try {
    const path = join(dir, "busy.json");
    await writeFile(path, JSON.stringify(["old"]));
    const [taken] = await Promise.all([takeInterrupted(path), markBusy("live", true, path)]);
    assert.deepEqual(taken, ["old"], "the take ran first and saw only the old mark");
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), ["live"], "the live mark survives");

    await writeFile(path, JSON.stringify(["old"]));
    const [, after] = await Promise.all([markBusy("live", true, path), takeInterrupted(path)]);
    assert.deepEqual(after, ["old", "live"], "a take behind a mark in flight waits for its write");
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), [], "and clears what it took");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  console.log("busy take ok");
}

{
  // costTotal and apiTotal are what a restarted process restores its running totals from, so they
  // are kept only as a pair: one without the other would restore half a total.
  const dir = tempDir("omc-turn-totals-");

  try {
    const base = {
      at: 1,
      costUsd: 0.5,
      durationMs: 10,
      input: 1,
      output: 2,
      cacheRead: 3,
      cacheWrite: 4,
      apiMs: 9,
      turns: 1,
    };

    await saveTurnRecords(dir, "s", [
      { ...base, costTotal: 7.5, apiTotal: 900, ttftMs: 40 },
      { ...base, costTotal: 8 },
    ]);
    const [a, b] = (await loadTurnRecords(dir)).get("s") ?? [];
    assert.equal(a?.costTotal, 7.5);
    assert.equal(a?.apiTotal, 900);
    assert.equal(a?.ttftMs, 40);
    assert.equal(b?.costTotal, undefined, "a half pair is not restored as a total");
    assert.equal(b?.apiTotal, undefined);

    // Valid JSON of the wrong top-level shape: saving over it keeps the records.
    await writeFile(TURNS_FILE(dir), "[]");
    await saveTurnRecords(dir, "s", [base]);
    const saved = JSON.parse(await readFile(TURNS_FILE(dir), "utf8"));
    assert.equal(saved.s?.length, 1, "records saved over an array file");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  console.log("turn totals ok");
}

{
  // Cut in the middle, or with a hand edit's typo, the file still holds back the sessions it names.
  const dir = tempDir("omc-modes-");
  const file = PERMISSION_MODES_FILE(dir);

  for (const text of ['{"a":"plan","b":"default","c":"acce', '{"a":"plan","b":"default",}']) {
    await writeFile(file, text);
    assert.deepEqual(
      [...(await loadPermissionModes(dir))],
      [
        ["a", "plan"],
        ["b", "default"],
      ],
    );
  }

  await savePermissionMode(dir, "d", "plan");
  assert.equal((await loadPermissionModes(dir)).get("a"), "plan", "kept by the next save too");
  await writeFile(file, "");
  assert.equal((await loadPermissionModes(dir)).size, 0);
  await rm(dir, { recursive: true, force: true });
  console.log("damaged permission modes ok");
}
