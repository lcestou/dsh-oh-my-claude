/** A path from git's listing without its quoting, a rename still as `old => new`. A name that holds a
 *  quote is always quoted whole, so one that only looks like a rename is not taken for one. */
export declare function gitPath(path: string): string;
/** A path for a line of its own in text a model reads: a name can hold a line break. */
export declare const pathLine: (path: string) => string;
