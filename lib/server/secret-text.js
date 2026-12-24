// Secrets recognised by their shape, for text that leaves the box: the problem report, the second
// opinion's file filter and the phone notice. One list, so a prefix added here covers all three.
// Values the box knows by name (dsh-web's own env) are `buildRedactor`'s job in `state.ts`.
/** The header line of a private key block (PEM, OpenSSH, PGP). A public key or a certificate does
 *  not match. */
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** Token shapes replaced by `<token>`: Anthropic and other `sk-` keys, GitHub, npm, AWS access key
 *  ids, Slack, GitLab, Google, Stripe, Hugging Face and Tailscale. An Anthropic key is matched by its own shape (`sk-ant-api03-`, `oat01`, `admin01`)
 *  anywhere, so `xsk-ant-api03-…` is masked; any other `sk-ant-…` and the other prefixes may not
 *  follow a letter or digit (`risk-ant-review2024` passes), but `_` or `=` before one is fine. Each needs enough characters after the prefix that a word
 *  like `sk-learn` passes. Another `sk-` key holds a digit and an upper-case letter, as a random key
 *  does and a kebab-case name such as `sk-tokenizer-v2` does not, or is 32+ lower-case hex
 *  (DeepSeek's shape). Lookaheads stop at 200 characters, so a long run stays linear. */
const TOKENS = [
    /sk-ant-[a-z]{3,6}\d{2}-[A-Za-z0-9_-]{8,}/g,
    /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{8,}/g,
    /(?<![A-Za-z0-9])sk-(?:(?=[A-Za-z0-9_-]{0,200}\d)(?=[A-Za-z0-9_-]{0,200}[A-Z])[A-Za-z0-9_-]{20,}|[0-9a-f]{32,}(?![A-Za-z0-9_-]))/g,
    /(?<![A-Za-z0-9])gh[oprsu]_[A-Za-z0-9]{30,}/g,
    /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{20,}/g,
    /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g,
    /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /(?<![A-Za-z0-9])(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}/g,
    /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g,
    /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{35}/g,
    /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
    /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/g,
    /(?<![A-Za-z0-9])tskey-[a-z]+-[A-Za-z0-9-]{10,}/g,
];
/** A signed web token (JWT), its first part of any length: one that carries certificates runs to
 *  thousands of characters. The match starts only where a run of token characters starts and the
 *  lookahead is never tried again, so a long run stays linear. `$1` is what stands before the token
 *  in the same run, such as `SSO_`. */
const JWT = /(?<![\w-])(?=([\w-]*?)(?<![A-Za-z0-9])eyJ[\w-]{8})\1[\w-]+\.eyJ[\w-]{8,}\.[\w-]{8,}/g;
/** Whether `text` holds a private key block, whatever the file is called. */
export const privateKeyText = (text) => PRIVATE_KEY.test(text);
/** The END line of a private key block. */
const PRIVATE_KEY_END = String.raw `-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----`;
/** A private key block. On the header's own line it runs to the END line, or to the end of that
 *  line when the END is missing: a notice folds the block onto one line and may cut it before the
 *  END. Below the header it takes the armor header lines (`Name: value`, such as PGP's `Version:`
 *  or an encrypted PEM's `Proc-Type:`) when the blank line that ends them follows, then only the
 *  base64 lines and the END line, so the rest of a multi-line text (the problem report) stays: a
 *  report line such as `os: linux` right under a bare header has no blank line after it. */
const PRIVATE_KEY_BLOCK = new RegExp(String.raw `${PRIVATE_KEY.source}(?:[^\n]*?${PRIVATE_KEY_END}|[^\n]*(?:(?:\r?\n[A-Za-z][A-Za-z0-9-]*: [^\n]*)+\r?\n(?=\r?\n))?(?:\r?\n[A-Za-z0-9+/=]+(?=\r?\n|$))*(?:\r?\n${PRIVATE_KEY_END})?)`, "g");
/** `text` with token shapes as `<token>`, a Bearer value as `Bearer <token>`, the password in a
 *  `scheme://user:password@host` address as `<token>`, and each private key block as
 *  `<private key>`. A lower-case `bearer` counts only before a value with a digit, since the word
 *  is also ordinary English. */
export function maskSecretText(text) {
    let out = text.replaceAll(PRIVATE_KEY_BLOCK, "<private key>");
    for (const re of TOKENS) {
        out = out.replaceAll(re, "<token>");
    }
    return out
        .replaceAll(JWT, "$1<token>")
        .replaceAll(/(?:Bearer|bearer(?=\s+[^\s\d]{0,200}\d))\s+[A-Za-z0-9._~+/-]{16,}=*/g, "Bearer <token>")
        .replaceAll(/(:\/\/[^\s/:@]{0,200}:)[^\s/@]{1,200}(?=@)/g, "$1<token>");
}
//# sourceMappingURL=secret-text.js.map