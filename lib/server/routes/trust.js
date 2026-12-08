import { stringOf } from "../decode.js";
import { serverText } from "../locale.js";
import { UNHANDLED } from "./context.js";
/** `POST /trust-folder` with `{ session }`: trusts the folder that session's card names. 409 when
 *  the session has no card (already trusted, or never untrusted). */
export function trustRoutes(c) {
    return async (req, res, url) => {
        if (req.method === "POST" && url.pathname === `${c.ROUTE_PREFIX}/trust-folder`) {
            const session = stringOf((await c.readBody(req)).session);
            if (!session) {
                return c.json(res, 400, { error: serverText("trustSessionRequired") });
            }
            if (!c.trustFolder) {
                return c.json(res, 404, { error: serverText("trustUnavailable") });
            }
            const reply = await c.trustFolder(session);
            return c.json(res, reply.ok ? 200 : 409, reply);
        }
        // The dock asks once when a session opens, so the card is up before the first message.
        if (req.method === "POST" && url.pathname === `${c.ROUTE_PREFIX}/trust-folder/check`) {
            const session = stringOf((await c.readBody(req)).session);
            if (!session) {
                return c.json(res, 400, { error: serverText("trustSessionRequired") });
            }
            return c.json(res, 200, c.checkTrust ? await c.checkTrust(session) : { ok: false });
        }
        return UNHANDLED;
    };
}
//# sourceMappingURL=trust.js.map