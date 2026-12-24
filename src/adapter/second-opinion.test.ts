// Offline self-check: bun src/adapter/second-opinion.test.ts. No CLI, no model, no network.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changedPaths,
  opinions,
  parseFindings,
  REVIEW_CAP,
  reviewInput,
  treeMarks,
  withheldIn,
} from "./second-opinion.js";
import type { WorkspaceDiff } from "../process.js";
import type { TurnDeps } from "./second-opinion.js";
import { fakePluginContext } from "../test-context.js";

/** A diff with one tracked file and one new file, the shape `decodeWorkspaceDiff` returns. */
const diff = (aLines: Array<string>, newFile = true): WorkspaceDiff => ({
  filesCount: newFile ? 2 : 1,
  linesAdded: 1,
  linesRemoved: 0,
  files: [
    {
      path: "a.ts",
      added: 1,
      removed: 0,
      binary: false,
      untracked: false,
      hunks: [{ oldStart: 1, newStart: 1, lines: aLines }],
    },
    ...(newFile
      ? [{ path: "n.ts", added: 0, removed: 0, binary: false, untracked: true, hunks: [] }]
      : []),
  ],
});

// changedPaths: no baseline means nothing is this turn's.
assert.deepEqual(changedPaths(undefined, treeMarks(diff([" a", "+b"]), new Map())), []);

// A tracked file whose hunks changed counts; one that did not, does not.
const start = treeMarks(diff([" a", "+b"], false), new Map());

assert.deepEqual(changedPaths(start, treeMarks(diff([" a", "+b"], false), new Map())), []);

assert.deepEqual(changedPaths(start, treeMarks(diff([" a", "+c"], false), new Map())), ["a.ts"]);

// A new file counts when it appears, and again when its text changes, though the CLI's counts stay 0.
const withNew = treeMarks(diff([" a", "+b"]), new Map([["n.ts", "one"]]));

assert.deepEqual(changedPaths(start, withNew), ["n.ts"]);

assert.deepEqual(changedPaths(withNew, treeMarks(diff([" a", "+b"]), new Map([["n.ts", "two"]]))), [
  "n.ts",
]);

assert.deepEqual(
  changedPaths(withNew, treeMarks(diff([" a", "+b"]), new Map([["n.ts", "one"]]))),
  [],
);

// reviewInput: request first, then only the wanted files; a new file's text as added lines.
const both = reviewInput(
  "Fix it",
  diff([" a", "+b"]),
  ["a.ts", "n.ts"],
  new Map([["n.ts", "x\ny"]]),
);

assert.equal(both.reviewed, 2);

assert.equal(
  both.text,
  "Request:\nFix it\n\nDiff:\n--- a.ts\n@@ -1 +1 @@\n a\n+b\n\n--- n.ts (new file)\n+x\n+y",
);

const unread = reviewInput("", diff([" a"]), ["n.ts"], new Map());

assert.equal(unread.text, "Request:\n(no request text)\n\nDiff:\n--- n.ts (new file, not read)");

// Over the cap: the first file always goes (cut to the cap), the rest are counted, not sent.
const big = "+".concat("x".repeat(REVIEW_CAP));
const capped = reviewInput("r", diff([big]), ["a.ts", "n.ts"], new Map([["n.ts", "y"]]));

assert.equal(capped.reviewed, 1);

assert.ok(capped.text.endsWith("(diff cut: 1 of 2 files shown)"), "the cut is named");

assert.ok(!capped.text.includes("n.ts"), "the second file stays out");

/** One tracked file at `path` with these diff lines, as the CLI reports it. */
const tracked = (path: string, lines: Array<string>): WorkspaceDiff => ({
  filesCount: 1,
  linesAdded: 1,
  linesRemoved: 1,
  files: [
    {
      path,
      added: 1,
      removed: 1,
      binary: false,
      untracked: false,
      hunks: [{ oldStart: 1, newStart: 1, lines }],
    },
  ],
});

// A changed file git tracks is held back like a new one: by its name, by its new name's old half in a
// rename, and by a secret on any line of the diff, removed and unchanged lines too.
for (const [path, lines] of [
  [".env", ["-PORT=1", "+PORT=2"]],
  ["app/.env.production", [" A=1", "+B=2"]],
  [".env => settings.txt", [" A=1", "+B=2"]],
  ["app/{.env => settings.txt}", [" A=1", "+B=2"]],
  ["config/tokens.yaml", ["+a: 1"]],
  ["src/db.ts", ['-const password = "hunter2hunter2";', "+const password = env.DB;"]],
  ["src/db.ts", [' const apiKey = "Zx81kPq0Lm77";', "+go();"]],
  ["notes.txt", ["+-----BEGIN OPENSSH PRIVATE KEY-----"]],
  ["src/a.ts", ['+fetch("https://bob:s3cretpw@host/x")']],
  ["k8s.yaml", [" - name: DB_PASSWORD", "-  value: x", "+  value: hunter2hunter2"]],
  ["src/b.ts", [" const password =", '-  "";', '+  "correct horse battery staple";']],
] as const) {
  const d = tracked(path, [...lines]);
  const held = withheldIn(d);
  assert.equal(held.get(path), "secret", `${path} ${lines.join(" | ")} stays here`);
  const { text } = reviewInput("r", d, [path], new Map(), held);
  assert.equal(text, `Request:\nr\n\nDiff:\n--- ${path} (not sent: looks like a secret)`);
}

