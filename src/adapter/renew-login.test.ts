// A login whose token ran out while every session waits is renewed by a Claude started for that alone,
// and the figures are then read again, once.
import { strict as assert } from "node:assert";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { renewLogin } from "./renew-login.js";

/** A Claude that hands each line it is sent to `reply`; `ended` counts how often it was stopped. */
const claude = (reply: (line: string, out: PassThrough) => void) => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const seen = { sent: "", ended: 0 };
  let finish: (() => void) | undefined;

  stdin.on("data", (d: Buffer) => {
    seen.sent += d.toString();
    reply(d.toString(), stdout);
  });

  const handle = {
    stdin,
    stdout,
    stderr: new PassThrough(),
    done: new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
      finish = () => resolve({ exitCode: 1, signal: null });
    }),
    terminate: () => {
      seen.ended++;
    },
  };

  return { handle, seen, exit: () => finish?.() };
};

const ANSWER = `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: "usage" } })}\n`;

{
  const c = claude((line, out) => line.includes("get_usage") && out.write(ANSWER));
  assert.equal(await renewLogin(() => c.handle, 5000), true);
  assert.equal(c.seen.ended, 1, "stopped once it answered");
  assert.doesNotMatch(c.seen.sent, /"type":"user"/, "no prompt: it uses nothing");

  const silent = claude(() => {});
  assert.equal(await renewLogin(() => silent.handle, 20), false);
  assert.equal(silent.seen.ended, 1);

  const broken = claude(() => {});
  broken.exit();
  assert.equal(await renewLogin(() => broken.handle, 5000), false, "ended without an answer");
}

{
  const home = tempDir("omc-renew-");
  const file = join(home, ".credentials.json");

  /** Write a login that holds for `ms` from now. */
  const login = (ms: number) =>
    writeFileSync(
      file,
      JSON.stringify({
        claudeAiOauth: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + ms },
      }),
    );

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({ on() {} }),
    Config({ configDir: home }),
  );

  adapter.claudeHome = home;
  let started = 0;

  adapter.spawner = (...how) => {
    const [, , , withoutToken] = how;
    assert.equal(withoutToken, true, "the stored token stays out of the renewal");

    return () => {
      started++;

      return claude((line, out) => {
        if (line.includes("get_usage")) {
          login(3_600_000);
          out.write(ANSWER);
        }
      }).handle;
    };
  };

  const asked: Array<string> = [];
  const real = globalThis.fetch;

  globalThis.fetch = async (url) => {
    asked.push(typeof url === "string" ? url : "?");

    return Response.json({ seven_day: { utilization: 3, resets_at: null } });
  };

  try {
    login(-1000);
    const figures = await adapter.usageForLimit("s-1");
    assert.ok(figures.ok, "read with the renewed login");
    assert.deepEqual([started, asked.length], [1, 1]);
    adapter.limitUsage.clear();
    assert.ok((await adapter.usageForLimit("s-1")).ok);
    assert.equal(started, 1, "a login that holds starts nothing");
  } finally {
    globalThis.fetch = real;
  }
}
