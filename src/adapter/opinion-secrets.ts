// Which changed files the second opinion keeps on the box. The review goes to whatever provider the
// owner picked, often not the one Claude runs on, so a file that looks like a secret by its name or
// its text is named in the review and never sent, new or tracked. In doubt it stays: one file
// missing from a review costs less than a key at another provider.
//
// Gitignored files never reach this filter: the CLI lists untracked files with
// `git ls-files --others --exclude-standard` (read in the 2.1.333 binary, 2026-12-01), so an
// ignored `.env` is not in the workspace diff at all.

import { maskSecretText, privateKeyText } from "../secret-text.js";

/** Why a changed file's text stayed on the box. Shown on the card and named in the review. */
export type Withheld = "secret" | "symlink" | "outside";

/** Exact file names that hold credentials. */
const SECRET_NAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  ".pgpass",
  ".pypirc",
  ".dockercfg",
  ".htpasswd",
  ".git-credentials",
  "auth.json",
  "credentials.json",
  "kubeconfig",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
]);

/** Extensions of key and certificate stores. */
const SECRET_EXTENSIONS = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".keystore",
  ".jks",
  ".kdbx",
  ".ppk",
  ".env",
  ".tfvars",
  ".tfstate",
];

/** Folders whose every file is about credentials. */
const SECRET_FOLDERS = new Set([".ssh", ".aws", ".gnupg", ".kube"]);

/** A name that says the file holds credentials (`secrets.yaml`, `api_tokens.json`, `token`). */
const SECRET_WORD =
  /(?:^|[._-])(?:secrets?|credentials?|creds|tokens?|passwords?|passwd|(?:api|private)[._-]?keys?)(?:[._-]|$)/;

/** Source files and pages, which carry such a name for what they do (`credentials.ts`,
 *  `tokens.css`): their text alone decides. */
const SOURCE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|dart|ex|exs|scala|sql|sh|bash|zsh|ps1|vue|svelte|astro|css|scss|less|html|mdx?|rst)$/;

/** `.env.*` files that are templates people commit on purpose. */
const ENV_TEMPLATES = new Set([".env.example", ".env.sample", ".env.template"]);

/** Whether one file name, in lower case, looks like a secret. */
function secretFile(name: string): boolean {
  if (name.startsWith(".env")) {
    return !ENV_TEMPLATES.has(name);
  }

  return (
    SECRET_NAMES.has(name) ||
    SECRET_EXTENSIONS.some((ext) => name.endsWith(ext)) ||
    (SECRET_WORD.test(name) && !SOURCE.test(name))
  );
}

/** Whether a repo-relative path names a file that looks like a secret. Split on either slash so a
 *  Windows path works, and case is ignored everywhere: a Linux box can hold `ID_RSA` too. Git
 *  writes a rename as `old => new` or `dir/{old => new}` and an odd name in quotes; both names of a
 *  rename count. A public key (`id_ed25519.pub`) passes, so does an env template. */
export function secretName(path: string): boolean {
  const whole = path.toLowerCase();

  // A rename in braces is written out as its two paths first: `a/{b => c}/d` is `a/b/d`, `a/c/d`.
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(whole);

  const paths = braced
    ? [`${braced[1]}${braced[2]}${braced[4]}`, `${braced[1]}${braced[3]}${braced[4]}`]
    : whole.split(" => ");

  return paths.some((one) => {
    const parts = one.replaceAll('"', "").trim().split(/[\\/]/);
    const name = parts.pop() ?? "";

    return secretFile(name) || parts.some((dir) => SECRET_FOLDERS.has(dir));
  });
}

/** A name that says its value is a secret, as the end of a longer one too (`DB_PASSWORD`,
 *  `clientSecret`). `tokens` is left out: it is nearly always a count. */
