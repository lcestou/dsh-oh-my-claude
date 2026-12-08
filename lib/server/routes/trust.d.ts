import type { JsonReply, readBody } from "../sessions.js";
import type { RouteHandler } from "./context.js";
/** What the group needs from the session routes. */
export interface TrustRouteCtx {
    ROUTE_PREFIX: string;
    json: JsonReply;
    readBody: typeof readBody;
    /** Absent when no mount can trust a folder; the route then answers 404. */
    trustFolder?: ((sessionId: string) => Promise<{
        ok: boolean;
        error?: string;
    }>) | undefined;
}
/** `POST /trust-folder` with `{ session }`: trusts the folder that session's card names. 409 when
 *  the session has no card (already trusted, or never untrusted). */
export declare function trustRoutes(c: TrustRouteCtx): RouteHandler;
