/** Why a new file's text stayed on the box. Shown on the card and named in the review. */
export type Withheld = "secret" | "symlink" | "outside";
/** Whether a repo-relative path names a file that looks like a secret. Matches the last path part
 *  only, split on either slash so a Windows path works, and ignores case everywhere: a Linux box
 *  can hold `ID_RSA` too, and skipping one look-alike costs a review line, not a leak. A public
 *  key (`id_ed25519.pub`) passes, so does an env template. */
export declare function secretName(path: string): boolean;
/** Whether a file's text holds a private key block (PEM, OpenSSH, PGP), whatever the file is
 *  called. A public key or a certificate does not match. */
export declare const privateKeyText: (text: string) => boolean;
/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export declare const WITHHELD_NOTE: Record<Withheld, string>;