const KEY = String.raw`(?:(?<!by|com|sur)pass(?!e[ds]|ing|age|ive|ion)(?:word|wd|phrase)?|pwd|secret|token(?!s|iz)|credentials?|(?:api|access|private|secret|auth|account|signing|encryption)[_-]?key)`;

/** `KEY = "literal"`, `"KEY": "literal"`, and a call or an attribute that hands one over. */
const QUOTED = new RegExp(
  String.raw`${KEY}\w*["'\]]*\s*(?::\s*\w+\s*)?(?:[:=(,]|=>|:=)+\s*(["'\x60])([^"'\x60\s]{6,})\1`,
  "gi",
);

/** `KEY=value`, `key: value`, `--key value`, `<key>value`, with the value bare. */
const BARE = new RegExp(
  String.raw`${KEY}\w*(?:\s*[:=>]\s*|\s+(?=\S*\d))([^\s"'\x60<>,;]{6,})`,
  "gi",
);

/** A list entry that names a secret and gives its value on the next line, as Kubernetes does. */
const NAMED = new RegExp(
  String.raw`name["']?\s*[:=]\s*["']?\w*${KEY}\w*["']?,?\s+["']?value["']?\s*[:=]\s*["']?[^\s"'$]{6,}`,
  "i",
);

/** Shapes that are a secret by themselves: a login in an address, an Authorization value, a signed
 *  web token, and prefixes that `maskSecretText` may not know. */
const SHAPES: ReadonlyArray<RegExp> = [
  /:\/\/[^\s/:@]{0,200}:[^\s/@]{1,200}@/,
  /\b(?:basic|bearer)\s+(?=[^\s\d]{0,200}\d)[a-z0-9._~+/-]{12,}/i,
  /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}/,
  /\b(?:glpat-|xapp-|AIza|[sr]k_(?:live|test)_|hf_|tskey-|shpat_|dop_v1_|SG\.)[\w-]{16,}/,
];

/** A long random run: a line of a private key whose header is outside the diff, or a bare token. */
const RUN = /(?<![\w+/=-])[A-Za-z0-9+/_]{40,}={0,2}(?![\w+/-])/g;

/** Whether a run mixes cases and digits as random text does; a path or a long name does not, and a
 *  commit id is in one case. */
const random = (run: string): boolean =>
  /[a-z]/.test(run) && /[A-Z]/.test(run) && (run.match(/\d/g)?.length ?? 0) >= 3;

/** Whether a bare value is code or a reference in place of the secret itself: a call, a member, a
 *  template, or a plain word in lines of code, such as a type. */
const reference = (value: string, line: string): boolean =>
  /^(?:\$|\{|\[|%|<|\()/.test(value) ||
  /^[A-Za-z_$][\w$]*(?:\?\.|\.|\(|\[)/.test(value) ||
  (/^[A-Za-z_$]+[)\]}|&?!:]*$/.test(value) &&
    /[;{}()]|,\s*$|=>|===|\b(?:const|let|var|def|return)\b/.test(line));

/** Whether `text` seems to hold a secret, whatever the file is called. */
export function secretText(text: string): boolean {
  if (privateKeyText(text) || maskSecretText(text) !== text || NAMED.test(text)) {
    return true;
  }

  if (SHAPES.some((re) => re.test(text)) || (text.match(RUN) ?? []).some(random)) {
    return true;
  }

  if ([...text.matchAll(QUOTED)].some((m) => !(m[2] ?? "").startsWith("${"))) {
    return true;
  }

  return [...text.matchAll(BARE)].some((m) => {
    const from = text.lastIndexOf("\n", m.index) + 1;
    const end = text.indexOf("\n", m.index + m[0].length);

    return !reference(m[1] ?? "", text.slice(from, end === -1 ? undefined : end));
  });
}

/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export const WITHHELD_NOTE: Record<Withheld, string> = {
  secret: "not sent: looks like a secret",
  symlink: "not sent: a symbolic link",
  outside: "not sent: outside the workspace",
};
