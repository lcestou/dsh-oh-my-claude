/** One session's hit, or undefined when no record holds every word. */
export interface TranscriptHit {
    count: number;
    when: number;
    role: "user" | "assistant";
    snippet: string;
}
/** One record's role and the text a reader would see in it, or undefined when the line is not a
 *  user or assistant message with text. Mirrors `textBlocks` in transcript.ts: string content, the
 *  `text` blocks of an array, and `[image]` for an image block. A `tool_result` block is not text
 *  a reader sees, so it is not searchable. */
export declare function recordText(line: string): {
    role: "user" | "assistant";
    text: string;
    at?: number;
} | undefined;
/** The query split into lowercased words. Empty input gives an empty list, which matches nothing. */
export declare function queryWords(q: string): Array<string>;
/**
 * The characters JS lowercasing makes out of a letter that is not their simple case pair, which
 * `grep -i` therefore never matches back: `İ` lowercases to `i` plus U+0307, the Kelvin sign to
 * `k`, the Angstrom sign to `å`, the Ohm sign to `ω`, `ϴ` to `θ`, `ẞ` to `ß`. A query holding one
 * of them can match such a letter in the scan but not in grep, so it splits a grep piece. Probed
 * with GNU grep 3.11 under C.UTF-8; `search.test.ts` recomputes the set from Unicode.
 */
export declare const GREP_UNFOLDABLE: Set<string>;
/**
 * The literal that `grep -ilF` narrows transcripts with, or "" when no part of the words is safe
 * to grep for. Grep reads raw JSONL, so each piece is JSON-escaped (`"` is `\"` there, `\` is
 * `\\`). A character in `GREP_UNFOLDABLE` splits a word. Without `utf8` (grep runs under a
 * locale that folds ASCII only) a letter with case beyond ASCII splits it too; ASCII and caseless
 * letters (CJK) match in any locale. Every hit holds every word, so a piece of any word is a
 * filter with no false miss; the longest is the most selective.
 */
export declare function grepNeedle(words: ReadonlyArray<string>, utf8?: boolean): string;
/** One searchable record of a transcript: what `recordText` reads off a line. */
export type SearchRecord = NonNullable<ReturnType<typeof recordText>>;
/** Every searchable record of a transcript's whole text, in order. A transcript's searchable text
 *  is about 1% of its bytes (5.8 M characters in 780 MB on the owner's box, 2026-12-03), so these
 *  are what a search keeps between queries. */
export declare function searchRecords(text: string): Array<SearchRecord>;
/** Search one transcript's whole text, line by line. Every word must appear in the same record,
 *  case-insensitive. Returns one hit for the session, not one per record: `count` is how many
 *  records matched, and the snippet comes from the first. */
export declare function searchTranscript(text: string, words: Array<string>, snippetRadius?: number): TranscriptHit | undefined;
/** `searchTranscript` over records already read off a transcript. */
export declare function searchInRecords(records: ReadonlyArray<SearchRecord>, words: Array<string>, snippetRadius?: number): TranscriptHit | undefined;
