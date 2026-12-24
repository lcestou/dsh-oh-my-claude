/** `a` and `b` as `[major, minor, patch]`; anything after a `-` (a prerelease tag) ranks below the
 *  same numbers without one, and a string that is not a version compares as nothing. */
export declare function parse(v: string): [number, number, number, boolean] | undefined;
/** True when `latest` is a release after `current`. Unparseable input on either side is "no". */
export declare function isNewer(current: string, latest: string): boolean;
/** The profile the plugin is installed under, read off its own path: dsh installs plugins into
 *  `~/.dsh/profiles/<name>/node_modules/...`. A checkout linked from elsewhere has no such segment
 *  and gets the README's default. */
export declare function profileFromPath(path: string, fallback?: string): string;
/** The two lines that bring in a new version, as the README's Install section gives them. */
export declare function updateCommand(name: string, profile: string): string | undefined;
type FetchFn = (url: string, init: {
    signal: AbortSignal;
}) => Promise<Response>;
/** What the registry said about `name`'s latest release: its version, and the lowest dsh it runs on. */
export type LatestRelease = {
    version: string;
    dshFloor: string | undefined;
};
/** The lowest dsh a package.json (or the registry's copy of it) accepts, read off its dsh-llm peer
 *  range. The floor is the range's first bound (`^0.1.6-alpha.2`, or `>=0.1.5-rc.1 <0.3.0`): the
 *  caret, tilde or `>=` in front is dropped, anything after it (a ceiling) is ignored, and what is
 *  left must parse as a version. Absent or unreadable: undefined. */
export declare function dshFloor(packageJsonText: string): string | undefined;
/** True when `version` is `floor` or later, prerelease tags included: `0.1.6-alpha.2` reaches a
 *  floor of `0.1.6-alpha.1` and not one of `0.1.6`; `0.1.5-rc.2` reaches neither. Identifiers
 *  after the `-` compare dot by dot, numerically when both sides are numbers, as semver orders
 *  them. Unparseable input on either side is "no". */
export declare function atLeast(version: string, floor: string): boolean;
/**
 * The newest published release of `name`, or undefined when the registry did not answer in time.
 * Memoised per name; `timeoutMs` bounds the one read so a slow registry cannot hold the status route.
 */
export declare function latestRelease(name: string, fetchFn?: FetchFn, now?: number, timeoutMs?: number): Promise<LatestRelease | undefined>;
/** What the update pill offers this box: the newer release with the command that installs it, or,
 *  when this box's dsh is below that release's dsh floor, the release with the dsh it needs and no
 *  command, since installing it would replace a working plugin with one that refuses to mount. Both
 *  numbers are the registry's, never this build's. Undefined when the plugin is current or the
 *  registry did not answer. A box that reports no dsh version is offered the update, as before; one
 *  whose version does not parse is told the floor, where it used to see nothing. */
export type UpdateOffer = {
    latest: string;
    update?: string;
} | {
    latest: string;
    needsDsh: string;
};
/** Picks the pill's offer for a box on `current` with `dsh`: undefined when `newest` is missing or
 *  not newer, the floor alone when `dsh` is set and below `newest`'s floor, else `command`. With no
 *  `command` (DSH Desktop, whose profile the CLI refuses) the offer is the release alone, which
 *  the pill sends to dsh's Plugins page to install. */
export declare function updateOffer(current: string, newest: LatestRelease | undefined, dsh: string | null | undefined, command: string | undefined): UpdateOffer | undefined;
/**
 * How a finished `claude update` ended, for the card and the Boxes button. Only "declined" has
 * nothing to retry: the CLI answered and stayed on its version. No run on record, a command that
 * failed, and a box that did not answer after it are all "failed".
 */
export declare const updateRunEnd: (run: {
    ok: boolean;
    to: string | null;
    failed?: boolean;
} | undefined) => "done" | "declined" | "failed";
/** The newest published version of `name`; see `latestRelease`. */
export declare function latestVersion(name: string, fetchFn?: FetchFn, now?: number, timeoutMs?: number): Promise<string | undefined>;
/** Test seam: forget what was read. */
export declare function forgetLatest(): void;
export {};
