import type { JsonReply } from "../sessions.js";
import type { RouteHandler } from "./context.js";
/** What the group needs from the session routes. */
export interface MemoryRouteCtx {
    ROUTE_PREFIX: string;
    json: JsonReply;
}
/**
 * `GET /free-memory` (not `/memory`, which the Memory tab owns): `{ availableMb, totalMb, capMb }`. `availableMb` is null on a platform the gate
 * cannot read (anything but Linux, macOS and Windows), where the gate lets every spawn through;
 * `capMb` is the most the reserve can be on this machine.
 */
export declare function memoryRoutes(c: MemoryRouteCtx): RouteHandler;
