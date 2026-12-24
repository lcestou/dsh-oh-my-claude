import type { LlmModelInfo, LlmResolvedModelInfo } from "@deepseek-ai/dsh-llm";
import type { FirstPartyProbe } from "../first-party.js";
import type { RouteFilter } from "./routing.js";
import type { CliModel } from "../process.js";
import type { PickerSettings } from "../sessions.js";
import type { CustomModel } from "./config.js";
/** The CLI's effort ladder, low to high; `readPickerSettings` validates `maxEffortLevel` against it. */
export declare const EFFORTS_ALL: readonly ["low", "medium", "high", "xhigh", "max"];
/** One effort level's capability flag, as the Models API reports it. */
type EffortLevelCaps = {
    supported?: boolean;
};
/** The effort capability block: an overall flag plus one flag per level. A level the plugin does
 *  not know is still a key here; `unknownEffortsOf` reads those. */
type EffortCaps = {
    supported?: boolean;
} & Partial<Record<(typeof EFFORTS_ALL)[number], EffortLevelCaps>> & {
    [level: string]: EffortLevelCaps | boolean | undefined;
};
/** Levels the Models API marks supported that are not in `EFFORTS_ALL`. They are kept out of the
 *  picker on purpose (a new level is offered only after it has been looked at), and this is how
 *  one gets noticed: the names land on the row and Diagnostics lists them. */
export declare function unknownEffortsOf(eff: EffortCaps | undefined): Array<string>;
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
declare const M: (id: string, label: string, contextWindow: number, efforts: ReadonlyArray<string>, description?: string) => CatalogModel;
export declare const KNOWN_MODELS: CatalogModel[];
/**
 * The Models API dates some ids (`claude-haiku-4-5-20251001`) and leaves others alone
 * (`claude-opus-5`), while the list above and the CLI's own picker use the undated form. The CLI
 * takes either, but dsh keys a model by its id: a lineup that spells the same model one way from
 * the API and another from this list retires the enabled one and offers a fresh unselected copy
 * every time the source changes. So an API id whose undated form is one we know is advertised
 * undated, and an id we do not know keeps whatever the API called it.
 */
export declare const stableModelId: (id: string) => string;
export declare const CATALOG_TTL_MS: number;
/** How long the first listing of a boot waits for the lineup probe (`probeCliModels`) before it
 *  answers from what it has. A cold `claude -p` answered `list_models` in about 1.3 s on 2.1.309
 *  (2026-10-23); the probe itself keeps going past this, and its answer serves the next listing. */
export declare const LINEUP_PROBE_WAIT_MS = 5000;
/** The lineup probe's command line: stream-json both ways, so a control request can be written and
 *  its answer read, and no transcript, since no prompt is ever sent to it. */
export declare const LINEUP_PROBE_ARGS: string[];
/** Parse a persisted catalog file. Anything malformed reads as empty, so the caller falls back. */
export declare function parseCatalogCache(text: string): Array<ReturnType<typeof M>>;
/** The effort capability block of a Models API row, keeping the flags and level blocks it can read
 *  and skipping any other value, so a field the API adds later does not cost the model its
 *  efforts. Undefined when the row has no block. */
export declare function effortCapsOf(row: {
    effort?: unknown;
}): EffortCaps | undefined;
/** One entry of the Anthropic Models API list, in the shape the picker uses. */
export declare function modelFromApi(m: {
    id?: string;
    display_name?: string;
    max_input_tokens?: number;
    capabilities?: {
        effort?: EffortCaps;
    };
    created_at?: string;
}): CatalogModel;
/** Load the stored windows once per process. A figure a session already reported this boot wins
 *  over the stored one; a malformed file is ignored and a non-positive figure skipped, never thrown. */
export declare const seedLiveWindows: () => Promise<void>;
/** Resolves once every window write asked for so far has landed; tests await it. Waits for the seed
 *  first, because a note queues its write only after the seed, in a callback that runs before this. */
