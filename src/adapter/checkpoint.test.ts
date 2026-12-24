// After a compaction dsh's history may hold its checkpoint and no reply (dsh 0.4 folds every answered
// step into it). The checkpoint is Claude's own summary: it is history, not a prompt to send.
import assert from "node:assert/strict";
import { selectTurns } from "./prompt.js";
import type { LooseMessage } from "./prompt.js";
import { afterLastAssistant, hasPendingInput, WAKE_TEXT, wakeOnlyTurn } from "./turn.js";

const checkpoint: LooseMessage = {
  role: "user",
  source: { kind: "compact-checkpoint" },
  content: [{ type: "text", text: "This is an automatically generated checkpoint" }],
};

const typed: LooseMessage = {
  role: "user",
  source: { kind: "user", rpcId: "r1" },
  content: [{ type: "text", text: "next" }],
};

const wake: LooseMessage = {
  role: "user",
  source: { kind: "plugin:dsh-oh-my-claude", form: "notice" },
  content: [{ type: "text", text: WAKE_TEXT }],
};

const reply: LooseMessage = {
  role: "assistant",
  source: { kind: "model", provider: "claude-code" },
  content: [{ type: "text", text: "done" }],
};

assert.deepEqual(selectTurns([checkpoint, typed], true, "claude-code"), [typed]);

assert.deepEqual(selectTurns([checkpoint, reply, typed], true, "claude-code"), [typed]);

// A Claude started from nothing has only the checkpoint to know the session by.
assert.deepEqual(selectTurns([checkpoint, typed], false), [checkpoint, typed]);

assert.deepEqual(afterLastAssistant([checkpoint, typed]), [typed]);

// A wake right after a compaction only drains what Claude wrote; it does not prompt it.
assert.equal(hasPendingInput([checkpoint, wake]), false);

assert.equal(wakeOnlyTurn([checkpoint, wake]), true);
