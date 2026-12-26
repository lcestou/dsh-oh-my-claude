// What the Settings warning and the Instructions note read off `/claude-md`: whether dsh's
// instruction files are in use for this session, and whether dsh has a personal one at all.
import { strict as assert } from "node:assert";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DSH_FILES_KEY } from "../context-sources.js";
import type { RouteCtx } from "../sessions.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { settingsRoutes } from "./settings.js";

const root = tempDir("omc-settings-route-");
const cwd = join(root, "work");
const dsh = join(root, "dsh");

for (const dir of [cwd, dsh]) {
  mkdirSync(dir, { recursive: true });
}

process.env.DSH_HOME = dsh;

process.env.DSH_AGENTS_HOME = join(root, "agents");

let on = false;

/** The members `/claude-md` reads; the rest of a route context is left out. */
const stand = {
  ROUTE_PREFIX: "/p",
  json: (res: Parameters<RouteCtx["json"]>[0], status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  },
  settingsPath: join(root, "settings.json"),
  knownCwd: async () => cwd,
  targetOf: async () => ({ box: {}, cwd }),
  claudeHomeOf: async () => join(root, "claude"),
  userSettingsPathOf: async () => undefined,
  settingsTexts: async () => [],
  readHints: async () => ({ [DSH_FILES_KEY]: on }),
  isolated: async (session: string) => session === "engine",
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `/claude-md` reads only the fields above
const route = settingsRoutes(stand as unknown as RouteCtx);

const { send } = await serveRoutes(() => async (req, res) => {
  await route(req, res, new URL(req.url ?? "/", "http://x"));
});

/** The answer's `dshFiles` for one session. */
const dshFiles = async (session = "plain") => {
  const got = await send("GET", `/p/claude-md?cwd=x&session=${session}`);
  assert.equal(got.status, 200, got.text);

  return objectOf(parseJson(got.text)).dshFiles;
};

assert.deepEqual(await dshFiles(), { on: false, personal: false }, "off by default");

on = true;

assert.deepEqual(await dshFiles(), { on: true, personal: false }, "the case the card warns about");

writeFileSync(join(dsh, "AGENTS.md"), "use tabs\n");

assert.deepEqual(await dshFiles(), { on: true, personal: true });

assert.deepEqual(
  await dshFiles("engine"),
  { on: false, personal: true },
  "engine mode keeps its own",
);

console.log("settings route ok");