export declare const flushLiveWindows: () => Promise<void>;
/** Whether a session reported this model's window since this process started. */
export declare const windowReportedThisBoot: (modelId: string) => boolean;
/** The liveWindows key: strip any ANSI codes and resolve to the stable id, so a window looked up by the CLI's raw model id matches the normalized one stored here. */
export declare const windowKey: (id: string) => string;
/** Claude Code's env flag for "the base URL is a proxy in front of Anthropic" (`Xo()` in 2.1.274). */
export declare const FIRST_PARTY_FLAG = "_CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL";
/** The base URL when it names a host the CLI does not treat as first-party, else undefined. The
 *  test is the CLI's own (`av()` in 2.1.274: `new URL(e).host` against `["api.anthropic.com"]`),
 *  `host` with its port included, so this fires exactly when the CLI demotes. */
export declare const proxyBaseUrl: (raw: string | undefined) => string | undefined;
/**
 * Whether the base URL in force for a mount reaches Anthropic. `raw` is that URL as the mount's
 * settings and environment give it (`routeEnv`), which is not always this process's own
 * `ANTHROPIC_BASE_URL`: settings.json's `env` outranks it for the CLI. No URL, or Anthropic's
 * own, is false without a request, since the flag changes nothing there. Otherwise the answer is
 * kept per URL (`firstPartyOf`), so one turn in a while waits on the request and an unanswered
 * probe is asked again by the next turn, a proxy still starting being the likeliest reason.
 */
export declare const detectFirstParty: (raw: string | undefined) => Promise<FirstPartyProbe>;
/** Record what a session answered. A missing or nonsense figure leaves the last good one standing. */
export declare const noteLiveWindow: (modelId: string | undefined, maxTokens: number | undefined) => void;
/** The context window a live session last reported for this model, which beats the catalog's
 *  figure because it is what this box's CLI actually runs with (a proxy can demote a 1M model to
 *  200k). Keyed by the stable id, so an alias and its dated spelling share one answer. Undefined
 *  until some session has reported it. */
export declare const liveWindowFor: (modelId: string) => number | undefined;
/**
 * The name a model gets when no API row or table row names it: `claude-opus-5-5` reads
 * "Claude Opus 5.5", in the spelling the API gives its own rows, so a model newer than this build
 * does not stand in the picker as the CLI's bare "Opus" beside "Claude Opus 5". Undefined for an id
 * outside the `claude-<family>-<version>` shape, which keeps the CLI's label. Wrong for a family
 * the API spells with more than one capital: none today.
 */
export declare const nameFromId: (id: string) => string | undefined;
/**
 * Drops the rows a `hiddenModels` entry names. An entry matches a row's id exactly or with a date
 * stamp after it (`claude-haiku-4-5` hides `claude-haiku-4-5-20251001`), never a longer version:
 * `claude-opus-5` leaves `claude-opus-5-5` in the picker. `default` is never hidden, and only the
 * picker changes: a session already on a hidden model keeps running.
 */
export declare const withoutHiddenModels: <T extends {
    id: string;
}>(rows: ReadonlyArray<T>, hidden: ReadonlyArray<string>) => Array<T>;
/** The hints-store key that hides one model from one box's picker: `hideModel:<provider>:<id>`
 *  set to true, the provider being the mount's id (`claude-code`, `claude-code-<box>`). */
export declare const hideModelHint: (provider: string, id: string) => string;
/**
 * The model ids the Settings switches hid for one mount, read off the hints store. Only a `true`
 * under that mount's `hideModel:<provider>:` prefix counts; the store drops `false`, so a model
 * switched back on simply has no key, and another box's keys are another box's list. The ids are
 * matched by `withoutHiddenModels`, so an id the lineup has since renamed hides nothing and harms
 * nothing.
 */
export declare const hintHiddenModels: (hints: Record<string, boolean | number>, provider: string) => Array<string>;
/**
 * The patch that carries hides written before the key named a box (`hideModel:<id>`, until
 * 2026-10-28) over to the default mount's key, and removes the old ones. Nothing reads the bare
 * form since then, so those models came back into the picker with no switch showing them hidden.
 * A bare key is one with no second colon: every id of that time was a Claude id, which has none.
 * Empty when there is nothing to move.
 */
