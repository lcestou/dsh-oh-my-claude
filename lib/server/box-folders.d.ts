import type { JsonValue } from "./dsh.js";
/** One rule: `here` is an absolute path on this PC, `there` the same folder's path on the box. */
export interface FolderRule {
    here: string;
    there: string;
}
/** Where `cwd` is on the box by its rules; undefined when none covers it. The deepest rule wins,
 *  so a folder inside a shared one can point somewhere else. */
export declare function folderOn(rules: ReadonlyArray<FolderRule>, cwd: string): string | undefined;
/** The saved or sent rules of one box, cleaned, or why they are refused. `there` ends up quoted in
 *  a remote `cd`, so a line break or a NUL is refused; `~` is not expanded inside quotes. */
export declare function validateFolderRules(input: JsonValue): {
    rules: Array<FolderRule>;
    error?: undefined;
} | {
    error: string;
    rules?: undefined;
};
/** A network folder one machine has mounted: which server, which folder on it, and where it sits. */
export interface NetMount {
    server: string;
    path: string;
    at: string;
    /** The path is the server's own (NFS, sshfs), not the name of a share (SMB). */
    real: boolean;
}
/** The network mounts in the output of `mount`, on Linux or macOS. Local disks are left out, and so
 *  is an sshfs mount of a home folder, whose path on the server is not written there. */
export declare function netMounts(text: string): Array<NetMount>;
/** One machine as the suggestions see it: its network mounts and the names it answers to. */
export interface MountedBox {
    mounts: Array<NetMount>;
    names: ReadonlySet<string>;
}
/**
 * Rules worth offering for a box: a share both machines mount, or one of the two serves to the
 * other. A folder with the same path on both sides needs no rule and is left out. Servers are
 * matched by the name each machine mounted them under, so one that says `nas` while the other says
 * its address is not found.
 */
export declare function suggestRules(pc: MountedBox, box: MountedBox): Array<FolderRule>;
