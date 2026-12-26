// A Stop and the next prompt can cross the CLI's answer to the interrupt: dsh closes the stopped
// step at its next chunk, and that answer (the cut reply's `assistant` frame, a "[Request
// interrupted by user]" line and an error `result`) may still be on its way when the next prompt
// starts. It belongs to the stopped turn, never to the new one.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { MessageId } from "@deepseek-ai/dsh-llm";
import { asSessionId } from "../dsh.js";
import {
  fakeClaudeProcess,
  fakePluginContext,
  fakePrep,
  stepSession,
  userTurn,
} from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { registryKey } from "./types.js";

const ctx = fakePluginContext({
  on() {},
  sessions: { get: () => stepSession() },
  agents: { get: () => undefined },
});

const adapter = new ClaudeCodeAdapter(ctx, Config({ resume: true, toolsInline: false }));

adapter.stateDir = mkdtempSync(join(tmpdir(), "omc-stop-prompt-"));

adapter.reconnectIfStale = async () => {};

adapter.watchTranscript = async () => {};

adapter.pumpMirror = async () => {};

/** One text delta of a reply that is being streamed. */
const delta = (text: string) => ({
  type: "stream_event",
  event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
});

/** The frames that open message `id` and its one text block. */
const opening = (id: string) => [
  { type: "stream_event", event: { type: "message_start", message: { id } } },
  {
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  },
];

/** The frames that end message `id`, which said `text`, and its turn. */
const ending = (id: string, text: string) => [
  { type: "stream_event", event: { type: "content_block_stop", index: 0 } },
  { type: "assistant", message: { id, role: "assistant", content: [{ type: "text", text }] } },
  { type: "result", subtype: "success", is_error: false, result: text },
];

/** What CLI 2.1.355 sends after an interrupt that cut a reply short, in its order. */
const interruptAnswer = [
  {
    type: "assistant",
    message: { id: "m1", role: "assistant", content: [{ type: "text", text: "ab" }] },
  },
  {
    type: "user",
    message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] },
  },
  { type: "result", subtype: "error_during_execution", is_error: true },
];

/** A process held under session `id` whose CLI side is this test: `say` prints frames and
 *  `prompts` holds the text of every user message written to it. `reply` goes out at the first. */
const held = (id: string, reply: ReadonlyArray<object> = []) => {
  const proc = fakeClaudeProcess({ kill() {} });
  const prompts: Array<string> = [];

  const say = (frames: ReadonlyArray<object>) => {
    for (const frame of frames) {
      proc.child.stdout.push(`${JSON.stringify(frame)}\n`);
    }
  };

  proc.write = (line) => {
    if (line.includes('"type":"user"') && prompts.push(line) === 1) {
      say(reply);
    }

    return true;
  };

  adapter.processes.set(registryKey(adapter.providerId, id), proc);

  return { proc, prompts, say };
};

const prompt = `${JSON.stringify({ type: "user", message: { role: "user", content: "go" } })}\n`;

const prep = fakePrep({ input: prompt });

// A Stop mid-reply, then a prompt sent before the CLI answered the interrupt.
{
  const cli = held("s", [...opening("m1"), delta("a")]);
  adapter.acquire = async () => ({ prep, proc: cli.proc });
  const stop = new AbortController();

  for await (const chunk of adapter.stream(userTurn("s", "go", { signal: stop.signal }))) {
    // dsh drops the step at the first chunk after the Stop.
    if (stop.signal.aborted) {
      break;
    }

    if (chunk.type === "text-delta") {
      stop.abort();
      cli.say([delta("b")]);
    }
  }

  assert.equal(cli.proc.interruptOwed, true, "the interrupt's answer is still owed");

  const chunks: Array<object> = [];

  const second = (async () => {
    for await (const chunk of adapter.stream(userTurn("s", "say PEAR"))) {
      chunks.push(chunk);
    }
  })();

  // Let the new turn go as far as it will before the stopped one's tail lands.
  for (let i = 0; i < 100; i++) {
    await tick();
  }

  cli.say(interruptAnswer);

  // The CLI answers a prompt once it has it and the interrupted turn is over.
  while (cli.prompts.length < 2) {
    await tick();
  }

  cli.say([...opening("m2"), delta("PEAR"), ...ending("m2", "PEAR")]);
  await second;

  const drawn = JSON.stringify(chunks);
  assert.ok(drawn.includes("PEAR"), `the new prompt's reply is drawn: ${drawn}`);
  assert.ok(!drawn.includes('"kind":"error"'), `the stopped turn's error is not its own: ${drawn}`);
  assert.equal(cli.proc.interruptOwed, false, "the answer settled the debt");
}

