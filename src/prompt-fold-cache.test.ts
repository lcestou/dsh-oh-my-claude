// Offline self-check: DSH_OMC_STATE_DIR=$(mktemp -d) bun src/prompt-fold-cache.test.ts. The cached
// prompt turns answer what the whole fold answered, a changed file is read again, the caches stay
// within their bounds, and a dsh log is read again only when its revision moves.
import assert from "node:assert/strict";
import { appendFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  StampedLru,
  clearTranscriptCache,
  promptTurnsOf,
  sessionPromptTurns,
  transcriptCacheSize,
  transcriptPromptTurns,
} from "./prompt-fold-cache.js";
import { clearLogCache, sessionPrompts, turnPrompt } from "./recall-prompts.js";
import type { LogReader } from "./recall-prompts.js";
import { foldTranscript, readTranscript } from "./transcript.js";
import { tempDir } from "./test-tmp.js";

const line = (o: unknown) => JSON.stringify(o);
let clock = Date.parse("2026-12-01T08:00:00.000Z");

/** One finished exchange: the prompt row, a tool call, its result and a closing reply, each row
 *  a minute after the last so the turns sort by time. */
const turn = (n: number, prompt: string): string => {
  const at = () => new Date((clock += 60_000)).toISOString();

  return [
    line({
      type: "user",
      uuid: `u${n}`,
      timestamp: at(),
      message: { role: "user", content: [{ type: "text", text: prompt }] },
    }),
    line({
      type: "assistant",
      uuid: `a${n}`,
      timestamp: at(),
      message: {
        id: `m${n}`,
        role: "assistant",
        content: [{ type: "tool_use", id: `toolu_${n}`, name: "Read", input: { file_path: "/x" } }],
      },
    }),
    line({
      type: "user",
      uuid: `r${n}`,
      timestamp: at(),
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: `toolu_${n}`, content: "ok", is_error: false },
        ],
      },
    }),
    line({
      type: "assistant",
      uuid: `b${n}`,
      timestamp: at(),
      message: { id: `n${n}`, role: "assistant", content: [{ type: "text", text: "Done." }] },
    }),
  ].join("\n");
};

const imageNote = `[Image "shot.png" (sha256:${"a".repeat(64)}): 10 KB saved at /tmp/shot.png]`;

const transcript = [
  turn(1, "fix the widget"),
  turn(2, `look at this\n\n${imageNote}`),
  turn(3, "typed in a terminal"),
  // An unfinished trailing prompt, which the fold drops.
  line({
    type: "user",
    uuid: "u9",
    timestamp: new Date(clock + 60_000).toISOString(),
    message: { role: "user", content: [{ type: "text", text: "still running" }] },
  }),
].join("\n");

/** A log holding the first two prompts as dsh logs them, and turn 1's tool call. */
const events = [
  {
    type: "user/message",
    time: 1,
    data: {
      id: "d1",
      source: { kind: "user" },
      content: [{ type: "text", text: "fix the widget" }],
    },
  },
  {
    type: "assistant/message",
    data: { message: { content: [{ type: "tool-call", id: "toolu_1" }] } },
  },
  {
    type: "user/message",
    time: 2,
    data: { id: "d2", source: { kind: "user" }, content: [{ type: "text", text: "look at this" }] },
  },
];

/** A fake dsh store over `events`: counts each log read, and answers `revision` when one is set. */
const fakeStore = (state: {
  revision?: string;
  reads: number;
  log: Array<unknown>;
}): LogReader => ({
  open: async () => ({
    read: async () => {
      state.reads += 1;

      return { events: state.log };
    },
    close: async () => undefined,
  }),
  ...(state.revision === undefined
    ? {}
    : {
        stat: async () => (state.revision === undefined ? undefined : { revision: state.revision }),
      }),
});

const dir = tempDir("omc-fold-cache-");
const path = join(dir, "cli-1.jsonl");

await writeFile(path, transcript);

const box = {};

// 1. Byte-identical to the whole fold: what history and recall answer from the cached turns is
// what they answered from `foldTranscript` and `readTranscript`, with a log and without one.
{
  const whole = foldTranscript(transcript).turns;
  const read = (await readTranscript(box, path))?.turns ?? [];
  const cached = await transcriptPromptTurns(box, path);
  assert.ok(cached);

  // History's fallback (no log) and recall's transcript-only answer.
  assert.deepEqual(cached.map(turnPrompt), whole.map(turnPrompt));
  assert.deepEqual(cached.map(turnPrompt), read.map(turnPrompt));
  assert.deepEqual(
    cached.map((t) => [t.id, t.time, t.steer === true]),
    read.map((t) => [t.id, t.time, t.steer === true]),
  );

  // With a log: the terminal-only turn 3 joins the log's prompts in both.
  const store = fakeStore({ reads: 0, log: events });
  const before = await sessionPrompts(store, "dsh-1", whole);
  const after = await sessionPrompts(store, "dsh-1", cached);
  assert.deepEqual(after, before);
  assert.deepEqual(
    after.map((p) => p.text),
    ["typed in a terminal", "look at this", "fix the widget"],
  );

  // The cut-down turns match on every field the matchers read.
  assert.deepEqual(
    promptTurnsOf(whole).map((t) => t.steps.flatMap((s) => s.calls.map((c) => c.id))),
    whole.map((t) => t.steps.flatMap((s) => s.calls.map((c) => c.id))),
  );
}

