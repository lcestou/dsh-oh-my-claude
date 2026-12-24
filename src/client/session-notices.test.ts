// The notice watcher on a stand-in page: the open session is announced while its tab is hidden, stays
// quiet while it is on screen, and its model picker follows a lasting safety switch either way.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import type { ClientCtx } from "./shared.js";

const log: Array<string> = [];
let beat = () => {};

const page = {
  title: "dsh",
  hidden: true,
  visibilityState: "hidden",
  documentElement: { lang: "en", style: {} },
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  querySelectorAll: () => [],
};

/** The browser's notice, noting its title. */
class Note {
  static readonly permission = "granted";
  constructor(title: string) {
    log.push(`notice ${title}`);
  }
  addEventListener() {}
  close() {}
}

Object.assign(globalThis, {
  document: page,
  window: globalThis,
  localStorage: { getItem: () => "on", setItem() {}, removeItem() {} },
  Notification: Note,
  addEventListener() {},
  removeEventListener() {},
  fetch: async () =>
    Response.json({
      fallback: {
        kind: "model_refusal_fallback",
        direction: "sticky",
        scope: "session",
        from: "claude-fable-5-2",
        to: "claude-opus-5-6",
        at: Date.now(),
      },
    }),
  setInterval: (run: () => void) => {
    beat = run;

    return 0;
  },
});

const { watchSessionNotices } = await import("./session-notices.js");
const { dispatch } = await import("./events.js");

/** Session `a` ends its turn while session `open` is the one dsh shows; what the page did about it. */
async function stopWhile(open: "a" | "b", hidden: boolean) {
  log.length = 0;
  page.title = "dsh";
  page.hidden = hidden;

  /** The session list with `a` running or not. */
  const list = (running: boolean) => ({
    byId: Object.fromEntries(
      ["a", "b"].map((id) => [
        id,
        {
          running: id === "a" && running,
          completed: false,
          displayTitle: id,
          retainedBy: { mainView: id === open ? 1 : 0 },
          projectionValues: {
            modelSelection: {
              next: { provider: "claude-code" },
              lastUsed: { provider: "claude-code" },
            },
          },
        },
      ]),
    ),
  });

  let snap = list(true);

  const directory = {
    store: {
      getSnapshot: () => ({
        current: { provider: "claude-code", model: "claude-fable-5-2" },
        groups: [
          { id: "claude-code", models: [{ id: "claude-fable-5-2" }, { id: "claude-opus-5-6" }] },
        ],
      }),
    },
    select: async ({ model }: { model: string }) => void log.push(`picker ${model}`),
  };

  const ctx = {
    modelDirectories: { directoryFor: () => directory },
    sessions: { list: { getSnapshot: () => snap, subscribe: () => () => {} } },
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the watcher reads only the two services above
  watchSessionNotices(ctx as unknown as ClientCtx);
  snap = list(false);
  beat();
  await sleep(20);

  return { title: page.title, log: [...log] };
}

const told = { title: "● dsh", log: ["picker claude-opus-5-6", "notice a"] };

assert.deepEqual(await stopWhile("b", true), told, "another session");

assert.deepEqual(await stopWhile("a", true), told, "the open one, behind another browser tab");

assert.deepEqual(
  await stopWhile("a", false),
  { title: "dsh", log: ["picker claude-opus-5-6"] },
  "the one being looked at: no notice, and the picker names the model that answers now",
);

// Two prompts open in one session, the newer answered: the older one was announced before.
{
  log.length = 0;
  page.hidden = true;
  dispatch("awaiting", null, {});

  for (const id of ["old", "new", "old"]) {
    dispatch("awaiting", null, { a: { id, kind: "approval" } });
  }

  // Each of the three watchers above says each new prompt once.
  assert.equal(log.length, 3 * 2);
}

console.log("session notices ok");

process.exit(0);
