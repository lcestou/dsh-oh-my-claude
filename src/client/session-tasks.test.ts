// Offline self-check: bun src/client/session-tasks.test.ts. Which of Claude's tasks dsh's Session
// panel lists, and with what state.
import assert from "node:assert/strict";
import { dispatch, openStream } from "./events.js";
import type { LiveTask } from "./events.js";
import { activityItems, mountSessionTasks } from "./session-tasks.js";
import type { ClientCtx, OptionalServices } from "./shared.js";

/** One background command, running unless `over` says otherwise. */
const task = (id: string, over: Partial<LiveTask> = {}): LiveTask => ({
  id,
  description: id,
  backgrounded: true,
  status: "running",
  at: 10,
  ...over,
});

const items = activityItems("s", [
  task("foreground", { backgrounded: false }),
  task("ended", { status: "completed", endedAt: 70 }),
  task("failed", { status: "failed", endedAt: 50 }),
  task("agent", { backgrounded: false, subagentType: "Explore", at: 30, tokens: 5 }),
  task("agent-over", { subagentType: "Explore", status: "completed", endedAt: 40 }),
  task("running", { at: 20 }),
]);

assert.deepEqual(
  items.map((i) => [i.id, i.status, i.time]),
  [
    ["agent", "running", 30],
    ["running", "running", 20],
    ["ended", "done", 70],
    ["failed", "failed", 50],
  ],
  "a command the chat waits for and an ended subagent are left out",
);

assert.deepEqual(
  items.map((i) => i.onStop !== undefined),
  [true, true, false, false],
  "only live work can be stopped",
);

assert.deepEqual(items[0]?.details, {
  description: ["Explore"],
  usage: { tokens: 5, durationMs: undefined },
});

assert.equal(items[2]?.details?.usage?.durationMs, 60);

assert.equal(
  activityItems("s", []),
  activityItems("other", [task("fg", { backgrounded: false })]),
  "an empty list keeps one identity, so dsh does not draw again for it",
);

// The list arrives before dsh offers its panel, and is there once it does; leaving the session for
// one with another model ends its events, so the list goes instead of saying "running" for good.
{
  type Activity = Parameters<OptionalServices["sessionPanelActivities"]["register"]>[0];

  let activity: Activity | undefined;
  let offerPanel = () => {};

  const ctx = {
    effect: (fn: () => () => void) => void fn(),
    inject: (_names: Array<string>, fn: Parameters<NonNullable<ClientCtx["inject"]>>[1]) => {
      offerPanel = () => fn({ effect: (run) => void run() });
    },
    get: () => ({
      register: (a: Activity) => {
        activity = a;

        return () => {};
      },
    }),
    slots: { inject() {}, register() {} },
  };

  const g: { EventSource?: unknown } = globalThis;

  g.EventSource = class {
    /** Listens to nothing: the test sends its frames through `dispatch`. */
    addEventListener(): void {}
    /** Nothing to close. */
    close(): void {}
  };

  // SAFETY: the only members `mountSessionTasks` reads are the ones above
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a test stand-in for dsh's context
  mountSessionTasks(ctx as unknown as ClientCtx);
  openStream("s");
  dispatch("live-tasks", "s", { tasks: [task("early")] });
  offerPanel();

  const seen = activity?.observe("s");
  assert.deepEqual(
    seen?.getSnapshot().map((i) => i.id),
    ["early"],
    "kept until dsh had the panel",
  );

  let told = 0;
  seen?.subscribe(() => {
    told += 1;
  });
  openStream(null);
  assert.equal(seen?.getSnapshot().length, 0, "no row is left at running");
  assert.equal(told, 1, "and dsh is told to draw again");
}

console.log("session-tasks ok");

process.exit(0);
