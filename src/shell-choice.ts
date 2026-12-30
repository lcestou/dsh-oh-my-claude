// The Shell choice of a computer in Settings → Oh My Claude → Boxes: which of Claude Code's two shell
// tools a session's Claude keeps on Windows, where it can have both Bash and PowerShell. Imported by
// the client as well as the server, so nothing here may import a Node module.

/** Hints-store key of the choice for the computer dsh runs on, or for the SSH box at `host`: 1 or 2,
 *  an index into `SHELL_CHOICES` counted from one. Absent is Automatic, which leaves Claude Code as
 *  it is. */
export const shellKey = (host?: string): string => (host ? `claudeShell:${host}` : "claudeShell");

/** The choices in the order Settings lists them. A number in the store names one by its place, so
 *  this order never changes. */
export const SHELL_CHOICES = ["bash-only", "powershell-only"] as const;

/** One choice other than Automatic: the tool Claude keeps, the other one being taken away. */
export type ShellChoice = (typeof SHELL_CHOICES)[number];

/** The choice a stored value names. Anything but a known number, a hand edit included, reads as
 *  Automatic. */
export const shellChoiceOf = (stored: boolean | number | undefined): ShellChoice | undefined =>
  stored === undefined || stored === true || stored === false
    ? undefined
    : SHELL_CHOICES[stored - 1];

/** The number to store for a select's value; null, which clears the key, for Automatic. */
export function shellHint(value: string): number | null {
  const values: ReadonlyArray<string> = SHELL_CHOICES;
  const at = values.indexOf(value);

  return at === -1 ? null : at + 1;
}

/** Claude Code's two shell tools. */
const SHELL_TOOLS = ["Bash", "PowerShell"];

/** The names in a tool list, whose entries may themselves be comma or space separated. */
const names = (list: ReadonlyArray<string>) =>
  list.flatMap((entry) => entry.split(/[\s,]+/)).filter(Boolean);

/** Whether `rules` refuse the whole of `tool`: by name, by a name pattern (`B*`) or by `Bash(*)`,
 *  which the CLI reads as the bare name. A rule on some commands, `Bash(rm *)`, leaves the tool. */
function refuses(rules: ReadonlyArray<string>, tool: string): boolean {
  const whole = rules.map((rule) =>
    rule.replaceAll(/\(\s*:?\**\s*\)/g, "").replaceAll(/[^\s,()]*\([^)]*\)/g, ""),
  );

  return names(whole).some((name) => {
    const pattern = name
      .split("*")
      .map((part) => part.replaceAll(/[^A-Za-z0-9_-]/g, String.raw`\$&`))
      .join(".*");

    return new RegExp(`^${pattern}$`).test(tool);
  });
}

/**
 * The choice that applies to a process with these built-in tools and refusals, or undefined. A
 * config that already leaves out one of the two shells has decided the question, and taking the
 * other away as well would leave Claude with no shell.
 */
export function shellFor(
  choice: ShellChoice | undefined,
  config: { builtinTools: ReadonlyArray<string>; disallowedTools: ReadonlyArray<string> },
): ShellChoice | undefined {
  const kept = names(config.builtinTools);

  const both = SHELL_TOOLS.every(
    (tool) =>
      (kept.includes("default") || kept.includes(tool)) && !refuses(config.disallowedTools, tool),
  );

  return both ? choice : undefined;
}

/** The environment "PowerShell only" needs, passed in `--settings`. Without it the CLI turns
 *  PowerShell off along with a refused Bash, which leaves no shell, and keeps it off on Bedrock,
 *  Vertex and Foundry (tool lists read off 2.1.358). Undefined for the other choices. */
export const shellEnv = (choice: ShellChoice | undefined): Record<string, string> | undefined =>
  choice === "powershell-only" ? { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" } : undefined;

/** The tool a choice takes away; undefined for Automatic. */
export const shellRefused = (choice: ShellChoice | undefined): string | undefined =>
  choice === "bash-only" ? "PowerShell" : choice === "powershell-only" ? "Bash" : undefined;
