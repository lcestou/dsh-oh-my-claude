import type { RouteHandler } from "./context.js";
import type { RouteCtx } from "../sessions.js";
/** `paths` in order, cut into runs whose lengths (plus a separator each) stay within `max`; a path
 *  longer than `max` on its own is a run by itself. */
export declare function pathRuns(paths: ReadonlyArray<string>, max: number): Array<Array<string>>;
/** The transcripts group of the session routes, built once per registration. Returns `UNHANDLED` when no
 *  block matched, so the dispatch tries the next group; any other return means a block answered. */
export declare function transcriptsRoutes(c: RouteCtx): RouteHandler;
