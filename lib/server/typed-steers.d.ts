/** The `_meta` key a relayed tool result lists the person's mid-turn messages under. */
export declare const TYPED_META = "dsh-oh-my-claude/typed";
/** A fresh v4 uuid for a stdin line carrying a message a person typed; random but for `MARK`. */
export declare const typedSteerUuid: () => string;
/** Whether `v` is a uuid `typedSteerUuid` made. */
export declare const isTypedSteerUuid: (v: string | undefined) => boolean;
/** Whether a mid-turn message is text the person did not type (a subagent's report, a job line, a
 *  producer's notice), so its stdin line goes out `isSynthetic`. A message with no source at all is
 *  not marked: nothing says it is not theirs, and an unmarked line is how every message went before. */
export declare const relayedNotTyped: (source: {
    kind?: string;
} | undefined) => boolean;
