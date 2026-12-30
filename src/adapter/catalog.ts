// The model ladder, the baked-in model list, the on-disk catalog cache and how a model id resolves.
// Declarations here came out of src/adapter.ts unchanged, each with the comment above it.
import { parsedWith } from "../schema-fits.js";
import { isRec, numberValue, stringOf } from "../decode.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LlmModelInfo, LlmResolvedModelInfo, ReasoningEffortId } from "@deepseek-ai/dsh-llm";
import z from "@deepseek-ai/schemastery";
import { brandString } from "@deepseek-ai/dsh-brand";
import { firstPartyOf } from "../first-party.js";
import type { FirstPartyProbe } from "../first-party.js";
import type { RouteFilter } from "./routing.js";
import { serverText } from "../locale.js";
import type { CliModel } from "../process.js";
import type { PickerOption, PickerSettings } from "../sessions.js";
import type { CustomModel } from "./config.js";
import { authHeaders, CLAUDE_HOME, STATE_DIR, writeJson } from "../state.js";

// No default effort is advertised: `--effort` is only sent when dsh picks one, so the CLI's own default rules.
/** The CLI's effort ladder, low to high; `readPickerSettings` validates `maxEffortLevel` against it. */
export const EFFORTS_ALL = ["low", "medium", "high", "xhigh", "max"] as const;

/** Trim an efforts list to those at or below `cap`. `"max"` and an absent cap keep everything.
 *  An id outside the ladder (a future level this build does not know) is left in, never hidden. */
function capEfforts(
  efforts: ReadonlyArray<string>,
  cap?: (typeof EFFORTS_ALL)[number],
): Array<string> {
  if (cap === undefined || cap === "max") {
    return [...efforts];
  }

  const ceiling = EFFORTS_ALL.indexOf(cap);
  const levels: ReadonlyArray<string> = EFFORTS_ALL;

  return efforts.filter((e) => {
    const i = levels.indexOf(e);

    return i === -1 || i <= ceiling;
  });
}

/** One effort level's capability flag, as the Models API reports it. */
type EffortLevelCaps = { supported?: boolean };

/** The effort capability block: an overall flag plus one flag per level. A level the plugin does
 *  not know is still a key here; `unknownEffortsOf` reads those. */
type EffortCaps = { supported?: boolean } & Partial<
  Record<(typeof EFFORTS_ALL)[number], EffortLevelCaps>
> & { [level: string]: EffortLevelCaps | boolean | undefined };

/** A level's flag block, or undefined for the overall boolean and for an absent key. */
const levelCaps = (v: EffortLevelCaps | boolean | undefined): EffortLevelCaps | undefined =>
  v === undefined || v === true || v === false ? undefined : v;

/** Levels the Models API marks supported that are not in `EFFORTS_ALL`. They are kept out of the
 *  picker on purpose (a new level is offered only after it has been looked at), and this is how
 *  one gets noticed: the names land on the row and Diagnostics lists them. */
export function unknownEffortsOf(eff: EffortCaps | undefined): Array<string> {
  if (!eff?.supported) {
    return [];
  }

  const known: ReadonlyArray<string> = EFFORTS_ALL;

  return Object.entries(eff)
    .filter(([k, v]) => k !== "supported" && !known.includes(k) && levelCaps(v)?.supported === true)
    .map(([k]) => k);
}

const EFFORTS_45 = ["low", "medium", "high"];

/** One picker row. `description` is dsh's own optional field, drawn under the name; only the CLI's
 *  rows carry one, and a row without one has no key, since dsh validates the shape it is given. */
interface CatalogModel {
  provider: string;
  id: string;
  name: string;
  contextWindow: number;
  efforts: ReadonlyArray<string>;
  description?: string;
  /** The Models API's `created_at`, as epoch ms; absent on a known or CLI row. Read by
   *  `mergeCatalog` to tell a model newer than the installed CLI from an old id it dropped. */
  createdAt?: number;
  /** Effort levels the Models API reports for this model that the plugin does not know yet. */
  unknownEfforts?: Array<string>;
  /** Set on one of the CLI's aliases that a router took over (`mergeCatalog`), to the alias
   *  (`sonnet`, `opus`, `haiku`): the model behind it is the router's, so its window is not
   *  Claude's and can be set in Settings, where the alias is the key it is kept under. */
  routers?: string;
  /** The window on this row is one the plugin decided or was told, not one the CLI knows for the
   *  model: a router's alias, or a row whose entry states a size. A session on such a row is
   *  started with that window, since the CLI would otherwise manage it against its own guess. */
  sized?: true;
}

/** Build one KNOWN_MODELS row: the provider is always claude-code, so callers pass only the id, label, context window and efforts, filling description when given. */
const M = (
  id: string,
  label: string,
  contextWindow: number,
  efforts: ReadonlyArray<string>,
  description?: string,
): CatalogModel => {
  const row: CatalogModel = { provider: "claude-code", id, name: label, contextWindow, efforts };

  if (description !== undefined) {
    row.description = description;
  }

  return row;
};

