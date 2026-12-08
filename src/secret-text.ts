// Secrets recognised by their shape, for text that leaves the box: the problem report, the second
// opinion's file filter and the phone notice. One list, so a prefix added here covers all three.
// Values the box knows by name (dsh-web's own env) are `buildRedactor`'s job in `state.ts`.

/** The header line of a private key block (PEM, OpenSSH, PGP). A public key or a certificate does
 *  not match. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

/** Token shapes replaced by `<token>`: Anthropic and other `sk-` keys, GitHub, npm, AWS access key
 *  ids, Slack. Each starts at a word boundary (`risk-ant-…` passes) and needs enough characters
 *  after the prefix that a word like `sk-learn` passes. Another `sk-` key must hold a digit and an
 *  upper-case letter, as a random key does and a kebab-case name such as `sk-tokenizer-v2` does not. */
const TOKENS: ReadonlyArray<RegExp> = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{20,}/g,
  /\bgh[oprsu]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
];

/** Whether `text` holds a private key block, whatever the file is called. */
export const privateKeyText = (text: string): boolean => PRIVATE_KEY.test(text);

/** The END line of a private key block. */
const PRIVATE_KEY_END = String.raw`-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`;

/** A private key block. On the header's own line it runs to the END line, or to the end of that
 *  line when the END is missing: a notice folds the block onto one line and may cut it before the
 *  END. Below the header it takes the armor header lines (`Name: value`, such as PGP's `Version:`
 *  or an encrypted PEM's `Proc-Type:`) when the blank line that ends them follows, then only the
 *  base64 lines and the END line, so the rest of a multi-line text (the problem report) stays: a
 *  report line such as `os: linux` right under a bare header has no blank line after it. */
const PRIVATE_KEY_BLOCK = new RegExp(
  String.raw`${PRIVATE_KEY.source}(?:[^\n]*?${PRIVATE_KEY_END}|[^\n]*(?:(?:\r?\n[A-Za-z][A-Za-z0-9-]*: [^\n]*)+\r?\n(?=\r?\n))?(?:\r?\n[A-Za-z0-9+/=]+(?=\r?\n|$))*(?:\r?\n${PRIVATE_KEY_END})?)`,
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
