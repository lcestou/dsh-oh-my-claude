// Secrets recognised by their shape, for text that leaves the box: the problem report, the second
// opinion's file filter and the phone notice. One list, so a prefix added here covers all three.
// Values the box knows by name (dsh-web's own env) are `buildRedactor`'s job in `state.ts`.

/** The header line of a private key block (PEM, OpenSSH, PGP). A public key or a certificate does
 *  not match. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

/** Token shapes replaced by `<token>`: Anthropic and other `sk-` keys, GitHub, npm, AWS access key
 *  ids, Slack. Each needs enough characters after the prefix that a word like `sk-learn` passes. */
const TOKENS: ReadonlyArray<RegExp> = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[oprsu]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
];

/** Whether `text` holds a private key block, whatever the file is called. */
export const privateKeyText = (text: string): boolean => PRIVATE_KEY.test(text);

/** A private key block from its header to its END line, or to the end of the text when the END
 *  line is missing (a detail cut at 200 characters keeps the header and part of the body). */
const PRIVATE_KEY_BLOCK = new RegExp(
  String.raw`${PRIVATE_KEY.source}[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)`,
  "g",
);

/** `text` with token shapes as `<token>`, a Bearer value as `Bearer <token>`, and each private key
 *  block as `<private key>`. */
export function maskSecretText(text: string): string {
  let out = text.replaceAll(PRIVATE_KEY_BLOCK, "<private key>");

  for (const re of TOKENS) {
    out = out.replaceAll(re, "<token>");
  }

  return out.replaceAll(/Bearer\s+[A-Za-z0-9._-]{16,}/g, "Bearer <token>");
}
