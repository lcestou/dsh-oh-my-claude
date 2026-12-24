import { isRec, stringOf } from "../decode.js";
import { steerKey } from "./prompt.js";
/** The keys (`steerKey`) of the messages the turn before the open one was given. For a turn a dsh
 *  that went down never closed with a reply: dsh puts those messages in the next request again, and
 *  a Claude that outlived that dsh has them already. */
export function keysOfTurnBefore(events) {
    const starts = events.flatMap((e, i) => (e.type === "turn/start" ? [i] : []));
    const [from, to] = starts.slice(-2);
    if (from === undefined || to === undefined) {
        return [];
    }
    return events.slice(from, to).flatMap((e) => {
        if (e.type !== "user/message" || !isRec(e.data)) {
            return [];
        }
        const source = isRec(e.data.source) ? e.data.source : {};
        const key = steerKey({
            role: "user",
            id: stringOf(e.data.id),
            source: { kind: stringOf(source.kind), rpcId: stringOf(source.rpcId) },
        });
        return key === undefined ? [] : [key];
    });
}
//# sourceMappingURL=cut-turn.js.map