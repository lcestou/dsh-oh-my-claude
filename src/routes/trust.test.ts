// The trust route takes a session id only and answers what the mount's Trust action says.
import { strict as assert } from "node:assert";
import { trustRoutes } from "./trust.js";
import type { TrustRouteCtx } from "./trust.js";
import { readBody } from "../sessions.js";
import { serverText } from "../locale.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";

const asked: Array<string> = [];

/** Serves the group with `trustFolder` as given, 404 for anything it leaves unhandled. */
const serve = (trustFolder: TrustRouteCtx["trustFolder"]) => {
  const route = trustRoutes({
    ROUTE_PREFIX: "/dsh-oh-my-claude",
    json: (res, status, value) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    },
    readBody,
    trustFolder,
  });

  return serveRoutes(() => async (req, res) => {
    const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

    if (typeof r === "symbol") {
      res.writeHead(404).end();
    }
  });
};

const { send } = await serve(async (session) => {
  asked.push(session);

  return session === "s-card" ? { ok: true } : { ok: false, error: "no card" };
});

const bare = await send("POST", "/dsh-oh-my-claude/trust-folder", "{}");

assert.equal(bare.status, 400);

assert.equal(objectOf(parseJson(bare.text)).error, serverText("trustSessionRequired"));

const ok = await send(
  "POST",
  "/dsh-oh-my-claude/trust-folder",
  JSON.stringify({ session: "s-card" }),
);

assert.equal(ok.status, 200);

const none = await send(
  "POST",
  "/dsh-oh-my-claude/trust-folder",
  JSON.stringify({ session: "s-none" }),
);

assert.equal(none.status, 409);

assert.equal(objectOf(parseJson(none.text)).error, "no card");

assert.deepEqual(asked, ["s-card", "s-none"]);

const off = await serve(undefined);

assert.equal(
  (await off.send("POST", "/dsh-oh-my-claude/trust-folder", JSON.stringify({ session: "s" })))
    .status,
  404,
);

console.log("trust route ok");
