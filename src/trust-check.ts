// The workspace trust check's switch (`adapter/trust.ts`), shared by the server and the Settings
// card. Box-wide, in the hints store. Off is the plugin as it was before the check existed.

/** The hints key of the Settings switch. */
export const TRUST_CHECK_KEY = "trustCheck";

/** Whether the check runs on a box whose hints never set the switch. The owner flips this one
 *  constant to change the default for everyone (2026-12-08: off until it has been lived with). */
export const TRUST_CHECK_DEFAULT = false;

/** The switch from its stored value: `true` and `false` say so; nothing (or a number, which the
 *  hints store also holds) leaves the default. */
export const trustValueOn = (value: boolean | number | undefined): boolean =>
  value === true || (value !== false && TRUST_CHECK_DEFAULT);

/** The switch as the box's hints set it. */
export const trustCheckOn = (hints: Readonly<Record<string, boolean | number>>): boolean =>
  trustValueOn(hints[TRUST_CHECK_KEY]);
