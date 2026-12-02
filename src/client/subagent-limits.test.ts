// Offline self-check: bun src/client/subagent-limits.test.ts. The folded Subagents row's one-line
// state, read from hints the way the Settings controls write them. No DOM, no network.
import assert from "node:assert/strict";
import { limitsSummary } from "./subagent-limits.js";

// Nothing stored: the row says there is nothing to see inside.
assert.equal(limitsSummary({}, true), "no limits");

// Only dsh's tools, two plugins off, a slice.
assert.equal(
  limitsSummary(
    {
      subagentMcpMode: 1,
      "subagentPluginOff:svelte@svelte": true,
      "subagentPluginOff:a@b": true,
      "subagentSlice:agents.slice": true,
    },
    true,
  ),
  "Only dsh's tools · plugins off: 2 · agents.slice",
);

// Choose with one ticked server; a ticked server left over from Choose does not count under All.
assert.equal(
  limitsSummary({ subagentMcpMode: 2, "subagentMcpServer:context-mode": true }, true),
  "MCP: dsh + 1",
);

assert.equal(limitsSummary({ "subagentMcpServer:context-mode": true }, true), "no limits");

// A stored slice is left out where the slice field is hidden, since it does nothing there.
assert.equal(limitsSummary({ "subagentSlice:agents.slice": true }, false), "no limits");

console.log("subagent-limits ok");
