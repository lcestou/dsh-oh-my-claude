import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import {
  handleRpc,
  HIDDEN,
  KEY_HEADER,
  MCP_PATH,
  openSession,
  keyMatches,
  probeRoute,
  promptSession,
  registerMcpBridge,
  waitSession,
} from "./mcp.js";
import { OWN_TOOL_NAMES } from "./mcp-config.js";
import type { RpcEnv } from "./mcp.js";
import { asSessionId } from "./dsh.js";
import type {
  Agent,
  DshTool,
  DshToolsRegistry,
  JsonValue,
  PluginContext,
  SessionController,
  ToolSchema,
  WebServer,
} from "./dsh.js";
import { tempDir } from "./test-tmp.js";
import {
  fakeAgent,
  fakePluginContext,
  fakeSession,
  fakeSessionController,
  fakeWorkspace,
  fieldsOf,
  notFaked,
  rowsOf,
  rpcFirstText,
  rpcReadOnly,
  rpcResult,
  rpcToolNames,
  rpcTools,
  rpcWireResult,
} from "./test-context.js";
import type { PluginContextOverrides } from "./test-context.js";

const agent = fakeAgent({ id: asSessionId("a1") });

const echo = {
  name: "subagent_local",
  description: "spawn",
  parameters: { type: "object", properties: { prompt: { type: "string" } }, required: ["prompt"] },
  output: {
    render: (_a: Record<string, JsonValue>, r: JsonValue) => [
      { type: "text", text: `ran:${fieldsOf(r, { output: "string?" }).output}` },
    ],
  },
  execute: async (
    args: Record<string, JsonValue>,
    exec: { agent: unknown; callId?: string; rootCallId?: string },
  ) => {
    assert.equal(exec.agent, agent, "tool sees the session agent");
    // dsh's wait_agent threw without it; a bridged call is its own root.
    assert.ok(exec.callId !== undefined && exec.rootCallId === exec.callId, "call is its own root");

    return { output: typeof args.prompt === "string" ? args.prompt : "" };
  },
} satisfies ToolSchema & DshTool;

// dsh 0.2.3-alpha.3's registry: `getAll` answers whole definitions and there is no `schemas()`;
// the bridge reading the old method failed every tools/list, so Claude saw no dsh tool at all.
const tools: DshToolsRegistry = {
  getAll: () => [
    echo,
    { name: "bash", description: "", parameters: {} },
    // Registered beside `edit` by default since dsh 0.2.3-alpha.3; Claude Code has its own Edit.
    { name: "apply_patch", description: "", parameters: {} },
  ],
  get: (name) => (name === echo.name ? echo : undefined),
};

const env: RpcEnv = {
  tools,
  agent,
  signal: new AbortController().signal,
  version: "t",
};

assert.equal(await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, env), null);

const init = await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, env);

assert.equal(fieldsOf(rpcResult(init).serverInfo, { name: "string" }).name, "dsh");

const list = await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, env);

assert.deepEqual(
  rpcToolNames(list),
  ["subagent_local", "bash"],
  "bash is bridged; file tools, apply_patch among them, stay hidden",
);

assert.ok(!HIDDEN.has("bash"), "bash is no longer hidden so dsh can register background jobs");

assert.ok(HIDDEN.has("read") && HIDDEN.has("edit"), "file tools stay hidden");

// The tools array has at least one element for this test.
assert.deepEqual(
  rpcTools(list)[0]?.inputSchema,
  echo.parameters,
  "dsh schemas pass through untouched",
);

const call = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "subagent_local", arguments: { prompt: "hi" } },
  },
  env,
);

assert.deepEqual(rpcResult(call).content, [{ type: "text", text: "ran:hi" }]);

const bad = await handleRpc(
  { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "no_such_tool" } },
  env,
);

assert.equal(rpcResult(bad).isError, true, "unregistered tools still error");

const opened: Array<unknown> = [];

const env2: RpcEnv = {
  ...env,
  open: async (args) => {
    opened.push(args);

    return "opened session s1";
  },
};

const list2 = await handleRpc({ jsonrpc: "2.0", id: 5, method: "tools/list" }, env2);

assert.deepEqual(
  rpcToolNames(list2),
  ["subagent_local", "bash", "open_session"],
  "open_session is offered when the host provides it",
);

const openCall = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "open_session", arguments: { prompt: "go" } },
  },
  env2,
);

assert.equal(rpcFirstText(openCall), "opened session s1");

assert.deepEqual(opened, [{ prompt: "go" }]);

const logged: Array<Array<unknown>> = [];

const boom = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "open_session", arguments: { prompt: "x" } },
  },
  {
    ...env2,
    open: async () => {
      throw new Error("prompt refused");
    },
    log: (...a: Array<unknown>) => {
      logged.push(a);
    },
  },
);

assert.equal(rpcResult(boom).isError, true, "open failure is an error reply, not a throw");

assert.match(rpcFirstText(boom) ?? "", /prompt refused/);

assert.equal(logged.length, 1, "failure is logged once");

const relayed = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 8,
    method: "tools/call",
    params: { name: "subagent_local", arguments: { a: 1 } },
  },
  {
    ...env,
    relay: async (name, args) => ({
      text: `relayed ${name} ${JSON.stringify(args)}`,
    }),
  },
);

assert.equal(rpcFirstText(relayed), 'relayed subagent_local {"a":1}');

assert.equal(rpcResult(relayed).isError, undefined);

assert.equal(JSON.stringify(relayed).includes("_meta"), false, "no person's messages, no _meta");

// The person's own mid-turn messages ride in `_meta`, which Claude Code keeps on the transcript
// row and never shows the model; the text Claude reads is unchanged.
const withTyped = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "subagent_local", arguments: {} },
  },
  {
    ...env,
    relay: async () => ({
      text: "result\n\n<user_messages_during_tool_call>\nhi\n</user_messages_during_tool_call>",
      typed: ["hi"],
    }),
  },
);

assert.ok(
  JSON.stringify(withTyped).includes('"_meta":{"dsh-oh-my-claude/typed":["hi"]}'),
  "the reply lists the person's message in _meta",
);

assert.match(rpcFirstText(withTyped) ?? "", /^result\n\n<user_messages_during_tool_call>/);

// Claude Code stamps each tools/call with the tool_use block it answers; the relay gets that id so
// the adapter can mark exactly that block as drawn by dsh, and gets none from a CLI that sends none.
{
  const seen: Array<string | undefined> = [];

  const relay: RpcEnv["relay"] = async (_name, _args, _signal, toolUseId) => {
    seen.push(toolUseId);

    return { text: "ran" };
  };

  await handleRpc(
    {
      jsonrpc: "2.0",
      id: 81,
      method: "tools/call",
      params: {
        name: "subagent_local",
        arguments: {},
        _meta: { "claudecode/toolUseId": "toolu_01abc" },
      },
    },
    { ...env, relay },
  );
  await handleRpc(
    { jsonrpc: "2.0", id: 82, method: "tools/call", params: { name: "subagent_local" } },
    { ...env, relay },
  );
  assert.deepEqual(seen, ["toolu_01abc", undefined], "the stamped tool_use id reaches the relay");
}

