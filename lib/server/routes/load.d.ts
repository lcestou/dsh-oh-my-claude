import type { RouteHandler } from "./context.js";
import type { RouteCtx } from "../sessions.js";
/** The slice of the route context this group reads; the prefix is any string so a test can mount it. */
export interface LoadRouteCtx extends Pick<RouteCtx, "json" | "load" | "readBody"> {
    ROUTE_PREFIX: string;
}
/** The load group of the session routes. Returns `UNHANDLED` when no path matched; 501 when the
 *  host mounted no adapter to ask. `end` refuses a process that is not idle with 409 unless the
 *  body says `force: true`, which the panel sends only after a person confirmed. */
export declare function loadRoutes(c: LoadRouteCtx): RouteHandler;
