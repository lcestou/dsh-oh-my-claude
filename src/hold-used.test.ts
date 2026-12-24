// What a hold remembers of the box's log: a line counts once a turn used it, not when it was read.
// A dsh that is closing still reads, and its position moving past a reply, or past an approval
// nobody answered, left nothing for the next dsh.
import { strict as assert } from "node:assert";
import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { EXIT, READY, asHoldRecord, holdHandle, markUsed } from "./hold.js";
import type { HoldPosition } from "./hold.js";
import { ClaudeProcess, lazyHandle } from "./process.js";
import type { SubprocessHandle } from "./process.js";
import { fakeSpec, fakeSubprocessHandle } from "./test-context.js";

assert.deepEqual(markUsed({ offset: 0, ahead: [] }, 0, 5), { offset: 5, ahead: [] });

assert.deepEqual(
  markUsed(markUsed({ offset: 0, ahead: [] }, 5, 9), 9, 12),
  { offset: 0, ahead: [[5, 12]] },
  "used lines after an unused one are one range, however many",
);

assert.deepEqual(
  markUsed(
    {
      offset: 0,
      ahead: [
        [5, 12],
        [20, 25],
      ],
    },
    0,
    5,
  ),
  { offset: 12, ahead: [[20, 25]] },
  "the position passes them once the unused one is used",
);

/** The box's log, and an ssh that plays it from the byte the attach script asks for. */
const log = Buffer.from(
  [
    '{"type":"system","subtype":"é"}',
    '{"type":"control_request","request_id":"ask","request":{"subtype":"can_use_tool"}}',
    '{"type":"control_response","response":{"request_id":"gone"}}',
    '{"type":"assistant"}',
    "",
  ].join("\n"),
);

const sshes: Array<{ from: number; out: PassThrough }> = [];

const run = (script: string): SubprocessHandle => {
  const out = new PassThrough();
  const from = Number(/tail -c \+(\d+)/.exec(script)?.[1]) - 1;
  sshes.push({ from, out });
  out.write(`${READY}\n`);
  out.write(log.subarray(from));

  return { ...fakeSubprocessHandle(), stdout: out };
};

/** A Claude process on that hold, from `position`, and what it has saved since. */
const attach = async (position: HoldPosition) => {
  const saved: Array<HoldPosition> = [];
  const hold = holdHandle(run, "h", position, (p) => saved.push(p));

  const proc = new ClaudeProcess({
    args: [],
    cwd: "/tmp",
    spec: fakeSpec(),
    spawner: () => lazyHandle(Promise.resolve(hold)),
  });

  for (let i = 0; i < 20; i++) {
    await tick();
  }

  return { proc, saved };
};

const first = Buffer.byteLength('{"type":"system","subtype":"é"}\n');

{
  const { proc, saved } = await attach({ offset: 0, ahead: [] });
  assert.equal(proc.queue.lines.length, 3);
  assert.equal(
    saved.at(-1)?.offset ?? 0,
    0,
    "a line read by a closing dsh is still the next one's",
  );
  await proc.nextEvent();
  assert.equal(saved.at(-1)?.offset, first, "one a turn took is not");
  await proc.nextEvent();
  await proc.nextEvent();
  assert.equal(saved.at(-1)?.offset, first, "an approval nobody answered holds the position");

  // dsh goes down here. The next one is shown the approval again, and only that.
  const next = await attach(asHoldPosition(saved.at(-1)));
  assert.equal(sshes.at(-1)?.from, first);
  assert.deepEqual(
    next.proc.queue.lines.map((line) => typeof line === "string" && line.includes("can_use_tool")),
    [true],
    "what was used after it is not drawn twice",
  );
  await next.proc.nextEvent();
  next.proc.write('{"type":"control_response","response":{"request_id":"ask"}}\n');
  assert.deepEqual(next.saved.at(-1), { offset: log.length, ahead: [] }, "answered: all used");
}

{
  // The approval is answered before the lines after it have arrived: they are still not redrawn.
  const out = new PassThrough();
  const record = { offset: 0, ahead: [[4, 8]] as Array<[number, number]> };

  const hold = holdHandle(
    () => ({ ...fakeSubprocessHandle(), stdout: out }),
    "slow",
    record,
    (p) => Object.assign(record, p),
  );

  const seen: Array<string> = [];
  hold.stdout.on("data", (d) => seen.push(String(d)));
  out.write(`${READY}\nask\n`);
  await tick();
  hold.ack?.(0);
  assert.deepEqual(record, { offset: 8, ahead: [] });
  out.write("old\nnew\n");
  await tick();
  assert.equal(seen.join(""), "ask\nnew\n");
}

/** `position` as holds.json gives it back after a restart. */
function asHoldPosition(position: HoldPosition | undefined): HoldPosition {
  const record = asHoldRecord({
    sessionId: "s",
    host: "box",
    name: "h",
    command: "claude",
    args: [],
    cwd: "/",
    procSpec: {},
    startedAt: 1,
    ...structuredClone(position),
  });

  assert.ok(record);

  return record;
}

{
  // A record an older plugin wrote has only the offset; a damaged list reads as none.
  const old = asHoldPosition({ offset: 7, ahead: [] });
  assert.deepEqual([old.offset, old.ahead], [7, []]);
  const record = { sessionId: "s", host: "b", name: "h", command: "c", args: [], cwd: "/" };
  const rest = { procSpec: {}, startedAt: 1, offset: 7 };
  assert.deepEqual(asHoldRecord({ ...record, ...rest })?.ahead, []);
  assert.deepEqual(asHoldRecord({ ...record, ...rest, ahead: [[1], "x", [8, 9]] })?.ahead, [
    [8, 9],
  ]);
}

{
  // A dropped ssh inside one dsh goes on from what was read, used or not: nothing arrives twice.
  // Text with a bare carriage return is still one line, or every later one is counted wrong.
  const out = new PassThrough();
  const saved: Array<HoldPosition> = [];

  const hold = holdHandle(
    () => ({ ...fakeSubprocessHandle(), stdout: out }),
    "cr",
    { offset: 0, ahead: [] },
    (p) => saved.push(p),
  );

  const proc = new ClaudeProcess({
    args: [],
    cwd: "/tmp",
    spec: fakeSpec(),
    spawner: () => hold,
  });

  out.write(`${READY}\n10%\r20%\n{"type":"assistant"}\n`);

  for (let i = 0; i < 20; i++) {
    await tick();
  }

  await proc.nextEvent();
  assert.deepEqual(saved.at(-1), { offset: 29, ahead: [] });
  out.write(`${EXIT}0\n`);
}

console.log("hold used ok");

process.exit(0); // the fake attaches never end
