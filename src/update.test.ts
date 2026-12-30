// Offline self-check: bun src/update.test.ts. Fake fetch, no network.
import assert from "node:assert/strict";
import {
  atLeast,
  dshFloor,
  forgetLatest,
  isNewer,
  latestRelease,
  profileFromPath,
  updateCommand,
  updateOffer,
  updateRunEnd,
} from "./update.js";

/** Only the version of what `latestRelease` answers; undefined when it has no release. */
const latestVersion = async (...args: Parameters<typeof latestRelease>) =>
  (await latestRelease(...args))?.version;

// Version order: numbers first, then a release beats its own prerelease; junk is never newer.
assert.equal(isNewer("1.0.0", "1.0.1"), true);

assert.equal(isNewer("1.0.0", "1.1.0"), true);

assert.equal(isNewer("1.9.9", "2.0.0"), true);

assert.equal(isNewer("1.0.1", "1.0.0"), false);

assert.equal(isNewer("1.0.0", "1.0.0"), false);

assert.equal(isNewer("1.0.0-rc.1", "1.0.0"), true, "release after its prerelease");

assert.equal(isNewer("1.0.0", "1.0.0-rc.2"), false, "a prerelease of the same is not newer");

assert.equal(isNewer("1.0.0", "1.0.1-rc.1"), true, "a prerelease of a later patch is newer");

assert.equal(isNewer("1.0.0", "latest"), false);

assert.equal(isNewer("", "1.0.1"), false);

assert.equal(isNewer("1.0.0", "v1.0.1"), true, "a leading v is tolerated");

// The profile comes off the install path; a linked checkout falls back.
assert.equal(
  profileFromPath("file:///home/u/.dsh/profiles/web/node_modules/dsh-oh-my-claude/lib/server/x.js"),
  "web",
);

assert.equal(
  profileFromPath("file:///home/u/.dsh/profiles/lab-2/node_modules/dsh-oh-my-claude/lib/x.js"),
  "lab-2",
);

assert.equal(profileFromPath("file:///home/u/Projects/oh-my-claude/lib/server/x.js"), "web");

assert.equal(
  updateCommand("dsh-oh-my-claude", "web"),
  "dsh plugin --profile web update dsh-oh-my-claude",
);

// DSH Desktop owns the `desktop` profile and the CLI refuses it: no command to copy there.
assert.equal(updateCommand("dsh-oh-my-claude", "desktop"), undefined);

// The registry read: one call per day per name, an hour after a failure, never a throw.
{
  forgetLatest();
  let calls = 0;
  let reply: { ok: boolean; body: unknown } = { ok: true, body: { version: "1.0.1" } };

  const fetchFn = async (url: string) => {
    calls++;
    assert.equal(url, "https://registry.npmjs.org/dsh-oh-my-claude/latest");

    return new Response(JSON.stringify(reply.body), { status: reply.ok ? 200 : 500 });
  };

  const t0 = 1_000_000;
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0), "1.0.1");
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0 + 60_000), "1.0.1");
  assert.equal(calls, 1, "second ask within the day is served from memory");
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0 + 25 * 3_600_000), "1.0.1");
  assert.equal(calls, 2, "a day later it reads again");

  // A failed read is remembered for an hour, not a day.
  forgetLatest();
  calls = 0;
  reply = { ok: false, body: {} };
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0), undefined);
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0 + 30 * 60_000), undefined);
  assert.equal(calls, 1);
  reply = { ok: true, body: { version: "1.0.2" } };
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0 + 61 * 60_000), "1.0.2");
  assert.equal(calls, 2);

  // The real document has more before `version`; the first "version" key is still the top one.
  forgetLatest();
  reply = {
    ok: true,
    body: {
      _id: "dsh-oh-my-claude@1.0.3",
      name: "dsh-oh-my-claude",
      version: "1.0.3",
      dependencies: { x: "^1.0.0" },
    },
  };
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0), "1.0.3");

  // A registry answer that is not a version is treated as no answer.
  forgetLatest();
  reply = { ok: true, body: { version: "next" } };
  assert.equal(await latestVersion("dsh-oh-my-claude", fetchFn, t0), undefined);

  // A fetch that throws (offline) is swallowed.
  forgetLatest();

  const boom = async () => {
    throw new Error("ENOTFOUND");
  };

  assert.equal(await latestVersion("dsh-oh-my-claude", boom, t0), undefined);
}

// The pill's offer: the command when this box's dsh reaches the release's floor, the floor alone
// when it does not, nothing when current; both numbers are the registry's.
{
  const newest = { version: "1.6.0", dshFloor: "0.2.2-alpha.2" };
  assert.deepEqual(updateOffer("1.5.14", newest, "0.2.2-rc.1", "cmd"), {
    latest: "1.6.0",
    update: "cmd",
  });
  assert.deepEqual(updateOffer("1.5.14", newest, "0.2.1-rc.5", "cmd"), {
    latest: "1.6.0",
    needsDsh: "0.2.2-alpha.2",
  });
  assert.equal(updateOffer("1.6.0", newest, "0.2.1-rc.5", "cmd"), undefined, "current: no pill");
  assert.equal(
    updateOffer("1.5.14", undefined, "0.2.2-rc.1", "cmd"),
    undefined,
    "no registry answer",
  );
  assert.deepEqual(
    updateOffer("1.5.14", newest, undefined, "cmd"),
    { latest: "1.6.0", update: "cmd" },
    "no dsh version reported: offered the update, as before",
  );
  assert.deepEqual(
    updateOffer("1.5.14", newest, "garbage", "cmd"),
    { latest: "1.6.0", needsDsh: "0.2.2-alpha.2" },
    "a dsh version that does not parse is told the floor",
  );
  // DSH Desktop has no command: the release alone, for the pill to send to the Plugins page.
  assert.deepEqual(updateOffer("1.5.14", newest, "0.2.2-rc.1", undefined), { latest: "1.6.0" });
  assert.deepEqual(
    updateOffer("1.5.14", newest, "0.2.1-rc.5", undefined),
    { latest: "1.6.0", needsDsh: "0.2.2-alpha.2" },
    "Desktop below the floor is told the floor too",
  );
}

