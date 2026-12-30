// The Shell dropdown on a Boxes row: greyed out and saying why off Windows, three choices on it.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BoxShellSelect } from "./box-shell.js";

/** The dropdown's markup for a box named Nova. */
const drawn = (windows: boolean) =>
  renderToStaticMarkup(createElement(BoxShellSelect, { host: "nova", name: "Nova", windows }));

const off = drawn(false);

assert.match(off, /<select[^>]* disabled=""/);

assert.match(off, /aria-label="Shell \(Windows only\) on Nova"/);

assert.deepEqual(
  off.match(/<option[^>]*>[^<]*/g)?.map((o) => o.replace(/^[^>]*>/, "")),
  ["Shell (Windows only)"],
);

const on = drawn(true);

assert.doesNotMatch(on, / disabled/);

assert.deepEqual(
  on.match(/<option[^>]*>[^<]*/g)?.map((o) => o.replace(/^[^>]*>/, "")),
  ["Shell: Automatic", "Shell: Bash only", "Shell: PowerShell only"],
);

console.log("box-shell: ok");
