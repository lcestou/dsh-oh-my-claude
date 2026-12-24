// A tool result waits until the CLI says it has the message written before it (`ClaudeProcess.taken`).
import { strict as assert } from "node:assert";
import { untilTaken } from "./process.js";
import { fakeClaudeProcess } from "./test-context.js";

const proc = fakeClaudeProcess({ kill() {} });

/** The CLI says something about the line `uuid`. */
const says = (uuid: string, state: string) => {
  const frame = { type: "command_lifecycle", command_uuid: uuid, state };
  proc.child.stdout.push(`${JSON.stringify(frame)}\n`);
};

/** Whether `p` settles within `ms`. */
const within = (p: Promise<void>, ms: number) =>
  Promise.race([
    p.then(() => true),
    new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), ms);
    }),
  ]);

const heard = proc.taken("line-1", 60_000);

says("line-2", "queued");

assert.equal(await within(heard, 50), false, "another line's answer does not count");

says("line-1", "queued");

assert.equal(await within(heard, 5000), true, "its own answer ends the wait");

assert.equal(await within(proc.taken("line-3", 20), 5000), true, "silence ends it too");

assert.equal(await within(untilTaken({}, "line-4", 60_000), 5000), true, "an older process");

console.log("taken ok");

process.exit(0);
