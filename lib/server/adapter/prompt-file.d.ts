/** The longest prompt, in characters, that stays an argument on Windows, which refuses a whole
 *  command line over 32,767 (`spawn ENAMETOOLONG`): half is left for the other arguments and for
 *  the backslash each quote in the text costs. dsh 0.3's computer use guidance alone is 16,500. */
export declare const PROMPT_ARG_MAX: number;
/** `args` as one line for the log, with the size of a system prompt in place of its text: it can
 *  hold the person's own instructions and memory. */
export declare function argsForLog(args: ReadonlyArray<string>): string;
/** `args` for a spawn on this machine: a system prompt too long for the platform's arguments
 *  moves to a file under `dir`. So does a `personal` one, whatever its length: it carries the
 *  person's own instructions and memory, and any user of the computer can read arguments. A CLI that refused the `-file` flag (`denyCliFlag`) keeps the plain one. */
export declare function promptArgsFor(args: Array<string>, dir: string, personal?: boolean, platform?: string): Array<string>;