const fallback = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "subagent_local", arguments: {} },
  },
  { ...env, relay: async () => undefined },
);

assert.equal(rpcResult(fallback).isError, undefined, "no live turn: executed directly");

assert.notEqual(rpcFirstText(fallback), undefined);

const relayErr = await handleRpc(
  {
    jsonrpc: "2.0",
    id: 10,
    method: "tools/call",
    params: { name: "subagent_local", arguments: {} },
  },
  { ...env, relay: async () => ({ text: "boom", isError: true }) },
);

assert.equal(rpcResult(relayErr).isError, true);

const listed = await handleRpc({ jsonrpc: "2.0", id: 11, method: "tools/list" }, env);

assert.ok(rpcTools(listed).every(rpcReadOnly), "dsh tools are marked concurrency-safe for the CLI");

// Under DSH Desktop the bridge serves new Claude processes from its own loopback listener, so the
// browser-access gate Desktop puts on web server routes cannot 403 it. The web server route stays
// registered as a fallback. A host without the gate keeps the web server route and starts nothing.
const tmp = tempDir("omc-mcp-");
const cleanups: Array<() => void> = [];
const routes: Array<Parameters<WebServer["register"]>[0]> = [];

/** A host double; `gated` adds the service DSH Desktop's launcher provides. `port` is the web
 *  server's, where nothing listens unless a test starts a server there. `extra` replaces members of
 *  the injected host. */
const fakeHost = (
  gated: boolean,
  port = 43_120,
  extra: PluginContextOverrides = {},
): PluginContext => {
  const host = fakePluginContext({
    webServer: {
      port,
      register: (route) => {
        routes.push(route);

        return () => {};
      },
    },
    tools,
    agents: { get: () => agent },
    sessionController: fakeSessionController(),
    services: gated ? { desktopBrowserAccess: { ordinaryBrowserEnabled: false } } : {},
    effect: (fn) => {
      const dispose = fn();

      if (dispose) {
        cleanups.push(dispose);
      }
    },
    ...extra,
  });

  return fakePluginContext({
    inject: (_names, cb) => {
      cb(host);
    },
  });
};

// Plain dsh web: no gate service, so the URL is the web server's and no listener or port file
// appears. This is every install that is not Desktop, and it must not move.
chmodSync(tmp, 0o755); // as a umask of 022 leaves a state dir the stores made

const plain = await registerMcpBridge(fakeHost(false), {
  log: () => {},
  version: "t",
  keyFile: join(tmp, "mcp.key"),
});

assert.equal(plain.via, "webserver", "a host without the gate keeps the web server route");

assert.equal(plain.base, "http://127.0.0.1:43120", "and the web server's own port");

assert.equal(existsSync(join(tmp, "mcp-port")), false, "and starts no listener of its own");

// dsh past 0.2.2-rc.5 (harness #8266) asks a login cookie of every route unless it says
// otherwise. The CLI carries none, so the route opts out and the bridge key is what guards it.
assert.equal(
  routes.find((r) => r.path === MCP_PATH)?.auth,
  "anonymous",
  "the bridge route asks dsh for no login cookie",
);

// The key's folder is the state dir, with tokens and keeper files in it: closed to other users.
if (process.platform !== "win32") {
  assert.equal(statSync(tmp).mode & 0o777, 0o700, "the state dir is the owner's alone");
}

for (const fn of cleanups) {
  fn();
}

cleanups.length = 0;

// A web server with no port yet has no route URL to hand Claude, so the bridge starts its loopback
// listener rather than build `http://127.0.0.1:undefined`.
{
  const noPortTmp = tempDir("omc-mcp-noport-");

  const noPort = await registerMcpBridge(
    fakeHost(false, 43_120, {
      webServer: {
        port: undefined,
        register: () => () => {},
      },
    }),
    { log: () => {}, version: "t", keyFile: join(noPortTmp, "mcp.key") },
  );

  assert.equal(noPort.via, "loopback", "no port: the loopback listener serves");
  assert.doesNotMatch(noPort.base, /undefined/, "and the URL names a real port");

  for (const fn of cleanups) {
    fn();
  }

  cleanups.length = 0;
}

const fakeCtx = fakeHost(true);

const bridge = await registerMcpBridge(fakeCtx, {
  log: () => {},
  version: "t",
  keyFile: join(tmp, "mcp.key"),
});

assert.equal(bridge.via, "loopback", "new processes are pointed at the loopback listener");

assert.match(bridge.base, /^http:\/\/127\.0\.0\.1:\d+$/, "loopback base is a 127.0.0.1 URL");

const remembered = Number.parseInt(readFileSync(join(tmp, "mcp-port"), "utf8").trim(), 10);

assert.ok(Number.isInteger(remembered) && remembered > 0, "loopback port is remembered");

