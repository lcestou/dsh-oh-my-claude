// Where the installed dsh lives, for the dev tools that read its own modules or declarations.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";

/** The value after `flag` on the command line, or undefined when the flag is absent. */
export const opt = (flag: string): string | undefined => {
  const i = process.argv.indexOf(flag);

  return i === -1 ? undefined : process.argv[i + 1];
};

/**
 * The npm prefix holding dsh: `--dsh <prefix>` when given, else found from the `dsh` launcher on
 * PATH. A launcher script that pins its own node names the bin.js path inside; a symlinked bin.js
 * is that path itself. Either way: <prefix>/lib/node_modules/@deepseek-ai/dsh/lib/bin.js. Throws
 * when there is no `dsh` on PATH and no `--dsh`.
 */
export function dshPrefix(): string {
  const given = opt("--dsh");

  if (given) {
    return resolve(given);
  }

  const bin = execFileSync("sh", ["-c", "command -v dsh"]).toString().trim();
  const real = execFileSync("readlink", ["-f", bin]).toString().trim();
  const launcher = readFileSync(real, "utf8").slice(0, 4096);
  const named = /(\S+)\/lib\/node_modules\/@deepseek-ai\/dsh\/lib\/bin\.js/.exec(launcher)?.[1];
  const prefix = named?.replace(/^"?\$HOME/, homedir()).replace(/"$/, "") ?? dirname(real);

  return named !== undefined ? resolve(prefix) : resolve(prefix, "..", "..", "..", "..", "..");
}

/** dsh's own `@deepseek-ai` package folder under `prefix`, where its packages and their `.d.ts`
 *  files live. */
export const dshPackages = (prefix: string): string =>
  resolve(prefix, "lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai");