// The floor a brand-new box falls back to when the Models API is unreachable and no catalog has
// ever been cached to disk yet. Once a fetch succeeds its result is persisted and seeds later boots,
// so this list only matters on the first offline boot. Ids are what `claude --model` accepts.
//
// The window here is the one the CLI manages a session against on a first-party login, read off
// Claude Code 2.1.274's own model table (`context:{window:1e6,native_1m:!0}` for Fable 5.1, Fable 5,
// Opus 5, Opus 4.8, Opus 4.7 and Sonnet 5; `window:200000` for the rest). Behind a proxy the CLI
// demotes every 1M row to 200,000 (`dXn`: "declared 1M, believed 200k" unless the base URL is
// api.anthropic.com or `_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL` is set), and `contextUsage`
// reports that as `assumedBehind`. Any figure here is a guess until a session answers;
// `liveWindows` below replaces it with what the CLI reports.
export const KNOWN_MODELS = [
  M("claude-fable-5-1", "Claude Fable 5.1", 1_000_000, EFFORTS_ALL),
  M("claude-fable-5", "Claude Fable 5", 1_000_000, EFFORTS_ALL),
  M("claude-opus-5", "Claude Opus 5", 1_000_000, EFFORTS_ALL),
  M("claude-opus-4-8", "Claude Opus 4.8", 1_000_000, EFFORTS_ALL),
  M("claude-opus-4-7", "Claude Opus 4.7", 1_000_000, EFFORTS_ALL),
  M("claude-opus-4-6", "Claude Opus 4.6", 200_000, ["low", "medium", "high", "max"]),
  M("claude-sonnet-5", "Claude Sonnet 5", 1_000_000, EFFORTS_ALL),
  M("claude-sonnet-4-6", "Claude Sonnet 4.6", 200_000, ["low", "medium", "high", "max"]),
  M("claude-opus-4-5", "Claude Opus 4.5", 200_000, EFFORTS_45),
  M("claude-sonnet-4-5", "Claude Sonnet 4.5", 200_000, []),
  M("claude-haiku-4-5", "Claude Haiku 4.5", 200_000, []),
];

/**
 * The Models API dates some ids (`claude-haiku-4-5-20251001`) and leaves others alone
 * (`claude-opus-5`), while the list above and the CLI's own picker use the undated form. The CLI
 * takes either, but dsh keys a model by its id: a lineup that spells the same model one way from
 * the API and another from this list retires the enabled one and offers a fresh unselected copy
 * every time the source changes. So an API id whose undated form is one we know is advertised
 * undated, and an id we do not know keeps whatever the API called it.
 */
export const stableModelId = (id: string): string => {
  const bare = id.replace(/-\d{8}$/, "");

  return bare !== id && KNOWN_MODELS.some((m) => m.id === bare) ? bare : id;
};

// ---------------------------------------------------------------------------
// Model catalog

export const CATALOG_TTL_MS = 10 * 60 * 1000;

/** How long the first listing of a boot waits for the lineup probe (`probeCliModels`) before it
 *  answers from what it has. A cold `claude -p` answered `list_models` in about 1.3 s on 2.1.309
 *  (2026-10-23); the probe itself keeps going past this, and its answer serves the next listing. */
export const LINEUP_PROBE_WAIT_MS = 5000;

/** The lineup probe's command line: stream-json both ways, so a control request can be written and
 *  its answer read, and no transcript, since no prompt is ever sent to it. */
export const LINEUP_PROBE_ARGS = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--no-session-persistence",
];

let catalog = { at: 0, models: KNOWN_MODELS };

/** Where the last catalog the API gave us is kept, so a boot with the API down still lists the real
 *  models instead of the baked-in floor. Written on every successful fetch, read once per process. */
/** Path to the on-disk catalog cache. Honors DSH_OMC_STATE_DIR so a test can aim it at an empty
 *  dir and exercise the offline floor without depending on whatever this box has cached. */
const catalogCachePath = () => join(process.env.DSH_OMC_STATE_DIR ?? STATE_DIR, "models.json");
let diskSeeded = false;

/** The shape a cached row must still hold. The cache is our own write, but a truncated or hand-edited
 *  file must never slip a malformed row into the catalog dsh validates, so it is re-parsed on read. */
const CachedCatalog = z.array(
  z.object({
    provider: z.const("claude-code"),
    id: z.string(),
    name: z.string(),
    contextWindow: z.number(),
    efforts: z.array(z.string()),
    createdAt: z.number(),
    unknownEfforts: z.array(z.string()),
  }),
);

/** Parse a persisted catalog file. Anything malformed reads as empty, so the caller falls back. */
export function parseCatalogCache(text: string): Array<ReturnType<typeof M>> {
  try {
    return (parsedWith(CachedCatalog, text) ?? []).flatMap((r) => {
      if (r.id.length === 0 || r.name.length === 0) {
        return [];
      }

      const row = M(r.id, r.name, r.contextWindow, r.efforts);

      if (r.createdAt !== undefined) {
        row.createdAt = r.createdAt;
      }

      // Kept across a restart, so Diagnostics still names a new level before the next live read.
      if (r.unknownEfforts && r.unknownEfforts.length > 0) {
        row.unknownEfforts = r.unknownEfforts;
      }

      return [row];
    });
  } catch {
    return [];
  }
}

/** Seed the in-memory catalog from disk once, unless a live fetch has already replaced it. `at`
 *  stays 0 so the next `getCatalog` still tries the API; the disk copy only survives a failed fetch. */
async function seedFromDisk() {
  if (diskSeeded) {
    return;
  }

  diskSeeded = true;

  if (catalog.at !== 0) {
    return;
  }

  try {
    const rows = parseCatalogCache(await readFile(catalogCachePath(), "utf8"));

    if (rows.length > 0 && catalog.at === 0) {
      catalog = { at: 0, models: rows };
    }
  } catch {
    /* no cache yet or unreadable: the KNOWN_MODELS floor stays */
  }
}

/** Persist a fetched catalog for later boots. Best effort: a write that fails just misses the seed. */
async function persistCatalog(models: Array<ReturnType<typeof M>>) {
  try {
    await writeJson(catalogCachePath(), models, { ours: true });
  } catch {
    /* read-only state dir or full disk: fall through, the fetch still served this boot */
  }
}

/** True for a value the effort block can hold: the overall flag, or a level's block. */
const isEffortEntry = (x: unknown): x is EffortLevelCaps | boolean =>
  x === true ||
  x === false ||
  (isRec(x) && (x.supported === undefined || x.supported === true || x.supported === false));