const post = (path: string, body: unknown, key?: string) => {
  const headers: Record<string, string> = { "content-type": "application/json" };

  if (key !== undefined) {
    headers[KEY_HEADER] = key;
  }

  return fetch(`${bridge.base}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
};

const loopInit = rpcWireResult(
  await (
    await post(
      `${MCP_PATH}/s1`,
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      bridge.key,
    )
  ).json(),
);

assert.equal(
  fieldsOf(loopInit.serverInfo, { name: "string" }).name,
  "dsh",
  "loopback answers without a gate",
);

const loopList = rpcWireResult(
  await (
    await post(`${MCP_PATH}/s1`, { jsonrpc: "2.0", id: 2, method: "tools/list" }, bridge.key)
  ).json(),
);

assert.ok(
  rowsOf(loopList.tools, { name: "string" }).some((t) => t.name === "subagent_local"),
  "loopback serves the session tools",
);

assert.equal(
  (await post(`${MCP_PATH}/s1`, { jsonrpc: "2.0", id: 3, method: "ping" }, "wrong-key")).status,
  403,
  "loopback still checks the bridge key",
);

assert.equal(
  (await post(`${MCP_PATH}/s1`, { jsonrpc: "2.0", id: 4, method: "ping" })).status,
  403,
  "loopback rejects a missing key",
);

// A second mount rebinds the remembered port once the first listener is gone.
for (const fn of cleanups) {
  fn();
}

cleanups.length = 0;

const bridge2 = await registerMcpBridge(fakeCtx, {
  log: () => {},
  version: "t",
  keyFile: join(tmp, "mcp.key"),
});

assert.equal(bridge2.via, "loopback");

assert.equal(bridge2.base, bridge.base, "restart rebinds the remembered port");

assert.equal(bridge2.key, bridge.key, "restart keeps the bridge key");

assert.equal(bridge.key, plain.key, "one key whichever way the bridge is reached");

for (const fn of cleanups) {
  fn();
}

cleanups.length = 0;

// Plain dsh web with another plugin gating every route in front of the plugin's own (dsh-remote's
// login check answers 403 `unauthorized`, #338): the probe sees an answer that is not the bridge's
// and moves new Claude processes to the loopback listener. A web server that hands the request to
// the bridge's route answers 405 to the probe's GET, and the bridge stays on the web server.
{
  /** A web server on an ephemeral port answering with `handle`; resolves its port. */
  const webAt = async (handle: (req: IncomingMessage, res: ServerResponse) => void) => {
    const server = createServer(handle);

    await new Promise<void>((r) => {
      server.listen(0, "127.0.0.1", r);
    });

    const address = server.address();

    assert.ok(
      address !== null && typeof address === "object",
      "a TCP listener reports AddressInfo",
    );

    return { server, port: address.port };
  };

  /** Polls `ok` until it holds or four seconds pass. */
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 80 && !ok(); i++) {
      await sleep(50);
    }
  };

  const busy = await webAt((_req, res) => {
    res.writeHead(503);
    res.end();
  });

  assert.equal(
    await probeRoute(`http://127.0.0.1:${busy.port}`, "k"),
    "unreachable",
    "a server answering 503 is not ready yet, not gated",
  );
  busy.server.close();
  const gateTmp = tempDir("omc-mcp-gate-");
  // Booting first (503), then gated: the probe keeps going past the 503 and acts on the 403.
  let asked = 0;

  const gate = await webAt((_req, res) => {
    asked++;

    if (asked === 1) {
      res.writeHead(503);
      res.end();

      return;
    }

    res.writeHead(403, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "unauthorized" }));
  });

  const gatedBridge = await registerMcpBridge(fakeHost(false, gate.port), {
    log: () => {},
    version: "t",
    keyFile: join(gateTmp, "mcp.key"),
  });

  await until(() => gatedBridge.via === "loopback");
  assert.equal(
    gatedBridge.via,
    "loopback",
    "a gated web server route moves the bridge to loopback",
  );
  assert.equal(asked, 2, "after one retry past the 503");
  assert.notEqual(gatedBridge.base, `http://127.0.0.1:${gate.port}`, "off the gated port");

  const through = await fetch(`${gatedBridge.base}${MCP_PATH}/s1`, {
    method: "POST",
    headers: { "content-type": "application/json", [KEY_HEADER]: gatedBridge.key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });

  assert.equal(through.status, 200, "and the loopback listener answers the CLI");

  for (const fn of cleanups) {
    fn();
  }

  cleanups.length = 0;
  gate.server.close();

  let probed = 0;
  const openTmp = tempDir("omc-mcp-open-");

  const web = await webAt((req, res) => {
    probed++;

    // registerMcpBridge registered its WebServer route, handler and all, before any probe.
    const route = routes.at(-1);

    assert.ok(route, "the bridge registered its route");
    // The handler answers through `res`; its promise carries nothing the test reads.
    void route.handler(req, res);
  });

  const openBridge = await registerMcpBridge(fakeHost(false, web.port), {
    log: () => {},
    version: "t",
    keyFile: join(openTmp, "mcp.key"),
  });

  await until(() => probed > 0);
  await sleep(100);
  assert.equal(probed, 1, "the web server route was probed once");
  assert.equal(openBridge.via, "webserver", "a route the bridge answers keeps the web server");
  assert.equal(openBridge.base, `http://127.0.0.1:${web.port}`);
  assert.equal(existsSync(join(openTmp, "mcp-port")), false, "and starts no listener");

  for (const fn of cleanups) {
    fn();
  }

  cleanups.length = 0;
  web.server.close();
}

console.log("mcp ok");

