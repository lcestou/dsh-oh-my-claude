// The Boxes card's Refresh answers with no other box saved: the row for this computer says to press it
// after installing Claude Code, and a new install has no other box.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RefreshButton } from "./boxes.js";

/** The button's markup, idle or while a check runs. */
const drawn = (busy: boolean) =>
  renderToStaticMarkup(createElement(RefreshButton, { busy, onRefresh: () => {} }));

assert.doesNotMatch(drawn(false), /disabled/, "an idle Refresh can be pressed");

assert.match(drawn(true), /disabled/, "a running check is not started twice");

console.log("boxes-refresh: ok");
