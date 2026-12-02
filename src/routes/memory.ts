// The memory route: this machine's free and total memory for Settings → Memory, so the block can
// show what the reserve leaves and what the 8% cap makes of it here. One cheap read per request.
import { totalmem } from "node:os";
import type { JsonReply } from "../sessions.js";
import { RESERVE_SHARE, readAvailableMb } from "../adapter/memory-gate.js";
import { UNHANDLED } from "./context.js";
import type { RouteHandler } from "./context.js";

/** What the group needs from the session routes. */
export interface MemoryRouteCtx {
  ROUTE_PREFIX: string;
  json: JsonReply;
}

/** Bytes in a megabyte. */
const MB = 1024 * 1024;

/**
 * `GET /free-memory` (not `/memory`, which the Memory tab owns): `{ availableMb, totalMb, capMb }`. `availableMb` is null on a platform the gate
 * cannot read (anything but Linux, macOS and Windows), where the gate lets every spawn through;
 * `capMb` is the most the reserve can be on this machine.
 */
export function memoryRoutes(c: MemoryRouteCtx): RouteHandler {
  return async (req, res, url) => {
    if (req.method === "GET" && url.pathname === `${c.ROUTE_PREFIX}/free-memory`) {
      const totalMb = Math.floor(totalmem() / MB);

      return c.json(res, 200, {
        availableMb: (await readAvailableMb()) ?? null,
        totalMb,
        capMb: Math.floor(totalMb * RESERVE_SHARE),
      });
    }

    return UNHANDLED;
  };
}