// Right after a restart, dsh has no agent for a session until its turn is continued, while the
// Claude process that outlived dsh keeps working. The bridge holds that session's calls until dsh
// creates the agent instead of answering 404, which made the turn retry a few times and then
// report its tools gone.
{
  let live: Agent | undefined;
  const listeners: Array<(payload: unknown) => void> = [];

  const heldHost = fakeHost(true, undefined, {
    agents: { get: (id) => (id === "held" && live ? live : undefined) },
    on: (event, fn, opts) => {
      assert.equal(event, "agent/created");
      assert.equal(opts?.global, true, "agents are created in their own scope");
      listeners.push(fn);
    },
  });

  const held = await registerMcpBridge(heldHost, {
    log: () => {},
    version: "t",
    keyFile: join(tmp, "mcp.key"),
    awaitsAgent: (sessionId) => sessionId !== "gone",
    agentWaitMs: 300,
  });

  const call = (sessionId: string, id: number) =>
    fetch(`${held.base}${MCP_PATH}/${sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json", [KEY_HEADER]: held.key },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" }),
    });

  const gone = await call("gone", 1);
  assert.equal(gone.status, 404, "a session nobody brings back is refused at once");
  assert.equal(held.openCalls("gone"), 0, "a refused call leaves nothing counted open");
  const started = Date.now();
  const pending = call("held", 2);

  // At least this long, which the elapsed check below reads.
  await sleep(50);

  for (let i = 0; i < 400 && held.openCalls("held") === 0; i++) {
    await sleep(5);
  }

  assert.equal(held.openCalls("held"), 1, "a held call counts as open");
  live = agent;

  for (const fn of listeners) {
    fn({ agent: { id: "other" } });
  }

  for (const fn of listeners) {
    fn({ agent: { id: "held" } });
  }

  const answered = await pending;
  assert.equal(answered.status, 200, "the held call is served once dsh has the agent");
  assert.equal(held.openCalls("held"), 0, "and no longer counts once answered");
  const body = rpcWireResult(await answered.json());

  assert.ok(rowsOf(body.tools, { name: "string" }).some((t) => t.name === "subagent_local"));
  assert.ok(Date.now() - started >= 45, "it waited for the agent");
  live = undefined;
  const late = await call("held", 3);
  assert.equal(late.status, 404, "past the wait the call is refused after all");
  const quick = Date.now();
  const again = await call("held", 4);
  assert.equal(again.status, 404, "once the wait ran out, later calls are refused too");
  assert.ok(Date.now() - quick < 150, "and at once, not after another wait");
  live = agent;

  for (const fn of listeners) {
    fn({ agent: { id: "held" } });
  }

  assert.equal((await call("held", 5)).status, 200, "an agent created again serves its calls");
  live = undefined;
  const fresh = Date.now();
  assert.equal((await call("held", 6)).status, 404);
  assert.ok(Date.now() - fresh >= 250, "and its next missing agent is waited for again");

  for (const fn of cleanups) {
    fn();
  }

  cleanups.length = 0;
  console.log("mcp holds calls until the agent is back ok");
}

// On Desktop the web server service can be replaced while the bridge's first listener is still
// starting. That one has no owner by then, so it closes itself and the second one serves.
{
  const dir = tempDir("omc-mcp-replaced-");
  const spare = createServer();

  await new Promise<void>((resolve) => {
    spare.listen(0, "127.0.0.1", resolve);
  });
  const address = spare.address();
  assert.ok(typeof address === "object" && address !== null, "a TCP listener reports AddressInfo");

  await new Promise((resolve) => {
    spare.close(resolve);
  });
  // The first listener takes the remembered port; the second finds it taken and gets another.
  writeFileSync(join(dir, "mcp-port"), String(address.port));

  const desktop = fakeHost(true);

  const replaced = await registerMcpBridge(
    fakePluginContext({
      inject: (names, cb) => {
        desktop.inject?.(names, cb);

        if (names.length === 1) {
          for (const fn of cleanups.splice(0)) {
            fn();
          }

          desktop.inject?.(names, cb);
        }
      },
    }),
    { log: () => {}, version: "t", keyFile: join(dir, "mcp.key") },
  );

  const first = `http://127.0.0.1:${address.port}`;
  assert.notEqual(replaced.base, first, "the second listener is the one Claude is pointed at");
  assert.equal((await fetch(replaced.base)).status, 403, "and it answers");
  await assert.rejects(fetch(first), "the first one is closed");

  for (const fn of cleanups.splice(0)) {
    fn();
  }

  console.log("mcp closes a listener replaced while it started ok");
}

// dsh's web server is up a while before its session controller (a minute on a busy boot). With no
// bridge route in between, dsh's own gate answered 401, which Claude Code takes for a sign-in: it
// used up its reconnects on that and dropped the dsh tools of every Claude that outlived dsh.
{
  let handler: Parameters<WebServer["register"]>[0]["handler"] | undefined;
  let mount = (): void => assert.fail("nothing waits for dsh's services");

  // Told when the bridge sees a client leave before its answer.
  let left = (): void => {};
  // The dsh tools run, and whether dsh has made the agent of the session named "late".

  let ran = 0;
  let late = false;

  const web = createServer((req, res) => {
    res.on("close", () => {
      if (!res.writableFinished) {
        left();
      }
    });

    if (handler) {
      void handler(req, res);
    } else {
      res.writeHead(401).end("unauthorized");
    }
  });

  await new Promise<void>((resolve) => {
    web.listen(0, "127.0.0.1", resolve);
  });
  const address = web.address();
  assert.ok(typeof address === "object" && address !== null, "a TCP listener reports AddressInfo");
  const { port } = address;

  /** A host whose web server is there at once and whose other services come with `mount()`. */
  const booting = () => {
    const parts: Parameters<typeof fakePluginContext>[0] = {
      webServer: {
        port,
        register: (route) => {
          handler = route.handler;

          return () => {
            handler = undefined;
          };
        },
      },
      tools: {
        getAll: tools.getAll,
        get: (name) =>
          name === echo.name
            ? {
                ...echo,
                execute: (args, exec) => {
                  ran++;

                  return echo.execute(args, exec);
                },
              }
            : undefined,
      },
      agents: { get: (id) => (id === "s1" || (late && id === "late") ? agent : undefined) },
      sessionController: fakeSessionController(),
      effect: (fn) => {
        const dispose = fn();

        if (dispose) {
          cleanups.push(dispose);
        }
      },
    };

    return fakePluginContext({
      inject: (names, cb) => {
        if (names.length === 1) {
          cb(fakePluginContext(parts));
        } else {
          mount = () => cb(fakePluginContext(parts));
        }
      },
    });
  };

  const keyFile = join(tmp, "mcp.key");

  const options = {
    log: () => {},
    version: "t",
    keyFile,
    awaitsAgent: (id: string) => id === "s1" || id === "back" || id === "late",
    agentWaitMs: 400,
  };

  const mounting = registerMcpBridge(booting(), options);

  const ask = (session: string, method: string, key = plain.key) =>
    fetch(`http://127.0.0.1:${port}${MCP_PATH}/${session}`, {
      method: "POST",
      headers: { "content-type": "application/json", [KEY_HEADER]: key },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
    });

  assert.equal((await ask("s1", "initialize", "wrong")).status, 403, "the key is asked for first");
  assert.equal((await ask("s1", "initialize")).status, 200, "a surviving Claude can connect");

  /** Sends a tool call that is held, then drops its connection; back once the bridge saw that. */
  const callAndLeave = async (session: string, meanwhile = (): void => {}) => {
    const client = new AbortController();

    const call = fetch(`http://127.0.0.1:${port}${MCP_PATH}/${session}`, {
      method: "POST",
      headers: { "content-type": "application/json", [KEY_HEADER]: plain.key },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: echo.name, arguments: { prompt: "hi" } },
      }),
      signal: client.signal,
    });

    // Answered after the call sent before it was read.
    assert.equal((await ask(session, "ping")).status, 200);

    const gone = new Promise<void>((resolve) => {
      left = resolve;
    });

    meanwhile();
    client.abort();
    await assert.rejects(call);
    await gone;
  };

  let served = false;

  const list = ask("s1", "tools/list").then((r) => {
    served = true;

    return r;
  });

  const stranger = ask("other", "initialize");
  // Neither may be answered before dsh's services are there; the ping is answered after both came.
  assert.equal((await ask("s1", "ping")).status, 200);
  assert.equal(served, false, "a request that needs dsh is held");
  await callAndLeave("s1");
  mount();
  const bridgeUp = await mounting;

  /** Back once the bridge is done with every request of the session. */
  const settled = async (session: string) => {
    while (bridgeUp.openCalls(session) > 0) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    }
  };

  await settled("s1");
  assert.equal(ran, 0, "a call whose client left just before the services came does not run");
  await callAndLeave("late", () => {
    late = true;
  });
  await settled("late");
  assert.equal(ran, 0, "nor one whose client left as its agent came back");
  assert.equal((await list).status, 200, "and served once dsh has its services");
  assert.equal(
    (await stranger).status,
    404,
    "a session dsh does not bring back is refused as ever",
  );
  assert.equal((await ask("back", "initialize")).status, 200, "no agent yet, but one is coming");
  assert.equal((await ask("back", "tools/list")).status, 404, "none came");
  assert.equal((await ask("back", "initialize")).status, 404, "so its handshake is refused too");
  assert.equal(bridgeUp.openCalls("s1"), 0);

  for (const fn of cleanups.splice(0)) {
    fn();
  }

  void registerMcpBridge(booting(), options);
  assert.equal((await ask("s1", "tools/list")).status, 503, "past the wait: not ready, not 401");
  const cut = ask("s1", "tools/list");

  for (const fn of cleanups.splice(0)) {
    fn();
  }

  assert.ok([401, 503].includes((await cut).status), "an unload lets go of what it held");
  web.close();
  console.log("mcp answers before dsh's services are up ok");
}

