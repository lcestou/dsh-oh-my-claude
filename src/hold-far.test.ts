// What the scripts for a box must say, asserted as text: the forms every login shell takes, and the
// checks that keep a recorded pid from meaning a stranger's process. hold.test.ts runs them for real.
import { strict as assert } from "node:assert";
import { holdAttachScript, holdKillScript, holdStartScript } from "./hold.js";

const start = holdStartScript("n", "/srv", "claude", []);

const attach = holdAttachScript("n", 0, "c1");

const kill = holdKillScript("n");

// dash (the login shell of an account made with /bin/sh) reads `kill -TERM -- -5` as an illegal
// number and ends nothing; `kill -s TERM -- -5` is the form dash, bash and zsh all take.
assert.doesNotMatch(kill, /kill -(TERM|KILL)/);

assert.match(kill, /kill -s TERM -- -"\$p" .*sleep 5; kill -s KILL -- -"\$p"/);

// After a reboot the recorded pid can be anyone's: `tail --pid` followed a stranger for good, and End
// would have signalled it. The start time from /proc tells them apart. A Claude an older plugin
// started has no `born` file, and is followed and ended by its pid as before.
assert.match(start, /echo "\$!" >"\$d"\/pid; cut -d' ' -f22 "\/proc\/\$!\/stat" >"\$d"\/born/);

assert.match(attach, /b=\$\(cat "\$d"\/born 2>\/dev\/null\); /);

assert.match(
  attach,
  /if \[ -f "\$d"\/exit \] \|\| \[ -n "\$b" -a "\$b" != "\$n" \]; then tail -c \+1 "/,
);

assert.match(kill, /\[ -n "\$b" -a -n "\$n" -a "\$b" != "\$n" \] && exit 0; kill -s TERM/);

// A full disk leaves an empty pid file, and a Claude nobody can find again: refuse before it starts.
assert.match(start, /echo 0 >"\$d"\/pid; \[ -s "\$d"\/pid \] \|\| \{ .*exit 72; \}; .*setsid/);

console.log("hold far ok");
