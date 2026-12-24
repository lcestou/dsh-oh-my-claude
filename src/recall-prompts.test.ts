// Offline self-check: bun src/recall-prompts.test.ts. Which logged messages recall offers, and how a
// transcript prompt loses the plugin's image note. Shapes copied from a real dsh 0.2.3 log and a
// Claude Code 2.1.332 transcript (2026-11-30).
import assert from "node:assert/strict";
import { attachmentNotes } from "./adapter/prompt.js";
import {
  promptsOfEvents,
  sessionPrompts,
  storedCallIds,
  withoutImageNotes,
} from "./recall-prompts.js";
import type { LogReader } from "./recall-prompts.js";

/** One logged `user/message` from the given source with the given blocks. */
const msg = (kind: string, ...content: Array<Record<string, unknown>>) => ({
  type: "user/message",
  data: { source: { kind }, content },
});

const text = (t: string) => ({ type: "text", text: t });
const image = { type: "image", attachment: { attachmentId: "sha256:ab" } };

const events = [
  msg("user", text("first")),
  { type: "assistant/message", data: {} },
  msg("skill-catalog", text("<system-reminder>\nA skill is")),
  // The case the transcript lost: a pasted image with words, sent mid-turn.
  msg("user", image, text("is this safe?")),
  msg("subagent-settled", text("Background subagent x finished")),
  msg("plugin:dsh-oh-my-claude", text("[Oh My Claude] dsh restarted")),
  // An image alone has nothing to put back in the box.
  msg("user", image),
  msg("user", text("/ship ")),
];

// Newest first, the person's own prompts only, the image prompt's words as typed.
assert.deepEqual(
  promptsOfEvents(events).map((p) => p.text),
  ["/ship ", "is this safe?", "first"],
);

// Each carries the time dsh logged it; an event without one reads 0.
assert.deepEqual(
  promptsOfEvents([
    { ...msg("user", text("timed")), time: 1_794_952_464_011 },
    msg("user", text("bare")),
  ]),
  [
    { text: "bare", time: 0 },
    { text: "timed", time: 1_794_952_464_011 },
  ],
);

// A log that cannot be opened (a bare transcript id) answers nothing, so the route falls back.
const missing: LogReader = {
  open: () => Promise.reject(new Error("SessionPersistenceNotFoundError")),
};

assert.deepEqual(await sessionPrompts(missing, "6127f016"), []);

// It opens for `read`, never `write`, and closes the handle after.
let access = "";
let closed = false;

const store: LogReader = {
  open: (_id, a) => {
    access = a;

    return Promise.resolve({
      read: () => Promise.resolve({ events }),
      close: () => {
        closed = true;

        return Promise.resolve();
      },
    });
  },
};

assert.deepEqual(
  (await sessionPrompts(store, "s")).map((p) => p.text),
  ["/ship ", "is this safe?", "first"],
);

assert.equal(access, "read");

assert.equal(closed, true);

// The transcript adds what only a terminal typed. A turn the log holds, as the person's prompt
// (an image prompt, with the plugin's note after it) or under another source (a dsh notice the CLI
// took as a prompt), and the CLI's interrupt echo all stay out. Newest first across both.
const logged = [
  { ...msg("user", text("look")), time: 10 },
  {
    type: "assistant/message",
    time: 12,
    data: { message: { content: [{ type: "tool-call", id: "toolu_logged", name: "bash" }] } },
  },
  { ...msg("tool-jobs", text("background job bash-1 finished")), time: 20 },
  { ...msg("user", text("later")), time: 40 },
];

const turn = (id: string, time: number, t: string) => ({
  id,
  time,
  content: [{ type: "text" as const, text: t }],
  steps: [],
});

/** One answering step that made a single tool call, `call`. */
const step = (call: string) => ({
  msgId: undefined,
  id: `s-${call}`,
  model: undefined,
  time: 0,
  content: [],
  calls: [{ id: call, name: "Bash", arguments: {} }],
  results: new Map(),
});

const both: LogReader = {
  open: () =>
    Promise.resolve({
      read: () => Promise.resolve({ events: logged }),
      close: () => Promise.resolve(),
    }),
};

assert.deepEqual(
  await sessionPrompts(both, "s", [
    turn(
      "t1",
      11,
      `look\n\n[Image "a.png" (sha256:${"0".repeat(64)}): the copy shown above is saved at "/x".]\n[image]`,
    ),
    turn("t2", 21, "background job bash-1 finished"),
    turn("t3", 30, "typed in a terminal"),
    turn("t4", 31, "[Request interrupted by user]"),
    // A turn dsh ran whose prompt reads differently in the transcript: one of its tool calls is in
    // the log, so it is not a terminal turn either.
    {
      ...turn("t5", 41, "(see attached)"),
      steps: [step("toolu_logged")],
    },
    // A terminal turn's calls are new to the log.
    {
      ...turn("t6", 42, "terminal with a tool"),
      steps: [step("toolu_new")],
    },
  ]),
  [
    { text: "terminal with a tool", time: 42 },
    { text: "later", time: 40 },
    { text: "typed in a terminal", time: 30 },
    { text: "look", time: 10 },
  ],
);

// A log with no prompt of the person's answers nothing, so the caller folds the transcript.
const quiet: LogReader = {
  open: () =>
    Promise.resolve({
      read: () => Promise.resolve({ events: [msg("skill-catalog", text("x"))] }),
      close: () => Promise.resolve(),
    }),
};

assert.deepEqual(await sessionPrompts(quiet, "s", [turn("t1", 1, "terminal")]), []);

// Tool-call ids come from assistant messages only, by block type.
assert.deepEqual(
  [
    ...storedCallIds([
      {
        type: "assistant/message",
        data: {
          message: {
            content: [
              { type: "tool-call", id: "toolu_a" },
              { type: "text", text: "toolu_b" },
            ],
          },
        },
      },
      { type: "user/message", data: { content: [{ type: "tool-call", id: "toolu_c" }] } },
    ]),
  ],
  ["toolu_a"],
);

// The transcript fallback: the note the plugin wrote and the fold's `[image]` line both go.
const sha = "a0e12ac038b85d09989d5303ca1dcfda743a17a89c5798719d8abed067aa3318";

assert.equal(
  withoutImageNotes(
    `this is cool look\n\n[Image "image.png" (sha256:${sha}): the copy shown above is saved at "/x/${sha}.png" (image/png, 984x554px). Read that path with your file tools when it is needed again, and copy it to a writable location before modifying it.]\n[image]`,
  ),
  "this is cool look",
);

// The oversize form, and a name-less image.
assert.equal(
  withoutImageNotes(
    `look\n\n[Image (sha256:${sha}): not shown inline, it is over 2000px on a side.]\n[image]`,
  ),
  "look",
);

// Brackets a person typed stay.
// A file name may hold a quote; the note the prompt builder writes for it still comes off whole.
{
  const attachmentId = `sha256:${"a".repeat(64)}`;

  const note = attachmentNotes(
    [
      {
        role: "user",
        content: [
          {
            type: "image",
            attachment: { attachmentId, mediaType: "image/png", name: 'a "b" c.png' },
          },
        ],
      },
    ],
    [{ mediaType: "image/png", data: "aa", attachmentId, path: "/x/a.png" }],
  );

  assert.equal(withoutImageNotes(`look\n\n${note}`), "look");
}

assert.equal(withoutImageNotes("see [Image 1] and [image] here"), "see [Image 1] and [image] here");

console.log("recall-prompts: ok");
