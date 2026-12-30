// The Default row is named after the model it starts, except where a router may send it elsewhere.
import { strict as assert } from "node:assert";
import { setClientLocale } from "../locale.js";
import type { PickerSettings } from "../sessions.js";
import { KNOWN_MODELS, mergeCatalog } from "./catalog.js";

const lineup = (resolvedModel: string, sonnetName = "Sonnet", sonnetModel = "claude-sonnet-5-6") =>
  [
    { value: "default", displayName: "Default (recommended)", resolvedModel },
    { value: "sonnet", displayName: sonnetName, resolvedModel: sonnetModel },
  ].map((row) => ({ ...row, description: "", efforts: [] }));

const picker = (from: Partial<PickerSettings>): PickerSettings => ({
  options: [],
  replaceBuiltInOptions: false,
  ...from,
});

const routed = { state: "routed", claudeToo: false } as const;

const names = (...from: Parameters<typeof mergeCatalog>) =>
  mergeCatalog(...from).map((m) => m.name);

setClientLocale("en");

assert.equal(names(lineup("claude-opus-5-6"), KNOWN_MODELS)[0], "Default (Opus 5.6)");

assert.equal(names(lineup("claude-opus-5[1m]"), KNOWN_MODELS)[0], "Default (Opus 5 1M)");

assert.equal(
  names(lineup("claude-next-9"), KNOWN_MODELS)[0],
  "Default (Next 9)",
  "a Claude model the catalog does not know yet is named from its id",
);

assert.equal(
  names(lineup("glm-5"), KNOWN_MODELS)[0],
  "Default (recommended)",
  "a model nothing names keeps the CLI's label",
);

assert.equal(
  names(lineup("claude-opus-5-6"), KNOWN_MODELS, picker({}), routed)[0],
  "Default (Opus 5.6)",
  "a gateway that takes no alias over serves Claude, so Default reads like the rows beside it",
);

const namedSonnet = lineup("claude-opus-5-6", "Local Qwen");
const pointedSonnet = lineup("claude-opus-5-6", "glm-5", "glm-5");

for (const route of [routed, { ...routed, claudeToo: true }, undefined]) {
  assert.equal(
    names(namedSonnet, KNOWN_MODELS, picker({ aliasNames: { sonnet: "Local Qwen" } }), route)[0],
    "Default (recommended)",
    "a router that names an alias may send Default anywhere",
  );
  assert.equal(
    names(pointedSonnet, KNOWN_MODELS, picker({ aliasModels: { sonnet: "glm-5" } }), route)[0],
    "Default (recommended)",
    "an alias pointed at another maker's model is a router's too",
  );
}

const sonnetNamed = picker({ aliasNames: { sonnet: "Local Qwen" } });

assert.equal(
  names(lineup("claude-opus-5-6"), KNOWN_MODELS, sonnetNamed)[0],
  "Default (recommended)",
  "a lineup asked before the router was switched on: the turn goes to the router already",
);

const pinned = picker({ aliasModels: { opus: "claude-opus-4-8" } });

assert.equal(
  names(lineup("claude-opus-4-8"), KNOWN_MODELS, pinned)[0],
  "Default (Opus 4.8)",
  "a Claude id on an alias is a version pin, not a router",
);

// Default's rule stays on Default: a pointed alias still takes the name the catalog has for it.
const glm = { ...KNOWN_MODELS[0]!, id: "glm-5", name: "GLM 5" };

assert.equal(
  names(pointedSonnet, [...KNOWN_MODELS, glm], picker({ aliasModels: { sonnet: "glm-5" } }))[1],
  "GLM 5",
);

setClientLocale("zh-CN");

assert.equal(names(lineup("claude-opus-5-6"), KNOWN_MODELS)[0], "默认（Opus 5.6）");

setClientLocale("en");

console.log("catalog default name ok");