// 2. An unchanged file is served from the cache; a grown or touched one is read again.
{
  clearTranscriptCache();
  const first = await transcriptPromptTurns(box, path);
  const again = await transcriptPromptTurns(box, path);
  assert.equal(again, first, "an unchanged file answers the cached turns");

  await appendFile(path, `\n${turn(4, "one more")}`);
  const grown = await transcriptPromptTurns(box, path);
  assert.notEqual(grown, first);
  assert.deepEqual(
    grown?.map((t) => turnPrompt(t).text),
    ["fix the widget", "look at this", "typed in a terminal", "one more"],
  );

  // Same size, new mtime: a rewrite in place is read again too.
  const later = new Date(Date.now() + 5000);
  await utimes(path, later, later);
  assert.notEqual(await transcriptPromptTurns(box, path), grown);

  // No such file answers undefined, and `sessionPromptTurns` tries the Claude id, then its own.
  assert.equal(await transcriptPromptTurns(box, join(dir, "missing.jsonl")), undefined);
  assert.equal((await sessionPromptTurns(box, dir, "dsh-1", () => "cli-1"))?.length, 4);
  assert.equal(await sessionPromptTurns(box, dir, "dsh-2", () => "cli-2"), undefined);
}

// 3. The LRU keeps to its bounds: entry count, estimated bytes, and no single oversize entry.
{
  const lru = new StampedLru<string>(2, 100);
  lru.set("a", "1", "A", 10);
  lru.set("b", "1", "B", 10);
  assert.equal(lru.get("a", "1"), "A");
  lru.set("c", "1", "C", 10);
  // `b` was the least recently used.
  assert.equal(lru.get("b", "1"), undefined);
  assert.equal(lru.get("a", "1"), "A");
  assert.equal(lru.get("c", "1"), "C");

  // A different stamp is a miss and drops the entry.
  assert.equal(lru.get("a", "2"), undefined);
  assert.equal(lru.get("a", "1"), undefined);

  // Bytes: two 24s fit in 100 with room; a third pushes the oldest out.
  const bytes = new StampedLru<string>(10, 60);
  bytes.set("x", "1", "X", 15);
  bytes.set("y", "1", "Y", 15);
  bytes.set("z", "1", "Z", 15);
  bytes.set("w", "1", "W", 15);
  bytes.set("v", "1", "V", 15);
  assert.ok(bytes.size().bytes <= 60);
  assert.equal(bytes.get("x", "1"), undefined);
  assert.equal(bytes.get("v", "1"), "V");

  // Over a quarter of the budget is never kept.
  bytes.set("huge", "1", "H", 16);
  assert.equal(bytes.get("huge", "1"), undefined);

  assert.ok(transcriptCacheSize().entries >= 1);
}

// 4. A dsh log is read again only when `stat` answers a new revision; without `stat`, every time.
{
  clearLogCache();
  const state = { revision: "r1", reads: 0, log: events };
  const store = fakeStore(state);
  const one = await sessionPrompts(store, "dsh-1");
  const two = await sessionPrompts(store, "dsh-1");
  assert.equal(state.reads, 1);
  assert.deepEqual(two, one);

  state.log = [
    ...events,
    {
      type: "user/message",
      time: 3,
      data: { id: "d3", source: { kind: "user" }, content: [{ type: "text", text: "newer" }] },
    },
  ];
  state.revision = "r2";
  const three = await sessionPrompts(store, "dsh-1");
  assert.equal(state.reads, 2);
  assert.equal(three[0]?.text, "newer");

  const bare = { reads: 0, log: events };
  const plain = fakeStore(bare);
  await sessionPrompts(plain, "dsh-1");
  await sessionPrompts(plain, "dsh-1");
  assert.equal(bare.reads, 2);
}

// 5. A long transcript is parsed once per row and in pieces, with the event loop running between
// them: parsed whole, and three times over, a long one froze every open session.
{
  clearTranscriptCache();
  const path = join(tempDir("omc-fold-pieces-"), "long.jsonl");
  const pad = "x".repeat(20_000);

  const rows = Array.from({ length: 100 }, (_, n) => turn(1000 + n, `prompt ${n} ${pad}`)).join(
    "\n",
  );

  await writeFile(path, rows);

  const { parse } = JSON;
  const perPass = new Map<number, number>();
  let pass = 0;
  let running = true;

  /** Counts the event loop's passes while the fold runs. */
  const count = () => {
    pass += 1;

    if (running) {
      setImmediate(count);
    }
  };

  Object.defineProperty(JSON, "parse", {
    configurable: true,
    get() {
      perPass.set(pass, (perPass.get(pass) ?? 0) + 1);

      return parse;
    },
  });

  setImmediate(count);

  try {
    assert.equal((await transcriptPromptTurns({}, path))?.length, 100);
  } finally {
    running = false;
    Object.defineProperty(JSON, "parse", { configurable: true, writable: true, value: parse });
  }

  const lines = rows.split("\n").length;
  const total = [...perPass.values()].reduce((sum, n) => sum + n, 0);
  assert.ok(total <= lines, `${total} parses for ${lines} lines`);
  assert.ok(Math.max(...perPass.values()) < lines / 2, "no pass of the event loop parses it whole");
}

console.log("prompt-fold-cache: ok");
