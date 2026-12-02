// Offline self-check: bun src/client/subagent-limits.test.ts. The plugin checkboxes show a plugin's
// name alone unless two installed plugins share it. No DOM, no network.
import assert from "node:assert/strict";
import { pluginLabel } from "./subagent-limits.js";

const all = ["svelte@svelte", "frontend-design@claude-plugins-official", "lsp@a", "lsp@b"];

assert.equal(pluginLabel("svelte@svelte", all), "svelte");

assert.equal(pluginLabel("frontend-design@claude-plugins-official", all), "frontend-design");

// Same name from two marketplaces: the full id tells them apart.
assert.equal(pluginLabel("lsp@a", all), "lsp@a");

console.log("subagent-limits ok");
