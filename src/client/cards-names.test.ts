// The buttons on the cards answer to the words they show: someone who speaks "click Always update" to
// their screen reaches the button only if its accessible name holds those words.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClaudeUpdateCard, SteerCard } from "./cards.js";

// The update card asks how wide the screen is, which only a browser can answer.
Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });

const html = [
  createElement(SteerCard, {
    steers: {
      waiting: [
        { id: "a", text: "one", at: 1 },
        { id: "b", text: "two", at: 2 },
      ],
      held: [],
    },
    sessionId: "s1",
    refresh: () => {},
  }),
  createElement(ClaudeUpdateCard, {
    update: { label: "This box", installed: "2.0.0", latest: "2.0.1", host: "", folded: false },
    sessionId: "s1",
    onAct: () => {},
    onGone: () => {},
  }),
]
  .map((card) => renderToStaticMarkup(card))
  .join("");

let drawn = 0;

for (const [, attributes = "", words = ""] of html.matchAll(/<button([^>]*)>([^<]+)<\/button>/g)) {
  if (/\w/.test(words)) {
    const name = /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? words;
    assert.ok(name.includes(words), `"${words}" is named "${name}"`);
    drawn += 1;
  }
}

assert.ok(drawn > 5, "the cards drew their buttons");

console.log("card names ok");
