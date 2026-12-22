// The buttons on a card answer to the words they show: someone who speaks "click Always update" to
// their screen reaches the button only if its accessible name holds those words.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClaudeUpdateCard } from "./cards.js";

// The card asks how wide the screen is, which only a browser can answer.
Object.assign(globalThis, { window: { matchMedia: () => ({ matches: false }) } });

const html = renderToStaticMarkup(
  createElement(ClaudeUpdateCard, {
    update: { label: "This box", installed: "2.0.0", latest: "2.0.1", host: "", folded: false },
    sessionId: "s1",
    onAct: () => {},
    onGone: () => {},
  }),
);

let drawn = 0;

for (const [, attributes = "", words = ""] of html.matchAll(/<button([^>]*)>([^<]+)<\/button>/g)) {
  if (/\w/.test(words)) {
    const name = /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? words;
    assert.ok(name.includes(words), `"${words}" is named "${name}"`);
    drawn += 1;
  }
}

assert.ok(drawn > 1, "the card drew its buttons");

console.log("card names ok");
