// Claude Code 2.1.337 refuses to run a `git` or `bwrap` that moved or was newly installed until a
// person runs `claude accept-program` in a terminal. Every refusal text in the 2.1.339 binary names
// that command ("If you installed it, run claude accept-program <path> and restart", "install it,
// or run claude accept-program with the full path of a copy you installed, then restart", "run
// claude accept-program for details"). A dsh user has no terminal in reach, so a turn that ends on
// one says, in their language, where to run it.
import { serverText } from "../locale.js";
/** The command every refusal names; matched in the CLI's own words, which stay English. */
const ACCEPT_PROGRAM = /\bclaude accept-program\b/;
/** `message` wrapped in the translated explanation when it is the CLI's accept-program refusal,
 *  else `message` unchanged. `host` names the machine whose terminal must run the command. */
export function withAcceptProgram(message, host) {
    return ACCEPT_PROGRAM.test(message)
        ? serverText("acceptProgram", { host, detail: message })
        : message;
}
//# sourceMappingURL=accept-program.js.map