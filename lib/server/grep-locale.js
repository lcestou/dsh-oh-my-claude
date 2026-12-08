// The environment transcript search runs grep under, so `grep -i` folds case beyond ASCII.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
/** UTF-8 locale names tried first; then any other `locale -a` lists. */
const PREFERRED = ["C.UTF-8", "C.utf8", "en_US.UTF-8", "en_US.utf8"];
let found;
/** The UTF-8 locale to try from `locale -a` output: a preferred name, else the first UTF-8 one,
 *  else undefined. */
export function pickUtf8Locale(listing) {
    const names = listing
        .split("\n")
        .map((name) => name.trim())
        .filter((name) => /utf-?8$/i.test(name));
    return PREFERRED.find((name) => names.includes(name)) ?? names[0];
}
/**
 * `process.env` with `LC_ALL` set to a UTF-8 locale this box has, proven by `grep -iF é` finding
 * `É` in a scratch file, or undefined when there is none (or no `locale`, or no grep, or `run`
 * throws): then grep folds ASCII only and the caller treats cased letters beyond it as unsafe.
 * dsh-web may run under a C locale (a systemd unit with no LANG), so its own env proves nothing.
 */
export async function probeUtf8Env(run) {
    try {
        const pick = pickUtf8Locale((await run("locale", ["-a"])).out);
        if (pick === undefined) {
            return undefined;
        }
        const env = { ...process.env, LC_ALL: pick };
        const dir = await mkdtemp(join(tmpdir(), "omc-grep-locale-"));
        try {
            await writeFile(join(dir, "probe"), "É\n");
            return (await run("grep", ["-qiF", "--", "é", join(dir, "probe")], env)).exit === 0
                ? env
                : undefined;
        }
        finally {
            await rm(dir, { recursive: true, force: true });
        }
    }
    catch {
        return undefined;
    }
}
/** `probeUtf8Env`, asked once per process: the answer cannot change while dsh-web runs. */
export function grepUtf8Env(run) {
    found ??= probeUtf8Env(run);
    return found;
}
//# sourceMappingURL=grep-locale.js.map