/** The effort capability block of a Models API row, keeping the flags and level blocks it can read
 *  and skipping any other value, so a field the API adds later does not cost the model its
 *  efforts. Undefined when the row has no block. */
export function effortCapsOf(row: { effort?: unknown }): EffortCaps | undefined {
  const raw = row.effort;

  if (!isRec(raw)) {
    return undefined;
  }

  const caps: EffortCaps = {};

  for (const [key, value] of Object.entries(raw)) {
    if (isEffortEntry(value)) {
      caps[key] = value;
    }
  }

  return caps;
}

/** One entry of the Anthropic Models API list, in the shape the picker uses. */
export function modelFromApi(m: {
  id?: string;
  display_name?: string;
  max_input_tokens?: number;
  capabilities?: { effort?: EffortCaps };
  created_at?: string;
}): CatalogModel {
  const eff = m.capabilities?.effort;
  const efforts: Array<string> = eff?.supported ? EFFORTS_ALL.filter((l) => eff[l]?.supported) : [];
  const id = stableModelId(m.id ?? "");
  const row = M(id, m.display_name ?? id, m.max_input_tokens ?? 200_000, efforts);
  const unknown = unknownEffortsOf(eff);

  if (unknown.length > 0) {
    row.unknownEfforts = unknown;
  }

  const created = m.created_at ? Date.parse(m.created_at) : Number.NaN;

  if (!Number.isNaN(created)) {
    row.createdAt = created;
  }

  return row;
}

/**
 * The CLI's own picker (`list_models`, asked of the first live process each boot) goes first:
 * its values are what `claude --model` accepts for this login, aliases such as `default` and the
 * `[1m]` variants included. API and known models it does not already cover follow, so older
 * ids stored in dsh sessions keep resolving.
 *
 * Then settings.json gets the say the terminal gives it, in the CLI's own order: `modelPicker`
 * rows are appended after that lineup, `replaceBuiltInOptions` cuts the lineup back to Default,
 * and `availableModels` filters whatever is left. Default always survives, an absent allowlist
 * filters nothing and an empty one leaves Default alone.
 */
const strip = (id: string) => (id.endsWith("[1m]") ? id.slice(0, -4) : id);

/** An allowlist entry and a model id meet in one shape: no `claude-` prefix, no `[1m]` suffix. */
const bareId = (id: string) => {
  const s = strip(id);

  return s.startsWith("claude-") ? s.slice("claude-".length) : s;
};

/**
 * The window a live session reported, which outranks every guess this file makes.
 *
 * Both sources above answer a different question than the one dsh's context ring asks. The Models
 * API sends `max_input_tokens` and `KNOWN_MODELS` is a baked-in copy of the same figure: what the
 * model can hold. What the ring needs is what the CLI manages the session against, and the two part
 * company. Opus 5 holds a million and runs at 200,000 until 1M is turned on. Only a session knows
 * which it got, so the figure is taken from that session's own `get_context_usage` and kept per
 * model id for every later read.
 *
 * Kept on disk in `context-windows.json` beside the catalog cache, so a restart, or a model newer
 * than this build that only the CLI names, keeps the window a session last reported instead of
 * falling back to a guess. Wrong when the box's setup changes under a stored figure (a proxy added
 * or removed, 1M turned on or off): the stale figure stands until that model's next context read.
 * Also wrong when one box runs a model both plain and `[1m]`: both bank under one key, so whichever
 * ran last answers for both, now across restarts too.
 */
const liveWindows = new Map<string, number>();

/** Where `liveWindows` is kept between boots; DSH_OMC_STATE_DIR moves it for tests, as the catalog's. */
const windowsPath = () => join(process.env.DSH_OMC_STATE_DIR ?? STATE_DIR, "context-windows.json");
let windowsSeed: Promise<void> | undefined;

/** The last write queued, so writes land in the order they were asked and the newest map wins. */
let windowsWrite: Promise<void> = Promise.resolve();

/** Ids a session reported since this process started. A figure read back from disk is not in it,
 *  so the once-per-model ask between turns still refreshes a stored figure. */
const reportedThisBoot = new Set<string>();

/** The windows file: model id to the window its last session reported. Our own write, re-parsed
 *  on read so a hand-edited or truncated file is dropped whole rather than half-trusted. */
const StoredWindows = z.dict(z.number());

/** Load the stored windows once per process. A figure a session already reported this boot wins
 *  over the stored one; a malformed file is ignored and a non-positive figure skipped, never thrown. */
export const seedLiveWindows = (): Promise<void> =>
  (windowsSeed ??= (async () => {
    try {
      const stored = parsedWith(StoredWindows, await readFile(windowsPath(), "utf8"));

      for (const [id, n] of Object.entries(stored ?? {})) {
        if (Number.isFinite(n) && n > 0 && !liveWindows.has(id)) {
          liveWindows.set(id, n);
        }
      }
    } catch {
      /* no file yet or unreadable: windows are relearned from the next context reads */
    }
  })());

/** Queue a write of every known window. Writes run one after another and each reads the map when
 *  it runs, so the last to land holds the newest figures; `writeJson`'s temp file and rename keep a
 *  crash from tearing it. Best effort: a failed write costs a guess after the next restart. */
function persistLiveWindows() {
  windowsWrite = windowsWrite.then(() =>
    writeJson(windowsPath(), Object.fromEntries(liveWindows)).catch(() => {
      /* read-only state dir or full disk: this boot still has the figures in memory */
    }),
  );

  return windowsWrite;
}

/** Resolves once every window write asked for so far has landed; tests await it. Waits for the seed
 *  first, because a note queues its write only after the seed, in a callback that runs before this. */