// Code mode: when dsh offers the model only run_code, the bridge offers exactly that and refuses
// direct calls to anything else, so Claude reaches every tool from a run_code program.
{
  const runCode: ToolSchema = {
    name: "run_code",
    description: "Execute a TypeScript program",
    parameters: { type: "object" },
  };

  /** An agent whose session's request header offers the model exactly `offered`. */
  const offering = (id: string, offered: Array<ToolSchema>): Agent =>
    fakeAgent({
      id: asSessionId(id),
      session: fakeSession({ requestHeader: () => ({ version: 0, tools: offered }) }),
    });

  const ptcAgent = offering("a2", [runCode]);
  const relayed: Array<string> = [];

  const ptcEnv: RpcEnv = {
    ...env,
    agent: ptcAgent,
    relay: async (name) => {
      relayed.push(name);

      return { text: "ran", isError: false };
    },
  };

  const ptcList = await handleRpc({ jsonrpc: "2.0", id: 40, method: "tools/list" }, ptcEnv);

  assert.deepEqual(rpcToolNames(ptcList), ["run_code"], "code mode offers only run_code");

  const direct = await handleRpc(
    {
      jsonrpc: "2.0",
      id: 41,
      method: "tools/call",
      params: { name: "subagent_local", arguments: {} },
    },
    ptcEnv,
  );

  assert.equal(rpcResult(direct).isError, true);
  assert.match(
    rpcFirstText(direct) ?? "",
    /only run_code is callable directly/,
    "direct calls are refused in code mode",
  );

  const program = await handleRpc(
    {
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: { name: "run_code", arguments: { code: "1" } },
    },
    ptcEnv,
  );

  assert.equal(rpcFirstText(program), "ran", "run_code runs through the live turn's relay");
  assert.deepEqual(relayed, ["run_code"]);
  const noRelay: RpcEnv = { ...env, agent: ptcAgent };

  const idle = await handleRpc(
    { jsonrpc: "2.0", id: 43, method: "tools/call", params: { name: "run_code", arguments: {} } },
    noRelay,
  );

  assert.equal(
    rpcResult(idle).isError,
    true,
    "run_code without a live turn fails instead of running nothing",
  );
  assert.match(
    JSON.stringify(idle),
    /run_code needs a live dsh turn/,
    "the failure says why, not unknown tool",
  );

  // The bridge's own tools are not dsh's, so code mode still offers them.
  const withOpen = await handleRpc(
    { jsonrpc: "2.0", id: 45, method: "tools/list" },
    {
      ...env,
      agent: ptcAgent,
      open: async () => "opened",
      prompt: async () => "sent",
      wait: async () => "waited",
    },
  );

  assert.deepEqual(
    rpcToolNames(withOpen),
    ["run_code", "open_session", "prompt_session", "wait_session"],
    "code mode keeps the bridge's own tools",
  );

  // A header offering more than run_code is ordinary mode: the full bridged list comes back.
  const nativeAgent = offering("a3", [runCode, { name: "bash", description: "", parameters: {} }]);

  const nativeList = await handleRpc(
    { jsonrpc: "2.0", id: 44, method: "tools/list" },
    { ...env, agent: nativeAgent },
  );

  assert.deepEqual(rpcToolNames(nativeList), ["subagent_local", "bash"]);
}

// openSession: a provider and model go on the new session's own agent before the first prompt,
// so its first turn already runs on that route and no box default changes; without both, none.
{
  const calls: Array<string> = [];
  const selected: Array<unknown> = [];
  const prompted: Array<string> = [];

  const child = fakeAgent({
    model: {
      select: (r) => {
        calls.push("select");
        selected.push(r);
      },
      current: notFaked("model.current"),
    },
  });

  // A stand-in for the three host services openSession reads; there is no selectModel, since that
  // one would also save the pick as the box's default for new sessions.
  const { sessions, workspaceRegistry } = fakePluginContext({
    sessions: { get: () => undefined },
    workspaceRegistry: {
      // The one lookup by folder every dsh line answers: a workspace row of 0.4 carries no path.
      resolveByPath: async (path) => (path === "/p" ? fakeWorkspace("w1") : undefined),
      archiveSession: async () => void calls.push("archive"),
    },
  });

  const controller = {
    create: async () => {
      calls.push("create");

      return { sessionId: asSessionId("n1") };
    },
    resolveAgent: async () => ({ agent: child }),
    prompt: async (p: { content: Array<{ text: string }> }) => {
      calls.push("prompt");
      prompted.push(p.content[0]?.text ?? "");
    },
  } satisfies Partial<SessionController>;

  const host: Parameters<typeof openSession>[0] = {
    sessions,
    workspaceRegistry,
    sessionController: fakeSessionController(controller),
  };

  // An agent whose session header names the workspace path.
  const caller = fakeAgent({
    id: asSessionId("a"),
    session: fakeSession({ header: { id: asSessionId("s"), cwd: "/p" } }),
  });

  const signal = new AbortController().signal;

  const text = await openSession(
    host,
    caller,
    { prompt: "go", provider: "claude-code", model: "claude-haiku-5-5" },
    signal,
  );

  assert.equal(text, "opened session n1 in workspace w1");
  assert.deepEqual(calls, ["create", "select", "prompt"], "route set before the first prompt");
  assert.deepEqual(selected, [{ provider: "claude-code", model: "claude-haiku-5-5" }]);
  // The first prompt says who sent it, so the new session and the owner can tell it from typing.
  assert.equal(
    prompted[0],
    "[Sent by the agent in dsh session s through open_session, not typed by the user.]\n\ngo",
  );
  // A reasoning effort rides on the route (#250); without a route it is dropped with it.
  selected.length = 0;
  calls.length = 0;
  await openSession(
    host,
    caller,
    { prompt: "go", provider: "openai-codex", model: "gpt-6.1-sol", reasoningEffort: "high" },
    signal,
  );
  assert.deepEqual(selected, [
    { provider: "openai-codex", model: "gpt-6.1-sol", reasoningEffort: "high" },
  ]);
  calls.length = 0;

  // A call with no prompt (another tool's arguments) opens nothing instead of a session saying "undefined".
  for (const args of [{ query: "select:mcp__dsh__open_session" }, { prompt: "  " }]) {
    await assert.rejects(openSession(host, caller, args, signal), /non-empty prompt/);
  }

  assert.deepEqual(calls, [], "nothing created without a prompt");
  calls.length = 0;
  await openSession(host, caller, { prompt: "go", reasoningEffort: "high" }, signal);
  assert.deepEqual(calls, ["create", "prompt"], "an effort without a route sets nothing");
  calls.length = 0;
  await openSession(host, caller, { prompt: "go", model: "claude-haiku-5-5" }, signal);
  assert.deepEqual(calls, ["create", "prompt"], "a model without a provider sets no route");
  // A session the controller cannot resolve is reported, never prompted on dsh's default route.
  calls.length = 0;

  // The same stand-in with a controller that cannot resolve the new session.
  const lost: Parameters<typeof openSession>[0] = {
    ...host,
    sessionController: fakeSessionController({
      ...controller,
      resolveAgent: async () => ({ error: "gone" }),
    }),
  };

  await assert.rejects(
    openSession(lost, caller, { prompt: "go", provider: "p", model: "m" }, signal),
    /gone/,
  );
  assert.deepEqual(
    calls,
    ["create", "archive"],
    "archived, never prompted, after a failed resolve",
  );
  // An agent with no model route is reported too, instead of opening on dsh's default model.
  calls.length = 0;

  // The same stand-in with an agent that carries no model route.
  const bare: Parameters<typeof openSession>[0] = {
    ...host,
    sessionController: fakeSessionController({
      ...controller,
      resolveAgent: async () => ({ agent: fakeAgent() }),
    }),
  };

  await assert.rejects(
    openSession(bare, caller, { prompt: "go", provider: "p", model: "m" }, signal),
    /has no agent to select p\/m on/,
  );
  assert.deepEqual(calls, ["create", "archive"], "archived, never prompted on the default route");
  console.log("open-session ok");
}

