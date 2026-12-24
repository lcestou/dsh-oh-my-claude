// The access a turn runs under comes from dsh's own services, not only from the line dsh puts in the
// messages. After a restart that line can be missing: it stood in the cut turn, whose messages are
// Claude's already, and a session on full access then ran a turn in acceptEdits with every command
// rejected in the name of a person who was never asked.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MessageId } from "@deepseek-ai/dsh-llm";
import { ADAPTER_CURRENT, asSessionId } from "../dsh.js";
import type { Session, SessionEvent } from "../dsh.js";
import {
  fakeAgent,
  fakeClaudeProcess,
  fakePluginContext,
  fakeSession,
  userTurn,
} from "../test-context.js";
import { accessOf } from "./access.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { WAKE_TEXT, noticeSource } from "./turn.js";
import { registryKey } from "./types.js";

// A named preset is judged by its settings.
assert.equal(accessOf({}), undefined);

assert.equal(accessOf({ preset: "read-only" }), "read-only");

assert.equal(
  accessOf({ preset: "auto", sandbox: "danger-full-access", approval: "ask" }),
  "danger-full-access",
);

for (const preset of ["custom", "renamed"]) {
  assert.equal(accessOf({ preset }), "workspace-write", "settings unknown");
  assert.equal(accessOf({ preset, sandbox: "read-only", approval: "never" }), "read-only");
  assert.equal(
    accessOf({ preset, sandbox: "danger-full-access", approval: "ask" }),
    "workspace-write",
  );
  assert.equal(
    accessOf({ preset, sandbox: "danger-full-access", approval: "never" }),
    "danger-full-access",
  );
}

/** What dsh holds per session; a test sets it before the turn. */
const shields = new Map<string, { mode: string; policy: "ask" | "never"; preset: string }>();

const full = { mode: "danger-full-access", policy: "never", preset: "danger-full-access" } as const;

/** One user message as dsh's log and its requests carry it. */
const message = (id: string, text: string, source: { kind: "user" }) => ({
  id: MessageId(id),
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  source,
});

const prompt = message("u-old", "build it", { kind: "user" });

const context = message(
  "ctx-old",
  "Current DSH file policy: danger-full-access.\n\nApproval prompts are disabled in this session",
  { kind: "user" },
);

const notice = {
  ...prompt,
  id: MessageId("wake-1"),
  content: [{ type: "text" as const, text: WAKE_TEXT }],
  source: noticeSource(WAKE_TEXT, false),
};

const events: Array<SessionEvent> = [
  { type: "turn/start", seq: 0, time: 0, data: { turn: 1 } },
  { type: "user/message", seq: 1, time: 0, data: prompt },
  { type: "user/message", seq: 2, time: 0, data: context },
  { type: "turn/end", seq: 3, time: 0, data: { turn: 1, reason: { kind: "interrupted" } } },
  { type: "turn/start", seq: 4, time: 0, data: { turn: 2 } },
  { type: "user/message", seq: 5, time: 0, data: notice },
];

/** The shield dsh holds for a session, or a throw as its services give for one they do not know. */
const shieldOf = (session: Session) => {
  const shield = shields.get(String(session.id));

  if (!shield) {
    throw new Error("unknown session");
  }

  return shield;
};

const ctx = fakePluginContext({
  on() {},
  sessions: { get: (id) => fakeSession({ id, snapshotEvents: () => events }) },
  agents: { get: () => undefined },
  approval: {
    request: async () => "rejected",
    overrideOf: (session: Session) => shieldOf(session).policy,
  },
});

/** An adapter with dsh's services mounted, whose state and CLI are throwaways. */
const mount = (config: Parameters<typeof Config>[0] = {}) => {
  const adapter = new ClaudeCodeAdapter(ctx, Config({ command: "/nonexistent/claude", ...config }));
  adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-access-"));

  return Object.assign(adapter, {
    shieldReady: Promise.resolve(),
    permissionPresets: { current: (s: Session) => shieldOf(s).preset },
    sandboxPolicy: {
      resolve: ({ session }: { session: Session }) => ({ mode: shieldOf(session).mode }),
    },
  });
};

const adapter = mount();

