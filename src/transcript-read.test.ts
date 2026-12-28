// Offline self-check: bun src/transcript-read.test.ts. Transcripts read and copied a piece at a
// time: a fork's copy is the source's own lines up to the cut, a fold that drops what it does not
// need is the whole one's, and folds wait for each other without a small one waiting on a large one.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "./test-tmp.js";
import {
  foldTranscript,
  foldTranscriptAt,
  forkTranscriptTo,
  readTranscript,
} from "./transcript.js";
import type { FoldedTranscript, ForkPoint } from "./transcript.js";
import { TYPED_META, typedSteerUuid } from "./typed-steers.js";

const dir = tempDir("omc-transcript-read-");

/** One row as the CLI writes it, under the session id a fork replaces. */
const row = (v: object): string => JSON.stringify({ sessionId: "OLD", ...v });

/** A prompt row. */
const prompt = (content: string): string => row({ type: "user", message: { content } });

/** An assistant row that makes one tool call. */
const call = (id: string, name = "Bash"): string =>
  row({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } });

{
  const src = join(dir, "OLD.jsonl");
  const dest = join(dir, "made", "NEW.jsonl");
  const sidechain = row({ type: "user", isSidechain: true, message: { content: "a helper's" } });

  const lines = [
    prompt("设计 é 😀"),
    call("toolu_1"),
    sidechain,
    row({ type: "system", note: "OLD again, OLD" }),
    prompt("two"),
    call("dsh-1", "mcp__dsh__bash"),
    prompt("three"),
    call("toolu_2"),
    // Longer than several pieces, with three-byte characters cut by a piece's end.
    row({
      type: "assistant",
      message: { content: [{ type: "text", text: "设".repeat(300_000) }] },
    }),
  ];

  /** Copies `text` cut at `at` and checks it holds the first `kept` of `all` byte for byte. */
  const check = async (
    name: string,
    text: string | Buffer,
    at: number | ForkPoint,
    kept: number,
    all = lines,
  ) => {
    await writeFile(src, text);
    assert.equal(await forkTranscriptTo(src, dest, "OLD", "NEW", at), true, name);
    const want = `${all.slice(0, kept).join("\n").replaceAll("OLD", "NEW")}\n`;
    assert.ok((await readFile(dest)).equals(Buffer.from(want)), name);
  };

  /** An anchor on one call with the kept texts after it. */
  const anchored = (toolUseId: string, ...after: Array<string>): ForkPoint => ({
    keep: 1,
    anchors: [
      { toolUseId: "toolu_gone", after: ["x"] },
      { toolUseId, after },
    ],
  });

  const text = `${lines.join("\n")}\n`;
  await check("in the middle", text, anchored("toolu_1", "two"), 6);
  await check("right after the anchor's turn", text, anchored("toolu_1"), 4);
  await check(
    "a kept prompt whose answer came later",
    text,
    anchored("toolu_1", "two", "three"),
    6,
  );
  await check("at the end", text, anchored("toolu_2"), 9);
  await check("no anchor in the transcript", text, anchored("toolu_none"), 4);
  await check("counted", text, 2, 6);

  // With no call to go by, the newest kept prompt's own text places the cut, not the number of
  // prompts: a notice the CLI took as a prompt has a row dsh's count leaves out.
  const said = (content: string) => JSON.stringify({ type: "user", message: { content } });
  const talk = ["one", "Background subagent kid finished", "two", "ok", "ok", "go on"].map(said);
  const talkText = `${talk.join("\n")}\n`;
  const kept = (keep: number, newest?: string): ForkPoint => ({ keep, newest });
  await check("past a notice", talkText, kept(2, "two"), 3, talk);
  await check("the newest is the last row", talkText, kept(2, "go on"), 6, talk);

  // Without one row that is surely it, the count decides, as for a history from before.
  await check("a repeated prompt", talkText, kept(4, "ok"), 4, talk);
  await check("an image alone", talkText, kept(4, ""), 4, talk);
  await check("a prompt with no row", talkText, kept(4, "sent mid-turn"), 4, talk);

  // A fork subagent is made inside its parent's turn, so its copy needs a certain end.
  await check("inside a turn", talkText, { ...kept(2, "two"), midTurn: true }, 3, talk);

  for (const [name, newest] of [
    ["nothing after what it inherits", "go on"],
    ["a repeated prompt, inside a turn", "ok"],
    ["a prompt with no row, inside a turn", "its own task"],
    ["an image alone, inside a turn", ""],
    ["no prompt of its own", undefined],
  ] satisfies Array<[string, string | undefined]>) {
    await writeFile(src, talkText);
    assert.equal(
      await forkTranscriptTo(src, dest, "OLD", "NEW", { ...kept(1, newest), midTurn: true }),
      false,
      name,
    );
  }

  // A fork made after another tool call inherits that step too, so no later prompt ends its part of
  // the turn: the copy stops before the message that called for it, whose rows share one id.
  const reply = (id: string, ...content: Array<object>) =>
    JSON.stringify({ type: "assistant", message: { id, content } });

  const forks = (prompt: string) => ({
    type: "tool_use",
    id: `toolu_${prompt}`,
    name: "mcp__dsh__subagent_fork",
    input: { prompt },
  });

  const turn = [
    said("one"),
    reply("m1", { type: "text", text: "ok" }),
    said("two"),
    reply("m2", { type: "tool_use", id: "toolu_l", name: "mcp__dsh__list_agents", input: {} }),
    reply("m3", { type: "thinking", thinking: "hm" }),
    reply("m3", forks("look at  it")),
    reply("m3", forks("another")),
  ];

  const inside = (
    newest: string,
    inherited = 0,
    text = "Agent lead sent a message: \nlook at it\nIts end",
  ): ForkPoint => ({ ...kept(1, newest), midTurn: true, task: { text, inherited } });

  const later = [...turn, said("three"), reply("m4", { type: "text", text: "ok" })];
  await check("in a later step", `${turn.join("\n")}\n`, inside("two"), 4, turn);
  await check("with a prompt sent since", `${later.join("\n")}\n`, inside("two"), 4, later);
  await check("in the first step", `${turn.join("\n")}\n`, inside("one"), 2, turn);

  // The same task given again: the calls the fork inherits are not the one that made it.
  const again = [...turn, reply("m5", forks("look at it"))];
  await check("given twice in a turn", `${again.join("\n")}\n`, inside("two", 1), 7, again);
  const anew = [...turn, said("three"), reply("m5", forks("look at it"))];
  await check("given in the turn before", `${anew.join("\n")}\n`, inside("two", 1), 7, anew);
  await check("its row not written yet", `${later.join("\n")}\n`, inside("two", 1), 7, later);

  for (const [name, rows, at] of [
    ["a call with this task dsh never logged", again, inside("two")],
    ["one it never logged, in the turn before", anew, inside("two")],
    ["the only call with this task is inherited", turn, inside("two", 1)],
    ["no call with this task", turn, inside("two", 0, "something else")],
  ] satisfies Array<[string, Array<string>, ForkPoint]>) {
    await writeFile(src, `${rows.join("\n")}\n`);
    assert.equal(await forkTranscriptTo(src, dest, "OLD", "NEW", at), false, name);
  }

  await check("everything", text, 0, 9);
  await check("more than there are", text, 99, 9);
  await check("no last newline", lines.join("\n"), 0, 9);
  await check("empty lines", `\n${lines.join("\n\n")}\n\n`, 2, 6);
  await check("a byte-order mark", `\uFEFF${text}`, 2, 6);

  const crlf = lines.map((l) => `${l}\r`);
  await check("CRLF", `${crlf.join("\n")}\n`, 2, 6, crlf);

  const torn = [...lines, '{"type":"user","message":{"content":"half'];
  await check("a torn last line", torn.join("\n"), 0, 10, torn);
  await check("torn, cut before it", torn.join("\n"), 2, 6, torn);

  // Torn inside a character: the lost bytes read as one replacement character.
  await check(
    "torn inside a character",
    Buffer.concat([Buffer.from(`${text}"`), Buffer.from("设").subarray(0, 2)]),
    0,
    10,
    [...lines, '"\uFFFD'],
  );
  await check("an empty file", "", 0, 0);

  if (process.platform !== "win32") {
    assert.equal((await stat(dest)).mode & 0o077, 0, "nobody else can read the copy");
  }

  // What a copy left behind when dsh ended in the middle of it goes with the next one.
  await writeFile(`${dest}.tmp`, "x".repeat(100_000));
  await check("over a cut-off copy", text, 0, lines.length);
  assert.deepEqual(readdirSync(join(dir, "made")), ["NEW.jsonl"], "no temp file is left");

  const other = join(dir, "none", "NEW.jsonl");
  assert.equal(await forkTranscriptTo(join(dir, "gone.jsonl"), other, "OLD", "NEW", 0), false);
  assert.equal(existsSync(join(dir, "none")), false, "nothing to copy makes no folder");
  await assert.rejects(forkTranscriptTo(dir, other, "OLD", "NEW", 0), "a folder is a fault");

  // A copy that cannot take its place is removed, and what stood there stays.
  const taken = join(dir, "made", "taken");
  await mkdir(join(taken, "x"), { recursive: true });
  await assert.rejects(forkTranscriptTo(src, taken, "OLD", "NEW", 0));
  assert.deepEqual(readdirSync(join(dir, "made")).toSorted(), ["NEW.jsonl", "taken"]);
}

