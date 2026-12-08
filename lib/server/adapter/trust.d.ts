import type { FsBox } from "../remote-fs.js";
/** The plugin's own list of folders the person trusted from the session card. */
export declare const TRUST_FILE = "trusted-folders.json";
/** One row of the trust list: a path on this PC, or on the ssh box `host`. */
export interface TrustEntry {
    path: string;
    host?: string | undefined;
}
/** A trust map in the CLI's shape: directory key to whether it is trusted. */
export type TrustMap = Record<string, {
    hasTrustDialogAccepted?: boolean | undefined;
} | undefined>;
/** The session card's record: the folder a Trust click records, and what its spawn left out. */
export interface UntrustedFolder {
    folder: string;
    /** `folder` as the card shows it: under the home directory, with `~` in its place. */
    shown: string;
    /** What the folder ships that the untrusted spawn did not load, as paths under `folder`'s
     *  levels (`.mcp.json`, `.claude/`); never empty, or there is no card. */
    ships: Array<string>;
}
/** `path` with the `home` prefix written as `~`; any other path as it is. */
export declare const tildePath: (path: string, home: string) => string;
/**
 * The CLI's trust rule, read from 2.1.337's code (the 2.1.339 binary is compiled and has no
 * readable source): trusted when the repository's own key is, or when `cwd` or a directory above
 * it is, walking up no further than the checkout's root, or to the filesystem root outside a
 * repository. So a trusted home directory covers loose folders under it, and not a cloned
 * repository there. `repo` is the main checkout's root (`repoRoot`), `checkout` the root of the
 * checkout `cwd` is in, null outside one. Keys are spelled as the CLI spells them (`projectKey`).
 */
export declare function trustedIn(projects: TrustMap | undefined, cwd: string, checkout: string | null, repo: string, key?: (dir: string) => string): boolean;
/** The plugin's trust list from `STATE_DIR`; a missing or unreadable file lists nothing. */
export declare function readTrustList(stateDir?: string): Promise<Array<TrustEntry>>;
/** Adds `folder` on `host` (this PC when undefined) to the plugin's trust list, once. */
export declare function addTrusted(folder: string, host: string | undefined, stateDir?: string): Promise<void>;
/** `folderTrust`'s answer: whether the folder is trusted, and the folder a Trust click records. */
export interface FolderTrust {
    trusted: boolean;
    repo: string;
}
/**
 * Whether a session in `cwd` on `box` may load its project's settings: the CLI's record in that
 * box's `.claude.json` (`claudeJson`, read-only) or the plugin's list says so. A `.claude.json`
 * that cannot be read trusts nothing, so a box whose CLI keeps it elsewhere errs on the side of
 * the untrusted spawn. `repo` is the folder a Trust click records.
 */
export declare function folderTrust(box: FsBox, cwd: string, claudeJson: string, stateDir?: string): Promise<FolderTrust>;
/**
 * What an untrusted spawn in `cwd` leaves out that the folder actually has: `.mcp.json` in `cwd`
 * or a directory above it (the CLI reads every one), and a `.claude` directory at a project level
 * (`projectLevels`, which stops at the checkout's root and leaves out the home directory's).
 * Empty when the folder ships nothing, so a plain folder gets no card.
 */
export declare function shippedConfig(box: FsBox, cwd: string): Promise<Array<string>>;
