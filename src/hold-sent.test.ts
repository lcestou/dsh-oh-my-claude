// A message written while the connection to the box is dying. ssh takes up to a minute to notice, and
// until then takes every byte: the message was gone and Claude never heard of it. The box now says
// which messages Claude's stdin got, and the rest go out again on the next connection.
import { strict as assert } from "node:assert";
import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { GOT, READY, holdHandle } from "./hold.js";
import type { SubprocessHandle } from "./process.js";
import { fakeSubprocessHandle } from "./test-context.js";

interface Link {
  script: string;
  out: PassThrough;
  err: PassThrough;
  written: Array<string>;
  drop: () => void;
}

const links: Array<Link> = [];

const run = (script: string): SubprocessHandle => {
  let drop = () => {};

  const done = new Promise<{ exitCode: number; signal: null }>((resolve) => {
    drop = () => resolve({ exitCode: 255, signal: null });
  });

  const written: Array<string> = [];
  const [stdin, out, err] = [new PassThrough(), new PassThrough(), new PassThrough()];
  stdin.on("data", (d) => written.push(String(d)));
  links.push({ script, out, err, written, drop });

  return { ...fakeSubprocessHandle(), stdin, stdout: out, stderr: err, done };
};

const waits: Array<() => void> = [];

const real = globalThis.setTimeout;

Object.defineProperty(globalThis, "setTimeout", {
  configurable: true,
  writable: true,
  value: (fire: () => void) => {
    waits.push(fire);

    return real(() => {}, 0);
  },
});

const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await tick();
  }
};

const hold = holdHandle(run, "h", { offset: 0, ahead: [] }, () => {});

links[0]?.out.write(`${READY}\n`);

await settle();

hold.stdin.write('{"n":"é"}\n');

hold.stdin.write('{"n":2}\n');

await settle();

assert.equal(
  links[0]?.written.join(""),
  '1 11\n{"n":"é"}\nend\n2 8\n{"n":2}\nend\n',
  "each message goes out numbered, with its size in bytes",
);

// The box confirms the first, between lines of ssh's own; the second went into a dead connection.
links[0]?.err.write(`Warning: something\n${GOT}1\n`);

await settle();

links[0]?.drop();

await settle();

hold.stdin.write('{"n":3}\n');

waits.shift()?.();

links[1]?.out.write(`${READY}\n`);

await settle();

assert.equal(
  links[1]?.written.join(""),
  '2 8\n{"n":2}\nend\n3 8\n{"n":3}\nend\n',
  "what the box never confirmed goes out again, in order and under its own number",
);

// A confirmation lost with the connection makes the box see a number twice: it keeps the last one it
// took, by the same name on every connection of this handle, and drops the copy.
const counter = /\/got\.([0-9a-f]+)/;

assert.ok(counter.test(links[0]?.script ?? ""));

assert.equal(counter.exec(links[0]?.script ?? "")?.[1], counter.exec(links[1]?.script ?? "")?.[1]);

links[1]?.err.write(`${GOT}3\n`);

await settle();

links[1]?.drop();

await settle();

waits.shift()?.();

links[2]?.out.write(`${READY}\n`);

await settle();

assert.deepEqual(links[2]?.written, [], "a confirmed message never goes out again");

console.log("hold sent ok");

process.exit(0); // the last attach never ends