export const flushLiveWindows = async (): Promise<void> => {
  await seedLiveWindows();
  await windowsWrite;
};

/** Whether a session reported this model's window since this process started. */
export const windowReportedThisBoot = (modelId: string): boolean =>
  reportedThisBoot.has(windowKey(modelId));

/** The liveWindows key: strip any ANSI codes and resolve to the stable id, so a window looked up by the CLI's raw model id matches the normalized one stored here. */
export const windowKey = (id: string) => stableModelId(strip(id));

/** Claude Code's env flag for "the base URL is a proxy in front of Anthropic" (`Xo()` in 2.1.274). */
export const FIRST_PARTY_FLAG = "_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL";

/** The base URL when it names a host the CLI does not treat as first-party, else undefined. The
 *  test is the CLI's own (`av()` in 2.1.274: `new URL(e).host` against `["api.anthropic.com"]`),
 *  `host` with its port included, so this fires exactly when the CLI demotes. */
export const proxyBaseUrl = (raw: string | undefined): string | undefined => {
  if (!raw) {
    return undefined;
  }

  try {
    return new URL(raw).host === "api.anthropic.com" ? undefined : raw;
  } catch {
    return raw;
  }
};

/**
 * Whether the base URL in force for a mount reaches Anthropic. `raw` is that URL as the mount's
 * settings and environment give it (`routeEnv`), which is not always this process's own
 * `ANTHROPIC_BASE_URL`: settings.json's `env` outranks it for the CLI. No URL, or Anthropic's
 * own, is false without a request, since the flag changes nothing there. Otherwise the answer is
 * kept per URL (`firstPartyOf`), so one turn in a while waits on the request and an unanswered
 * probe is asked again by the next turn, a proxy still starting being the likeliest reason.
 */
export const detectFirstParty = async (raw: string | undefined): Promise<FirstPartyProbe> => {
  const baseUrl = proxyBaseUrl(raw);

  return baseUrl ? firstPartyOf(baseUrl) : false;
};

/** Record what a session answered. A missing or nonsense figure leaves the last good one standing. */
export const noteLiveWindow = (modelId: string | undefined, maxTokens: number | undefined) => {
  if (modelId === undefined || maxTokens === undefined || !Number.isFinite(maxTokens)) {
    return;
  }

  if (maxTokens <= 0) {
    return;
  }

  const key = windowKey(modelId);
  reportedThisBoot.add(key);

  if (liveWindows.get(key) === maxTokens) {
    return;
  }

  liveWindows.set(key, maxTokens);
  // After the seed, so a figure noted before the first catalog read never overwrites the stored file.
  void seedLiveWindows().then(persistLiveWindows);
};

/** The context window a live session last reported for this model, which beats the catalog's
 *  figure because it is what this box's CLI actually runs with (a proxy can demote a 1M model to
 *  200k). Keyed by the stable id, so an alias and its dated spelling share one answer. Undefined
 *  until some session has reported it. */
export const liveWindowFor = (modelId: string): number | undefined =>
  liveWindows.get(windowKey(modelId));

/**
 * The known row a CLI row resolves to: the same id, or that id with the Models API's date suffix
 * (`claude-haiku-4-5-20251001`), and never an id it merely starts with. `claude-opus-5-5` starts
 * with `claude-opus-5`, and a bare prefix match put Opus 5.5 under Opus 5's id and name.
 */
const knownRow = <T extends { id: string }>(
  base: Array<T>,
  resolvedModel: string,
): T | undefined => {
  const bare = strip(resolvedModel);
  const undated = bare.replace(/-\d{8}$/, "");

  return base.find((b) => b.id === bare || b.id.replace(/-\d{8}$/, "") === undated);
};

/**
 * The name a model gets when no API row or table row names it: `claude-opus-5-5` reads
 * "Claude Opus 5.5", in the spelling the API gives its own rows, so a model newer than this build
 * does not stand in the picker as the CLI's bare "Opus" beside "Claude Opus 5". Undefined for an id
 * outside the `claude-<family>-<version>` shape, which keeps the CLI's label. Wrong for a family
 * the API spells with more than one capital: none today.
 */
export const nameFromId = (id: string): string | undefined => {
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)?)$/.exec(strip(id).replace(/-\d{8}$/, ""));

  if (!m?.[1] || !m[2]) {
    return undefined;
  }

  return `Claude ${m[1].charAt(0).toUpperCase()}${m[1].slice(1)} ${m[2].replace("-", ".")}`;
};

/** The three forms an entry takes: a family alias, a version prefix, or the whole id. */
const allows = (entry: string, id: string) => {
  const want = bareId(entry);
  const have = bareId(id);

  return have === want || have.startsWith(`${want}-`);
};

/**
 * Drops the rows a `hiddenModels` entry names. An entry matches a row's id exactly or with a date
 * stamp after it (`claude-haiku-4-5` hides `claude-haiku-4-5-20251001`), never a longer version:
 * `claude-opus-5` leaves `claude-opus-5-5` in the picker. `default` is never hidden, and only the
 * picker changes: a session already on a hidden model keeps running.
 */
export const withoutHiddenModels = <T extends { id: string }>(
  rows: ReadonlyArray<T>,
  hidden: ReadonlyArray<string>,
): Array<T> => {
  const wanted = hidden.map(bareId);

  return rows.filter((r) => {
    const have = bareId(r.id);

    return (
      r.id === "default" ||
      !wanted.some(
        (w) =>
          have === w ||
          new RegExp(`^${w.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}-\\d{8}$`).test(have),
      )
    );
  });
};

/** The hints-store key that hides one model from one box's picker: `hideModel:<provider>:<id>`
 *  set to true, the provider being the mount's id (`claude-code`, `claude-code-<box>`). */
