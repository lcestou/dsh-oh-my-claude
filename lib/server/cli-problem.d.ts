/** The CLI is not installed, or is installed and cannot start (`detail` is the shell's line). */
export type CliProblem = {
    kind: "missing";
} | {
    kind: "broken";
    detail: string;
};
/** A probe result as `run` in sessions.ts gives it. */
interface ProbeResult {
    missing?: true;
    exit?: number;
    error?: string;
}
/**
 * The CLI problem a probe of `command` shows, or undefined when it ran (whatever it answered). A
 * spawn ENOENT is missing. Exit 127 is the shell's "not found": missing when the line names
 * `command` itself (sh, bash and zsh each word it differently) or there is no line, broken when
 * it names something else the CLI needs.
 */
export declare function cliProblem(result: ProbeResult, command: string): CliProblem | undefined;
export {};
