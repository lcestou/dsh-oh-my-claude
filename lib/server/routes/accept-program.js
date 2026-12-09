import { stringOf } from "../decode.js";
import { serverText } from "../locale.js";
import { UNHANDLED } from "./context.js";
/** `POST /accept-program` with `{ session, list? }`: 400 without a session, 409 when that session
 *  has no refusal on record, else the CLI's answer. Returns `UNHANDLED` for any other request. */
export function acceptProgramRoutes(c) {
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
//# sourceMappingURL=accept-program.js.map