/** Hints-store key of the choice for the computer dsh runs on, or for the SSH box at `host`: 1 or 2,
 *  an index into `SHELL_CHOICES` counted from one. Absent is Automatic, which leaves Claude Code as
 *  it is. */
export declare const shellKey: (host?: string) => string;
/** The choices in the order Settings lists them. A number in the store names one by its place, so
 *  this order never changes. */
export declare const SHELL_CHOICES: readonly ["bash-only", "powershell-only"];
/** One choice other than Automatic: the tool Claude keeps, the other one being taken away. */
export type ShellChoice = (typeof SHELL_CHOICES)[number];
/** The choice a stored value names. Anything but a known number, a hand edit included, reads as
 *  Automatic. */
export declare const shellChoiceOf: (stored: boolean | number | undefined) => ShellChoice | undefined;
/** The number to store for a select's value; null, which clears the key, for Automatic. */
export declare function shellHint(value: string): number | null;
/**
 * The choice that applies to a process with these built-in tools and refusals, or undefined. A
 * config that already leaves out one of the two shells has decided the question, and taking the
 * other away as well would leave Claude with no shell.
 */
export declare function shellFor(choice: ShellChoice | undefined, config: {
    builtinTools: ReadonlyArray<string>;
    disallowedTools: ReadonlyArray<string>;
}): ShellChoice | undefined;
/** The environment "PowerShell only" needs, passed in `--settings`. Without it the CLI turns
 *  PowerShell off along with a refused Bash, which leaves no shell, and keeps it off on Bedrock,
 *  Vertex and Foundry (tool lists read off 2.1.358). Undefined for the other choices. */
export declare const shellEnv: (choice: ShellChoice | undefined) => Record<string, string> | undefined;
/** The tool a choice takes away; undefined for Automatic. */
export declare const shellRefused: (choice: ShellChoice | undefined) => string | undefined;