export const hideModelHint = (provider: string, id: string): string =>
  `hideModel:${provider}:${id}`;

/**
 * The model ids the Settings switches hid for one mount, read off the hints store. Only a `true`
 * under that mount's `hideModel:<provider>:` prefix counts; the store drops `false`, so a model
 * switched back on simply has no key, and another box's keys are another box's list. The ids are
 * matched by `withoutHiddenModels`, so an id the lineup has since renamed hides nothing and harms
 * nothing.
 */
export const hintHiddenModels = (
  hints: Record<string, boolean | number>,
  provider: string,
): Array<string> => {
  const prefix = hideModelHint(provider, "");

  return Object.entries(hints)
    .filter(([k, v]) => k.startsWith(prefix) && v === true)
    .map(([k]) => k.slice(prefix.length));
};

/**
 * The patch that carries hides written before the key named a box (`hideModel:<id>`, until
 * 2026-10-28) over to the default mount's key, and removes the old ones. Nothing reads the bare
 * form since then, so those models came back into the picker with no switch showing them hidden.
 * A bare key is one with no second colon: every id of that time was a Claude id, which has none.
 * Empty when there is nothing to move.
 */
export const carriedHides = (hints: Record<string, boolean | number>) => {
  const patch: Record<string, boolean> = {};

  for (const [key, value] of Object.entries(hints)) {
    const id = key.startsWith("hideModel:") ? key.slice("hideModel:".length) : "";

    if (id === "" || id.includes(":") || value !== true) {
      continue;
    }

    patch[key] = false;
    patch[hideModelHint("claude-code", id)] = true;
  }

  return patch;
};

/** The hints key a router alias's window is kept under, for one mount. */
export const routerWindowHint = (provider: string, alias: string): string =>
  `routerWindow:${provider}:${alias}`;

/** The windows Settings holds for one mount's router aliases, by alias, read off the hints
 *  store: whole numbers within the bounds a custom model's window is held to. */
export const hintRouterWindows = (hints: Record<string, boolean | number>, provider: string) => {
  const prefix = routerWindowHint(provider, "");
  const out: Record<string, number> = {};

  for (const [k, v] of Object.entries(hints)) {
    if (
      k.startsWith(prefix) &&
      Number.isInteger(v) &&
      Number(v) >= 1000 &&
      Number(v) <= 10_000_000
    ) {
      out[k.slice(prefix.length)] = Number(v);
    }
  }

  return out;
};

/**
 * settings.json's picker with the plugin config's `customModels` added as option rows, after the
 * file's own: `mergeCatalog` keeps the last row written for an id, so a model named in both takes
 * the plugin's label and window. Entries the picker
 * cannot use are dropped rather than refused: one with no model id, a window that is not a positive
 * whole number, an effort level the CLI does not have. No entries leaves `picker` as it was,
 * undefined included, so a box with none configured lists exactly what it listed before.
 * `availableModels` in settings.json still applies to these rows, as it does to the file's own.
 */
export function withCustomModels(
  picker: PickerSettings | undefined,
  custom: ReadonlyArray<CustomModel>,
): PickerSettings | undefined {
  const rows = custom.flatMap((c): Array<PickerOption> => {
    const model = c.model.trim();

    if (model === "") {
      return [];
    }

    const row: PickerOption = { model, added: true };

    if (c.label !== undefined && c.label.trim() !== "") {
      row.label = c.label.trim();
    }

    if (c.contextWindow !== undefined && Number.isInteger(c.contextWindow) && c.contextWindow > 0) {
      row.contextWindow = c.contextWindow;
    }

    // An empty list is what the config schema fills in for an entry that names none, so it means
    // "not said" and a model the catalog knows keeps its own levels.
    const efforts = EFFORTS_ALL.filter((level) => c.efforts?.includes(level));

    if (efforts.length > 0) {
      row.efforts = efforts;
    }

    return [row];
  });

  if (rows.length === 0) {
    return picker;
  }

  const base = picker ?? { options: [], replaceBuiltInOptions: false };

  return { ...base, options: [...base.options, ...rows] };
}

/** The window a router's alias row gets until someone states the real one: what the CLI assumes
 *  for a model it has never heard of, since the model behind the alias is not one this catalog
 *  can look up. */
export const ROUTED_WINDOW = 200_000;

/** One row on its way through `mergeCatalog`: the row, the id the allowlist reads it by, and what
 *  the route filter needs to know about where it came from. */
interface MergedRow {
  row: CatalogModel;
  match: string;
  /** The router's or the user's own: an alias the router named, or a row written out by hand. */
  routers: boolean;
  /** Added through the plugin for a model the catalog does not know. */
  foreign?: boolean;
}

/** A full id some session asked for, which the CLI echoes back without knowing the model. */
const isCustomRow = (c: CliModel) => c.description === "Custom model";

/** Merges the CLI's model rows into the catalog, giving each known model a single stable id and
 *  name so the picker offers the same lineup whether or not the CLI has yet learned the model's
 *  short spelling. */
