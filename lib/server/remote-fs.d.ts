import nodePath from "node:path";
import type { SubprocessHandle } from "./process.js";
/** The part of a mount this module needs: an empty `sshHost` means this PC. */
export interface FsBox {
    sshHost?: string;
    /** This account's Claude config folder on this PC; absent, the default one. */
    configDir?: string;
}
/** A file as the panel reads it: its text, and when it last changed. */
export interface FileRead {
    text: string;
    mtimeMs: number;
}
/** Exit code the read script uses for "no such file", to tell an absent file from a dead connection. */
export declare const ABSENT = 44;
/** The local counterpart of `ABSENT`: the one `node:fs` failure that means the file is not there. */
export declare const isEnoent: (e: unknown) => boolean;
/**
 * The modification time on its own first line, then the file verbatim. One round trip serves both
 * the editor's conflict check and its text; GNU `stat` and the BSD one disagree on the flag, so try
 * each and fall back to an unknown time rather than failing the read.
 */
export declare const readScript: (path: string) => string;
/** One name per line, or nothing when the directory is absent. A missing dir lists empty. */
export declare const listScript: (dir: string) => string;
/**
 * One directory level for the workspace picker: the level it resolved to, then the box's `$HOME`,
 * then one child directory name per line. An empty `dir` means the box's home, which is where the
 * dialog opens; `cd` resolves `.`, `..` and a symlink for us, so the answer is the path the far box
 * would actually run in. An unreadable or absent level exits `ABSENT`, the way a file read does.
 * The children come from `ls -A` rather than a `* .*` glob: the script runs in the box's login
 * shell, and zsh (macOS's default) aborts on a glob that matches nothing, so a folder with no
 * subfolders or no hidden entries failed to list and the picker could not open it.
 */
export declare const dirsScript: (dir: string) => string;
/** Make one directory, and fail when the name is taken: a picker's New folder, not `mkdir -p`. */
export declare const makeDirScript: (dir: string) => string;
/** One directory level: where it resolved to, the box's home, and its child directory names. */
export interface DirLevel {
    path: string;
    home: string;
    names: Array<string>;
}
/** One breadcrumb in the Add workspace dialog, in the shape dsh's own directory listing uses. */
export interface DirCrumb {
    name: string;
    path: string;
    hidden: boolean;
}
/**
 * The breadcrumb for a directory on this PC, root first, every crumb a jump target, the root named
 * by its own path (`/`, `C:\`). Built with the host's own path rules (`flavour`, for tests), so a
 * Windows path splits on its drive and backslashes; the client's own split knows only `/`.
 */
export declare function localCrumbs(dir: string, flavour?: typeof nodePath.posix): Array<DirCrumb>;
/**
 * Split `dirsScript`'s answer: the level, then `$HOME`, then the names. The names are sorted here
 * rather than by the box, whose glob lists the dotted ones after the rest.
 */
export declare function splitDirs(out: string): DirLevel;
/** Join a child onto a POSIX level without doubling the root's slash. */
export declare const childPath: (dir: string, name: string) => string;
/**
 * The file a save of `path` replaces: `path` itself, or what it links to, so that a `CLAUDE.md` kept
 * in a dotfiles folder stays a link. Followed only where the link is the person's own (directly in the
 * home folder, or in their Claude config folder) or stays below its own folder (`CLAUDE.md` beside
 * `AGENTS.md`). A link a downloaded project or skill brought along could point a save at the
 * person's own settings; such a link is replaced. So is one into a folder nobody can write in, such
 * as a Nix store.
 */
export declare function linkTarget(path: string, home?: string, claudeHome?: string): Promise<string>;
/**
 * Back the file up the way a local write does, then replace it through a temp file so a dropped
 * connection cannot leave a half-written settings file the CLI would refuse to start on.
 * `base64 -d` is in coreutils and busybox alike. It answers the mtime it left behind, which the
 * editor checks its next write against: reading it back in a second round trip would both cost a
 * connection and report on a file that may have moved on since.
 *
 * `cp -p` gives the backup and the temp file the mode of the file they stand in for: settings can
 * hold API keys, and a new file would be open to whoever the box's umask lets in.
 * The two copies are separate steps, so a backup that cannot be written does not cost the file its
 * mode, and when the second copy fails the new file is made for its owner only.
 */
