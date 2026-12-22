// IF A PERSON READS A ROUTE'S REFUSAL, IT GOES THROUGH serverText().
//
// i18n-coverage.test.ts checks the text the client writes. The server's `error:` fields reach the
// same screens, so this reads the server source for one written as a plain English sentence. A
// refusal only a broken caller can meet (a missing parameter, a wrong method) is for a log and
// stays English: those share a few shapes, named in GUARD. Not covered: a text thrown as an Error.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("..", import.meta.url));

/** Files whose `error:` texts are not checked, each with the reason. */
const SKIP = new Map([
  ["mcp.ts", "the bridge's answers, read by Claude"],
  ["routes/files.ts", "not moved to serverText yet"],
  ["routes/settings.ts", "not moved to serverText yet"],
]);

/** What a refusal says when only a broken caller can meet it. */
const GUARD =
  /\b(?:required|must be|not available|not allowed|not found|scope is|transport is|unknown (?:mode|action|session))\b/;

/** Other English texts that stay, each with the reason. */
const ALLOWED = new Map([
  ["no live Claude process for this session", "the client words it (shownError)"],
  ["no reply from claude within ", "the client words it (shownError)"],
  ["claude process is not accepting input", "the client words it (shownError)"],
  ["nothing to review", "the client shows its own line"],
  ["model is not offered by dsh", "the client shows its own line"],
  ["the test gate runs only for a local workspace", "the client shows its own line"],
]);

/** The English sentences (three words or more) that `error:` fields in `source` hold outright. */
const sentences = (source: string): Array<string> =>
  [...source.matchAll(/\berror:\s*(["'`])((?:\\.|(?!\1).)*)\1/g)].flatMap((m) => {
    const text = m[2] ?? "";
    const words = text.replaceAll(/\$\{[^}]*\}/g, "").match(/[A-Za-z]+/g) ?? [];

    return words.length < 3 ||
      GUARD.test(text) ||
      [...ALLOWED.keys()].some((k) => text.startsWith(k))
      ? []
      : [text];
  });

assert.deepEqual(
  sentences(
    '({ error: "the box is too full" }, { error:\n `cwd param required` }, { error: "gone" })',
  ),
  ["the box is too full"],
  "the scanner catches a sentence and leaves a guard and a code",
);

const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !/^(?:client\/|test-)/.test(f))
  .filter((f) => !SKIP.has(f))
  .flatMap((f) => sentences(readFileSync(join(SRC, f), "utf8")).map((text) => `${f}: ${text}`));

assert.deepEqual(
  found,
  [],
  "an English-only error: put it in src/locale.ts and use serverText(), or add it above with a reason",
);

console.log("server-errors: ok");
