// Settings → Oh My Claude → Shell: which of Claude Code's two shell tools a session's Claude uses on
// Windows, where it has both Bash and PowerShell. Imported by the client as well as the server, so
// nothing here may import a Node module.

/** Hints-store key of the choice: 1 to 4, an index into `SHELL_CHOICES` counted from one. Absent is
 *  Automatic, which leaves Claude Code as it is. */
export const SHELL_KEY = "claudeShell";

/** The choices in the order Settings lists them. A number in the store names one by its place, so
 *  this order never changes. */
export const SHELL_CHOICES = [
  "bash-only",
  "bash-first",
  "powershell-first",
  "powershell-only",
] as const;

/** One choice other than Automatic. An `-only` takes the other tool away; a `-first` is an
 *  instruction Claude can depart from. */
export type ShellChoice = (typeof SHELL_CHOICES)[number];

/** The choice a hints store holds. Anything but a known number, a hand edit included, reads as
 *  Automatic. */
export function shellChoiceFrom(
  hints: Readonly<Record<string, boolean | number>>,
): ShellChoice | undefined {
  const n = hints[SHELL_KEY];

  return n === undefined || n === true || n === false ? undefined : SHELL_CHOICES[n - 1];
}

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

/** The environment a PowerShell choice needs, passed in `--settings`. Without it the CLI turns
 *  PowerShell off along with a refused Bash, which leaves no shell, and keeps it off on Bedrock,
 *  Vertex and Foundry (tool lists read off 2.1.358). Undefined for the other choices. */
export const shellEnv = (choice: ShellChoice | undefined): Record<string, string> | undefined =>
  choice === "powershell-first" || choice === "powershell-only"
    ? { CLAUDE_CODE_USE_POWERSHELL_TOOL: "1" }
    : undefined;

/** The tool an `-only` choice takes away; undefined for the others. */
export const shellRefused = (choice: ShellChoice | undefined): string | undefined =>
  choice === "bash-only" ? "PowerShell" : choice === "powershell-only" ? "Bash" : undefined;

/** The system prompt line of a `-first` choice; empty for the others, whose tool list says it. */
export function shellGuidance(choice: ShellChoice | undefined): string {
  if (choice === "bash-first") {
    return "Run commands with the Bash tool. Use the PowerShell tool only for what Bash cannot do.";
  }

  if (choice === "powershell-first") {
    return "Run commands with the PowerShell tool. Use the Bash tool only for what PowerShell cannot do.";
  }

  return "";
}
