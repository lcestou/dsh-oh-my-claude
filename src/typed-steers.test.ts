// Offline self-check: bun src/typed-steers.test.ts. The mark a person's mid-turn message carries,
// and the transcript rows it is read back from. Row shapes copied from Claude Code 2.1.333
// transcripts (2026-12-01).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { TYPED_META, isTypedSteerUuid, relayedNotTyped, typedSteerUuid } from "./typed-steers.js";
import { typedMessagesOf } from "./transcript.js";

// A marked uuid is a v4 uuid the check knows; plain random ones never read as marked.
for (let i = 0; i < 1000; i++) {
  const u = typedSteerUuid();

  assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(isTypedSteerUuid(u));
  assert.equal(isTypedSteerUuid(randomUUID()), false);
}

assert.notEqual(typedSteerUuid(), typedSteerUuid(), "each call is a fresh uuid");

assert.equal(isTypedSteerUuid(undefined), false);

/** A `queued_command` attachment row as Claude Code writes one for a stdin line with `uuid`. */
const queued = (uuid: string, prompt: unknown) => ({
  type: "attachment",
  uuid: randomUUID(),
  attachment: {
    type: "queued_command",
    prompt,
    source_uuid: uuid,
    delivery_id: randomUUID(),
    commandMode: "prompt",
  },
});

const text = (t: string) => ({ type: "text", text: t });

// The person's message, written with a marked uuid, reads back; image blocks give no words.
assert.deepEqual(
  typedMessagesOf(queued(typedSteerUuid(), [text("is it safe?"), { type: "image", source: {} }])),
  ["is it safe?"],
);

// A dsh notice written the same way but unmarked does not.
assert.deepEqual(
  typedMessagesOf(queued(randomUUID(), [text("background job bash-1 finished")])),
  [],
);

// A marked line with no words (an image alone with its copy lost) gives nothing to show.
assert.deepEqual(typedMessagesOf(queued(typedSteerUuid(), [text("  ")])), []);

// A tool result row whose reply carried the person's messages in `_meta`.
const result = {
  type: "user",
  uuid: randomUUID(),
  message: {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }],
  },
  mcpMeta: { _meta: { [TYPED_META]: ["first", "", "second"] } },
};

assert.deepEqual(typedMessagesOf(result), ["first", "second"]);

assert.deepEqual(typedMessagesOf({ ...result, mcpMeta: { _meta: { other: ["x"] } } }), []);

assert.deepEqual(typedMessagesOf({ type: "assistant" }), []);

// Which mid-turn lines go out `isSynthetic`: anything a producer sent, never the person's, and not a
// message with no source (unknown stays as it was).
assert.equal(relayedNotTyped({ kind: "user" }), false);

assert.equal(relayedNotTyped({ kind: "agent-message" }), true);

assert.equal(relayedNotTyped({ kind: "runtime-context" }), true);

assert.equal(relayedNotTyped({}), false);

assert.equal(relayedNotTyped(undefined), false);

// A relayed line marked `isSynthetic` comes back as a meta row with an unclassified origin
// (2.1.333, probed 2026-12-01); its plain uuid keeps it out of the person's messages.
assert.deepEqual(
  typedMessagesOf({
    ...queued(randomUUID(), [text("chunk done")]),
    attachment: {
      ...queued(randomUUID(), [text("chunk done")]).attachment,
      origin: { kind: "unclassified" },
      isMeta: true,
    },
  }),
  [],
);

console.log("typed-steers: ok");
