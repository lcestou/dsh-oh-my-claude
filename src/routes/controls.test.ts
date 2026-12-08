// The control routes that change what a session or the box does: a body that does not say what to
// change is refused with 400 before the setter is called, a method the route does not take gets 405,
// and a well-formed request reaches the setter once, as sent.
import { strict as assert } from "node:assert";
import type { ServerResponse } from "node:http";
import { readBody } from "../sessions.js";
import type { RouteCtx } from "../sessions.js";
import { controlsRoutes } from "./controls.js";
import { serveRoutes } from "../test-context.js";

/** Every setter call, as `[route, ...args]`, so a refusal can be shown to reach none of them. */
const calls: Array<Array<unknown>> = [];

const fields = {
  ROUTE_PREFIX: "/p",
  json: (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  },
  readBody,
  toolMode: {
    info: async () => ({ mode: "inline" }),
    set: async (mode: string) => {
      calls.push(["tool-mode", mode]);

      return { mode };
    },
  },
  terminalSync: {
    info: () => ({ enabled: false }),
    set: async (enabled: boolean) => {
      calls.push(["terminal-sync", enabled]);

      return { enabled };
    },
  },
  permissionModes: {
    info: () => ({ mode: null, allowed: [] }),
    set: async (sid: string, mode: string | null) => {
      calls.push(["permission-mode", sid, mode]);

      return { mode };
    },
  },
  thinking: {
    info: () => ({ tokens: null }),
    set: async (sid: string, tokens: number | null) => {
      calls.push(["thinking", sid, tokens]);

      return { tokens };
    },
  },
  setCustomModels: async (provider: string, rows: Array<unknown>) => {
    calls.push(["custom-models", provider, rows.length]);

    return { ok: true };
  },
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- these blocks read only the fields above; the rest of RouteCtx belongs to blocks these requests never reach
const route = controlsRoutes(fields as unknown as RouteCtx);

const { send } = await serveRoutes(() => async (req, res) => {
  const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

  if (typeof r === "symbol") {
    res.writeHead(404).end();
  }
});

/** The status a PUT of `body` to `path` gets. */
const put = async (path: string, body: unknown) =>
  (await send("PUT", `/p/${path}`, JSON.stringify(body))).status;

const refusals: Array<[string, unknown]> = [
  ["tool-mode", {}],
  ["tool-mode", { mode: "table" }],
  ["terminal-sync", {}],
  ["terminal-sync", { enabled: "true" }],
  ["permission-mode", { mode: "plan" }],
  ["permission-mode", { session: "", mode: "plan" }],
  ["permission-mode", { session: "s", mode: "yolo" }],
  ["permission-mode", { session: "s", mode: 1 }],
  ["thinking", { tokens: 1000 }],
  ["thinking", { session: "s", tokens: -1 }],
  ["thinking", { session: "s", tokens: 1.5 }],
  ["thinking", { session: "s", tokens: "1000" }],
  ["custom-models", { provider: "claude-code" }],
  ["custom-models", { provider: "claude-code", models: "x" }],
  ["custom-models", { provider: "claude-code", models: [{ name: "no id" }] }],
];

for (const [path, body] of refusals) {
  assert.equal(await put(path, body), 400, `${path} refuses ${JSON.stringify(body)}`);
}

assert.deepEqual(calls, [], "a refused body reaches no setter");

for (const path of ["tool-mode", "terminal-sync", "permission-mode", "thinking"]) {
  assert.equal((await send("DELETE", `/p/${path}`)).status, 405, `${path}: DELETE is not taken`);
}

assert.equal(await put("tool-mode", { mode: "rows" }), 200);

assert.equal(await put("terminal-sync", { enabled: true }), 200);

assert.equal(await put("permission-mode", { session: "s", mode: null }), 200, "null clears");

assert.equal(
  await put("thinking", { session: "s", tokens: 0 }),
  200,
  "0 is a value, not a refusal",
);

assert.equal(await put("custom-models", { provider: "claude-code", models: [] }), 200);

assert.deepEqual(calls, [
  ["tool-mode", "rows"],
  ["terminal-sync", true],
  ["permission-mode", "s", null],
  ["thinking", "s", 0],
  ["custom-models", "claude-code", 0],
]);

console.log("controls routes ok");

process.exit(0);
