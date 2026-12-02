/** Where the last reported language lives, under the plugin's state dir. */
export declare const clientLocaleFile: (stateDir: string) => string;
/** A BCP 47-shaped tag (`zh`, `zh-CN`, `en-US`), lower-cased; undefined for anything else, which a
 *  route answers with 400. The shape check is the trust boundary: the value lands in a file. */
export declare function parseLocaleTag(value: string | undefined): string | undefined;
/** Use `tag` for the server's text from now on and write it to the state dir. A failed write
 *  still leaves the live value set; only the next restart forgets it. */
export declare function saveClientLocale(stateDir: string, tag: string): Promise<void>;
/** Read the last reported language back at startup. A missing or unreadable file leaves the
 *  server on dsh's stored preference, as before any client spoke; a client that reported while
 *  the read was in flight keeps its word. */
export declare function loadClientLocale(stateDir: string): Promise<void>;
