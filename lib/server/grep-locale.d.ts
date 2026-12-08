/** The subset of the session routes' `run` this module calls. */
type Run = (cmd: string, args: Array<string>, env?: NodeJS.ProcessEnv) => Promise<{
    out: string;
    exit?: number;
}>;
/** The UTF-8 locale to try from `locale -a` output: a preferred name, else the first UTF-8 one,
 *  else undefined. */
export declare function pickUtf8Locale(listing: string): string | undefined;
/**
 * `process.env` with `LC_ALL` set to a UTF-8 locale this box has, proven by `grep -iF é` finding
 * `É` in a scratch file, or undefined when there is none (or no `locale`, or no grep, or `run`
 * throws): then grep folds ASCII only and the caller treats cased letters beyond it as unsafe.
 * dsh-web may run under a C locale (a systemd unit with no LANG), so its own env proves nothing.
 */
export declare function probeUtf8Env(run: Run): Promise<NodeJS.ProcessEnv | undefined>;
/** `probeUtf8Env`, asked once per process: the answer cannot change while dsh-web runs. */
export declare function grepUtf8Env(run: Run): Promise<NodeJS.ProcessEnv | undefined>;
export {};
