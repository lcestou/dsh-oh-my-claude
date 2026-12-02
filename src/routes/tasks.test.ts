// The live-tasks route answers the session's rows and its background token total, 0 when the
// adapter keeps none for it.
import { strict as assert } from "node:assert";
import type { ServerResponse } from "node:http";
import type { RouteCtx } from "../sessions.js";
import type { LiveTask } from "../translator.js";
import { tasksRoutes } from "./tasks.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";

const row: LiveTask = {
  id: "t1",
  description: "swarm",
  backgrounded: true,
  status: "running",
  at: 1,
  tokens: 51_600,
};

const fields = {
  ROUTE_PREFIX: "/p",
  json: (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  },
  liveTasks: (sid: string) => (sid === "s" ? [row] : []),
  taskTokens: (sid: string) => (sid === "s" ? 90_000 : 0),
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the live-tasks block reads only the four fields above; the rest of RouteCtx belongs to blocks these requests never reach
const route = tasksRoutes(fields as unknown as RouteCtx);

const { send } = await serveRoutes(() => async (req, res) => {
  const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

  if (typeof r === "symbol") {
    res.writeHead(404).end();
  }
});

const body = async (path: string) => objectOf(parseJson((await send("GET", path)).text));

const s = await body("/p/live-tasks?session=s");

assert.equal(s.tokens, 90_000, "the session's background total, rows long dropped included");

const first = Array.isArray(s.tasks) ? s.tasks[0] : undefined;

assert.equal(objectOf(first ?? null).tokens, 51_600, "each row its own");

assert.equal((await body("/p/live-tasks?session=other")).tokens, 0, "none kept: 0");

console.log("tasks routes ok");

process.exit(0);
