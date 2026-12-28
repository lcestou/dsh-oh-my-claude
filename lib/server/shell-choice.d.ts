/** Hints-store key of the choice: 1 to 4, an index into `SHELL_CHOICES` counted from one. Absent is
 *  Automatic, which leaves Claude Code as it is. */
export declare const SHELL_KEY = "claudeShell";
/** The choices in the order Settings lists them. A number in the store names one by its place, so
 *  this order never changes. */
export declare const SHELL_CHOICES: readonly ["bash-only", "bash-first", "powershell-first", "powershell-only"];
/** One choice other than Automatic. An `-only` takes the other tool away; a `-first` is an
 *  instruction Claude can depart from. */
export type ShellChoice = (typeof SHELL_CHOICES)[number];
/** The choice a hints store holds. Anything but a known number, a hand edit included, reads as
 *  Automatic. */
export declare function shellChoiceFrom(hints: Readonly<Record<string, boolean | number>>): ShellChoice | undefined;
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
/** The environment a PowerShell choice needs, passed in `--settings`. Without it the CLI turns
 *  PowerShell off along with a refused Bash, which leaves no shell, and keeps it off on Bedrock,
 *  Vertex and Foundry (tool lists read off 2.1.358). Undefined for the other choices. */
export declare const shellEnv: (choice: ShellChoice | undefined) => Record<string, string> | undefined;
/** The tool an `-only` choice takes away; undefined for the others. */
export declare const shellRefused: (choice: ShellChoice | undefined) => string | undefined;
/** The system prompt line of a `-first` choice; empty for the others, whose tool list says it. */
export declare function shellGuidance(choice: ShellChoice | undefined): string;