export declare const writeScript: (path: string) => string;
/** Delete, and stay silent about a file that was already gone. */
export declare const removeScript: (path: string) => string;
/** The file's size in bytes, GNU or BSD stat; a missing file exits with the absent code. */
export declare const sizeScript: (path: string) => string;
/** Like `sizeScript`, but prints `symlink` for a symbolic link and `outside` for a file whose real
 *  directory is not under `root`'s, instead of a size. `pwd -P` is POSIX, so this runs on any box
 *  with a Bourne shell, where `realpath` and `readlink -f` are not everywhere. */
export declare const plainSizeScript: (root: string, path: string) => string;
/** The bytes past `offset` (tail counts from 1); nothing when the file is shorter or missing. */
export declare const tailScript: (path: string, offset: number) => string;
/** What a remote command returned: `code` is the remote exit status when ssh itself connected. */
interface Ran {
    code: number;
    out: string;
    err: string;
}
/** The script's own output, or null when the marker never arrived and there is no answer to read. */
export declare const afterMark: (out: string) => string | null;
/**
 * Run `script` on `host` and answer what it printed, with the box's own chatter cut away. Rejects
 * when the marker never arrived: the script did not get as far as its first statement, so `out` is
 * the box talking to itself rather than an answer, and reading that as one is how an unreachable
 * box shows up as an empty file that the next save then overwrites. `input`, when given, is written
 * to the remote shell's stdin and closed; without it stdin is closed at once.
 */
declare const ssh: (host: string, script: string, timeout?: number, input?: string) => Promise<Ran>;
/** Split the read script's answer: the first line is the mtime in seconds, the rest is the file. */
export declare function splitRead(out: string): FileRead;
/** The file with its mtime, or null when it does not exist. Throws when the box cannot be reached. */
export declare function readAt(box: FsBox, path: string): Promise<FileRead | null>;
/**
 * Hands `onLine` every line of the file in order, a last one without a newline included, and
 * answers false when there is no file. A local file is never held whole, and the event loop runs
 * between its pieces, so the size of the file is not the length of a freeze. One on a box arrives
 * whole over ssh and is small (`ssh`'s buffer cap). Throws when the box cannot be reached.
 * `afterPiece` is awaited once the lines of a piece were handed over, so a caller that writes them
 * elsewhere holds one piece at a time; answering false ends the read there.
 */
export declare function eachLineAt(box: FsBox, path: string, onLine: (line: string) => void, afterPiece?: () => Promise<boolean>): Promise<boolean>;
/** The file's size, or null when it does not exist. Throws when the box cannot be reached. */
export declare function sizeAt(box: FsBox, path: string): Promise<number | null>;
/** A file's size when it is a plain file whose real location is under `root`; `"symlink"` for a
 *  symbolic link (a Windows junction counts as one), `"outside"` when a linked parent directory
 *  takes it out of `root`, null when it does not exist. Throws when the box cannot be reached.
 *  shortcut: the check and a later read are two steps, so a file swapped for a link between them is
 *  read; closing that needs an O_NOFOLLOW read, which Windows and the ssh path do not offer. */
export declare function plainSizeAt(box: FsBox, root: string, path: string): Promise<number | "symlink" | "outside" | null>;
/** The bytes a file gained past `offset`, or "" when it has not grown or is not there. Locally one
 *  positioned read; on a box one `tail`, over the shared connection. A file shorter than the offset
 *  was replaced under us and reads as nothing new. */
export declare function readFromAt(box: FsBox, path: string, offset: number): Promise<string>;
/** The file's text, or null when it does not exist. */
export declare function readTextAt(box: FsBox, path: string): Promise<string | null>;
/** The names in a directory; an absent directory lists empty, the way a local read does. */
export declare function listNamesAt(box: FsBox, dir: string): Promise<Array<string>>;
/** Every `.md` file under a directory, at any depth, one path per line; nothing when it is absent.
 *  `-L` follows a linked file or folder and ends at a link that leads back into itself. */
export declare const markdownScript: (dir: string) => string;
/** The paths of every `.md` file under a directory, at any depth, linked folders included. An absent
 *  directory lists empty. */
export declare function listMarkdownAt(box: FsBox, dir: string, 
/** The real folders above this one. */
above?: ReadonlyArray<string>): Promise<Array<string>>;
/**
 * One directory level on the box, or null when the level is gone or unreadable. The picker opens on
 * the box's home, so an empty `dir` asks for that rather than this PC's.
 */
