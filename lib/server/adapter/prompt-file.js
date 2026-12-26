// A system prompt too long for the command line, handed to Claude Code in a file: the CLI
// takes `--system-prompt-file` and `--append-system-prompt-file` beside the plain flags (checked on
// 2.1.354; `--help` does not list them).
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, } from "node:fs";
import { join } from "node:path";
import { deniedOnly } from "./cli.js";
/** The longest prompt, in characters, that stays an argument on Windows, which refuses a whole
 *  command line over 32,767 (`spawn ENAMETOOLONG`): half is left for the other arguments and for
 *  the backslash each quote in the text costs. dsh 0.3's computer use guidance alone is 16,500. */
export const PROMPT_ARG_MAX = 16 * 1024;
/** The same for Linux and macOS, in bytes: Linux refuses a single argument of 128 KiB (`E2BIG`), and
 *  dsh's instruction files alone may take that much. */
const PROMPT_ARG_MAX_BYTES = 100 * 1024;
/** How long a prompt file no spawn used is kept. The CLI reads the file once, as it starts (checked
 *  on 2.1.357), and every start, a resume included, writes the file or renews its time first, so a
 *  Claude that runs longer than this loses nothing. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
/** The file in `dir` that holds `text`, named by its digest so equal prompts share one. A file
 *  already there only gets a new time, since another Claude may be reading it. Writing a new one
 *  drops those past `KEEP_MS`. */
function promptFile(text, dir) {
    const path = join(dir, `${createHash("sha256").update(text).digest("hex")}.txt`);
    const now = new Date();
    try {
        utimesSync(path, now, now);
        return path;
    }
    catch {
        // Not there yet.
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(dir)) {
        const old = join(dir, name);
        try {
            if (now.getTime() - statSync(old).mtimeMs > KEEP_MS) {
                rmSync(old, { force: true });
            }
        }
        catch {
            // Gone, or held open: the next new prompt tries again.
        }
    }
    const tmp = `${path}.tmp-${randomUUID()}`;
    writeFileSync(tmp, text, { mode: 0o600 });
    try {
        renameSync(tmp, path);
    }
    catch (error) {
        rmSync(tmp, { force: true });
        // Windows does not replace a file another start has open; one there under this digest has this text.
        if (!existsSync(path)) {
            throw error;
        }
    }
    return path;
}
/** The flags whose value is a whole system prompt. */
const PROMPT_FLAGS = ["--system-prompt", "--append-system-prompt"];
/** `args` as one line for the log, with the size of a system prompt in place of its text: it can
 *  hold the person's own instructions and memory. */
export function argsForLog(args) {
    return args
        .map((arg, i) => PROMPT_FLAGS.includes(args[i - 1] ?? "") ? `<${arg.length} characters>` : arg)
        .join(" ");
}
/** `args` for a spawn on this machine: a system prompt too long for the platform's arguments
 *  moves to a file under `dir`. So does a `personal` one, whatever its length: it carries the
 *  person's own instructions and memory, and any user of the computer can read arguments. A CLI that refused the `-file` flag (`denyCliFlag`) keeps the plain one. */
export function promptArgsFor(args, dir, personal = false, platform = process.platform) {
    const out = [...args];
    const tooLong = (text) => platform === "win32"
        ? text.length > PROMPT_ARG_MAX
        : Buffer.byteLength(text) > PROMPT_ARG_MAX_BYTES;
    for (const flag of PROMPT_FLAGS) {
        const at = out.indexOf(flag);
        const text = at === -1 ? undefined : out[at + 1];
        if (text !== undefined && (personal || tooLong(text)) && !deniedOnly(`${flag}-file`)) {
            out.splice(at, 2, `${flag}-file`, promptFile(text, dir));
        }
    }
    return out;
}
//# sourceMappingURL=prompt-file.js.map