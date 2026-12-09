// The accept-program card's route: the card's button asks the server to run `claude accept-program`
// for one session, on the machine its turns run on. The path comes from the refusal the server
// recorded, never from the request, so the browser can only ask for what the CLI itself named.
import type { IncomingMessage } from "node:http";
import type { AcceptReply } from "../adapter/accept-program.js";
import { stringOf } from "../decode.js";
import { serverText } from "../locale.js";
import type { JsonValue } from "../dsh.js";
import type { JsonReply } from "../sessions.js";
import { UNHANDLED } from "./context.js";
import type { RouteHandler } from "./context.js";

/** What the group needs from the session routes. `acceptProgram` answers undefined when the
 *  session has no refusal on record. */
export interface AcceptProgramRouteCtx {
  ROUTE_PREFIX: string;
  json: JsonReply;
  readBody: (req: IncomingMessage) => Promise<{ [key: string]: JsonValue }>;
  acceptProgram?: (sessionId: string, list: boolean) => Promise<AcceptReply | undefined>;
}

/** `POST /accept-program` with `{ session, list? }`: 400 without a session, 409 when that session
 *  has no refusal on record, else the CLI's answer. Returns `UNHANDLED` for any other request. */
export function acceptProgramRoutes(c: AcceptProgramRouteCtx): RouteHandler {
  return async (req, res, url) => {
    if (req.method !== "POST" || url.pathname !== `${c.ROUTE_PREFIX}/accept-program`) {
      return UNHANDLED;
    }

    const body = await c.readBody(req);
    const session = stringOf(body.session) ?? "";

    if (!session) {
      return c.json(res, 400, { error: serverText("acceptSessionRequired") });
    }

    const reply = await c.acceptProgram?.(session, body.list === true);

    return reply
      ? c.json(res, 200, { ...reply })
      : c.json(res, 409, { error: serverText("acceptNothing") });
  };
}