export function mergeCatalog(
  cli: Array<CliModel>,
  base: Array<ReturnType<typeof M>>,
  picker?: PickerSettings,
  route?: RouteFilter,
) {
  if (cli.length === 0 && !picker) {
    return base;
  }

  // A model the API lists that the CLI's picker does not, released after every model the CLI
  // does offer, is one the installed CLI predates: its row says so, so a reader who picks it and
  // gets a refusal knows which update fixes it.
  // Dated only through the base: with no CLI row found there (a stale API cache), nothing is called
  // newer, since every dated row would be. Wrong for a real newer model in that state: unmarked.
  const dated = cli.flatMap((c) => {
    const at = isCustomRow(c) ? 0 : (knownRow(base, c.resolvedModel)?.createdAt ?? 0);

    return at > 0 ? [at] : [];
  });

  const newestCli = dated.length > 0 ? Math.max(...dated) : Number.POSITIVE_INFINITY;
  const newer = (b: CatalogModel) => b.createdAt !== undefined && b.createdAt > newestCli;

  // With an alias in a router's hands, a Claude name on Default could be a model the turn never
  // reaches, so Default keeps the CLI's label. Read off the file alone: a lineup asked before the
  // router was switched on does not show it yet, and the turn goes to the router already.
  const takenOver =
    Object.keys(picker?.aliasNames ?? {}).length > 0 ||
    Object.values(picker?.aliasModels ?? {}).some((model) => !/claude/i.test(model));

  // A CLI row is keyed by an alias (`opus`, `default`), so each row carries the id the allowlist reads.
  const fromCli = cli.map((c) => {
    const known = knownRow(base, c.resolvedModel);
    const window = c.resolvedModel.endsWith("[1m]") ? 1_000_000 : (known?.contextWindow ?? 200_000);

    // The CLI is asked for its picker once a process is live, so before that answer the lineup
    // spells a model `claude-haiku-4-5` and after it `haiku`. Anything holding an id across that
    // moment, a dsh subagent allowlist or a stored session model, reads the other spelling as a
    // model that is gone. A row landing on a model this catalog already knows takes that model's
    // id, so both states offer the same ids; `default` and a `[1m]` variant have none to take.
    const stable =
      c.value === "default" || c.resolvedModel.endsWith("[1m]") ? undefined : known?.id;

    // The CLI names its rows for a terminal picker that shows nothing else ("Opus (1M context)",
    // "Fable", "Sonnet"), and the known rows that follow here read "Claude Opus 5"; two spellings
    // in one menu read as two lineups (owner, 2026-09-16). A row landing on a known model takes
    // that model's name, with the window named the way the CLI names it. The CLI calls its default
    // row "Default (recommended)" and says which model that is only in the description, so the row
    // is named after the model it starts.
    const name = known?.name ?? nameFromId(c.resolvedModel);
    // The exception is a name someone gave the alias on purpose (`aliasNames`): a router that
    // sends `sonnet` to another model says so there, the CLI's row carries that name, and
    // replacing it with "Claude Sonnet 5" named a model the turn never reaches.
    const given = picker?.aliasNames?.[c.value];
    // Only when the lineup agrees with the file: a lineup asked before the router was switched
    // on still says "Sonnet" for an alias the file now names, and that row is not the router's.
    const named = given !== undefined && given === c.displayName;
    // An alias pointed at a model that is not Claude's is the router's too, named or not: CC
    // Switch connected straight to a provider points every alias at the provider's model and
    // names only some. A Claude id there is a version pin or a cloud provider's spelling of the
    // same model, which is no remap. The lineup has to agree here as well.
    const target = picker?.aliasModels?.[c.value];

    const remapped =
      target !== undefined && !/claude/i.test(target) && strip(c.resolvedModel) === target;

    const long = c.resolvedModel.endsWith("[1m]");

    const label =
      name === undefined || named || (c.value === "default" && takenOver)
        ? c.displayName
        : c.value === "default"
          ? serverText("modelDefault", {
              model: `${name.replace(/^Claude /, "")}${long ? " 1M" : ""}`,
            })
          : `${name}${long ? " (1M context)" : ""}`;

    // Only where the mount hands sizes over, which it does when its requests do not go straight
    // to Anthropic. Someone who names an alias on a direct box (a pinned version, say) still
    // reaches the Claude model the CLI knows, and its window is left alone.
    const sizes = picker?.routerWindows;
    const resized = (named || remapped) && sizes !== undefined;

    const row: MergedRow = {
      // A row the router took over reaches some other model, whose window nobody here knows.
      // Claude's figure for the alias (1M for Sonnet 5) promises room a local model may not
      // have, and the CLI believes that figure too (measured on 2.1.322: 1,000,000 for `sonnet`
      // behind a router). The row takes a modest default instead and is marked `sized`, so the
      // session is started with it; an entry for the same id can state the real size.
      row: M(
        stable ?? c.value,
        label,
        resized ? (sizes[c.value] ?? ROUTED_WINDOW) : window,
        c.efforts,
        isCustomRow(c) && known && newer(known) ? serverText("modelNeedsCliUpdate") : c.description,
      ),
      match: c.resolvedModel,
      routers: named || remapped,
    };

    if (resized) {
      row.row.routers = c.value;
      row.row.sized = true;
    }

    return row;
  });

  // A known model follows unless a CLI row already carries its exact id. A `[1m]` variant or the
  // `default` alias resolving to it keeps its own id, so it does not cover the plain one: a session
  // bound to `claude-fable-5-1` must still find that row, or the picker shows the raw id and an
  // empty menu (seen 2026-09-10, when the CLI's lineup offered only `claude-fable-5-1[1m]`).
  const emitted = new Set(fromCli.map((r) => r.row.id));

  // With a CLI lineup in hand, the CLI decides what is current. A base row stays only when the CLI
  // reaches it through an alias that keeps its own id (`default`, a `[1m]` variant), so a session
  // bound to the plain id still finds its row, or when the API lists it as newer than the CLI.
  // Everything else is a model the CLI dropped, and it leaves the picker with the CLI that
  // dropped it. Wrong for a session still bound to one of those that someone wants to keep: its
  // turns run (dsh gates only a new pick on the list, and `resolveModelInfo` still finds the
  // model's metadata), but `StaleModelRepair` moves it to its family's newest listed model when it
  // is opened idle. A `modelPicker.options` row with the full id keeps a model listed.
  const reached = new Set(cli.map((c) => strip(c.resolvedModel).replace(/-\d{8}$/, "")));

  const keep = (b: CatalogModel) =>
    !emitted.has(b.id) &&
    (cli.length === 0 || reached.has(b.id.replace(/-\d{8}$/, "")) || newer(b));

  const leftover = (b: CatalogModel): CatalogModel =>
    cli.length > 0 && newer(b) ? { ...b, description: serverText("modelNeedsCliUpdate") } : b;

  let rows: Array<MergedRow> = [
    ...fromCli,
    ...base.flatMap((b) => (keep(b) ? [{ row: leftover(b), match: b.id, routers: false }] : [])),
  ];

  if (picker) {
    const extra = picker.options.map((o): MergedRow => {
      const exact = knownRow(base, o.model);
      const known = exact ?? base.find((b) => allows(o.model, b.id) || allows(b.id, o.model));
      // A row that only starts the same lends its window, never its name.
      const label = o.label ?? exact?.name ?? nameFromId(o.model) ?? known?.name ?? o.model;

      const row = M(
        o.model,
        label,
        o.contextWindow ?? known?.contextWindow ?? 200_000,
        o.efforts ?? known?.efforts ?? [],
      );

      // A size someone stated for a model the plugin added is the only thing that knows it.
      if (o.added === true && o.contextWindow !== undefined) {
        row.sized = true;
      }

      return {
        row,
        match: o.model,
        // A row someone wrote out is theirs whatever the router names, so it stays while routed.
        routers: true,
        // A row the plugin added for a model Anthropic's catalog does not list: only a router
        // can answer for it. One that names a Claude model (to keep a retired one listed, or to
        // give it another window) answers without a router and is not foreign.
        foreign: o.added === true && known === undefined,
      };
    });

    if (picker.replaceBuiltInOptions) {
      rows = rows.filter((r) => r.row.id === "default");
    }

    rows = [...rows, ...extra];
    const allow = picker.availableModels;

    if (allow) {
      rows = rows.filter((r) => r.row.id === "default" || allow.some((e) => allows(e, r.match)));
    }
  }

  // The listing follows where this mount's traffic goes. Straight to Anthropic, a model only a
  // router could answer for is left out: picked there, its turn fails. Through a router that
  // names the aliases it remaps, Claude's own rows are left out instead: the router sends them
  // wherever it likes, and "Claude Opus 5" on a row that reaches a local model is the confusion
  // this exists to end. Only once the lineup shows one of those names, so a lineup that predates
  // the switch never empties the menu, and never for a gateway that names nothing: its Claude
  // rows are real. `unknown`, and a caller that passes no route (`fullModelInfo`, the Settings
  // list), keep every row.
  if (route?.state === "direct") {
    // By id as well as by mark: once a session has run on such a model the CLI lists it in its
    // own lineup, and that row would otherwise stand in for the one just left out.
    const foreign = new Set(rows.filter((r) => r.foreign === true).map((r) => r.row.id));
    rows = rows.filter((r) => !foreign.has(r.row.id) && !foreign.has(r.match));
  }

  if (route?.state === "routed" && !route.claudeToo && fromCli.some((r) => r.routers)) {
    rows = rows.filter((r) => r.row.id === "default" || r.routers);
  }

  // Two aliases can resolve to one model, and they now share its id. The row keeps the place of
  // the first one listed and the values of the last, which is why a `customModels` entry, added
  // after settings.json's own, is the one whose label and window show.
  return [...new Map(rows.map((r) => [r.row.id, r.row])).values()];
}

