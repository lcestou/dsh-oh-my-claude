// Offline self-check: bun src/transcript-read.test.ts. Transcripts read and copied a piece at a
// time: a fork's copy is the source's own lines up to the cut.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "./test-tmp.js";
import { forkTranscriptTo } from "./transcript.js";
import type { ForkPoint } from "./transcript.js";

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

console.log("transcript read ok");
