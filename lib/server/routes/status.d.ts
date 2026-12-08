import type { RouteHandler } from "./context.js";
import type { RouteCtx, RuntimeStatus } from "../sessions.js";
/** Whether a status probe found a `claude` to run: a path or a version answered. An unreachable
 *  box counts as found, since nothing is known about it beyond the failed connection. */
export declare const claudeFound: (status: RuntimeStatus) => boolean;
/** The status group of the session routes, built once per registration. Returns `UNHANDLED` when no
 *  block matched, so the dispatch tries the next group; any other return means a block answered. */
export declare function statusRoutes(c: RouteCtx): RouteHandler;
