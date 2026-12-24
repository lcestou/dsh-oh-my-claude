/** Whether `text` holds a private key block, whatever the file is called. */
export declare const privateKeyText: (text: string) => boolean;
/** `text` with token shapes as `<token>`, a Bearer value as `Bearer <token>`, the password in a
 *  `scheme://user:password@host` address as `<token>`, and each private key block as
 *  `<private key>`. A lower-case `bearer` counts only before a value with a digit, since the word
 *  is also ordinary English. */
export declare function maskSecretText(text: string): string;