// The CLI's whole answer lands while the stopped step is still closing. Nobody reads it there, and
// the next turn must not draw the stopped reply a second time.
{
  const cli = held("closing", [...opening("m1"), delta("a")]);
  adapter.acquire = async () => ({ prep, proc: cli.proc });
  const stop = new AbortController();

  for await (const chunk of adapter.stream(userTurn("closing", "go", { signal: stop.signal }))) {
    if (stop.signal.aborted) {
      break;
    }

    if (chunk.type === "text-delta") {
      stop.abort();
      cli.say([delta("STOPPED"), ...interruptAnswer]);
    }
  }

  const chunks: Array<object> = [];

  const second = (async () => {
    for await (const chunk of adapter.stream(userTurn("closing", "say PEAR"))) {
      chunks.push(chunk);
    }
  })();

  while (cli.prompts.length < 2) {
    await tick();
  }

  cli.say([...opening("m2"), delta("PEAR"), ...ending("m2", "PEAR")]);
  await second;

  const text = chunks.flatMap((c) =>
    "text" in c && "type" in c && c.type === "text-delta" ? [c.text] : [],
  );

  assert.deepEqual(text, ["PEAR"], "only the new prompt's reply is drawn");
}

// A Stop while the process was still being prepared: the prompt never goes out, and the process
// is left as it was for the next one.
{
  const cli = held("early", [...opening("m1"), ...ending("m1", "unwanted")]);
  let killed = 0;

  cli.proc.kill = () => {
    killed += 1;
  };

  const stop = new AbortController();

  adapter.acquire = async () => {
    stop.abort();

    return { prep, proc: cli.proc };
  };

  const chunks: Array<object> = [];

  for await (const chunk of adapter.stream(userTurn("early", "go", { signal: stop.signal }))) {
    chunks.push(chunk);
  }

  assert.equal(cli.prompts.length, 0, "a prompt stopped before it was sent is not sent");
  assert.equal(killed, 0, "the process is kept");
  assert.equal(cli.proc.busy, false, "and is free for the next prompt");
  assert.ok(
    JSON.stringify(chunks).includes('"kind":"aborted"'),
    "dsh is told the turn was stopped",
  );
}

// The same Stop a moment later, while the bridge reconnects: the interrupt then reaches an idle
// CLI, which answers it with no result, so nothing is owed.
{
  const cli = held("reconnect", [...opening("m1"), ...ending("m1", "unwanted")]);
  const stop = new AbortController();
  adapter.acquire = async () => ({ prep, proc: cli.proc });

  adapter.reconnectIfStale = async () => {
    stop.abort();
  };

  for await (const _ of adapter.stream(userTurn("reconnect", "go", { signal: stop.signal }))) {
    // only the end matters
  }

  adapter.reconnectIfStale = async () => {};

  assert.equal(cli.prompts.length, 0, "the prompt is not sent after the Stop");
  assert.equal(cli.proc.interruptOwed, false, "and no answer is waited for");
}

// A Stop as the reply ends: its result is already here, unread. The CLI is idle and owes no
// result for the interrupt, so the next reply Claude makes on its own still wakes the session.
{
  const cli = held("late", [...opening("m1"), delta("a"), ...ending("m1", "a")]);
  cli.proc.heldForResume = true; // reattached with `resumeAfterRestart` off: the turn lets go of it
  let woken = 0;

  cli.proc.onIdleResult = async () => {
    woken += 1;

    return true;
  };

  adapter.acquire = async () => ({ prep, proc: cli.proc });
  const stop = new AbortController();

  for await (const chunk of adapter.stream(userTurn("late", "go", { signal: stop.signal }))) {
    if (stop.signal.aborted) {
      break;
    }

    if (chunk.type === "text-delta") {
      stop.abort();
    }
  }

  assert.equal(cli.proc.interruptOwed, false, "a turn that had ended owes no answer");
  cli.say([...opening("m2"), delta("done"), ...ending("m2", "done")]);

  for (let i = 0; i < 20; i++) {
    await tick();
  }

  assert.equal(woken, 1, "the background reply wakes the session");
}