// A `.env` that git sees as one file deleted and another one new: its values are known again.
{
  const gone = tracked(".env", ["-FOO=hunter2hunter2"]).files;
  const moved = tracked("src/plain.ts", ['+start("hunter2hunter2");']).files;
  const held = withheldIn({ ...tracked("", []), files: [...gone, ...moved] });
  assert.deepEqual([...held.keys()], [".env", "src/plain.ts"]);
}

// The name of a file goes out too.
assert.ok(
  !reviewInput(
    "r",
    tracked("logs/password=hunter2hunter2.txt", ["+a"]),
    ["logs/password=hunter2hunter2.txt"],
    new Map(),
  ).text.includes("hunter2"),
);

assert.equal(withheldIn(diff([" a", "+const token = readToken(input);"])).size, 0, "code goes out");

// What the person typed goes to the same provider.
assert.ok(
  !reviewInput(
    "use DB_PASSWORD=hunter2hunter2 here",
    diff([" a"]),
    ["a.ts"],
    new Map(),
  ).text.includes("hunter2"),
  "a secret in the request stays here",
);

// parseFindings: the line format, a quoted line, a leading star and any case; the cap at three;
// a finding about a file the reviewer never saw is dropped.
const seen = ["a.ts", "b.ts"];

assert.deepEqual(
  parseFindings(
    "- [bug] a.ts:3 `return kept.slice(0, max);` Keeps the oldest.\n* [RISK] ./b.ts:9 May race.",
    seen,
  ),
  [
    { kind: "bug", where: "a.ts:3", text: "`return kept.slice(0, max);` Keeps the oldest." },
    { kind: "risk", where: "./b.ts:9", text: "May race." },
  ],
);

// A file name with spaces, whose first word is another file of the diff.
assert.deepEqual(parseFindings("- [bug] a.ts copy.ts:4 Off by one.", [...seen, "a.ts copy.ts"]), [
  { kind: "bug", where: "a.ts copy.ts:4", text: "Off by one." },
]);

assert.equal(parseFindings(Array(7).fill("- [bug] a.ts:1 x").join("\n"), seen).length, 3);

assert.deepEqual(parseFindings("- [bug] c.ts:1 Guess about an unseen file.", seen), []);

assert.deepEqual(parseFindings("No findings.", seen), []);

assert.deepEqual(parseFindings("  no findings  ", seen), []);

assert.deepEqual(parseFindings("The change looks fine to me.", seen), [
  { kind: "note", where: "", text: "The change looks fine to me." },
]);

// Off (nothing primed, as on a box that never picked a model): a turn start asks the CLI nothing
// and a turn end leaves no card.
{
  let asked = 0;

  const deps: TurnDeps = {
    diff: () => {
      asked++;

      return Promise.resolve({ ok: false, error: "not asked" });
    },
    read: () => Promise.resolve(null),
    // The off path returns before it touches the model service, whose methods all throw.
    llm: fakePluginContext().llm,
  };

  opinions.turnStarting("s-off", "request", deps);
  await opinions.turnEnded("s-off");
  assert.equal(asked, 0, "no control request while off");
  assert.deepEqual(opinions.reply("s-off"), { card: null });
}

