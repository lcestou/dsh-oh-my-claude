// The engine-mode card names dsh's built-in modes itself, since dsh's registry lists them by id
// alone; a mode it does not know keeps the name it was declared with.
import assert from "node:assert/strict";
import { builtInName } from "./engine-card.js";

const names = ["ptc", "chat", "standard", "minimal", "cordis"].map((id) => builtInName(id));

assert.deepEqual(names, ["Agent Mode", "Chat mode", "Legacy mode", "Minimal mode", "Creator mode"]);

assert.equal(builtInName("my-own"), undefined);
