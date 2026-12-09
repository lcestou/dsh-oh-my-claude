/** The hints key of the Settings switch. */
export declare const TRUST_CHECK_KEY = "trustCheck";
/** Whether the check runs on a box whose hints never set the switch. The owner flips this one
 *  constant to change the default for everyone (2026-12-08: off until it has been lived with). */
export declare const TRUST_CHECK_DEFAULT = false;
/** The switch from its stored value: `true` and `false` say so; nothing (or a number, which the
 *  hints store also holds) leaves the default. */
export declare const trustValueOn: (value: boolean | number | undefined) => boolean;
/** The switch as the box's hints set it. */
export declare const trustCheckOn: (hints: Readonly<Record<string, boolean | number>>) => boolean;
