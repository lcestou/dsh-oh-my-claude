/** The Settings → Memory hint keys: the switch and its three numbers (wait in minutes, since that
 *  is what the field shows). Box-wide, so a change from any browser applies to the next spawn. */
export declare const MEMORY_HINTS: {
    readonly on: "memoryGateOn";
    readonly reserveMb: "memoryGateReserveMb";
    readonly childMb: "memoryGateChildMb";
    readonly waitMin: "memoryGateWaitMin";
};
/** What the numbers are when the switch is on and a field was never set. */
export declare const MEMORY_DEFAULTS: {
    readonly reserveMb: 3072;
    readonly childMb: 1024;
    readonly waitMin: 10;
};
