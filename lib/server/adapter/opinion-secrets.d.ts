/** Why a changed file's text stayed on the box. Shown on the card and named in the review. */
export type Withheld = "secret" | "symlink" | "outside";
/** Whether a repo-relative path names a file that looks like a secret. Split on either slash so a
 *  Windows path works, and case is ignored everywhere: a Linux box can hold `ID_RSA` too. Git
 *  writes a rename as `old => new` or `dir/{old => new}` and an odd name in quotes; both names of a
 *  rename count. A public key (`id_ed25519.pub`) passes, so does an env template. */
export declare function secretName(path: string): boolean;
/** Whether `written` seems to hold a secret, whatever its file is called. `path` only says how to
 *  read it (`Kind`); without one it is data. */
export declare function secretText(written: string, path?: string): boolean;
/** The values a held-back file sets, to know them again in another file: a `.env` moved to a new
 *  name leaves as one deleted file and one new one. Short and plain words are not worth it. */
export declare function valuesIn(text: string): Array<string>;
/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export declare const WITHHELD_NOTE: Record<Withheld, string>;
