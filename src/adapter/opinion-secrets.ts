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

/** File names that hold credentials, a copy under a longer name included (`id_rsa_work`,
 *  `prod.env.bak`). */
const SECRET_FILE = new RegExp(
  [
    String.raw`^\.env(?!ironment)`,
    String.raw`(?:^|\.)env\.(?:local|prod\w*|dev\w*|stag\w*|test)$`,
    String.raw`^\.(?:npmrc|netrc|pgpass|pypirc|dockercfg|htpasswd|git-credentials|my\.cnf|s3cfg|boto|yarnrc\.yml)`,
    String.raw`^_netrc$`,
    String.raw`^(?:auth|application_default_credentials|service[-_]?account.*|.*firebase-adminsdk.*|client_secret.*)\.json$`,
    String.raw`^kubeconfig(?!\.md$)`,
    String.raw`^rclone\.conf`,
    String.raw`^id_(?:rsa|dsa|ecdsa|ed25519)(?!.*\.pub$)`,
    String.raw`\.(?:pem|key|p8|p12|pfx|keystore|jks|kdbx|ppk|ovpn|env|tfvars|tfstate)(?:\.(?:json|txt|bak|backup|old|orig|save|enc)|~)*$`,
  ].join("|"),
);

/** Folders whose every file is about credentials. */
const SECRET_FOLDERS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".docker",
  "secrets",
  "credentials",
]);

/** A name that says the file holds credentials (`secrets.yaml`, `api_tokens.json`, `dbPassword.txt`). */
const SECRET_WORD =
  /(?:^|[._-])(?:secrets?|credentials?|creds|tokens?|(?:api|private)[._-]?keys?|cookies)(?:[._-]|$)|passw(?:or)?ds?(?:[._-]|$)/;

/** Source files and pages, which carry such a name for what they do (`credentials.ts`,
 *  `tokens.css`): their text alone decides. */
const SOURCE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|dart|ex|exs|scala|vue|svelte|astro|css|scss|less|html)$/;

/** Scripts and queries: code by their name, but their values stand bare as in a data file. */
const SCRIPT = /\.(?:sh|bash|zsh|fish|ps1|sql)$/;

/** Pages of prose, where a word such as "token" is mostly just a word. */
const PROSE = /\.(?:mdx?|rst|adoc)$/;

/** `.env.*` files that are templates people commit on purpose. */
const ENV_TEMPLATES = new Set([".env.example", ".env.sample", ".env.template"]);

/** Whether one file name, in lower case, looks like a secret. */
function secretFile(name: string): boolean {
  if (ENV_TEMPLATES.has(name)) {
    return false;
  }

  return (
    SECRET_FILE.test(name) ||
    (SECRET_WORD.test(name) && !SOURCE.test(name) && !PROSE.test(name) && !SCRIPT.test(name))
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

    return (
      secretFile(name) ||
      // A folder of source files may be called after what they do; its data files stay here.
      parts.some((dir) => SECRET_FOLDERS.has(dir) && (dir.startsWith(".") || !SOURCE.test(name)))
    );
  });
}

/** A name that says its value is a secret, also inside a longer one (`DB_PASSWORD`,
 *  `clientSecret`), with the rest of that name. */
const KEY =
  /(?:(?<!by|com|sur|tres)pass(?!e[ds]|ing|age|ive|ion|es\b|port|through)(?:word|wd|phrase)?|contrase(?:ñ|n)a|\bclave|pwd|(?<![a-z])pw(?![a-z])|secret|token(?!iz)|credential|identified\s+by|\bx-auth\b|\bpin\b|\bsalt\b|(?:api|access|private|secret|auth|account|signing|encryption|jwt|client|session|master|deploy|license|storage|shared)[_-]?key)[\w-]{0,40}/gi;

/** A name about a secret, not of one: how many, how long, where it is. */
const ABOUT =
  /(?:tokens|counts?|limits?|length|size|type|name|ids?|url|uri|path|file|dir|field|input|label|hint|aria|title|placeholder|expir\w*|endpoint|usage|budget|total|regex|pattern|_re)$/i;

/** Values that say there is none, and types. */
const EMPTY =
  /^(?:true|false|null|none|nil|undefined|yes|no|string|str|text|bytes|boolean|bool|number|int|required|optional|varchar.*|<.*>|\*+|x+|\.+|-+)$/i;

/** A quoted literal; the other quote marks and spaces may stand inside. */
const LITERAL = /(["'`])((?:(?!\1)[^\\\n]|\\.){4,200})\1/g;

/** How far behind its name a value is looked for. It also keeps the work per name fixed, so a line
 *  of megabytes costs its length and not its square. */
const REACH = 300;

/** Whether a quoted literal can be the secret. Not a template around a variable, a name of one
 *  (`"DB_PASSWORD"`, `"secondOpinion.token"`), or a sentence for people. */
const literalSecret = (value: string): boolean =>
  !EMPTY.test(value) &&
  !/\$\{[^}]*\}|^\{\{.*\}\}$|^\}/.test(value) &&
  !/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) &&
  !/^[a-z][A-Za-z]*(?:[.:/-][A-Za-z]+)+$/.test(value) &&
  !(/^[A-Z][^\d]*\s[^\d]*$/.test(value) && value.length > 20);