// prompt_session and wait_session (#255): offered only when the host provides them, after
// open_session, and also in code mode, since they are the bridge's own.
{
  const own: RpcEnv = {
    ...env,
    open: async () => "opened",
    prompt: async (a) => `prompted ${JSON.stringify(a)}`,
    wait: async () => "waited",
  };

  const listed = await handleRpc({ jsonrpc: "2.0", id: 60, method: "tools/list" }, own);

  assert.deepEqual(rpcToolNames(listed), [
    "subagent_local",
    "bash",
    "open_session",
    "prompt_session",
    "wait_session",
  ]);
  assert.deepEqual(
    // Everything listed after the two dsh tools is the bridge's own, so a tool added to one list
    // and not the other fails here in either direction.
    rpcToolNames(listed).slice(2),
    [...OWN_TOOL_NAMES],
    "the names the translator keeps out of relay matching are the bridge's own tools",
  );
  assert.deepEqual(
    rpcTools(listed)
      .filter((t) => !rpcReadOnly(t))
      .map((t) => fieldsOf(t, { name: "string" }).name),
    ["prompt_session"],
    "only prompt_session runs alone, so a batched wait_session cannot read ahead of it",
  );

  const sent = await handleRpc(
    {
      jsonrpc: "2.0",
      id: 61,
      method: "tools/call",
      params: { name: "prompt_session", arguments: { sessionId: "s2", prompt: "redo step 2" } },
    },
    own,
  );

  assert.equal(rpcFirstText(sent), 'prompted {"sessionId":"s2","prompt":"redo step 2"}');

  // Without the host functions the tools are neither listed nor callable.
  const absent = await handleRpc(
    { jsonrpc: "2.0", id: 62, method: "tools/call", params: { name: "wait_session" } },
    env,
  );

  assert.equal(rpcResult(absent).isError, true);

  const calls: Array<string> = [];
  // Every request the stand-in's wait received, newest last.
  const waits: Array<Parameters<SessionController["wait"]>[0]> = [];

  /** One assistant message record as dsh's wait returns it. */
  const record = (seq: number, content: Array<JsonValue>) => ({
    event: { type: "assistant/message", seq, data: { message: { content } } },
  });

  // newest first, as dsh returns them; the block shapes are dsh's own, where thinking is a
  // `reasoning` block that carries `text` like a text block does
  let records = [
    record(46, [
      { type: "reasoning", text: "hidden" },
      { type: "text", text: "step 2 redone" },
    ]),
    record(44, [
      { type: "reasoning", text: "thinking only" },
      { type: "tool-call", toolName: "bash" },
    ]),
    record(43, [{ type: "tool-call", toolName: "bash" }]),
    record(42, [{ type: "text", text: "on it" }]),
  ];

  let truncated = false;

  // A stand-in for the controller methods the two tools read.
  const host: Parameters<typeof promptSession>[0] = {
    sessionController: fakeSessionController({
      // dsh's state read is what refuses an unknown id; promptSession resolves nothing itself.
      state: async (r) => {
        if (r.sessionId === "gone") {
          throw new Error('session "gone" not found');
        }

        calls.push("state");

        return { cursor: 41, running: false, queue: [], pendingInput: [] };
      },
      prompt: async (r) => void calls.push(`prompt ${r.mode} ${r.content[0]?.text}`),
      wait: async (r) => {
        waits.push(r);

        return {
          reason: "idle",
          state: { cursor: 47, running: false, queue: [], pendingInput: [] },
          output: { truncated, records },
        };
      },
    }),
    llm: fakePluginContext().llm,
  };

  const from =
    "[Sent by the agent in dsh session s1 through prompt_session, not typed by the user.]";

  // The calling agent's session is s1.
  const caller = fakeAgent({
    id: asSessionId("a"),
    session: fakeSession({ header: { id: asSessionId("s1") } }),
  });

  const signal = new AbortController().signal;
  assert.equal(
    await promptSession(host, caller, { sessionId: "s2", prompt: "redo step 2" }, signal),
    "sent to session s2 (queue); afterSeq 41",
  );
  assert.deepEqual(
    calls,
    ["state", `prompt queue ${from}\n\nredo step 2`],
    "cursor read before the prompt, and the message names its sender",
  );
  calls.length = 0;
  await promptSession(host, caller, { sessionId: "s2", prompt: "hint", mode: "steer" }, signal);
  assert.deepEqual(calls, ["state", `prompt steer ${from}\n\nhint`]);
  calls.length = 0;
  await assert.rejects(
    promptSession(host, caller, { sessionId: "s1", prompt: "x" }, signal),
    /cannot target the calling session/,
  );
  await assert.rejects(promptSession(host, caller, { prompt: "x" }, signal), /needs a sessionId/);
  await assert.rejects(
    promptSession(host, caller, { sessionId: "s2", prompt: "  " }, signal),
    /non-empty prompt/,
  );
  await assert.rejects(
    promptSession(host, caller, { sessionId: "gone", prompt: "x" }, signal),
    /session "gone" not found/,
  );
  assert.deepEqual(calls, [], "a refused call never prompts");

  const text = await waitSession(host, caller, { sessionId: "s2", afterSeq: 41 }, signal);
  assert.deepEqual(waits.at(-1), {
    sessionId: "s2",
    timeoutMs: 30_000,
    maxMessages: 50,
    afterSeq: 41,
  });
  assert.equal(
    text,
    [
      "session s2: idle, not running, 0 queued, afterSeq 47",
      "--- reply at seq 42 ---\non it",
      "--- reply at seq 46 ---\nstep 2 redone",
    ].join("\n"),
    "replies oldest first, text blocks only: reasoning and tool-only messages left out",
  );
  await waitSession(host, caller, { sessionId: "s2", timeoutSeconds: 9999 }, signal);
  assert.deepEqual(
    waits.at(-1),
    { sessionId: "s2", timeoutMs: 240_000, maxMessages: 50 },
    "timeout clamped, no cursor",
  );
  await assert.rejects(
    waitSession(host, caller, { sessionId: "s1" }, signal),
    /cannot target the calling session/,
  );
  // A cursor of the wrong type is refused: run without it, the wait returned the session's old
  // replies as if they answered the message just sent.
  waits.length = 0;

  for (const afterSeq of ["41", 41.5, -2, true]) {
    await assert.rejects(
      waitSession(host, caller, { sessionId: "s2", afterSeq }, signal),
      /afterSeq must be an integer/,
    );
  }

  await assert.rejects(
    waitSession(host, caller, { sessionId: "s2", timeoutSeconds: "60" }, signal),
    /timeoutSeconds must be a number/,
  );
  assert.equal(waits.at(-1), undefined, "a refused wait never reaches dsh");
  await waitSession(
    host,
    caller,
    { sessionId: "s2", afterSeq: null, timeoutSeconds: null },
    signal,
  );
  assert.deepEqual(
    waits.at(-1),
    { sessionId: "s2", timeoutMs: 30_000, maxMessages: 50 },
    "null reads as not given",
  );
  await waitSession(host, caller, { sessionId: "s2", afterSeq: -0 }, signal);
  // The stand-in recorded the request waitSession built.
  assert.ok(Object.is(waits.at(-1)?.afterSeq, 0), "-0 goes to dsh as 0");
  await waitSession(host, caller, { sessionId: "s2", afterSeq: -1 }, signal);
  assert.equal(waits.at(-1)?.afterSeq, -1, "-1 is dsh's own 'from the start'");

  // The output is bounded: the newest replies are kept up to the budget, the oldest kept one is
  // cut short, and a line says older ones were left out.
  records = [
    record(53, [{ type: "text", text: "c".repeat(10_000) }]),
    record(52, [{ type: "text", text: "b".repeat(10_000) }]),
    record(51, [{ type: "text", text: "a".repeat(10_000) }]),
  ];
  const long = (await waitSession(host, caller, { sessionId: "s2" }, signal)).split("\n");
  assert.deepEqual(
    [long[1], long[2], long[3]?.length, long[4], long[5]?.length, long.length],
    [
      "(older replies left out)",
      "--- reply at seq 52 ---",
      6000 + "… (reply cut short)".length,
      "--- reply at seq 53 ---",
      10_000,
      6,
    ],
    "16,000 characters of reply text at most, the newest whole",
  );
  // A cut that lands inside an emoji drops the half it would have left behind.
  records = [record(55, [{ type: "text", text: `${"d".repeat(15_999)}😀 tail` }])];
  const emoji = (await waitSession(host, caller, { sessionId: "s2" }, signal)).split("\n")[2];
  assert.equal(emoji, `${"d".repeat(15_999)}… (reply cut short)`, "no lone surrogate at the cut");
  records = [record(60, [{ type: "text", text: "latest" }])];
  truncated = true;
  assert.ok(
    (await waitSession(host, caller, { sessionId: "s2" }, signal)).includes(
      "(older replies left out)\n--- reply at seq 60 ---",
    ),
    "dsh's own cut at 50 messages is reported the same way",
  );

  // Through the bridge, a failed call of the bridge's own answers with the message alone. Only a
  // failure that is not the caller's argument reaches the log, with its stack.
  const logLines: Array<string> = [];

  const live: RpcEnv = {
    ...env,
    prompt: (a) => promptSession(host, caller, a, signal),
    log: (_level, line) => void logLines.push(line),
  };

  /** The result of a prompt_session call through handleRpc. */
  const callPrompt = async (args: Record<string, string>) =>
    rpcResult(
      await handleRpc(
        {
          jsonrpc: "2.0",
          id: 63,
          method: "tools/call",
          params: { name: "prompt_session", arguments: args },
        },
        live,
      ),
    );

  const refused = await callPrompt({ sessionId: "s2", prompt: " " });
  assert.deepEqual(
    [refused.isError, rowsOf(refused.content, { text: "string" })[0]?.text],
    [true, "prompt_session needs a non-empty prompt"],
    "a refused argument answers with its message, no stack",
  );
  assert.deepEqual(logLines, [], "and is not logged");
  const unknown = await callPrompt({ sessionId: "gone", prompt: "x" });
  assert.deepEqual(
    [unknown.isError, rowsOf(unknown.content, { text: "string" })[0]?.text],
    [true, 'session "gone" not found'],
    "dsh's own error answers with its message too",
  );
  assert.equal(logLines.length, 1, "but is logged");
  assert.match(logLines[0] ?? "", /prompt_session failed: Error: session "gone" not found\n\s+at /);
  console.log("prompt-session ok");
}

