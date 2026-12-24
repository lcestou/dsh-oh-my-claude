// dsh resolves the session's model before every step. A model list past its time answers that from
// what it holds and is read again behind the step; only a model it does not know waits for the API.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";

const dir = mkdtempSync(join(tmpdir(), "omc-catalog-stale-"));

// Read when the modules load, so both are set first.
process.env.CLAUDE_CONFIG_DIR = dir;

process.env.DSH_OMC_STATE_DIR = dir;

writeFileSync(
  join(dir, ".credentials.json"),
  JSON.stringify({ claudeAiOauth: { accessToken: "x", expiresAt: 9_999_999_999_999 } }),
);

const { CATALOG_TTL_MS, catalogFor } = await import("./catalog.js");
const realNow = Date.now;
const WAIT = "waited for the API";

/** A promise and the call that settles it. */
const latch = () => {
  let open = () => {};

  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open };
};

/** The Models API, held shut: `asked` settles once it is called, and it answers `ids` on `open`. */
const api = (ids: Array<string>) => {
  const asked = latch();
  const gate = latch();

  const call = async () => {
    asked.open();
    await gate.opened;

    return Response.json({ data: ids.map((id) => ({ id, max_input_tokens: 1000 })) });
  };

  return {
    fetch: Object.assign(call, { preconnect: () => {} }),
    asked: asked.opened,
    open: gate.open,
  };
};

/** The ids `step` resolved from, or `WAIT` when it could not settle before the API answered. The
 *  API opens a turn of the event loop after it was asked, which a step that does not wait beats. */
const resolved = async (step: ReturnType<typeof catalogFor>, from: ReturnType<typeof api>) => {
  let opened = false;

  const answer = async () => {
    await from.asked;
    await tick();
    opened = true;
    from.open();
  };

  const [ids] = await Promise.all([
    step.then((rows) => (opened ? WAIT : rows.map((m) => m.id).join())),
    answer(),
  ]);

  return ids;
};

try {
  let source = api(["claude-a"]);
  let step = catalogFor("claude-a", [], undefined, source.fetch);
  assert.equal(await resolved(step, source), WAIT, "no list of the API's yet: the step waits");
  assert.deepEqual(
    (await step).map((m) => m.id),
    ["claude-a"],
  );

  Date.now = () => realNow() + CATALOG_TTL_MS + 1000;
  source = api(["claude-a", "claude-b"]);
  step = catalogFor("claude-a", [], undefined, source.fetch);
  assert.equal(await resolved(step, source), "claude-a", "a listed model does not wait");

  // The read it started lands behind it, and a later step has its answer.
  while ((await catalogFor("claude-a", [])).length < 2) {
    await tick();
  }

  Date.now = () => realNow() + 2 * (CATALOG_TTL_MS + 1000);
  source = api(["claude-c"]);
  step = catalogFor("claude-c", [], undefined, source.fetch);
  assert.equal(await resolved(step, source), WAIT, "a model the list lacks waits for the API");
  assert.deepEqual(
    (await step).map((m) => m.id),
    ["claude-c"],
  );

  // The list holds a longer id that begins with the one asked for, which is another model.
  Date.now = () => realNow() + 3 * (CATALOG_TTL_MS + 1000);
  source = api(["claude-nova-7-1"]);
  await Promise.all([catalogFor("claude-nova-7-1", [], undefined, source.fetch), source.open()]);
  Date.now = () => realNow() + 4 * (CATALOG_TTL_MS + 1000);
  source = api(["claude-nova-7", "claude-nova-7-1"]);
  step = catalogFor("claude-nova-7", [], undefined, source.fetch);
  assert.equal(await resolved(step, source), WAIT, "a longer id does not stand for the model");
} finally {
  Date.now = realNow;
  rmSync(dir, { recursive: true, force: true });
}

console.log("catalog-stale: ok");