// On, and a second turn starts while the first turn's end is still waiting: the first turn's end
// must not put up a card for a tree the second turn is already changing.
{
  const dir = mkdtempSync(join(tmpdir(), "so-test-"));
  writeFileSync(join(dir, "second-opinion.json"), JSON.stringify({ provider: "p", model: "m" }));
  await opinions.prime(dir);
  let calls = 0;

  const deps: TurnDeps = {
    // Each snapshot sees a different a.ts, so any two of them differ.
    diff: () => {
      calls++;

      return Promise.resolve({ ok: true as const, ...diff([" a", `+${calls}`], false) });
    },
    read: () => Promise.resolve(null),
    // No review runs in this block (auto is off), so the model service is never touched.
    llm: fakePluginContext().llm,
  };

  opinions.turnStarting("s-race", "one", deps);
  // turnEnded runs up to its first await, then turn 2 starts before it resumes.
  const ending = opinions.turnEnded("s-race");
  opinions.turnStarting("s-race", "two", deps);
  await ending;
  assert.deepEqual(opinions.reply("s-race"), { card: null }, "a stale turn end shows nothing");

  // Run pressed twice (a double click, or two tabs) prepares one call; a provider that throws
  // shows as a failed card with its message.
  let prepared = 0;

  // The review reads only these three methods off the model service.
  const { llm } = fakePluginContext({
    llm: {
      listProviders: () => [{ id: "p" }],
      listModels: async () => [{ id: "m" }],
      prepareCall: async () => {
        prepared++;
        throw new Error("provider down");
      },
    },
  });

  const runDeps: TurnDeps = { ...deps, llm };
  opinions.turnStarting("s-run", "fix it", runDeps);
  await opinions.turnEnded("s-run");
  assert.equal(opinions.reply("s-run").card?.state, "ready");
  const [first, second] = await Promise.all([opinions.run("s-run"), opinions.run("s-run")]);
  assert.deepEqual([first, second, prepared], [true, false, 1], "one review per press pair");
  const failed = opinions.reply("s-run").card;
  assert.ok(failed?.state === "failed", "the throw shows as a failed card");
  assert.equal(failed.reason, "error");
  assert.equal(failed.detail, "provider down");

  // What leaves the box: a secret-named new file is never read, a key block under an innocent name
  // is read but not sent, a symlink the reader refused is named with its reason, and the allowed
  // look-alikes (.env.example, a .pub key) go out as usual.
  const files: Record<string, { text: string } | { withheld: "symlink" }> = {
    ".env": { text: "API_TOKEN=hunter2" },
    "notes.txt": {
      text: "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----",
    },
    "link.txt": { withheld: "symlink" },
    ".env.example": { text: "API_TOKEN=" },
    "id_ed25519.pub": { text: "ssh-ed25519 AAAA me@box" },
  };

  const asked: Array<string> = [];
  let sent = "";

  const leakDeps: TurnDeps = {
    diff: () =>
      Promise.resolve({
        ok: true as const,
        filesCount: 5,
        linesAdded: 0,
        linesRemoved: 0,
        files: Object.keys(files).map((path) => ({
          path,
          added: 0,
          removed: 0,
          binary: false,
          untracked: true,
          hunks: [],
        })),
      }),
    read: (path) => {
      asked.push(path);

      return Promise.resolve(files[path] ?? null);
    },
    llm: fakePluginContext({
      llm: {
        listProviders: () => [{ id: "p" }],
        listModels: async () => [{ id: "m" }],
        prepareCall: async () => ({
          config: { provider: "p", model: "m" },
          /** Keeps the review text and answers nothing. */
          // eslint-disable-next-line require-yield
          async *stream(req) {
            const first = req.messages[0]?.content[0];
            sent = first?.type === "text" ? first.text : "";
          },
        }),
      },
    }).llm,
  };

  // The turn start's snapshot sees an empty tree, so every new file counts as this turn's.
  const full = leakDeps.diff;
  let snaps = 0;

  leakDeps.diff = () =>
    snaps++ === 0
      ? Promise.resolve({
          ok: true as const,
          filesCount: 0,
          linesAdded: 0,
          linesRemoved: 0,
          files: [],
        })
      : full();

  opinions.turnStarting("s-leak", "add config", leakDeps);
  await opinions.turnEnded("s-leak");
  await opinions.run("s-leak");
  assert.ok(!asked.includes(".env"), "a secret-named file is not even read");
  assert.ok(sent.includes("--- .env.example (new file)\n+API_TOKEN="), ".env.example goes out");
  assert.ok(sent.includes("+ssh-ed25519 AAAA"), "a public key goes out");
  assert.ok(!sent.includes("hunter2"), ".env text stays home");
  assert.ok(!sent.includes("b3BlbnNzaC1rZXk"), "a private key block stays home");
  assert.ok(sent.includes("--- .env (new file, not sent: looks like a secret)"), sent);
  assert.ok(sent.includes("--- notes.txt (new file, not sent: looks like a secret)"));
  assert.ok(sent.includes("--- link.txt (new file, not sent: a symbolic link)"));
  assert.deepEqual(opinions.reply("s-leak").card?.withheld, [
    { path: ".env", reason: "secret" },
    { path: "notes.txt", reason: "secret" },
    { path: "link.txt", reason: "symlink" },
  ]);

  // A changed value far below `kind: Secret`: the hunk does not show the kind, the file does.
  const value = "      db: b2xkLW9sZA==";

  const manifests: Record<string, string> = {
    "deploy/app.yaml": `kind: Secret\nmetadata:\n  name: app\ndata:\n  a: x\n  b: x\n${value}\n`,
    "deploy/app.json": `{"kind":"Secret","data":{\n"a":"x",\n"db": "zq7Lw_pt"}}`,
    "deploy/map.yaml": `kind: ConfigMap\nmetadata:\n  name: app\ndata:\n  a: x\n  b: x\n${value}\n`,
  };

  const changed = Object.keys(manifests).flatMap((path) => tracked(path, [`+${value}`]).files);
  snaps = 0;
  opinions.turnStarting("s-kube", "new value", {
    ...leakDeps,
    diff: () =>
      Promise.resolve({
        ok: true as const,
        filesCount: 3,
        linesAdded: 3,
        linesRemoved: 0,
        files: snaps++ === 0 ? [] : changed,
      }),
    read: (path) => Promise.resolve({ text: manifests[path] ?? "" }),
  });
  await opinions.turnEnded("s-kube");
  await opinions.run("s-kube");
  assert.deepEqual(opinions.reply("s-kube").card?.withheld, [
    { path: "deploy/app.yaml", reason: "secret" },
    { path: "deploy/app.json", reason: "secret" },
  ]);
  rmSync(dir, { recursive: true, force: true });
}

console.log("second-opinion ok");