export declare const carriedHides: (hints: Record<string, boolean | number>) => Record<string, boolean>;
/** The hints key a router alias's window is kept under, for one mount. */
export declare const routerWindowHint: (provider: string, alias: string) => string;
/** The windows Settings holds for one mount's router aliases, by alias, read off the hints
 *  store: whole numbers within the bounds a custom model's window is held to. */
export declare const hintRouterWindows: (hints: Record<string, boolean | number>, provider: string) => Record<string, number>;
/**
 * settings.json's picker with the plugin config's `customModels` added as option rows, after the
 * file's own: `mergeCatalog` keeps the last row written for an id, so a model named in both takes
 * the plugin's label and window. Entries the picker
 * cannot use are dropped rather than refused: one with no model id, a window that is not a positive
 * whole number, an effort level the CLI does not have. No entries leaves `picker` as it was,
 * undefined included, so a box with none configured lists exactly what it listed before.
 * `availableModels` in settings.json still applies to these rows, as it does to the file's own.
 */
export declare function withCustomModels(picker: PickerSettings | undefined, custom: ReadonlyArray<CustomModel>): PickerSettings | undefined;
/** The window a router's alias row gets until someone states the real one: what the CLI assumes
 *  for a model it has never heard of, since the model behind the alias is not one this catalog
 *  can look up. */
export declare const ROUTED_WINDOW = 200000;
/** Merges the CLI's model rows into the catalog, giving each known model a single stable id and
 *  name so the picker offers the same lineup whether or not the CLI has yet learned the model's
 *  short spelling. */
export declare function mergeCatalog(cli: Array<CliModel>, base: Array<ReturnType<typeof M>>, picker?: PickerSettings, route?: RouteFilter): CatalogModel[];
/** Each effort level the last Models API read reported that the plugin does not know, with the
 *  models that carry it, for Diagnostics. Empty until a read has happened, and after a read that
 *  found none. */
export declare function unknownEffortLevels(): Array<{
    level: string;
    models: Array<string>;
}>;
/**
 * The catalog as it stands, with no read of the Models API: what a turn about to start uses to
 * look up its own row. `getCatalog` waits on that API whenever the cache is stale, and when the
 * API cannot be reached the cache stays stale, so each call there costs the request's timeout.
 * A listing can afford that once; a turn that asked several times before it spawned could not.
 */
export declare function catalogNow(cli?: Array<CliModel>, picker?: PickerSettings, route?: RouteFilter): Promise<CatalogModel[]>;
/** Serves the model catalog from cache, fetching Anthropic's API when the cache is stale, and
 *  keeps the last good catalog on any failure so the picker never goes empty. */
export declare function getCatalog(fetchImpl?: typeof fetch, cli?: Array<CliModel>, picker?: PickerSettings, route?: RouteFilter): Promise<CatalogModel[]>;
/**
 * The rows to resolve `model` from, for a session that runs on it. dsh asks before every step of a
 * turn, so a list that already knows the model answers at once, however old, and the API is read
 * behind the caller for the next step. Waits for the API as `getCatalog` does when no row is the
 * model itself, or when no list of the API's was ever read here: a longer id that begins with this
 * one may be another model, with another name, window and efforts.
 */
export declare function catalogFor(model: string, cli: Array<CliModel>, picker?: PickerSettings, fetchImpl?: typeof fetch): Promise<CatalogModel[]>;
/** The provider-scoped half of a model entry; every Claude model takes text and images. */
export declare function modelInfo(provider: string, model: {
    id?: string;
    name?: string;
    description?: string;
}): LlmModelInfo;
/** Exact model metadata. `id` must echo the requested id: dsh-llm normalizeModelInfo rejects mismatches. */
export declare function resolveModelInfo(provider: string, modelId: string, models?: Array<ReturnType<typeof M>>, cap?: (typeof EFFORTS_ALL)[number]): LlmResolvedModelInfo;
export {};
