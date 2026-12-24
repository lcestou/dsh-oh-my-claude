// dsh runs a turn inside an async context that names its agent, and Node hands that context to every
// file watch, process and timer started during it. One that outlives the turn then keeps the agent,
// and with it the session's whole log, in memory after dsh has closed the session.
import { AsyncLocalStorage } from "node:async_hooks";

/** Run `start` in the context this module was loaded in, which names no agent. For anything started
 *  in a turn that goes on after it; code that asks dsh which agent it runs for gets no answer. */
export const outsideTurn: <T>(start: () => T) => T = AsyncLocalStorage.snapshot();
