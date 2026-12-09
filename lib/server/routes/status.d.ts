import type { RouteHandler } from "./context.js";
import type { RouteCtx, RuntimeStatus } from "../sessions.js";
import type { CliProblem } from "../cli-problem.js";
/** Whether a status probe found a `claude` to run: a path or a version answered. An unreachable
 *  box counts as found, since nothing is known about it beyond the failed connection; a box that
 *  answered and has no CLI (`no-cli`) does not. */
export declare const claudeFound: (status: RuntimeStatus) => boolean;
/** The CLI problem a status probe shows: its own `problem`, else missing when no `claude` was found. */
export declare const statusProblem: (status: RuntimeStatus) => CliProblem | undefined;
/** The status group of the session routes, built once per registration. Returns `UNHANDLED` when no
 *  block matched, so the dispatch tries the next group; any other return means a block answered. */
export declare function statusRoutes(c: RouteCtx): RouteHandler;
