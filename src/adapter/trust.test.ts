// Workspace trust: the CLI's walk over `.claude.json`'s `projects`, the plugin's own list, what an
// untrusted folder is said to ship, and the spawn flag it turns on. Every file is in a temp dir.
import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArgs } from "./cli.js";
import { specKey } from "./turn.js";
import { Config } from "./config.js";
import {
  addTrusted,
  folderTrust,
  readTrustList,
  shippedConfig,
  tildePath,
  trustedIn,
} from "./trust.js";

const yes = { hasTrustDialogAccepted: true };

// A trusted home covers a loose folder under it, not a repository there; a trusted repository
// covers its subfolders; a parent above the checkout's root does not count.
assert.equal(trustedIn({ "/h": yes }, "/h/loose/deep", null, "/h/loose/deep"), true);

assert.equal(trustedIn({ "/h": yes }, "/h/repo", "/h/repo", "/h/repo"), false);

assert.equal(trustedIn({ "/h": yes }, "/h/repo/sub", "/h/repo", "/h/repo"), false);

assert.equal(trustedIn({ "/h/repo": yes }, "/h/repo/sub", "/h/repo", "/h/repo"), true);
// A linked worktree answers to its main checkout's key.

assert.equal(trustedIn({ "/h/repo": yes }, "/h/wt/sub", "/h/wt", "/h/repo"), true);

assert.equal(
  trustedIn({ "/h/repo": { hasTrustDialogAccepted: false } }, "/h/repo", "/h/repo", "/h/repo"),
  false,
);

assert.equal(trustedIn(undefined, "/h", null, "/h"), false);

// The card's path: the home prefix as `~`, a look-alike prefix and any other path untouched.
assert.equal(tildePath("/home/u/Projects/x", "/home/u"), "~/Projects/x");

assert.equal(tildePath("/home/u", "/home/u"), "~");

assert.equal(tildePath("/home/user2/x", "/home/u"), "/home/user2/x");

assert.equal(tildePath("/tmp/x", "/home/u"), "/tmp/x");

const tmp = await realpath(await mkdtemp(join(tmpdir(), "omc-trust-")));

try {
  const state = join(tmp, "state");
  const claudeJson = join(tmp, "claude.json");
  const repo = join(tmp, "repo");
  await mkdir(join(repo, ".git"), { recursive: true });
  await mkdir(join(repo, "sub", ".claude"), { recursive: true });
  await writeFile(join(repo, ".mcp.json"), "{}");

  // No `.claude.json` and no list: untrusted, and Trust would record the repository's root.
  assert.deepEqual(await folderTrust({}, join(repo, "sub"), claudeJson, state), {
    trusted: false,
    repo,
  });

  // The CLI's record of a parent above the checkout does not reach into it.
  await writeFile(claudeJson, JSON.stringify({ projects: { [tmp]: yes } }));
  assert.equal((await folderTrust({}, repo, claudeJson, state)).trusted, false);

  // The CLI's record of the repository does, from any subfolder.
  await writeFile(claudeJson, JSON.stringify({ projects: { [repo]: yes } }));
  assert.equal((await folderTrust({}, join(repo, "sub"), claudeJson, state)).trusted, true);

  // A `.claude.json` that is not JSON trusts nothing.
  await writeFile(claudeJson, "{ not json");
  assert.equal((await folderTrust({}, repo, claudeJson, state)).trusted, false);

  // The plugin's list: once, for this PC only.
  await addTrusted(repo, undefined, state);
  await addTrusted(repo, undefined, state);
  await addTrusted(repo, "far", state);
  assert.deepEqual(await readTrustList(state), [{ path: repo }, { path: repo, host: "far" }]);
  assert.equal((await folderTrust({}, join(repo, "sub"), claudeJson, state)).trusted, true);

  // Trust clicks at once each keep their row: the writes take turns.
  const many = join(tmp, "many");

  await Promise.all(["/a", "/b", "/c", "/d"].map((f) => addTrusted(f, undefined, many)));

  assert.deepEqual((await readTrustList(many)).map((e) => e.path).toSorted(), [
    "/a",
    "/b",
    "/c",
    "/d",
  ]);

  // What the untrusted spawn leaves out: the `.claude` at a project level and `.mcp.json` above.
  assert.deepEqual(await shippedConfig({}, join(repo, "sub")), [
    join(repo, "sub", ".claude/"),
    join(repo, ".mcp.json"),
  ]);

  const plain = join(tmp, "plain");
  await mkdir(plain);
  assert.deepEqual(await shippedConfig({}, plain), [], "a plain folder ships nothing");
} finally {
  await rm(tmp, { recursive: true, force: true });
}

// The spawn: an untrusted folder loads the user's settings only; isolate's empty list wins.
/** The value after `flag`, or undefined when the flag is absent. */
const valueOf = (args: Array<string>, flag: string) => {
  const i = args.indexOf(flag);

  return i === -1 ? undefined : args[i + 1];
};

const untrusted = buildArgs({ model: "m", config: new Config({}), untrusted: true });

assert.equal(valueOf(untrusted, "--setting-sources"), "user");

assert.ok(!untrusted.includes("--strict-mcp-config"), "the user's own MCP servers stay");

assert.equal(
  valueOf(buildArgs({ model: "m", config: new Config({}) }), "--setting-sources"),
  undefined,
);

const isolated = buildArgs({ model: "m", config: new Config({ isolate: true }), untrusted: true });

assert.equal(valueOf(isolated, "--setting-sources"), "");

// A CLI that does not list the flag is not handed it.
const old = buildArgs({
  model: "m",
  config: new Config({}),
  untrusted: true,
  flags: new Set(["-p"]),
});

assert.equal(valueOf(old, "--setting-sources"), undefined);

// A process started before a Trust (or adopted from before the upgrade) keys differently from the
// next turn's spec, so that turn replaces it rather than reusing its args.
const base = {
  cwd: "/r",
  model: "m",
  effort: null,
  mode: "acceptEdits",
  sessionId: "s",
  temporary: false,
};

assert.notEqual(specKey(base), specKey({ ...base, untrusted: true }));

console.log("trust ok");
