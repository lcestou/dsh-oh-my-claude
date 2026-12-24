// A box where no Claude session ever ran has no saved command catalog. The plugin's own commands
// must be in dsh's menu there all the same: typed before the first turn, `/temporary` went to
// Claude as a plain message, and the transcript it was meant to prevent was written.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeCodeAdapter, Config } from "../adapter.js";
import { COMMAND_CATALOG } from "../dsh.js";
import { fakePluginContext } from "../test-context.js";

const dir = mkdtempSync(join(tmpdir(), "omc-own-commands-"));

process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

const registered: Array<string> = [];

/** An adapter on `dir` whose dsh records each registered command name. */
const mount = (config: Parameters<typeof Config>[0] = {}, services: object = {}) => {
  registered.length = 0;

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      logger: { info() {}, warn() {} },
      services: {
        commands: {
          register: (d: { name: string }) => (registered.push(d.name), () => {}),
          find: () => undefined,
        },
        ...services,
      },
    }),
    Config(config),
  );

  adapter.stateDir = dir;

  return adapter;
};

const own = ["temporary", "btw", "ultracode"];

const fresh = mount();

await fresh.restoreCommands();

assert.deepEqual(registered, own, "no saved catalog: the plugin's own three register");

assert.equal(COMMAND_CATALOG in globalThis, false, "and no catalog is claimed for Claude");

await fresh.bridgeCommands(["verify"], undefined, false);

assert.deepEqual(registered, [...own, "verify"], "the first frame adds its names, ours stay once");

await mount({ commandBridge: false }).restoreCommands();

assert.deepEqual(registered, [], "the bridge switched off registers nothing");

writeFileSync(join(dir, "commands.json"), JSON.stringify(["mint"]));

await mount().restoreCommands();

assert.deepEqual(registered, [...own, "mint"], "a saved catalog is bridged as before");

// A restart with a tab open: every registration after dsh lets pages in makes that tab ask again
// for the commands of each session it holds, so the whole catalog goes in with the boot signal.
const saved = ["mint", "review", "verify"];
let boot = (): void => assert.fail("the restore never waited for dsh's boot signal");

writeFileSync(join(dir, "commands.json"), JSON.stringify(saved));

const booted = mount(
  {},
  { appReady: { onReady: (listener: () => void) => ((boot = listener), () => {}) } },
).restoreCommands();

assert.deepEqual(registered, own, "until every plugin has mounted, a name may still be taken");

boot();

assert.deepEqual(registered, [...own, ...saved], "all of it inside the signal, no page yet");

await booted;

// Switched on in a running dsh: the signal is long past, so a page may be connected and hundreds of
// changes in one tick could crash it.
const late = mount(
  {},
  { appReady: { onReady: (listener: () => void) => (listener(), () => {}) } },
).restoreCommands();

assert.deepEqual(registered, own, "the names wait their turn");

await late;

assert.deepEqual(registered, [...own, ...saved], "and all arrive");
