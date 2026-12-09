import type { AcceptNeed } from "./types.js";
/** `message` wrapped in the translated explanation when it is the CLI's accept-program refusal,
 *  else `message` unchanged. `host` names the machine the card's button runs the command on. */
export declare function withAcceptProgram(message: string, host: string): string;
/** The program a refusal names: its path, null when the text names the command with no path,
 *  undefined when the text is not a refusal. Trailing sentence punctuation is not the path's. */
export declare function acceptProgramPath(text: string): string | null | undefined;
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
export declare function acceptProgram(need: AcceptNeed, list: boolean, run: (args: Array<string>) => Promise<CommandResult>): Promise<AcceptReply>;
/** The program and argv that run the CLI with `args`: directly here, or as one shell line over
 *  ssh. A `~/` argument (a program path from the refusal) is expanded with `home` here, where no
 *  shell runs the command, and left bare over ssh for the far box's shell to expand. */
export declare function cliArgv(command: string, args: Array<string>, sshHost: string | undefined, home: string): [string, Array<string>];
/** Run the CLI with `args`: here with `env`, or on `sshHost` over ssh, quoted for its shell.
 *  Never rejects; a spawn failure comes back as its message on stderr with no exit status. */
export declare function runCli(command: string, args: Array<string>, sshHost: string | undefined, env: NodeJS.ProcessEnv): Promise<CommandResult>;