/** Each effort level the last Models API read reported that the plugin does not know, with the
 *  models that carry it, for Diagnostics. Empty until a read has happened, and after a read that
 *  found none. */
export function unknownEffortLevels(): Array<{ level: string; models: Array<string> }> {
  const byLevel = new Map<string, Array<string>>();

  for (const m of catalog.models) {
    for (const level of m.unknownEfforts ?? []) {
      byLevel.set(level, [...(byLevel.get(level) ?? []), m.name]);
    }
  }

  return [...byLevel].map(([level, models]) => ({ level, models }));
}

/**
 * The catalog as it stands, with no read of the Models API: what a turn about to start uses to
 * look up its own row. `getCatalog` waits on that API whenever the cache is stale, and when the
 * API cannot be reached the cache stays stale, so each call there costs the request's timeout.
 * A listing can afford that once; a turn that asked several times before it spawned could not.
 */
export async function catalogNow(
  cli: Array<CliModel> = [],
  picker?: PickerSettings,
  route?: RouteFilter,
) {
  await Promise.all([seedFromDisk(), seedLiveWindows()]);

  return mergeCatalog(cli, catalog.models, picker, route);
}

/** Serves the model catalog from cache, fetching Anthropic's API when the cache is stale, and
 *  keeps the last good catalog on any failure so the picker never goes empty. */
export async function getCatalog(
  fetchImpl = fetch,
  cli: Array<CliModel> = [],
  picker?: PickerSettings,
  route?: RouteFilter,
) {
  await Promise.all([seedFromDisk(), seedLiveWindows()]);
  await refreshIfStale(fetchImpl);

  return mergeCatalog(cli, catalog.models, picker, route);
}

/**
 * The rows to resolve `model` from, for a session that runs on it. dsh asks before every step of a
 * turn, so a list that already knows the model answers at once, however old, and the API is read
 * behind the caller for the next step. Waits for the API as `getCatalog` does when no row is the
 * model itself, or when no list of the API's was ever read here: a longer id that begins with this
 * one may be another model, with another name, window and efforts.
 */
export async function catalogFor(
  model: string,
  cli: Array<CliModel>,
  picker?: PickerSettings,
  fetchImpl = fetch,
) {
  const rows = await catalogNow(cli, picker);

  if (catalog.models === KNOWN_MODELS || !exactRow(model, [...rows, ...catalog.models])) {
    return getCatalog(fetchImpl, cli, picker);
  }

  void refreshIfStale(fetchImpl).catch(() => {});

  return rows;
}

