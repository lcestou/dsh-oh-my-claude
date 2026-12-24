// After a compaction dsh's history may hold its checkpoint and no reply (dsh 0.4 folds every answered
// step into it). Claude has what the checkpoint stands for only when it was there for all of it; the
// log behind the history says so, since the folded replies stay there with the route that wrote them.
import assert from "node:assert/strict";
import type { JsonValue, SessionEvent } from "../dsh.js";
import { heardIn } from "./checkpoint.js";
import { selectTurns } from "./prompt.js";
import type { LooseMessage } from "./prompt.js";
import { afterLastAssistant, hasPendingInput, WAKE_TEXT, wakeOnlyTurn } from "./turn.js";

const OWN = "claude-code";

/** A message dsh logs as `user/message`, from a person unless `source` says otherwise. */
const said = (
  id: string,
  text: string,
  source: LooseMessage["source"] = { kind: "user", rpcId: id },
): LooseMessage => ({ id, role: "user", source, content: [{ type: "text", text }] });

/** A reply from the route `provider`. */
const reply = (id: string, provider: string): LooseMessage => ({
  id,
  role: "assistant",
  source: { kind: "model", provider },
  content: [{ type: "text", text: `reply ${id}` }],
});

const checkpoint = (id: string) =>
  said(id, "This is an automatically generated checkpoint", { kind: "compact-checkpoint" });

const wake = (id: string) =>
  said(id, WAKE_TEXT, { kind: "plugin:dsh-oh-my-claude", form: "notice" });

/** dsh's log for these turns. A checkpoint alone in a turn replaces everything before it, except the
 *  last `keep` messages. */
function logOf(turns: Array<Array<LooseMessage>>, keep = 0): Array<SessionEvent> {
  const events: Array<SessionEvent> = [];

  const add = (type: string, data: object, surfaceOp?: SessionEvent["surfaceOp"]) => {
    // As dsh keeps it: a line of JSON, read back.
    const line = JSON.stringify(data);
    const json: Record<string, JsonValue> = JSON.parse(line);
    events.push({ type, seq: events.length, time: 0, data: json, surfaceOp });
  };

  for (const turn of turns) {
    if (turn[0]?.source?.kind === "compact-checkpoint") {
      const messages = events.filter((e) => e.type.endsWith("/message"));
      const endSeq = messages.at(-1 - keep)?.seq ?? 0;
      add("compaction/start", {});
      add("user/message", turn[0], { op: "replace", startSeq: 0, endSeq });
      continue;
    }

    add("turn/start", {});

    for (const m of turn) {
      if (m.role === "assistant") {
        add("assistant/message", { turn: 1, step: 1, message: m }, "append");
      } else {
        add("user/message", m, "append");
      }
    }

    add("turn/end", {});
  }

  return events;
}

/** The ids of what a resumed Claude is sent for `messages`, with `turns` as the log behind them. */
const sent = (messages: Array<LooseMessage>, turns: Array<Array<LooseMessage>>, keep = 0) =>
  selectTurns(
    messages,
    true,
    OWN,
    false,
    undefined,
    heardIn(() => logOf(turns, keep), OWN),
  ).map((m) => m.id);

const cp = checkpoint("cp");
const typed = said("typed", "next");
const mine = [said("u1", "one"), reply("a1", OWN)];
const other = [said("u2", "two"), reply("b1", "other")];

// Claude alone: it has it all.
assert.deepEqual(sent([cp, typed], [mine, [cp], [typed]]), ["typed"]);

// Another model worked last: Claude never heard of it.
assert.deepEqual(sent([cp, typed], [mine, other, [cp], [typed]]), ["cp", "typed"]);

assert.deepEqual(sent([cp, typed], [other, [cp], [typed]]), ["cp", "typed"]);

// Claude answered after the other model, and was handed those turns with that prompt.
const back = [said("u3", "three"), reply("a2", OWN)];

assert.deepEqual(sent([cp, typed], [mine, other, back, [cp], [typed]]), ["typed"]);

// A second compaction over the first: the replies under both decide.
const cp0 = checkpoint("cp0");

assert.deepEqual(sent([cp, typed], [mine, [cp0], other, [cp], [typed]]), ["cp", "typed"]);

assert.deepEqual(sent([cp, typed], [mine, other, [cp0], [cp], [typed]]), ["cp", "typed"]);

assert.deepEqual(sent([cp, typed], [other, [cp0], back, [cp], [typed]]), ["typed"]);

// `/compact` run on Claude is a prompt with no reply, and Claude did it itself.
const command = said("c", "/compact keep the paths");

assert.deepEqual(sent([cp, typed], [mine, [command], [cp], [typed]]), ["typed"]);

// Any other prompt that got no reply may never have reached Claude.
assert.deepEqual(sent([cp, typed], [mine, [said("u4", "lost?")], [cp], [typed]]), ["cp", "typed"]);

// dsh 0.3 keeps the newest messages behind the checkpoint: another model's stay to be sent.
assert.deepEqual(sent([cp, ...other, typed], [mine, other, [cp], [typed]], 2), [
  "u2",
  "b1",
  "typed",
]);

const b2 = reply("b2", "other");

assert.deepEqual(sent([cp, b2, typed], [mine, [...other, b2], [cp], [typed]], 1), [
  "cp",
  "b2",
  "typed",
]);

assert.deepEqual(sent([cp, ...back, typed], [mine, other, back, [cp], [typed]], 2), ["typed"]);

// A turn that only drained Claude's own background work handed it nothing.
const drained = [wake("w"), reply("a3", OWN)];

assert.deepEqual(sent([cp, typed], [mine, other, drained, [cp], [typed]]), ["cp", "typed"]);

assert.deepEqual(sent([cp, typed], [mine, drained, [cp], [typed]]), ["typed"]);

assert.deepEqual(sent([cp, ...drained, typed], [mine, other, [cp], drained, [typed]]).at(0), "cp");

assert.deepEqual(sent([cp, ...drained, typed], [mine, [cp], drained, [typed]]), ["typed"]);

// No log to read, or a checkpoint it does not hold: not certain, so it goes.
assert.deepEqual(selectTurns([cp, typed], true, OWN), [cp, typed]);

assert.deepEqual(sent([checkpoint("elsewhere"), typed], [mine, [cp], [typed]]), [
  "elsewhere",
  "typed",
]);

// A session only Claude answered never has its log read.
assert.deepEqual(
  selectTurns([...mine, typed], true, OWN, false, undefined, () => assert.fail("read the log")),
  [typed],
);

// A Claude started from nothing has only the checkpoint to know the session by.
assert.deepEqual(selectTurns([cp, typed], false), [cp, typed]);

// What is new in this batch is another question: a checkpoint is never a message to answer.
assert.deepEqual(afterLastAssistant([cp, typed]), [typed]);

// A wake right after a compaction only drains what Claude wrote; it does not prompt it.
assert.equal(hasPendingInput([cp, wake("w")]), false);

assert.equal(wakeOnlyTurn([cp, wake("w")]), true);