// prompt_session switches the target's model (#278): on the target's own agent, after the cursor
// and before the message, filled from the current route where the call leaves a part out, and only
// once dsh's checks pass. A refused route selects nothing and sends nothing.
{
  const calls: Array<string> = [];
  const selected: Array<unknown> = [];

  type Route = { provider: string; model: string; reasoningEffort?: string };

  let current: Route | undefined;

  // The fake follows its own select, as dsh's projection does, so each call sees the last one's route.
  const target = fakeAgent({
    model: {
      select: (r) => {
        calls.push("select");
        selected.push(r);
        current = r;
      },
      current: () => current,
    },
  });

  // A stand-in for the controller and llm methods prompt_session reads.
  const host: Parameters<typeof promptSession>[0] = {
    sessionController: fakeSessionController({
      state: async () => {
        calls.push("state");

        return { cursor: 41, running: false, queue: [], pendingInput: [] };
      },
      resolveAgent: async () => {
        calls.push("resolve");

        return { agent: target };
      },
      prompt: async () => void calls.push("prompt"),
    }),
    llm: fakePluginContext({
      llm: {
        listProviders: () => [{ id: "openai-codex" }, { id: "claude-code" }],
        listModels: async (p) =>
          p === "openai-codex"
            ? [{ id: "gpt-a" }, { id: "gpt-b" }, { id: "gpt-broken" }]
            : [{ id: "claude-opus-5-5" }],
        resolveCallConfig: async (c) => {
          if (c.model === "gpt-b" && c.reasoningEffort === "xhigh") {
            throw Object.assign(
              new Error('model "gpt-b" does not support reasoning effort "xhigh"'),
              {
                code: "UNSUPPORTED_REASONING_EFFORT",
              },
            );
          }

          if (c.model === "gpt-broken") {
            throw Object.assign(new Error("adapter down"), { code: "PROVIDER_ERROR" });
          }

          return c;
        },
      },
    }).llm,
  };

  // The calling agent's session is s1.
  const caller = fakeAgent({
    id: asSessionId("a"),
    session: fakeSession({ header: { id: asSessionId("s1") } }),
  });

  const signal = new AbortController().signal;

  /** One prompt_session call into s2 with the route arguments given. */
  const send = (route: Record<string, string>) =>
    promptSession(host, caller, { sessionId: "s2", prompt: "next step", ...route }, signal);

  const line = (on: string) => `sent to session s2 (queue) on ${on}; afterSeq 41`;

  current = { provider: "openai-codex", model: "gpt-a", reasoningEffort: "medium" };
  assert.equal(
    await send({ provider: "claude-code", model: "claude-opus-5-5", reasoningEffort: "high" }),
    line("claude-code/claude-opus-5-5 at high effort"),
  );
  assert.deepEqual(
    calls,
    ["state", "resolve", "select", "prompt"],
    "cursor first, then the agent, route before the message",
  );
  assert.equal(
    await send({ model: "claude-opus-5-5" }),
    line("claude-code/claude-opus-5-5 at high effort"),
    "the same model named again keeps its effort",
  );
  assert.equal(
    await send({ reasoningEffort: "low" }),
    line("claude-code/claude-opus-5-5 at low effort"),
    "an effort alone keeps the session's model",
  );
  assert.equal(
    await send({ provider: "openai-codex", model: "gpt-b" }),
    line("openai-codex/gpt-b"),
    "a different model without an effort runs at its own default",
  );
  assert.equal(
    await send({ model: "gpt-a", provider: "", reasoningEffort: "" }),
    line("openai-codex/gpt-a"),
    "a model alone keeps the provider, and empty strings count as not given",
  );
  current = { provider: "openai-codex", model: "gpt-hidden" };
  assert.equal(
    await send({ reasoningEffort: "high" }),
    line("openai-codex/gpt-hidden at high effort"),
    "a model dsh does not list still takes an effort while the session stays on it",
  );
  assert.deepEqual(selected, [
    { provider: "claude-code", model: "claude-opus-5-5", reasoningEffort: "high" },
    { provider: "claude-code", model: "claude-opus-5-5", reasoningEffort: "high" },
    { provider: "claude-code", model: "claude-opus-5-5", reasoningEffort: "low" },
    { provider: "openai-codex", model: "gpt-b" },
    { provider: "openai-codex", model: "gpt-a" },
    { provider: "openai-codex", model: "gpt-hidden", reasoningEffort: "high" },
  ]);

  calls.length = 0;
  await assert.rejects(
    send({ provider: "openai-codex", model: "gpt-z" }),
    /^Error: openai-codex\/gpt-z is not a model dsh offers; nothing was sent$/,
  );
  await assert.rejects(
    send({ provider: "nobody", model: "gpt-a" }),
    /nobody\/gpt-a is not a model dsh offers/,
  );
  await assert.rejects(
    send({ model: "claude-opus-5-5" }),
    /openai-codex\/claude-opus-5-5 is not a model dsh offers; name its provider if it is another provider's model; nothing was sent$/,
    "a model alone is looked up under the session's provider, and the refusal says so",
  );
  await assert.rejects(
    send({ model: "gpt-b", reasoningEffort: "xhigh" }),
    /does not support reasoning effort "xhigh"; nothing was sent$/,
  );
  await assert.rejects(
    send({ model: "gpt-broken" }),
    /^Error: adapter down$/,
    "a failure that is not the caller's goes back as itself",
  );
  await assert.rejects(send({ provider: "claude-code" }), /needs a model with a provider/);
  await assert.rejects(
    promptSession(host, caller, { sessionId: "s2", prompt: "x", reasoningEffort: 5 }, signal),
    /prompt_session reasoningEffort must be a string/,
    "a wrong type is refused, never sent on the old route",
  );
  current = undefined;
  await assert.rejects(send({ reasoningEffort: "high" }), /has no model yet/);
  assert.deepEqual(
    calls.filter((c) => c !== "state" && c !== "resolve"),
    [],
    "a refused route selects nothing and sends nothing",
  );
  // Through the bridge: the caller's mistake is answered without a log line, any other failure is
  // logged as well.
  const logged: Array<string> = [];
  current = { provider: "openai-codex", model: "gpt-a" };

  // The shared test env with this host's prompt_session and a log that records.
  const rpc: RpcEnv = {
    ...env,
    prompt: (a) => promptSession(host, caller, a, signal),
    log: (_level, msg) => void logged.push(msg),
  };

  /** One tools/call of prompt_session into s2 through handleRpc; answers whether it failed. */
  const call = async (model: string) =>
    rpcResult(
      await handleRpc(
        {
          jsonrpc: "2.0",
          id: 90,
          method: "tools/call",
          params: { name: "prompt_session", arguments: { sessionId: "s2", prompt: "x", model } },
        },
        rpc,
      ),
    ).isError === true;

  assert.equal(await call("gpt-z"), true);
  assert.deepEqual(logged, [], "an unknown model is the caller's mistake: no log line");
  assert.equal(await call("gpt-broken"), true);
  assert.equal(logged.length, 1, "an adapter failure is logged");
  console.log("prompt-session-route ok");
}