/** The mode the first turn after a restart runs in, its messages those of the cut turn and the notice. */
const modeAfterRestart = async (id: string, on: ClaudeCodeAdapter = adapter) => {
  const proc = fakeClaudeProcess({ kill() {} });
  proc.hasTurnOutput = () => true;
  proc.cutTurn = true;
  on.processes.set(registryKey(on.providerId, id), proc);

  const cont = on.continuationFor({
    ...userTurn(id),
    sessionId: asSessionId(id),
    messages: [prompt, context, notice],
  });

  assert.deepEqual(
    cont.options.messages?.map((m) => m.id),
    ["wake-1"],
    "the rest is Claude's already",
  );
  on.processes.delete(registryKey(on.providerId, id));

  return (await on.prepare(cont.options)).spec.mode;
};

shields.set("full", full);

assert.equal(await modeAfterRestart("full"), "bypassPermissions", "full access stays full access");

// Nobody was asked, so Claude does not read that a person said no.
{
  const answer = await adapter.decide({
    toolName: "Bash",
    input: { command: "ls" },
    request: { subtype: "can_use_tool" },
    toolUseId: "tu",
    agent: fakeAgent({ session: fakeSession({ id: asSessionId("full") }) }),
    signal: new AbortController().signal,
    accessMode: "workspace-write",
  });

  assert.ok(answer.behavior === "deny");
  assert.match(answer.message, /nobody was asked/);
}

// A title or a compaction runs beside the session: it names no access, and what the session's own
// turn found is what the next answer falls back on.
{
  await adapter.prepare({ ...userTurn("full"), messages: [context, prompt] });
  await adapter.prepare({ ...userTurn("full"), purpose: "session-title" });
  assert.equal(adapter.accessModes.get("full"), "danger-full-access");
  assert.ok(adapter.approvalsOff.has("full"));
}

// Narrowed while dsh was down: the messages, had they come along, would still say full access.
shields.set("narrowed", { mode: "read-only", policy: "ask", preset: "read-only" });

assert.equal(await modeAfterRestart("narrowed"), "plan");

assert.equal(
  (await adapter.prepare({ ...userTurn("narrowed"), messages: [context, prompt] })).spec.mode,
  "plan",
  "dsh's service is believed over an older line in the messages",
);

// A preset that was renamed or removed reads "custom"; its settings are what they were.
shields.set("renamed", { ...full, preset: "custom" });

assert.equal(await modeAfterRestart("renamed"), "bypassPermissions");

shields.set("careful", { mode: "danger-full-access", policy: "ask", preset: "custom" });

assert.equal(await modeAfterRestart("careful"), "acceptEdits");

// A subagent's session has a shield of its own.
shields.set("child", { mode: "workspace-write", policy: "never", preset: "custom" });

assert.equal(await modeAfterRestart("child"), "acceptEdits");

// A pinned mode is the pin on every shield.
assert.equal(await modeAfterRestart("full", mount({ permissionMode: "plan" })), "plan");

// An account or box mount is not handed dsh's services and borrows them.
{
  const second = new ClaudeCodeAdapter(ctx, Config({ command: "/nonexistent/claude" }));
  Object.assign(globalThis, { [ADAPTER_CURRENT]: new Map([["claude-code", adapter]]) });
  assert.equal(second.sandboxPolicy, undefined);
  assert.equal(await modeAfterRestart("full", second), "bypassPermissions");
  Reflect.deleteProperty(globalThis, ADAPTER_CURRENT);
}

// The service comes up while the turn waits; and nobody can answer for a session: read-only.
{
  const late = mount();
  const { sandboxPolicy } = late;
  let up = () => {};

  Object.assign(late, {
    sandboxPolicy: undefined,
    permissionPresets: undefined,
    shieldReady: new Promise<void>((resolve) => {
      up = resolve;
    }),
  });
  const mode = modeAfterRestart("full", late);
  Object.assign(late, { sandboxPolicy });
  up();
  assert.equal(await mode, "bypassPermissions", "waited for");
  assert.equal(await modeAfterRestart("unknown", late), "plan", "never a wider guess");
}

// A side question starts the Claude of a session dsh has unloaded, from its last turn's messages.
// The access they name is of that day; nobody can say what it is now.
{
  let mode: string | undefined;

  adapter.acquire = async (options) => {
    ({ mode } = (await adapter.prepare(options)).spec);

    throw new Error("far enough");
  };

  adapter.lastTurnOptions.set("unloaded", {
    ...userTurn("unloaded"),
    sessionId: asSessionId("unloaded"),
    messages: [context, prompt],
  });
  await adapter.revive("unloaded");
  assert.equal(mode, "plan");
}

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("access ok");

process.exit(0);
