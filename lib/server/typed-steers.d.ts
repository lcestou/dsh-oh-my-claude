/** The `_meta` key a relayed tool result lists the person's mid-turn messages under. */
export declare const TYPED_META = "dsh-oh-my-claude/typed";
/** A fresh v4 uuid for a stdin line carrying a message a person typed; random but for `MARK`. */
export declare const typedSteerUuid: () => string;
/** Whether `v` is a uuid `typedSteerUuid` made. */
export declare const isTypedSteerUuid: (v: string | undefined) => boolean;
