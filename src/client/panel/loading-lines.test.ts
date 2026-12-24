// What a panel tab says before its list has arrived: that it is loading, never that there is
// nothing. Drawn once on the server, where no read has been answered yet.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeClientCtx } from "../../test-context.js";
import { MemoryBody } from "./memory.js";
import { RewindBody } from "./rewind.js";
import { SkillsBody } from "./skills.js";

const sessionId = "s1";

const ctx = fakeClientCtx({
  sessions: {
    list: {
      getSnapshot: () => ({
        byId: { [sessionId]: { id: sessionId, cwd: "/work/proj", retainedBy: { mainView: 1 } } },
      }),
    },
  },
  modelDirectories: {
    directoryFor: () => ({
      store: {
        subscribe: () => () => {},
        getSnapshot: () => ({ current: { provider: "claude-code", model: "haiku" } }),
      },
    }),
  },
});

// The Rewind tab asks whether this is a touch screen, which only a browser can answer.
Object.assign(globalThis, { matchMedia: () => ({ matches: false }) });

const drawn = {
  Memory: renderToStaticMarkup(createElement(MemoryBody, { sessionId, ctx })),
  Rewind: renderToStaticMarkup(createElement(RewindBody, { sessionId, ctx, onClose: () => {} })),
  Skills: renderToStaticMarkup(createElement(SkillsBody, { sessionId, ctx })),
};

for (const [tab, html] of Object.entries(drawn)) {
  assert.match(html, />Loading…</, `${tab} says it is loading`);
  assert.doesNotMatch(html, /No (memory|completed|skills)/, `${tab} claims nothing yet`);
}

console.log("loading-lines: ok");
