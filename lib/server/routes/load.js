import { UNHANDLED } from "./context.js";
import { buildLoadReply } from "../adapter/load.js";
/** The load group of the session routes. Returns `UNHANDLED` when no path matched; 501 when the
 *  host mounted no adapter to ask. `end` refuses a process that is not idle with 409 unless the
 *  body says `force: true`, which the panel sends only after a person confirmed. */
export function loadRoutes(c) {
    return async (req, res, url) => {
        const { ROUTE_PREFIX, json, load, readBody } = c;
        const base = `${ROUTE_PREFIX}/claude-processes`;
        if (!url.pathname.startsWith(base)) {
            return UNHANDLED;
        }
        if (!load) {
            return json(res, 501, { error: "not available" });
        }
        if (req.method === "GET" && url.pathname === base) {
            return json(res, 200, await buildLoadReply(load.sources()));
        }
        if (req.method === "POST" && url.pathname === `${base}/end`) {
            const { session, force } = await readBody(req);
            if (typeof session !== "string" || session === "") {
                return json(res, 400, { error: "session required" });
            }
            const result = load.end(session, force === true);
            return result === "ended"
                ? json(res, 200, { ok: true })
                : json(res, result === "busy" ? 409 : 404, { ok: false, error: result });
        }
        if (req.method === "POST" && url.pathname === `${base}/end-idle`) {
            return json(res, 200, { ok: true, ended: load.endIdle() });
        }
        return UNHANDLED;
    };
}
//# sourceMappingURL=load.js.map