// The bridge key: only the exact key passes; a near miss, a repeated header or none is refused.
assert.equal(keyMatches("k3y-abc", "k3y-abc"), true);

for (const h of ["k3y-abd", "k3y-ab", "k3y-abcd", "", undefined, ["k3y-abc", "k3y-abc"]]) {
  assert.equal(keyMatches(h, "k3y-abc"), false, JSON.stringify(h));
}

console.log("bridge-key ok");

// A call no dsh turn takes (Claude working on its own between prompts) runs here, and its picture
// goes back as a picture. It went back as the JSON of dsh's reference to it.
{
  const pictures = {
    name: "read_image",
    description: "",
    parameters: {},
    output: {
      render: (): JsonValue => [
        { type: "text", text: "a.png" },
        { type: "image", attachment: { attachmentId: "sha256:a", mediaType: "image/png" } },
        { type: "image", attachment: { attachmentId: "sha256:gone", mediaType: "image/png" } },
      ],
    },
    execute: async () => ({}),
  } satisfies ToolSchema & DshTool;

  const reply = await handleRpc(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_image", arguments: {} } },
    {
      ...env,
      tools: { getAll: () => [pictures], get: () => pictures },
      attachments: {
        readImage: async (ref) => {
          if (ref.attachmentId === "sha256:gone") {
            throw new Error("gone");
          }

          return { data: new Uint8Array([1, 2, 3]), ref };
        },
      },
    },
  );

  assert.deepEqual(reply?.result, {
    content: [
      {
        type: "text",
        text: "a.png\n[1 image of this result could not be loaded and is not shown.]",
      },
      { type: "image", data: "AQID", mimeType: "image/png" },
    ],
  });
  console.log("bridge image ok");
}