/** Read the Models API again when the kept list is past its time; settles at once when it is not. */
async function refreshIfStale(fetchImpl: typeof fetch): Promise<void> {
  if (Date.now() - catalog.at < CATALOG_TTL_MS) {
    return;
  }

  // One read of the Models API at a time: every mount asks when the cache goes stale, and each
  // used to fire its own call (and, offline, wait out its own five-second timeout).
  apiRead ??= refreshFromApi(fetchImpl).finally(() => {
    apiRead = undefined;
  });
  await apiRead;
}

/** The Models API read in flight, shared by every caller that finds the cache stale meanwhile. */
let apiRead: Promise<void> | undefined;

/** Refresh `catalog` from Anthropic's Models API, keeping the last good list on any failure and
 *  marking the attempt so the next one waits out the TTL. */
async function refreshFromApi(fetchImpl: typeof fetch): Promise<void> {
  const headers = await authHeaders(CLAUDE_HOME);

  if (headers) {
    try {
      const res = await fetchImpl("https://api.anthropic.com/v1/models?limit=100", {
        headers: {
          ...headers,
          "anthropic-version": "2023-06-01",
        },
        signal: AbortSignal.timeout(5000),
      });

      if (res.ok) {
        const body: unknown = await res.json();

        const data: ReadonlyArray<unknown> =
          isRec(body) && Array.isArray(body.data) ? body.data : [];

        // Two dated ids can land on one undated id; the first the API lists wins. A row that is
        // not an object is skipped, and each field is kept only when it has the type read.
        const mapped: Array<ReturnType<typeof M>> = data.flatMap((v) => {
          if (!isRec(v)) {
            return [];
          }

          const caps = v.capabilities;

          return [
            modelFromApi({
              id: stringOf(v.id),
              display_name: stringOf(v.display_name),
              max_input_tokens: numberValue(v.max_input_tokens),
              capabilities: isRec(caps) ? { effort: effortCapsOf(caps) } : undefined,
              created_at: stringOf(v.created_at),
            }),
          ];
        });

        const models = [...new Map(mapped.map((m) => [m.id, m])).values()];

        if (models.length > 0) {
          catalog = { at: Date.now(), models };
          void persistCatalog(models);
        }

        return;
      }
    } catch {
      /* offline or rejected: keep previous catalog */
    }
  }

  catalog = { at: Date.now(), models: catalog.models }; // retry no sooner than the TTL
}

/** The provider-scoped half of a model entry; every Claude model takes text and images. */
export function modelInfo(
  provider: string,
  model: { id?: string; name?: string; description?: string },
) {
  const info: LlmModelInfo = {
    provider,
    id: model.id ?? "",
    name: model.name ?? "",
    inputModalities: ["text", "image"] as const,
  };

  if (model.description !== undefined) {
    info.description = model.description;
  }

  return info;
}

/**
 * The row that describes `modelId`, undefined when none does.
 * A session stored before the ids settled asks for the dated one; it still names a model we know.
 * A `modelPicker.options` row may be written without the prefix (`opus-4-5`), the form the CLI
 * accepts; without the last lookup it resolved with no efforts and a stored effort failed its turns.
 */
const rowFor = (modelId: string, pool: Array<ReturnType<typeof M>>) =>
  pool.find((m) => m.id === modelId) ??
  pool.find((m) => m.id.startsWith(modelId)) ??
  exactRow(modelId, pool);

/** The row of this very model, its id as asked, undated or with the `claude-` prefix it was written
 *  without. Unlike `rowFor`, no longer id stands in for it. */
const exactRow = (modelId: string, pool: Array<ReturnType<typeof M>>) =>
  pool.find((m) => m.id === modelId) ??
  pool.find((m) => m.id === stableModelId(modelId)) ??
  pool.find((m) => m.id === `claude-${modelId}`);

/** Exact model metadata. `id` must echo the requested id: dsh-llm normalizeModelInfo rejects mismatches. */
export function resolveModelInfo(
  provider: string,
  modelId: string,
  models: Array<ReturnType<typeof M>> = catalog.models,
  cap?: (typeof EFFORTS_ALL)[number],
): LlmResolvedModelInfo {
  // The unmerged API cache sits between the listing and the table: a model the CLI dropped is
  // gone from `models` but still needs its efforts and window, or a session bound to it fails
  // every turn that carries a stored effort (dsh refuses an effort the model does not list).
  const pool = [...models, ...catalog.models, ...KNOWN_MODELS];

  const found = rowFor(modelId, pool);

  const info: LlmResolvedModelInfo = {
    ...modelInfo(provider, { id: modelId, name: found?.name ?? modelId }),
  };

  // A session's own answer first, whatever the tables say. It is the only figure that describes the
  // window the CLI compacts on, and it is right for a model released after this build.
  const live = liveWindowFor(modelId);

  if (!found) {
    if (live !== undefined) {
      info.context = { contextWindow: live };
    }

    return info;
  }

  // Except on a row whose window is stated (`sized`): the session is started with that number,
  // so the CLI's answer is the same number a moment late, and a size just changed in Settings
  // must not be hidden by the answer to the old one.
  info.context = {
    contextWindow: found.sized ? found.contextWindow : (live ?? found.contextWindow),
  };
  const efforts = capEfforts(found.efforts, cap);

  if (efforts.length > 0) {
    info.reasoning = {
      // Effort ids come from the CLI's own catalog; the brand marks provenance only.
      efforts: efforts.map((id) => ({ id: brandString<ReasoningEffortId>(id), name: id })),
    };
  }

  return info;
}
