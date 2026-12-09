// Claude Code 2.1.337 refuses to run a `git` or `bwrap` that moved or was newly installed until
// someone runs `claude accept-program`. Every refusal text in the 2.1.339 binary names that command
// ("If you installed it, run claude accept-program <path> and restart", "install it, or run claude
// accept-program with the full path of a copy you installed, then restart", "run claude
// accept-program for details"). A dsh user has no terminal, so a turn that ends on one gets a card
// whose button runs the command for them: their click is the consent, and the path is only ever
// the one the CLI named, never one the browser sends.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { serverText } from "../locale.js";
import { shqCommand, sshArgs } from "../process.js";
import type { AcceptNeed } from "./types.js";

/** The command every refusal names; matched in the CLI's own words, which stay English. */
const ACCEPT_PROGRAM = /\bclaude accept-program\b/;

/** The path right after the command, when the CLI gave one: absolute, home-relative or a Windows
 *  drive path. Words such as "with" or "for" that follow in the other phrasings never match. */
const ACCEPT_PATH = /\bclaude accept-program\s+((?:\/|~\/|[A-Za-z]:\\)[^\s"'`]+)/;

/** `message` wrapped in the translated explanation when it is the CLI's accept-program refusal,
 *  else `message` unchanged. `host` names the machine the card's button runs the command on. */
export function withAcceptProgram(message: string, host: string): string {
  return ACCEPT_PROGRAM.test(message)
    ? serverText("acceptProgram", { host, detail: message })
    : message;
}

/** The program a refusal names: its path, null when the text names the command with no path,
 *  undefined when the text is not a refusal. Trailing sentence punctuation is not the path's. */
export function acceptProgramPath(text: string): string | null | undefined {
  if (!ACCEPT_PROGRAM.test(text)) {
    return undefined;
  }

  return text.match(ACCEPT_PATH)?.[1]?.replace(/[.,;:)]+$/, "") ?? null;
}

/** A command's stdout, stderr and exit status; `exit` is absent when it never exited on its own. */
export interface CommandResult {
  out: string;
  err: string;
  exit?: number;
}

/** What the card's button got back: whether the program is now accepted, and the CLI's words. */
export interface AcceptReply {
  ok: boolean;
  accepted: boolean;
  output: string;
}

/**
 * Run `claude accept-program` for `need`: with its path to accept that program, or bare (`list`,
 * or no path known) to list what changed. `run` is handed the CLI's arguments; the path is the one
 * the CLI named in the refusal, so nothing the browser sends reaches the command line.
 */
export async function acceptProgram(
  need: AcceptNeed,
  list: boolean,
  run: (args: Array<string>) => Promise<CommandResult>,
): Promise<AcceptReply> {
  const accepting = !list && need.path !== null;

  const r = await run(
    accepting && need.path !== null ? ["accept-program", need.path] : ["accept-program"],
  );

  const ok = r.exit === 0;

  return {
    ok,
    accepted: ok && accepting,
    output: `${r.out.trim()}\n${r.err.trim()}`.trim(),
  };
}

/** The program and argv that run the CLI with `args`: directly here, or as one shell line over
 *  ssh. A `~/` argument (a program path from the refusal) is expanded with `home` here, where no
 *  shell runs the command, and left bare over ssh for the far box's shell to expand. */
export function cliArgv(
  command: string,
  args: Array<string>,
  sshHost: string | undefined,
  home: string,
): [string, Array<string>] {
  return sshHost
    ? ["ssh", sshArgs(sshHost, [shqCommand(command), ...args.map(shqCommand)].join(" "))]
    : [command, args.map((a) => (a.startsWith("~/") ? join(home, a.slice(2)) : a))];
}

/** Run the CLI with `args`: here with `env`, or on `sshHost` over ssh, quoted for its shell.
 *  Never rejects; a spawn failure comes back as its message on stderr with no exit status. */
export function runCli(
  command: string,
  args: Array<string>,
  sshHost: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<CommandResult> {
  const [cmd, argv] = cliArgv(command, args, sshHost, homedir());

  return new Promise((resolve) => {
    execFile(
      cmd,
      argv,
      { timeout: 30_000, windowsHide: true, env: sshHost ? process.env : env },
      (e, out, err) => {
        // A numeric code is the exit status; a string one (ENOENT) or a kill means it never exited.
        const exit =
          e === null ? 0 : Number.isInteger(e.code) && !e.killed ? Number(e.code) : undefined;

        const why = exit === undefined && e !== null ? e.message : "";

        resolve(exit === undefined ? { out, err: err || why } : { out, err, exit });
      },
    );
  });
}
