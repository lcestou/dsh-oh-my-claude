import type { IncomingMessage } from "node:http";
import type { AcceptReply } from "../adapter/accept-program.js";
import type { JsonValue } from "../dsh.js";
import type { JsonReply } from "../sessions.js";
import type { RouteHandler } from "./context.js";
/** What the group needs from the session routes. `acceptProgram` answers undefined when the
 *  session has no refusal on record. */
export interface AcceptProgramRouteCtx {
    ROUTE_PREFIX: string;
    json: JsonReply;
    readBody: (req: IncomingMessage) => Promise<{
        [key: string]: JsonValue;
    }>;
    acceptProgram?: (sessionId: string, list: boolean) => Promise<AcceptReply | undefined>;
}
/** `POST /accept-program` with `{ session, list? }`: 400 without a session, 409 when that session
 *  has no refusal on record, else the CLI's answer. Returns `UNHANDLED` for any other request. */
export declare function acceptProgramRoutes(c: AcceptProgramRouteCtx): RouteHandler;
