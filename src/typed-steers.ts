// Marks on the messages a person sends while Claude is working (read back by `typedMessagesOf` in
// `transcript.ts`), so a session rebuilt from its
// Claude transcript (Restore of a session whose dsh log is gone, a reseed) shows them.
//
// Claude Code records such a message in one of two places, and in neither can a person's words be
// told from dsh's own notices (a finished job, a subagent's report, a skill-catalog change), which
// reach it the same way:
// - written to stdin: a `queued_command` attachment row, whose `source_uuid` is the uuid the plugin
//   put on the stdin line (measured on Claude Code 2.1.333, 2026-12-01);
// - riding on a dsh tool's result, as every one sent during a dsh tool did until 2026-12-23, and one
//   that cannot be written to stdin still does: inside the `<user_messages_during_tool_call>` text Claude reads.
// So the plugin marks the person's own at send time: the stdin line's uuid carries `MARK`, and a
// relayed result carries their texts in MCP `_meta`, which Claude Code keeps on the transcript row
// as `mcpMeta._meta` and never sends to the model (same measurement). Nothing Claude reads changes.
// Transcripts written before this carry no mark, and their mid-turn messages stay unread: reading
// them by their text would put dsh's notices in the person's name.
import { randomUUID } from "node:crypto";

/** The `_meta` key a relayed tool result lists the person's mid-turn messages under. */
export const TYPED_META = "dsh-oh-my-claude/typed";

/** The fixed digits a marked uuid ends its last group with, before four random ones. A random v4
 *  uuid ends this way once in 4.3 billion, so a notice is never read as typed. */
const MARK = "5ee7d5ce";

/** A fresh v4 uuid for a stdin line carrying a message a person typed; random but for `MARK`. */
export const typedSteerUuid = (): string => {
  const u = randomUUID();

  return `${u.slice(0, 24)}${MARK}${u.slice(32)}`;
};

/** Whether `v` is a uuid `typedSteerUuid` made. */
export const isTypedSteerUuid = (v: string | undefined): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-5ee7d5ce[0-9a-f]{4}$/.test(v ?? "");

/** Whether a mid-turn message is text the person did not type (a subagent's report, a job line, a
 *  producer's notice), so its stdin line goes out `isSynthetic`. A message with no source at all is
 *  not marked: nothing says it is not theirs, and an unmarked line is how every message went before. */
export const relayedNotTyped = (source: { kind?: string } | undefined): boolean =>
  source?.kind !== undefined && source.kind !== "user";
