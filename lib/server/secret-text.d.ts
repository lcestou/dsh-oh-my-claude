/** Whether `text` holds a private key block, whatever the file is called. */
export declare const privateKeyText: (text: string) => boolean;
/** `text` with token shapes as `<token>`, a Bearer value as `Bearer <token>`, and each private key
 *  block as `<private key>`. */
export declare function maskSecretText(text: string): string;
