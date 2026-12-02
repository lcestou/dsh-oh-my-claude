// The memory gate's Settings keys and defaults, shared by the server (src/adapter/memory-gate.ts)
// and the Settings block (src/client/memory-gate-setting.tsx). Node-free so the client can load it.
/** The Settings → Memory hint keys: the switch and its three numbers (wait in minutes, since that
 *  is what the field shows). Box-wide, so a change from any browser applies to the next spawn. */
export const MEMORY_HINTS = {
    on: "memoryGateOn",
    reserveMb: "memoryGateReserveMb",
    childMb: "memoryGateChildMb",
    waitMin: "memoryGateWaitMin",
};
/** What the numbers are when the switch is on and a field was never set. */
export const MEMORY_DEFAULTS = { reserveMb: 3072, childMb: 1024, waitMin: 10 };
//# sourceMappingURL=memory-hints.js.map