{
  // Every field a fold reads, beside the ones the file reader drops before it.
  const timestamp = "2026-12-01T10:00:00.000Z";
  const image = { type: "image", source: { type: "base64", data: "AAAA" } };

  /** The answer to one call, with the CLI's own record of the result beside it. */
  const answer = (id: string, content: unknown, toolUseResult: unknown, more: object = {}) =>
    row({
      type: "user",
      uuid: `r-${id}`,
      timestamp,
      message: {
        content: [{ type: "tool_result", tool_use_id: id, content, is_error: id === "t2" }],
      },
      toolUseResult,
      ...more,
    });

  const typed = typedSteerUuid();

  const lines = [
    row({ type: "file-history-snapshot", snapshot: { big: "x" } }),
    row({
      type: "user",
      uuid: "u0",
      timestamp,
      message: { content: "<command-name>/go</command-name>" },
    }),
    row({ type: "queue-operation", operation: "enqueue", timestamp, content: "queued, then sent" }),
    row({
      type: "user",
      uuid: "u1",
      timestamp,
      permissionMode: "plan",
      message: { content: [{ type: "text", text: "look" }, image] },
    }),
    row({
      type: "assistant",
      uuid: "a1",
      timestamp,
      message: {
        id: "m1",
        model: "claude-x",
        content: [
          { type: "thinking", thinking: "hm", signature: "s" },
          { type: "text", text: "yes" },
          { type: "tool_use", id: "t1", name: "Task", input: { description: "d" } },
          { type: "tool_use", id: "t2", name: "CronCreate", input: { cron: "7 * * * *" } },
          { type: "tool_use", id: "t3", name: "Read", input: { file_path: "/a" } },
        ],
      },
    }),
    row({ type: "progress", data: "x" }),
    answer("t1", [{ type: "text", text: "done" }, image], { agentId: "helper", content: "x" }),
    answer("t2", "made", { id: "job", maxAgeMs: 5, durable: false, file: "x" }),
    answer("t3", "text", "a plain string", {
      mcpMeta: { _meta: { [TYPED_META]: ["typed meanwhile"] } },
    }),
    row({
      type: "assistant",
      timestamp,
      message: { id: "m2", content: [{ type: "text", text: "b" }] },
    }),
    row({
      type: "attachment",
      timestamp,
      attachment: {
        type: "queued_command",
        source_uuid: typedSteerUuid(),
        prompt: [{ type: "text", text: "steer" }],
      },
    }),
    row({
      type: "attachment",
      timestamp,
      attachment: { type: "queued_command", source_uuid: typed, prompt: "x" },
    }),
    row({ type: "attachment", attachment: { type: "todo", content: "x" } }),
    row({
      type: "assistant",
      timestamp,
      message: { id: "m3", content: [{ type: "text", text: "c" }] },
    }),
    // A helper's rows open no turn, but its texts still count as delivered.
    row({ type: "user", isSidechain: true, uuid: typed, message: { content: "said by a helper" } }),
    row({
      type: "user",
      uuid: "u2",
      timestamp,
      promptSource: "queued",
      message: { content: "queued, then sent" },
    }),
    row({ type: "user", isCompactSummary: true, timestamp, message: { content: "so far" } }),
    row({ type: "user", isMeta: true, timestamp, message: { content: "skill" } }),
    row({ type: "user", promptSource: "system", timestamp, message: { content: "notice" } }),
    row({ type: "queue-operation", operation: "enqueue", timestamp, content: "said by a helper" }),
    row({
      type: "assistant",
      timestamp,
      message: { id: "m4", content: [{ type: "text", text: "d" }] },
    }),
    row({ type: "summary", summary: "A name" }),
    "null",
    "[1]",
    "{torn",
  ];

  const text = `\uFEFF${lines.join("\n")}`;
  const path = join(dir, "fold.jsonl");
  await writeFile(path, text);
  const folded = foldTranscript(text);
  assert.deepEqual(await foldTranscriptAt({}, path), folded);
  assert.equal(folded.title, "A name");
  assert.equal(folded.permissionMode, "plan");
  assert.deepEqual([...folded.agents], [["t1", "helper"]]);
  assert.deepEqual(folded.turns[0]?.steps[0]?.results.get("t2")?.cron, {
    id: "job",
    maxAgeMs: 5,
    durable: false,
  });
  assert.deepEqual(
    folded.turns.map((t) => t.content.map((c) => c.text).join("|")),
    ["look|[image]", "typed meanwhile", "steer", "queued, then sent"],
  );
  assert.equal(await foldTranscriptAt({}, join(dir, "gone.jsonl")), undefined);
  await assert.rejects(foldTranscriptAt({}, dir), "a folder is a fault");
  assert.ok(await foldTranscriptAt({}, path), "a failed fold leaves the line moving");

  // Past the size that waits with the large ones; one row the fold drops makes up the bytes.
  const large = join(dir, "large.jsonl");
  await writeFile(
    large,
    `${row({ type: "progress", data: "x".repeat(33 * 1024 * 1024) })}\n${text}`,
  );
  const order: Array<string> = [];

  /** Folds `file` and notes when it was done. */
  const fold = async (name: string, file: string) => {
    const done = await foldTranscriptAt({}, file);
    order.push(name);

    return done;
  };

  const [first] = await Promise.all([
    fold("large", large),
    fold("large 2", large),
    fold("small", path),
  ]);

  assert.deepEqual(first?.turns, folded.turns);
  // The two large ones ask for their size at the same time, so either can be first in their line.
  assert.equal(order[0], "small", "a small one waits for no large one");
  assert.equal(order.length, 3);
  await rm(large);
}

