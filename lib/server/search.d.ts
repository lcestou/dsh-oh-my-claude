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
