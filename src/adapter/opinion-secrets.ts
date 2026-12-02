// Which new files the second opinion keeps on the box. The review goes to whatever provider the
// owner picked, often not the one Claude runs on, so a new file that looks like a secret is named
// in the review and never read or sent. The list is short on purpose: the files people actually
// leave untracked by mistake, not a scanner.
//
// Gitignored files never reach this filter: the CLI lists untracked files with
// `git ls-files --others --exclude-standard` (read in the 2.1.333 binary, 2026-12-01), so an
// ignored `.env` is not in the workspace diff at all.

/** Why a new file's text stayed on the box. Shown on the card and named in the review. */
export type Withheld = "secret" | "symlink" | "outside";

/** Exact file names that hold credentials. */
const SECRET_NAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  ".pgpass",
  "credentials.json",
  "kubeconfig",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
]);

/** Extensions of key and certificate stores. */
const SECRET_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".keystore"];

/** `.env.*` files that are templates people commit on purpose. */
const ENV_TEMPLATES = new Set([".env.example", ".env.sample", ".env.template"]);

/** Whether a repo-relative path names a file that looks like a secret. Matches the last path part
 *  only, split on either slash so a Windows path works, and ignores case everywhere: a Linux box
 *  can hold `ID_RSA` too, and skipping one look-alike costs a review line, not a leak. A public
 *  key (`id_ed25519.pub`) passes, so does an env template. */
export function secretName(path: string): boolean {
  const name = (path.split(/[\\/]/).pop() ?? "").toLowerCase();

  if (SECRET_NAMES.has(name)) {
    return true;
  }

  if (name.startsWith(".env.")) {
    return !ENV_TEMPLATES.has(name);
  }

  return SECRET_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/** Whether a file's text holds a private key block (PEM, OpenSSH, PGP), whatever the file is
 *  called. A public key or a certificate does not match. */
export const privateKeyText = (text: string): boolean =>
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/.test(text);

/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export const WITHHELD_NOTE: Record<Withheld, string> = {
  secret: "not sent: looks like a secret",
  symlink: "not sent: a symbolic link",
  outside: "not sent: outside the workspace",
};
