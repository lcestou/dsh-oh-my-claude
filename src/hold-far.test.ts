// What the scripts for a box must say, asserted as text: the forms every login shell takes, and the
// checks that keep a recorded pid from meaning a stranger's process. hold.test.ts runs them for real.
import { strict as assert } from "node:assert";
import { holdAttachScript, holdKillScript, holdStartScript } from "./hold.js";

const start = holdStartScript("n", "/srv", "claude", []);

const attach = holdAttachScript("n", 0);

const kill = holdKillScript("n");

// dash (the login shell of an account made with /bin/sh) reads `kill -TERM -- -5` as an illegal
// number and ends nothing; `kill -s TERM -- -5` is the form dash, bash and zsh all take.
assert.doesNotMatch(kill, /kill -(TERM|KILL)/);

assert.match(kill, /kill -s TERM -- -"\$p" .*sleep 5; kill -s KILL -- -"\$p"/);

console.log("hold far ok");
