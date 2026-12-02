// The load routes over a real socket: the list's shape, the end guard's 409 for a process that is
// not idle, its force, a missing session's 404, end-idle's count, and 501 with no adapter.
import { strict as assert } from "node:assert";
import type { IncomingMessage } from "node:http";
import type { JsonValue } from "../dsh.js";
import { loadRoutes } from "./load.js";
import type { LoadSource } from "../adapter/load.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";

/** The request body as JSON, `{}` when empty. */
const readBody = async (req: IncomingMessage) => {
  let s = "";

  for await (const c of req) {
    s += String(c);
  }

  return s ? objectOf(parseJson(s)) : {};
};

const json = (
  res: Parameters<Parameters<typeof loadRoutes>[0]["json"]>[0],
  status: number,
  value: unknown,
) => {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
};

const ended: Array<string> = [];

const sources: Array<LoadSource> = [
  {
    sessionId: "a",
    claudeId: null,
    title: "Fix the bug",
    box: "",
    busy: false,
    claimed: false,
    parked: false,
    relays: 0,
    working: false,
    startedAt: 1,
    lastUsed: 2,
    subagent: false,
    keeper: true,
  },
];

const withLoad = loadRoutes({
  ROUTE_PREFIX: "/p",
  json,
  readBody,
  load: {
    sources: () => sources,
    end: (id, force) => {
      if (id === "missing") {
        return "missing";
      }

      if (id === "busy" && !force) {
        return "busy";
      }

      ended.push(id);

      return "ended";
    },
    endIdle: () => 3,
  },
});

const without = loadRoutes({ ROUTE_PREFIX: "/p", json, readBody, load: undefined });

/** Serves one route group; anything it leaves is a 404, as the web server would send. */
const serve = (route: typeof withLoad) =>
  serveRoutes(() => async (req, res) => {
    const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

    if (typeof r === "symbol") {
      res.writeHead(404).end();
    }
  });

const { send } = await serve(withLoad);

/** One request: its status and JSON body. */
const call = async (method: string, path: string, body?: JsonValue) => {
  const r = await send(method, path, body === undefined ? undefined : JSON.stringify(body));

  return { status: r.status, body: objectOf(parseJson(r.text || "{}")) };
};

const list = await call("GET", "/p/claude-processes");

assert.equal(list.status, 200);

assert.deepEqual(Object.keys(list.body).toSorted(), ["memAvailable", "memory", "ok", "rows"]);

const rows = list.body.rows;

assert.ok(Array.isArray(rows) && rows.length === 1);

const row = objectOf(rows[0] ?? null);

assert.equal(row.sessionId, "a");

assert.equal(row.title, "Fix the bug");

assert.equal(row.state, "idle");

assert.equal(row.keeper, true);

assert.equal(row.mem, undefined, "a temporary session has no id to match");

assert.equal((await call("POST", "/p/claude-processes/end", { session: "busy" })).status, 409);

assert.deepEqual(ended, [], "the guard ended nothing");

assert.equal(
  (await call("POST", "/p/claude-processes/end", { session: "busy", force: "yes" })).status,
  409,
  "only a real true forces",
);

assert.equal(
  (await call("POST", "/p/claude-processes/end", { session: "busy", force: true })).status,
  200,
);

assert.equal((await call("POST", "/p/claude-processes/end", { session: "missing" })).status, 404);

assert.equal((await call("POST", "/p/claude-processes/end", {})).status, 400);

assert.deepEqual(ended, ["busy"]);

assert.deepEqual((await call("POST", "/p/claude-processes/end-idle")).body, { ok: true, ended: 3 });

assert.equal((await call("GET", "/p/other")).status, 404, "other paths pass through");

const bare = await serve(without);

assert.equal((await bare.send("GET", "/p/claude-processes")).status, 501);

console.log("load routes ok");
