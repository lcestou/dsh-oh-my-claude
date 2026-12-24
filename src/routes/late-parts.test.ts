// The routes' late snapshot parts against a stand-in route context: the feature switches name the
// folder they were read for, the update card follows updateBoxOf's three cases per mount, and the
// trust part speaks only when the check ran for a Claude session and answered ok.
import assert from "node:assert/strict";
import type { OmcEvent } from "../events.js";
import type { RouteCtx } from "../sessions.js";
import { featureSwitchesReply, lateParts, updateCardFor } from "./late-parts.js";

/** An updater state with a newer release out, auto-update off: `cardFor` makes a card of it. */
const waiting = (host: string) => ({
  state: () => ({
    host,
    label: host || "this box",
    installed: "2.1.300",
    latest: "2.1.345",
    channel: "latest" as const,
    busy: false,
    auto: false,
    log: [],
  }),
});

const trustCalls: Array<string> = [];
let trustOk = true;

/** The context members the parts read; everything else a route context has is left out. */
const stand = {
  settingsPath: "/home/x/.claude/settings.json",
  continueAfterLimit: true,
  sessionPersistence: {},
  sessionCwd: async (session: string) => (session === "s1" ? "/work/app" : null),
  knownCwd: async (cwd: string | null) => cwd,
  targetOf: async (_url: URL, cwd: string | null) => ({
    box: { configDir: "/home/x/.claude" },
    cwd,
  }),
  userSettingsPathOf: async () => undefined,
  settingsTexts: async () => [
    { scope: "user", text: '{"permissions":{"disableBypassPermissionsMode":"disable"}}' },
  ],
  updaters: new Map([
    ["", waiting("")],
    ["box1", waiting("box1")],
  ]),
  // The route's own lookup: a named mount's ssh host, this box for any other name, and the
  // session's own box with no name.
  updateBoxOf: (url: URL, sid: string | null) => {
    const named = url.searchParams.get("provider");

    if (named !== null) {
      return { host: named === "claude-code-box1" ? "box1" : "", label: "" };
    }

    return { host: sid === "remote" ? "box1" : "", label: "" };
  },
  updatesOff: async () => false,
  mountIds: () => ["claude-code", "claude-code-box1"],
  checkTrust: async (session: string) => {
    trustCalls.push(session);

    return { ok: trustOk };
  },
  claudeSession: (session: string) => session !== "llama",
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stand-in carries every member the parts read (listed above); the rest of RouteCtx is route-only
const c = stand as unknown as RouteCtx;

/** Every frame the parts for `session` write, in part order. */
const framesFor = async (session: string | null): Promise<Array<OmcEvent>> =>
  (await Promise.all(lateParts(c, session).map((p) => p()))).flat();

assert.deepEqual(lateParts(c, null), [], "the tab-wide stream has no parts");

{
  const frames = await framesFor("s1");
  const kinds = frames.map((e) => e.kind);
  assert.deepEqual(kinds, ["feature-switches", "claude-update", "trust-checked"]);

  // The switches frame is the route body for the session's own folder, plus that folder.
  const route = await featureSwitchesReply(
    c,
    new URL("http://x/"),
    "/work/app",
    stand.settingsPath,
    null,
  );

  assert.deepEqual(frames[0]?.data, { ...route, cwd: "/work/app" });
  assert.equal(route.ok, true);

  // The update card per mount, as the route would answer `provider=<id>`, an unknown id, none.
  const update = frames[1]?.data;
  const ofBox1 = await updateCardFor(c, new URL("http://x/?provider=claude-code-box1"), "s1");
  const ofHere = await updateCardFor(c, new URL("http://x/?provider=claude-code"), "s1");
  assert.equal(ofBox1?.host, "box1");
  assert.equal(ofHere?.host, "");

  assert.deepEqual(update, {
    byProvider: { "claude-code": ofHere, "claude-code-box1": ofBox1 },
    local: ofHere,
    unnamed: ofHere,
  });
}

// The switches frame reads the box the session runs on, and says when its Claude leaves the
// person's settings out.
{
  const asked: Array<string | null> = [];

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same stand-in with three members more
  const onBox = {
    ...stand,
    targetOf: async (url: URL, cwd: string | null) => {
      asked.push(url.searchParams.get("provider"));

      return stand.targetOf(url, cwd);
    },
    providerOf: (session: string) => (session === "s1" ? "claude-code-box1" : undefined),
    isolated: async (session: string) => session === "s1",
  } as unknown as RouteCtx;

  const frameOf = async (session: string) => {
    const [first] = lateParts(onBox, session);

    return (await first?.())?.[0]?.data;
  };

  const own = await frameOf("s1");
  const other = await frameOf("llama");
  assert.deepEqual(asked, ["claude-code-box1", null]);
  assert.equal(own !== undefined && "isolated" in own && own.isolated, true);
  assert.equal(other !== undefined && "isolated" in other, false);
}

// No provider and a session on another box: `unnamed` is that box's card.
{
  const frames = await framesFor("remote");
  const update = frames.find((e) => e.kind === "claude-update")?.data;
  assert.equal(update !== undefined && "unnamed" in update, true);
  assert.deepEqual(update, {
    byProvider: {
      "claude-code": await updateCardFor(c, new URL("http://x/?provider=claude-code"), "remote"),
      "claude-code-box1": await updateCardFor(
        c,
        new URL("http://x/?provider=claude-code-box1"),
        "remote",
      ),
    },
    local: await updateCardFor(c, new URL("http://x/?provider=nope"), "remote"),
    unnamed: await updateCardFor(c, new URL("http://x/"), "remote"),
  });
}

// The trust part: not for a session on no Claude mount, nothing written when the check says no.
{
  trustCalls.length = 0;
  const llama = await framesFor("llama");
  assert.equal(
    llama.some((e) => e.kind === "trust-checked"),
    false,
  );
  assert.deepEqual(trustCalls, [], "the check never runs for it");
  trustOk = false;
  const no = await framesFor("s1");
  assert.equal(
    no.some((e) => e.kind === "trust-checked"),
    false,
    "no frame when it answered no",
  );
  assert.deepEqual(trustCalls, ["s1"]);
  trustOk = true;
}

// The update switch off: every card is null, as the route answers.
{
  stand.updatesOff = async () => true;
  const update = (await framesFor("s1")).find((e) => e.kind === "claude-update")?.data;
  assert.deepEqual(update, {
    byProvider: { "claude-code": null, "claude-code-box1": null },
    local: null,
    unnamed: null,
  });
}

console.log("late parts ok");