console.log("ok update");

// The dsh floor off a package.json's peer range: the operator is dropped, the bound must parse.
assert.equal(
  dshFloor('{"peerDependencies":{"@deepseek-ai/dsh-llm":"^0.1.6-alpha.2"}}'),
  "0.1.6-alpha.2",
);

assert.equal(
  dshFloor('{"peerDependencies":{"@deepseek-ai/dsh-llm": ">=0.1.5-rc.1"}}'),
  "0.1.5-rc.1",
);

// A floor and a ceiling: the floor is still the first bound.
assert.equal(
  dshFloor('{"peerDependencies":{"@deepseek-ai/dsh-llm":">=0.1.5-rc.1 <0.3.0"}}'),
  "0.1.5-rc.1",
);

assert.equal(dshFloor('{"peerDependencies":{"@deepseek-ai/dsh-llm":"*"}}'), undefined);

assert.equal(dshFloor('{"peerDependencies":{"react":"^18"}}'), undefined);

// Reaching a floor, prerelease tags included, as semver orders them.
assert.equal(atLeast("0.1.6-alpha.2", "0.1.6-alpha.2"), true);

assert.equal(atLeast("0.1.6-alpha.2", "0.1.6-alpha.1"), true);

assert.equal(atLeast("0.1.6-alpha.1", "0.1.6-alpha.2"), false);

assert.equal(atLeast("0.1.6-rc.1", "0.1.6-alpha.2"), true, "rc ranks above alpha");

assert.equal(atLeast("0.1.6", "0.1.6-alpha.2"), true, "a release reaches its prereleases");

assert.equal(atLeast("0.1.6-rc.2", "0.1.6"), false, "a prerelease never reaches its release");

assert.equal(atLeast("0.1.5-rc.2", "0.1.6-alpha.2"), false, "the old line stays below");

assert.equal(atLeast("0.1.7-alpha.1", "0.1.6-alpha.2"), true);

assert.equal(atLeast("0.2.0", "0.1.6-alpha.2"), true);

assert.equal(atLeast("0.1.6-alpha", "0.1.6-alpha.1"), false, "fewer identifiers rank lower");

assert.equal(atLeast("0.1.6-alpha.10", "0.1.6-alpha.9"), true, "numeric, not lexical");

assert.equal(atLeast("garbage", "0.1.6"), false);

// The registry read carries the floor beside the version; a document without a peer range has none.
{
  forgetLatest();

  const doc =
    '{"name":"x","version":"1.3.0","peerDependencies":{"@deepseek-ai/dsh-llm":"^0.1.6-alpha.2"}}';

  const fetchFn = async () => new Response(doc, { status: 200 });
  assert.deepEqual(await latestRelease("x", fetchFn, 0), {
    version: "1.3.0",
    dshFloor: "0.1.6-alpha.2",
  });
  forgetLatest();
  const bare = async () => new Response('{"name":"x","version":"1.3.0"}', { status: 200 });
  assert.deepEqual(await latestRelease("x", bare, 0), { version: "1.3.0", dshFloor: undefined });
  forgetLatest();
}

// dsh 0.3's plugin manager checks `engines.dsh` as well as the dsh peers, so the two ranges are one
// claim and move together: 1.8.0 raised the peers to 0.3 and left engines on 0.2 (#419).
{
  const { readFileSync } = await import("node:fs");
  const { default: z } = await import("@deepseek-ai/schemastery");
  const { parsedWith } = await import("./schema-fits.js");

  const Pkg = z.object({
    engines: z.object({ dsh: z.string() }),
    peerDependencies: z.object({
      "@deepseek-ai/dsh-llm": z.string(),
      "@deepseek-ai/dsh-brand": z.string(),
    }),
  });

  const pkg = parsedWith(Pkg, readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  assert.ok(pkg, "package.json names engines.dsh and both dsh peers");
  assert.equal(pkg.engines.dsh, pkg.peerDependencies["@deepseek-ai/dsh-llm"]);
  assert.equal(pkg.engines.dsh, pkg.peerDependencies["@deepseek-ai/dsh-brand"]);

  // dsh skips a plugin whose range leaves out the running version. A ceiling of 0.4.0 still took the
  // 0.4.0 prereleases, which sort below it, and dsh 0.4.1-alpha.1 was the first to refuse it.
  const ceiling = /<0\.(\d+)\.0$/.exec(pkg.engines.dsh)?.[1];
  assert.ok(Number(ceiling) > 4, `${pkg.engines.dsh} takes dsh 0.4.1`);
}

// A finished `claude update`: only an answer that stayed on its version has nothing to retry.
assert.equal(updateRunEnd({ ok: true, to: "2.1.357" }), "done");

assert.equal(updateRunEnd({ ok: false, to: "2.1.356" }), "declined");

assert.equal(updateRunEnd({ ok: false, to: "2.1.356", failed: true }), "failed", "no network");

assert.equal(updateRunEnd({ ok: false, to: null }), "failed", "the box did not answer after it");

assert.equal(updateRunEnd(undefined), "failed", "no run on record");