/** Whether a bare value is code in place of the secret: a call, a member, a type, a variable. */
const codeValue = (value: string): boolean =>
  !/\d/.test(value) || /^[!A-Za-z_$][\w$]*(?:\?\.|\.|\(|\[)/.test(value) || /^[^\w]/.test(value);

/** Whether a bare value refers to a secret kept elsewhere: `$NAME`, `${NAME}`, `$(command)`,
 *  `{{ name }}`, `<your key>`. A default inside the braces is a value of its own. */
const elsewhere = (value: string): boolean =>
  /^(?:\$[A-Z_][A-Z0-9_]*$|\$\{(?![^}]*:?[-=]\w)|\$\(|\{\{|<|%\w+%)/.test(value);

/** Shapes that are a secret by themselves: a login in an address or a command, an Authorization
 *  value, and tokens that `maskSecretText` may not know. */
const KNOWN_SECRETS: ReadonlyArray<RegExp> = [
  /:\/\/[^\s/:@"'`]{0,200}:[^\s/@"'`]{1,200}@/,
  /:\/\/[\w-]{16,200}@/,
  /\b(?:basic|bearer)\s+(?=[^\s\d]{0,200}\d)[a-z0-9._~+/-]{12,}/i,
  /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}/,
  /\b(?:glpat-|xapp-|AIza|[sr]k_(?:live|test)_|hf_|tskey-|shpat_|dop_v1_|SG\.|whsec_|AGE-SECRET-KEY-)[\w-]{16,}/,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}|hooks\.slack\.com\/services\/\w+\/\w+\/\w+/,
  /\b\d{8,10}:[\w-]{35}\b/,
  /PuTTY-User-Key-File|LS0tLS1CRUdJTi/,
  /\bkey["']?\s*[:=]\s*["'][0-9a-f]{32,}["']/i,
  /\bvalue:\s*["']?[^\s"'$]{4,}["']?\r?\n\s*name:\s*["']?\w*(?:PASS|SECRET|TOKEN|_KEY)/,
  /\brequirepass\s+\S{4,}|\blogin\s+\S{1,100}\s+password\s+\S{4,}/,
  /^\s*ENV\s+\w*(?:PASS|SECRET|TOKEN|KEY)\w*\s+[^\s=$]{4,}/m,
  /\s--(?:password|token|secret|api-key)(?:=|\s+)["']?(?![-<$["'])[^\s"'`|]{6,}/,
  /\bcurl\b[^\n]{0,200}\s(?:-u|--user)[\s=]*["']?[^\s:"'$]{1,100}:[^\s"'$]{3,}/,
  /\b(?:mysql|mysqldump|mariadb)\b[^\n]{0,200}\s-p[^\s"'$]{3,}|\bsshpass\s+-p\s*["']?[^\s"'$]{3,}/,
  /"auth"\s*:\s*"[\w+/=]{8,}"/,
  /\bcookie\b["']?\s*[:=]\s*["']?[\w.-]{1,60}=[\w%.+/-]{8,}/i,
];

/** A long random run: a line of a private key whose header is outside the diff, or a bare token. */
const RUN = /(?<![\w+/=-])[A-Za-z0-9+/_]{40,}={0,2}(?![\w+/-])/g;

/** Whether a run mixes cases and digits as random text does; a path or a long name does not, and a
 *  commit id is in one case. At 40 characters it is an AWS secret key's own length. */
const random = (run: string): boolean =>
  /[a-z]/.test(run) &&
  /[A-Z]/.test(run) &&
  (run.match(/\d/g)?.length ?? 0) >= (run.length === 40 ? 1 : 3);

/** A 64-digit hex key, unless its line calls it a checksum. */
const hexKey = (line: string): boolean =>
  /(?<![\w-])[0-9a-f]{64}(?![\w-])/i.test(line) && !/sha-?\d|sum|digest|hash|integrity/i.test(line);

/** What stands behind a secret's name on its own line, or on the next ones when the line ends
 *  there: `password: |`, `name: DB_PASSWORD` with its `value:` below. Comments between are passed. */
function behind(text: string, from: number): { rest: string; next: string } {
  const window = text.slice(from, from + REACH);
  const cut = window.indexOf("\n");
  const rest = cut === -1 ? window : window.slice(0, cut);

  if (
    cut === -1 ||
    !/^["'`*\])\s]*(?:[:=]?\s*(?:[|>][+-]?|\{|\(|\[)?|<\/\w+>|\{?\s*)$/.test(rest)
  ) {
    return { rest, next: "" };
  }

  const lines = window.slice(cut + 1).split("\n");
  const next = lines.find((line) => line.trim() !== "" && !/^\s*(?:#|\/\/)/.test(line)) ?? "";

  return { rest, next };
}

/** What kind of text a secret is looked for in: code, where a bare word is a variable; a page of
 *  prose, where the name is often just a word; or data, where whatever follows the name counts. */
type Kind = "code" | "prose" | "data";

/** What may stand between a name and a quoted value. In code the value is set, passed next to its
 *  name, or the fallback for a missing one. */
const JOINS: Record<Kind, RegExp> = {
  code: /^["'`\]\\]*\s*(?:(?:[:=(]|\?\?=)[^)};]*|,\s*)$/,
  prose: /^["'`*\s]*(?:[:=|]|is\b|es\b|to\b)?["'`*\s|]*$/,
  data: /^/,
};

/** The value a bare text begins with, behind whatever joins it to its name. */
const VALUE =
  /^[\s"'`*\])\\]*(?:(?::=|=>|[:=>|])[\s*\\"]*)+(?:-\s+|!!\w+\s+|&\w+\s+|<!\[CDATA\[)?([^\s"'`]{4,})/;

/** Values further on, where a digit has to show that they are no plain word: behind a space or a
 *  sign in data, behind a verb in prose. */
const LOOSE: Record<Exclude<Kind, "code">, RegExp> = {
  data: /[=>|\s]([^\s"'`<>|,;]{6,})/g,
  prose: /\b(?:is|es)\s+["'`*]*([^\s"'`<>|,;]{4,})/g,
};

/** Whether `value` mixes letters and digits, as a made-up password does and a word does not. */
const mixed = (value: string): boolean => /\d/.test(value) && /[a-z]/i.test(value);

/** Whether the value behind one secret's name is there to be read. */
function valueShown(text: string, from: number, kind: Kind): boolean {
  const { rest, next } = behind(text, from);

  /** Whether a bare value stands for the secret itself. */
  const shown = (value: string | undefined): boolean =>
    value !== undefined &&
    !EMPTY.test(value) &&
    !elsewhere(value) &&
    !(kind === "code" && codeValue(value)) &&
    !(kind === "prose" && /^[[(]/.test(value));

  // `token === "word"` compares, it does not set.
  const line = rest.replaceAll(/[!=]==?\s*(["'`])[^"'`]*\1/g, "");

  for (const m of line.matchAll(LITERAL)) {
    const value = m[2] ?? "";

    if (
      JOINS[kind].test(line.slice(0, m.index)) &&
      literalSecret(value) &&
      (kind === "data" || (kind === "code" ? value.length > 4 : mixed(value)))
    ) {
      return true;
    }
  }

  if (shown(VALUE.exec(rest)?.[1]?.replace(/[,;})\]]+$/, ""))) {
    return true;
  }

  const below =
    /^\s*(?:-\s+)?(?:<\w+>|["']?(?:value|default)["']?\s*[:=]\s*)?(["'`]?)([^\s"'`<][^"'`<\n]{3,})/.exec(
      next,
    );

  if (below) {
    const value = below[2] ?? "";
    // In code a quoted value below counts when the line above it is left open: `password =`.
    const open = below[1] !== "" && (kind === "data" || /[:=(]\s*$/.test(rest));

    if (open ? literalSecret(value) : (kind === "data" || mixed(value)) && shown(value)) {
      return true;
    }
  }

  return (
    kind !== "code" && [...rest.matchAll(LOOSE[kind])].some((m) => mixed(m[1] ?? "") && shown(m[1]))
  );
}

/** Whether `written` seems to hold a secret, whatever its file is called. `path` only says how to
 *  read it (`Kind`); without one it is data. */
export function secretText(written: string, path = ""): boolean {
  const text = written.replaceAll("\r\n", "\n");

  if (privateKeyText(text) || maskSecretText(text) !== text) {
    return true;
  }

  if (KNOWN_SECRETS.some((re) => re.test(text)) || (text.match(RUN) ?? []).some(random)) {
    return true;
  }

  if (/[0-9a-f]{64}/i.test(text) && text.split("\n").some(hexKey)) {
    return true;
  }

  const name = path.toLowerCase();
  const kind = SOURCE.test(name) ? "code" : PROSE.test(name) ? "prose" : "data";

  for (const m of text.matchAll(KEY)) {
    if (!ABOUT.test(m[0]) && valueShown(text, m.index + m[0].length, kind)) {
      return true;
    }
  }

  return false;
}

/** The values a held-back file sets, to know them again in another file: a `.env` moved to a new
 *  name leaves as one deleted file and one new one. Short and plain words are not worth it. */
export function valuesIn(text: string): Array<string> {
  return [...text.matchAll(/[:=]\s*["'`]?([^\s"'`]{8,200})/g)].flatMap((m) => {
    const value = m[1] ?? "";

    return /\d/.test(value) && /[a-z]/i.test(value) ? [value] : [];
  });
}

/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export const WITHHELD_NOTE: Record<Withheld, string> = {
  secret: "not sent: looks like a secret",
  symlink: "not sent: a symbolic link",
  outside: "not sent: outside the workspace",
};
