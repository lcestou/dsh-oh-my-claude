// Session titles from the one-shot path reach dsh cleaned. dsh names the session after the first
// non-empty line of the answer, and Haiku now and then answers its JSON-framed input in JSON or
// inside a code fence: six sessions on one box were named `{"title":"…"}` or "```json".
import assert from "node:assert/strict";
import type { StreamChunk } from "@deepseek-ai/dsh-llm";
import { ClaudeCodeAdapter, Config } from "../adapter.js";
import { asSessionId } from "../dsh.js";
import { cleanTitle } from "./cli.js";
import { tempDir } from "../test-tmp.js";
import { fakePluginContext, fakeSession, userTurn } from "../test-context.js";

assert.equal(cleanTitle('{"title":"Mailchimp segment change"}'), "Mailchimp segment change");

assert.equal(cleanTitle('```json\n{"title": "Fix the bridge"}\n```'), "Fix the bridge");

assert.equal(cleanTitle("```text\nGreeting\n```"), "Greeting");

assert.equal(cleanTitle("```\nGreeting\n```"), "Greeting");

assert.equal(cleanTitle("  Plain title  "), "Plain title", "a plain title is only trimmed");

assert.equal(cleanTitle("{not json"), "{not json", "text that is not JSON is left alone");

assert.equal(cleanTitle('{"name":"x"}'), '{"name":"x"}', "JSON without a title is left alone");

assert.equal(cleanTitle("Use `bun` here"), "Use `bun` here", "inline code stays");

assert.equal(cleanTitle(""), "");

/** The adapter with its one-shot replaced by `chunks`, and the text and finish stream() answers. */
const titleFrom = async (chunks: Array<StreamChunk>) => {
  const a = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, logger: { info() {}, warn() {} } }),
    Config({}),
  );

  a.stateDir = tempDir("omc-session-title-");
  a.oneShot = async function* () {
    yield* chunks;
  };

  const out: Array<StreamChunk> = [];

  for await (const c of a.stream({
    provider: "claude-code",
    model: "m",
    messages: [],
    sessionId: asSessionId("s1"),
    purpose: "session-title",
  })) {
    out.push(c);
  }

  const text = out.map((c) => (c.type === "text-delta" ? c.text : "")).join("");

  return { text, out };
};

/** The chunks a one-shot sends for an answer of `parts`, after a reasoning block at index 0. */
const answer = (...parts: Array<string>): Array<StreamChunk> => [
  { type: "block-start", index: 0, blockType: "reasoning" },
  { type: "reasoning-delta", index: 0, text: "thinking" },
  { type: "block-end", index: 0, block: { type: "reasoning", text: "thinking" } },
  { type: "block-start", index: 1, blockType: "text" },
  ...parts.map((text): StreamChunk => ({ type: "text-delta", index: 1, text })),
  { type: "block-end", index: 1, block: { type: "text", text: parts.join("") } },
  { type: "finish", reason: { kind: "stop" } },
];

{
  const { text, out } = await titleFrom(answer('{"title":', '"Babysit issue"}'));
  assert.equal(text, "Babysit issue", "a JSON answer reaches dsh as its title");
  assert.deepEqual(out.at(-1), { type: "finish", reason: { kind: "stop" } });
  const indexes = out.flatMap((c) => ("index" in c ? [c.index] : []));
  assert.equal(new Set(indexes).size, 1, "one block goes out, so no index is reused");
  assert.equal(
    out.some((c) => c.type === "reasoning-delta"),
    false,
    "the call's own blocks are not passed on",
  );
}

assert.equal((await titleFrom(answer("```json\n", "Fence title\n```"))).text, "Fence title");

assert.equal((await titleFrom(answer("Plain title"))).text, "Plain title");

{
  const failed: StreamChunk = {
    type: "finish",
    reason: { kind: "error", failure: { message: "boom", code: "PROVIDER_ERROR" } },
  };

  const { text, out } = await titleFrom([failed]);
  assert.equal(text, "", "a failed call sends no text");
  assert.deepEqual(out, [failed], "and its own finish");

  const partial = await titleFrom([
    { type: "block-start", index: 0, blockType: "text" },
    { type: "text-delta", index: 0, text: '{"title":"Half' },
    failed,
  ]);

  assert.equal(partial.text, "", "text that arrived before a failure is not sent");
  assert.deepEqual(partial.out, [failed]);
}

{
  // titleModel "": the title is asked of the model the session runs on, not of the live process,
  // whose generate_session_title always answers with the CLI's own small model.
  const request = {
    ...userTurn("s2", "hello", { model: "claude-session-model" }),
    purpose: "session-title" as const,
  };

  const own = new ClaudeCodeAdapter(
    fakePluginContext({ on() {}, logger: { info() {}, warn() {} } }),
    Config({ titleModel: "" }),
  );

  own.stateDir = tempDir("omc-session-title-own-");
  let asked = false;

  own.titleFromCli = async () => {
    asked = true;

    return "From the live process";
  };

  own.oneShot = async function* () {
    yield* answer("From the session model");
  };

  const text: Array<string> = [];

  for await (const c of own.stream(request)) {
    text.push(c.type === "text-delta" ? c.text : "");
  }

  assert.equal(asked, false, "the live process is not asked");
  assert.equal(text.join(""), "From the session model");

  /** The `--model` the adapter would hand the CLI for this title request. */
  const modelOf = async (adapter: ClaudeCodeAdapter) => {
    const { args } = await adapter.prepare(request);

    return args[args.indexOf("--model") + 1];
  };

  assert.equal(await modelOf(own), "claude-session-model");

  const fixed = new ClaudeCodeAdapter(fakePluginContext({ on() {} }), Config({}));
  fixed.stateDir = tempDir("omc-session-title-fixed-");
  assert.equal(await modelOf(fixed), "haiku", "a named titleModel still wins");
}

{
  // The skill report borrows titleModel too. Empty, it runs on the session's own model: the pick
  // its next request will use, else the one its last request ran on.
  const session = (provider: string, model: string) =>
    fakeSession({
      snapshotEvents: () => [
        { type: "model/selection", seq: 0, time: 0, data: { provider, model } },
      ],
      requestHeader: () => ({
        version: 1,
        config: { provider: "claude-code", model: "claude-ran" },
      }),
    });

  /** The report's model for a session that picked `provider` and `model` and has no live process. */
  const reportModel = (titleModel: string, provider: string, model: string) =>
    new ClaudeCodeAdapter(
      fakePluginContext({ on() {}, sessions: { get: () => session(provider, model) } }),
      Config({ titleModel }),
    ).skillReportModel("s3");

  assert.equal(reportModel("", "claude-code", "claude-picked"), "claude-picked");
  assert.equal(reportModel("", "deepseek", "other"), "claude-ran", "another provider's model");
  assert.equal(reportModel("haiku", "claude-code", "claude-picked"), "haiku");
}

console.log("session-title ok");