// A Stop while Claude thinks: no reply, so dsh sends the stopped prompt along with the next one.
// Claude has it already; one held back by the Stop it does not have.
{
  /** Stop session `id`'s turn as `when` says, then list what the next request would hand over. */
  const next = async (id: string, when: "written" | "held back", ids: ReadonlyArray<string>) => {
    const cli = held(id);
    const stop = new AbortController();
    adapter.acquire = async () => ({ prep, proc: cli.proc });

    adapter.reconnectIfStale = async () => {
      if (when === "held back") {
        stop.abort();
      }
    };

    const turn = (async () => {
      for await (const _ of adapter.stream(userTurn(id, "go", { signal: stop.signal }))) {
        // only the end matters
      }
    })();

    if (when === "written") {
      while (cli.prompts.length === 0) {
        await tick();
      }

      stop.abort();
      cli.say([{ type: "result", subtype: "error_during_execution", is_error: true }]);
    }

    await turn;
    adapter.reconnectIfStale = async () => {};

    const messages = ids.map((key) => ({
      id: MessageId(key),
      role: "user" as const,
      content: [{ type: "text" as const, text: "go" }],
      source: { kind: "user" as const },
    }));

    const cont = adapter.continuationFor({ ...userTurn(id), sessionId: asSessionId(id), messages });

    return [cont.mode, ...(cont.options.messages ?? []).map((m) => m.id)];
  };

  assert.deepEqual(
    await next("t1", "written", ["u-t1", "new"]),
    ["prompt", "new"],
    "the stopped prompt is not sent twice",
  );
  assert.deepEqual(
    await next("t2", "held back", ["u-t2", "new"]),
    ["prompt", "u-t2", "new"],
    "one that never went out goes with the next",
  );
  assert.deepEqual(
    await next("t3", "written", ["u-t3"]),
    ["prompt", "u-t3"],
    "the same turn run again is sent, not waited for",
  );
}

// The same Stop, then a side question: it is the whole turn, and the stopped work does not start again.
{
  const cli = held("btw");
  const stop = new AbortController();
  const asked: Array<string> = [];
  adapter.acquire = async () => ({ prep, proc: cli.proc });

  adapter.askSideQuestion = (_session, question) => {
    asked.push(question);
  };

  const turn = (async () => {
    for await (const _ of adapter.stream(userTurn("btw", "go", { signal: stop.signal }))) {
      // only the end matters
    }
  })();

  while (cli.prompts.length === 0) {
    await tick();
  }

  stop.abort();
  cli.say([{ type: "result", subtype: "error_during_execution", is_error: true }]);
  await turn;

  const messages = [
    ["u-btw", "go"],
    ["aside", "/btw what time is it"],
  ].map(([id = "", text = ""]) => ({
    id: MessageId(id),
    role: "user" as const,
    content: [{ type: "text" as const, text }],
    source: { kind: "user" as const },
  }));

  for await (const _ of adapter.stream({ ...userTurn("btw"), messages })) {
    // only what was asked and written matters
  }

  assert.equal(asked.length, 1, "the side question is asked");
  assert.equal(cli.prompts.length, 1, "and the stopped prompt is not written again");
}

// What a closing turn drops with the answer to its Stop: its own output, and nothing older.
{
  const { proc } = held("tail");

  const older = [
    JSON.stringify(delta("BACKGROUND")),
    JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "BACKGROUND" }),
  ];

  const notice = JSON.stringify({
    type: "system",
    subtype: "task_notification",
    task_id: "t",
    status: "completed",
  });

  const answer = JSON.stringify({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
  });

  const used: Array<number> = [];

  /** Close a turn that had `stale` background results to read when its Stop was answered. */
  const close = (stale: number) => {
    used.length = 0;
    proc.used = (index: number) => used.push(index);
    proc.queue.lines = [...older, JSON.stringify(delta("STOPPED")), notice, answer];
    proc.queuedIndexes = [10, 11, 12, 13, 14];
    proc.staleResults = stale;
    proc.interruptAnswer = answer;
    proc.dropStoppedTail();

    return [...proc.queue.lines];
  };

  assert.deepEqual(close(1), [...older, notice], "the unread background reply stays");
  assert.deepEqual(proc.queuedIndexes, [10, 11, 13], "with its lines still unacknowledged");
  assert.deepEqual(used, [12, 14], "and the stopped output counts as used");
  assert.deepEqual(close(0), [notice], "with none owed, all but the notice goes");
}

rmSync(adapter.stateDir, { recursive: true, force: true });

console.log("stop then prompt ok");

process.exit(0); // a fake child never exits and would hold the run open
