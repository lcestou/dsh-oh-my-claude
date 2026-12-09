// Why a `claude` call did not answer, when the reason is the CLI itself rather than its login: not
// there at all, or there but unable to start (an npm install whose `node` is not on the PATH dsh
// runs with prints `env: node: not found` and exits 127, as a missing command does). The picker
// and the model list name each with its own fix instead of "log in".

/** The CLI is not installed, or is installed and cannot start (`detail` is the shell's line). */
export type CliProblem = { kind: "missing" } | { kind: "broken"; detail: string };

/** A probe result as `run` in sessions.ts gives it. */
interface ProbeResult {
  missing?: true;
  exit?: number;
  error?: string;
}

/** Regex-escape `text` for use inside a pattern. */
const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * The CLI problem a probe of `command` shows, or undefined when it ran (whatever it answered). A
 * spawn ENOENT is missing. Exit 127 is the shell's "not found": missing when the line names
 * `command` itself (sh, bash and zsh each word it differently) or there is no line, broken when
 * it names something else the CLI needs.
 */
export function cliProblem(result: ProbeResult, command: string): CliProblem | undefined {
  if (result.missing) {
    return { kind: "missing" };
  }

  if (result.exit !== 127) {
    return undefined;
  }

  const detail = (result.error ?? "").trim();
  const name = escape(command.split(/[\\/]/).at(-1) ?? command);

  const own = new RegExp(
    String.raw`(^|[\s:/'"])${name}['"]?: (command )?not found|command not found: \S*${name}\b|${name}['"]?: No such file or directory`,
    "m",
  );

  return detail === "" || own.test(detail)
    ? { kind: "missing" }
    : { kind: "broken", detail: detail.split(/\r?\n/).at(-1) ?? detail };
}
