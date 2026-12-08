// Offline self-check: bun src/grep-locale.test.ts. No subprocess: `run` is a fake; the probe
// writes one scratch file under the temp dir and removes it.
import assert from "node:assert/strict";
import { grepUtf8Env, pickUtf8Locale, probeUtf8Env } from "./grep-locale.js";

assert.equal(pickUtf8Locale("C\nC.utf8\nen_AG.utf8\nPOSIX\n"), "C.utf8", "the C one first");

assert.equal(pickUtf8Locale("C\nen_US.UTF-8\n"), "en_US.UTF-8");

assert.equal(pickUtf8Locale("C\nde_DE.utf8\nfr_FR.UTF-8\n"), "de_DE.utf8", "else the first UTF-8");

assert.equal(pickUtf8Locale("C\nPOSIX\n"), undefined, "no UTF-8 locale");

assert.equal(pickUtf8Locale(""), undefined, "no locale command");

// The probe, through a fake `run` that records each call.
type Call = { cmd: string; args: Array<string>; lcAll?: string };

/** A fake `run`: answers `locale -a` with `listing` and grep with `grepExit`, and records calls. */
function fakeRun(listing: string, grepExit: number, calls: Array<Call>) {
  return async (cmd: string, args: Array<string>, env?: NodeJS.ProcessEnv) => {
    calls.push({ cmd, args, lcAll: env?.LC_ALL });

    return cmd === "locale" ? { out: listing, exit: 0 } : { out: "", exit: grepExit };
  };
}

{
  const calls: Array<Call> = [];
  const env = await probeUtf8Env(fakeRun("C\nC.utf8\n", 0, calls));
  assert.equal(env?.LC_ALL, "C.utf8", "a locale grep proves is used");
  assert.equal(calls[1]?.cmd, "grep", "the locale is proven with grep");
  assert.equal(calls[1]?.lcAll, "C.utf8", "grep runs under the picked locale");
}

{
  const calls: Array<Call> = [];
  assert.equal(
    await probeUtf8Env(fakeRun("C\nC.utf8\n", 1, calls)),
    undefined,
    "grep cannot fold it",
  );
}

{
  const calls: Array<Call> = [];
  assert.equal(await probeUtf8Env(fakeRun("", 0, calls)), undefined, "no locale command");
  assert.equal(calls.length, 1, "no grep without a locale to prove");
}

assert.equal(
  await probeUtf8Env(async () => {
    throw new Error("spawn locale ENOENT");
  }),
  undefined,
  "a run that throws reads as no locale",
);

{
  const calls: Array<Call> = [];
  const run = fakeRun("C.utf8\n", 0, calls);
  await grepUtf8Env(run);
  await grepUtf8Env(run);
  assert.equal(calls.filter((c) => c.cmd === "locale").length, 1, "asked once per process");
}

console.log("grep-locale ok");
