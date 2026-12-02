// The free-memory route answers on its own path and leaves `/memory` to the Memory tab: it first
// shipped on `/memory`, where the Memory tab's route, mounted earlier, answered 400 for it, so the
// Settings block always read "Free memory could not be read" (seen live 2026-12-02).
import { strict as assert } from "node:assert";
import { memoryRoutes } from "./memory.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";

const route = memoryRoutes({
  ROUTE_PREFIX: "/dsh-oh-my-claude",
  json: (res, status, value) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  },
});

const { send } = await serveRoutes(() => async (req, res) => {
  const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

  if (typeof r === "symbol") {
    res.writeHead(404).end();
  }
});

const free = await send("GET", "/dsh-oh-my-claude/free-memory");

assert.equal(free.status, 200);

const body = objectOf(parseJson(free.text));

assert.equal(typeof body.totalMb, "number");

assert.equal(typeof body.capMb, "number");

const tab = await send("GET", "/dsh-oh-my-claude/memory");

assert.equal(tab.status, 404, "/memory stays the Memory tab's");

console.log("memory-route ok");