{
  // What each subagent said stands behind the call that ran it; one with no file adds nothing.
  const path = join(dir, "tasks.jsonl");
  const agents = join(dir, "tasks", "subagents");

  /** One text a subagent wrote. */
  const said = (text: string): string =>
    row({ type: "assistant", isSidechain: true, message: { content: [{ type: "text", text }] } });

  /** The result of a Task call, naming the subagent that ran it. */
  const result = (id: string, agentId: string): string =>
    row({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
      toolUseResult: { agentId },
    });

  await mkdir(agents, { recursive: true });
  await writeFile(
    join(agents, "agent-a.jsonl"),
    [prompt("go"), said("one"), said("two")].join("\n"),
  );
  await writeFile(join(agents, "agent-c.jsonl"), said("three"));
  await writeFile(
    path,
    [
      prompt("start"),
      ...["a", "b", "c"].flatMap((n) => [call(`t-${n}`, "Task"), result(`t-${n}`, n)]),
    ].join("\n"),
  );

  /** The blocks that hold a subagent's words. */
  const reasoning = (folded: FoldedTranscript | undefined) =>
    (folded?.turns ?? [])
      .flatMap((t) => t.steps.flatMap((s) => s.content))
      .flatMap((b) => (b.type === "reasoning" ? [b.text] : []));

  assert.deepEqual(reasoning(await readTranscript({}, path)), [
    "↳ subagent\none\ntwo",
    "↳ subagent\nthree",
  ]);
  assert.deepEqual(reasoning(await foldTranscriptAt({}, path)), []);
}

console.log("transcript read ok");