export declare function listDirsAt(box: FsBox, dir: string): Promise<DirLevel | null>;
/** Create one directory on the box. A name already in use is a fault the picker shows. */
export declare function makeDirAt(box: FsBox, dir: string): Promise<void>;
/**
 * Write the file, creating its parent and keeping a `.bak` of what was there. Answers the mtime the
 * file ended up with, which is what the editor checks its next write against.
 */
export declare function writeAt(box: FsBox, path: string, text: string): Promise<number>;
/**
 * The box's home directory, which is where its `~/.claude` lives. A mount's `configDir` is resolved
 * against *this* PC's home, so a remote box's user-scope settings path has to be asked for over ssh
 * rather than assumed: the account there is often not the account here.
 */
export declare function homeAt(box: FsBox): Promise<string>;
/** The real path of a folder on `box`, links resolved; undefined when it cannot be entered. Rejects
 *  when the box does not answer. */
export declare function realDirAt(box: FsBox, dir: string): Promise<string | undefined>;
/** Prints the project directory name that holds one of `ids`: `name` when it does, else whichever
 *  has one. Under `sh`, because zsh stops on a pattern that matches nothing. */
export declare const transcriptDirScript: (projects: string, name: string, ids: ReadonlyArray<string>) => string;
/**
 * The project directory name on `box` that holds the transcript of one of `ids`, `name` when none
 * is found. The CLI resumes a chat from any folder and goes on writing the file it began, so a chat
 * that ran in the box's home before a folder rule covered it is still filed under the home. This PC
 * answers `name` without looking, and so does a box that cannot be asked.
 */
export declare function transcriptDirName(box: FsBox, projects: string, name: string, ids: ReadonlyArray<string>, run?: typeof ssh): Promise<string>;
/** Enters `cwd` the way `sshInvocation` does before it starts Claude, and says whether it could. */
export declare const farCwdScript: (cwd: string) => string;
/**
 * The folder Claude really runs in on this box. A plain local workspace's path usually does not
 * exist on an SSH box, and the spawn falls back to the box's `$HOME`, so its transcripts, memory
 * and project files are filed under the home folder. A reader that used the local path found
 * nothing (Rewind said "No completed prompts yet" after a completed one, seen 2026-12-19). This PC
 * keeps `cwd`, and so does a box that cannot be asked: the caller's own read reports that fault.
 */
export declare function farCwd(box: FsBox, cwd: string, run?: typeof ssh): Promise<string>;
/** Delete the file; a file that was already gone is not an error. */
export declare function removeAt(box: FsBox, path: string): Promise<void>;
/** Delete a directory and everything under it; a directory already gone is not an error. The caller
 *  passes a path it resolved from a trusted listing, never a raw client value, so the `rm -rf` target
 *  is always a skills directory this plugin computed. */
export declare function removeDirAt(box: FsBox, dir: string): Promise<void>;
/** Shell: closes the plugin's folder in the far `$HOME` to other accounts. What Claude printed and the
 *  files a person attached are in there, and `mkdir` follows a umask that often lets everyone read.
 *  Never fails: a box that refuses it still works as before. */
export declare const CLOSE_FAR_STATE = "chmod 700 \"$HOME\"/.local/state/dsh-oh-my-claude 2>/dev/null || true";
/**
 * Write stdin to `<attachments>/<name>` on the box and print the absolute path it has there. The
 * bytes go through a temp file that takes the real name only once it holds `bytes` bytes: a read
 * that failed on this side ends the stream early and cleanly, which the far `cat` cannot tell from
 * a whole file, and a short copy under the real name would be kept as "already there" for good. A
 * short temp file is removed and the script fails. A file already there is kept and stdin is
 * drained, so ssh still exits 0.
 *
 * ponytail: a file that is already there is still streamed and thrown away; asking first would
 * cost a second connection per new file, and the caller remembers what it has copied.
 */
export declare const copyScript: (name: string, bytes: number) => string;
/** Runs one script on a box with its stdin open; the default is this plugin's `ssh`. A seam for the test. */
type RunWithStdin = (host: string, script: string) => SubprocessHandle;
/**
 * Stream one local file to the box and answer the absolute path it has there. The bytes ride
 * stdin, not the command line the way `writeAt`'s do, so a 34 MB zip costs one connection and
 * meets no argument-length limit. The answer is read after the marker, as every script's is: a
 * login shell that prints a banner would otherwise end up in front of the path.
 */
export declare function copyToAt(box: FsBox, localPath: string, name: string, timeoutMs?: number, run?: RunWithStdin): Promise<string>;
export {};
