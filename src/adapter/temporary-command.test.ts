// /temporary: flips a session's mark, and says in the page's language what the mark does and that a
// dsh restart drops it, since the set lives in memory and the next process would keep a transcript.
import { strict as assert } from "node:assert";
import { ClaudeCodeAdapter, Config } from "../adapter.js";
import { asSessionId } from "../dsh.js";
import type { OptionalServices } from "../dsh.js";
import { serverText, setClientLocale } from "../locale.js";
import { fakeAgent, fakePluginContext } from "../test-context.js";

type Handler = Parameters<OptionalServices["commands"]["register"]>[0]["handler"];

let handler: Handler | undefined;

const adapter = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));

adapter.registerTemporaryCommand({
  register: (d: { handler: Handler }) => {
    handler = d.handler;

    return () => {};
  },
  find: () => undefined,
});

/** One /temporary line, as dsh's command menu sends it. */
const run = () => {
  assert.ok(handler);

  const reply = handler({
    agent: fakeAgent({ id: asSessionId("temporary-session") }),
    rawInput: "",
    attachments: [],
    signal: new AbortController().signal,
  });

  assert.ok(!("then" in reply), "the handler answers at once");

  return reply.text ?? "";
};

const on = run();

assert.equal(adapter.temporary.has("temporary-session"), true);

assert.match(on, /restart turns this off/, "the mark's end is said when it is set");

assert.equal(run(), serverText("temporaryOff"));

assert.equal(adapter.temporary.has("temporary-session"), false);

setClientLocale("zh");

assert.match(run(), /\p{Script=Han}/u);

assert.match(run(), /\p{Script=Han}/u);

setClientLocale(undefined);

console.log("temporary-command ok");
