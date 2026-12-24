// Which changed files the second opinion keeps on the box. The review goes to whatever provider the
// owner picked, often not the one Claude runs on, so a file that looks like a secret by its name or
// its text is named in the review and never sent, new or tracked. In doubt it stays: one file
// missing from a review costs less than a key at another provider.
//
// Gitignored files never reach this filter: the CLI lists untracked files with
// `git ls-files --others --exclude-standard` (read in the 2.1.333 binary, 2026-12-01), so an
// ignored `.env` is not in the workspace diff at all.

import { isRec, stringOf } from "../decode.js";
import type { JsonValue } from "../dsh.js";
import { toJsonValue } from "../process.js";
import { maskSecretText, privateKeyText } from "../secret-text.js";

/** Why a changed file's text stayed on the box. Shown on the card and named in the review. */
export type Withheld = "secret" | "symlink" | "outside";

/** File names that hold credentials, a copy under a longer name included (`id_rsa_work`,
 *  `prod.env.bak`). */
const SECRET_FILE = new RegExp(
  [
    String.raw`^\.env(?!ironment|.*\.d\.ts$)`,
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
const SECRET_FOLDERS = new Set([".ssh", ".aws", ".gnupg", ".kube", "secrets", "credentials"]);

/** A name that says the file holds credentials (`secrets.yaml`, `api_tokens.json`, `dbPassword.txt`). */
const SECRET_WORD =
  /(?:^|[._-])(?:secrets?|credentials?|creds|tokens?|(?:api|private)[._-]?keys?|cookies)(?:[._-]|$)|passw(?:or)?ds?(?:[._-]|$)/;

/** Source files and pages, which carry such a name for what they do (`credentials.ts`,
 *  `tokens.css`): their text alone decides. */
const SOURCE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|dart|ex|exs|scala|vue|svelte|astro|css|scss|less|html|twig|hbs|liquid|erb|ejs)$/;

/** Files with such a name that hold no text of their own to keep: pictures, a page's words in other
 *  languages, a design's colours. Their text is still read. */
const NAMED_ONLY = /\.(?:svg|png|jpe?g|gif|webp|ico|graphql|tf|po|pot|lock)$|^design[-_.]tokens/;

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
    (SECRET_WORD.test(name) && ![SOURCE, PROSE, SCRIPT, NAMED_ONLY].some((re) => re.test(name)))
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

    // `locales/en/password.json` holds a page's words. `secrets.json` there is judged as anywhere.
    if (
      name.includes("passw") &&
      parts.some((dir) => /^(?:locales?|i18n|lang|languages|translations|messages)$/.test(dir))
    ) {
      return SECRET_FILE.test(name);
    }

    return (
      secretFile(name) ||
      one.endsWith(".docker/config.json") ||
      // A folder of source files may be called after what they do; its data files stay here.
      parts.some((dir) => SECRET_FOLDERS.has(dir) && (dir.startsWith(".") || !SOURCE.test(name)))
    );
  });
}

/** A name that says its value is a secret, also inside a longer one (`DB_PASSWORD`,
 *  `clientSecret`), with the rest of that name. */
const KEY =
  /(?:(?<!by|com|sur|tres)pass(?!e[ds]|ing|age|ive|ion|es\b|port|through)(?:word|wd|phrase)?|contrase(?:ñ|n)a|\bclave|pwd|(?<![a-z])pw(?![a-z])|secret|(?<!web)token(?!iz)|credential|identified\s+by|\bx-auth\b|\bpin\b|\bsalt\b|(?:api|access|private|secret|auth|account|signing|encryption|jwt|client|session|master|deploy|license|shared)[_ -]?key)[\w-]{0,40}/gi;

/** Last words of a name about a secret, not of one: how many, how long, where it is. */
const ABOUT = new Set(
  "tokens count counts limit limits length size type types name id ids url uri path file dir field input label hint aria title placeholder expiry expires expiration endpoint usage budget total regex pattern re ref refs hash".split(
    " ",
  ),
);

/** Whether `name` only speaks about a secret. A list of tokens (`rest` opens one) holds them. */
const about = (name: string, rest: string): boolean => {
  const word = name.split(/[_-]|(?<=[a-z\d])(?=[A-Z])/).pop() ?? "";

  return ABOUT.has(word.toLowerCase()) && !/^\s*["']?\s*[:=]\s*\[/.test(rest);
};

/** Values that say there is none, and types. */
const EMPTY =
  /^(?:true|false|null|none|nil|undefined|yes|no|string!?|str|text|bytes|boolean|bool|number|int|required|optional|(?:var)?char\w*(?:\(.*)?|character|varying.*|@db\..*|write|read|inherit|object|<.*>|\*+|x+|\.+|-+)$/i;

/** A quoted literal; the other quote marks and spaces may stand inside. */
const LITERAL = /(["'`])((?:(?!\1)[^\\\n]|\\.){4,200})\1/g;

/** How far behind its name a value is looked for. It also keeps the work per name fixed, so a line
 *  of megabytes costs its length and not its square. */
const REACH = 300;

/** A label, a form field or a reference: it names a secret itself and has no digit. */
const label = (value: string): boolean =>
  !/\d/.test(value) && /passw|contrase|secret|token|credential|api[ _-]?key/i.test(value);

/** A version number, as a package called after tokens or passwords has behind its name. */
const VERSION = /^[\^~<>=v]*\d+\.\d+[\w.+-]*$/;

/** Whether `value` mixes letters and digits, as a made-up password does and a word does not. */
const mixed = (value: string): boolean => /\d/.test(value) && /[a-z]/i.test(value);

/** Whether a name is of something people make up from plain words. The value of another one, a token
 *  or a key, is random: a short word behind it is a kind or a setting. */
const madeUp = (name: string): boolean =>
  /pass|pwd|^pw|contrase|clave|secret|identified/i.test(name);

/** Whether a quoted literal can be the value of `name`. Not a template around a variable, a name of
 *  one (`"DB_PASSWORD"`, `"secondOpinion.token"`), or a sentence for people; `set` says that the
 *  value is given to the name directly, where a password may be words too. */
const literalSecret = (value: string, name: string, set: boolean): boolean => {
  if (
    EMPTY.test(value) ||
    label(value) ||
    VERSION.test(value) ||
    /\$\{[^}]*\}|^\{\{.*\}\}$|^\}|^\$[A-Z_]+$/.test(value) ||
    /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value)
  ) {
    return false;
  }

  if (!madeUp(name)) {
    return mixed(value) || (value.length >= 16 && !/\s/.test(value) && !DOTTED.test(value));
  }

  return (
    (set && /pass|pwd|contrase|clave/i.test(name)) ||
    (!DOTTED.test(value) && !(/^[A-Z][^\d]*\s[^\d]*$/.test(value) && value.length > 20))
  );
};

/** A key of a word list, a module or a path. */
const DOTTED = /^[a-z@.][A-Za-z]*(?:[.:/-][A-Za-z]+)+$/;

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
  /:\/\/[^\s/:@"'`{]{0,200}:[^\s/@"'`]{1,200}@/,
  /:\/\/[\w-]{16,200}@/,
  /\b(?:basic|bearer)\s+(?=[^\s\d]{0,200}\d)[a-z0-9._~+/-]{12,}/i,
  /(?<![\w-])eyJ[\w-]{8,}\.eyJ[\w-]{8,}/,
  /\b(?:glpat-|xapp-|AIza|[sr]k_(?:live|test)_|hf_|tskey-|shpat_|dop_v1_|SG\.|whsec_|AGE-SECRET-KEY-)[\w-]{16,}/,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]{20,}|hooks\.slack\.com\/services\/\w+\/\w+\/\w+/,
  /\b\d{8,10}:[\w-]{35}\b/,
  /PuTTY-User-Key-File|LS0tLS1CRUdJTi/,
  /\bkey["']?\s*[:=]\s*["'][0-9a-f]{32,}["']/i,
  /\bvalue:\s*["']?[^\s"'$]{4,200}["']?\n\s{0,40}name:\s*["']?\w*(?:PASS|SECRET|TOKEN|_KEY)/,
  /\brequirepass\s+\S{4,}|\blogin\s+\S{1,100}\s+password\s+\S{4,}/,
  /^[ \t]{0,40}ENV[ \t]+(?=\w{0,60}(?:PASS|SECRET|TOKEN|KEY))\w+[ \t]+[^\s=$]{4,}/m,
  /<(?:input|meta)\b(?=[^>\n]{0,300}(?:passw|secret|token|api[_-]?key))[^>\n]{0,300}\s(?:value|content)=["'](?=[^"'\n]*\d)[^"'{$<\n]{6,}/i,
  /\s--(?:password|token|secret|api-key)(?:=|\s+)["']?(?![-<$["'])[^\s"'`|]{6,}/,
  /\bcurl\b[^\n]{0,200}\s(?:-u|--user)[\s=]*["']?[^\s:"'$]{1,100}:[^\s"'$]{3,}/,
  /\b(?:mysql|mysqldump|mariadb)\b[^\n]{0,200}\s-p["']?[^\s"'$]{3,}|\bsshpass\s+-p\s*["']?[^\s"'$]{3,}/,
  /"auth"\s*:\s*"[\w+/=]{8,}"/,
  /\bcookie\b["']?\s*[:=]\s*["']?[\w.-]{1,60}=[\w%.+/-]{8,}/i,
  /\bauth\b["']?\s*[:=]\s*["'][\w.@+-]{1,60}:(?=[^\s"']{0,200}\d)(?=[^\s"']{0,200}[a-z])[^\s"'${/:]{6,200}["']/i,
  /\b(?:echo|printf)\b[^\n|$`]{0,60}[ \t]["']?[^\s"'$|`]{6,200}["']?\s*\|[^\n]{0,200}--password-stdin/,
];

/** Whether a value in a manifest's data is written out, not filled in by a template or a variable. */
const writtenOut = (value: string): boolean =>
  /^[^\s"'$<{|>#][^\s"']{3,}/.test(value) || /^[\w-]+ \S/.test(value);

/** Whether parsed JSON is, or holds in a list, a Kubernetes Secret with a value written out. */
function secretInJson(value: JsonValue): boolean {
  if (Array.isArray(value)) {
    return value.some(secretInJson);
  }

  if (!isRec(value)) {
    return false;
  }

  if (value.kind !== "Secret") {
    return Array.isArray(value.items) && value.items.some(secretInJson);
  }

  return [value.data, value.stringData].some(
    (data) => isRec(data) && Object.values(data).some((v) => writtenOut(stringOf(v)?.trim() ?? "")),
  );
}

/** Whether a YAML or JSON text is a Kubernetes Secret with a value written out in its data. A value a
 *  template or a variable fills in is not one. Asks for the text as it is in the file: the indent says
 *  where the data ends. */
export function secretManifest(text: string): boolean {
  if (/^\s*[[{]/.test(text)) {
    try {
      return secretInJson(toJsonValue(JSON.parse(text)) ?? null);
    } catch {
      // A Helm template or YAML in braces: read line by line below.
    }
  }

  if (!/^[ \t]*kind:[ \t]*["']?Secret["']?[ \t]*(?:#.*)?$/m.test(text)) {
    return false;
  }

  /** The indent of the `data:` line being read, or -1 outside one. */
  let data = -1;

  for (const line of text.split(/\r?\n/)) {
    const said = line.trim();

    if (said === "" || said.startsWith("#")) {
      continue;
    }

    const indent = line.length - line.trimStart().length;

    // `data: {db: value}`, all on one line.
    const inline = /^["']?(?:data|stringData)["']?:\s*\{(?!\{)(.*)/.exec(said)?.[1];

    if (inline !== undefined) {
      const pairs = inline.matchAll(/[\w.-]+["']?\s*:\s*["']?([^"',}]+)/g);

      if ([...pairs].some((pair) => writtenOut(pair[1]?.trim() ?? ""))) {
        return true;
      }
    }

    if (data === -1 || indent <= data) {
      data = /^(?:data|stringData):\s*(?:#.*)?$/.test(said) ? indent : -1;

      continue;
    }

    // `key: value`, or a line of a value that spans several.
    const value = said.replace(/^["']?[\w.-]+["']?:(?:\s+|$)/, "").replace(/^["']/, "");

    if (writtenOut(value)) {
      return true;
    }
  }

  return false;
}

/** A long random run: a line of a private key whose header is outside the diff, or a bare token. */
const RUN = /(?<![\w+/=-]|h1:)[A-Za-z0-9+/_]{40,}={0,2}(?![\w+/-])/g;

/** Whether a run mixes cases and digits as random text does; a path or a long name does not, and a
 *  commit id is in one case. At 40 characters it is an AWS secret key's own length. */
const random = (run: string): boolean =>
  /[a-z]/.test(run) &&
  /[A-Z]/.test(run) &&
  (run.match(/\d/g)?.length ?? 0) >= (run.length === 40 ? 1 : 3);

/** A 64-digit hex key, unless its line calls it a checksum. */
const hexKey = (line: string): boolean =>
  /(?<![\w-])[0-9a-f]{64}(?![\w-])/i.test(line) && !/sha-?\d|sum|digest|hash|integrity/i.test(line);

/** Names looked at in one text. No file people write has more; one that does stays here, so that the
 *  look never holds dsh up. */
const NAMES = 5000;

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
 *  prose, where the name is often just a word; the prompt, prose in which people hand a password
 *  over; or data, where whatever follows the name counts. */
type Kind = "code" | "prose" | "prompt" | "data";

/** The path to read what the person typed under. */
export const PROMPT = "(prompt)";

/** The kind of a file, by its name. */
function kindOf(path: string): Kind {
  const name = path.toLowerCase();

  if (path === PROMPT) {
    return "prompt";
  }

  if (SOURCE.test(name)) {
    return "code";
  }

  return PROSE.test(name) ? "prose" : "data";
}

/** What may stand between a name and a quoted value in prose. */
const SPOKEN = /^["'`*\s]*(?:[:=|]|is\b|es\b|to\b)?["'`*\s|]*$/;

/** What may stand between a name and a quoted value. In code the value is set, passed next to its
 *  name, or the fallback for a missing one. */
const JOINS: Record<Kind, RegExp> = {
  code: /^["'`\]\\]*\s*(?:(?:[:=(]|\?\?=)[^,)};]*(?:\([^)};]*|\([^};]*\)\s*(?:\?\?|\|\||\?:|or)\s*)?|\)\s*(?:\?\?|\|\||\?:|or)\s*|,\s*)$/,
  prose: SPOKEN,
  prompt: SPOKEN,
  data: /^[^;&]*$/,
};

/** The value a bare text begins with, behind whatever joins it to its name. */
const VALUE =
  /^[\s"'`*\])\\]*(?:(?::=|=>|[:=>|])[\s*\\"]*)+(?:-\s+|!!\w+\s+|&\w+\s+|<!\[CDATA\[)?([^\s"'`]{4,})/;

/** Values further on, where a digit has to show that they are no plain word: behind a space or a
 *  sign in data, behind a verb in prose, a few words on in the prompt. */
const LOOSE: Record<Exclude<Kind, "code">, RegExp> = {
  data: /[=>|\s]([^\s"'`<>|,;]{6,})/g,
  prose: /\b(?:is|es)\s+["'`*]*([^\s"'`<>|,;]{4,})/g,
  prompt: /(?<=^[^\n]{0,40})[\s"'`*]([^\s"'`<>|,;/]{6,})(?![^\s"'`,;]*\/)/g,
};

/** Settings whose value looks made up and is not: an address without a login, a region, a colour, a
 *  number, a version. */
const SETTING =
  /^(?:https?:\/\/[^@]*|localhost.*|[a-z]{2}-[a-z]+-\d|#?[0-9a-f]{3,8}|[\d.,:]+|v?\d+\.\d.*|.*[/\\].*)$/i;

/** Versions, files and dates, which mix letters and digits like a password. */
const ORDINARY = /^[^\w]*v?\d+(?:[.:-]\d+)+|\.[a-z]{1,4}\d?(?::\d+)*[.)]?$/i;

/** Whether the value of `name`, which ends at `from`, is there to be read. */
function valueShown(text: string, name: string, from: number, kind: Kind): boolean {
  const { rest, next } = behind(text, from);

  if (about(name, rest)) {
    return false;
  }

  /** Whether a bare value stands for the secret itself. */
  const shown = (value: string | undefined): boolean =>
    value !== undefined &&
    !EMPTY.test(value) &&
    !label(value) &&
    !VERSION.test(value) &&
    !/^(?:type|name|key|kind|format|specifier|version):/.test(value) &&
    !elsewhere(value) &&
    !(kind === "code" && codeValue(value)) &&
    !((kind === "prose" || kind === "prompt") && /^[[(]/.test(value));

  // `token === "word"` compares, it does not set; a quote right behind the name closes the name's.
  const line = rest.replaceAll(/[!=]==?\s*(["'`])[^"'`]*\1/g, "").replace(/^\\?["'`]/, "");

  for (const m of line.matchAll(LITERAL)) {
    const value = m[2] ?? "";
    const gap = line.slice(0, m.index);
    const set = /^\]?\s*(?::\s*\w+\s*)?(?:[:=]|:=|=>)\s*$/.test(gap);

    // Inside a call the value may be any argument, unless the call takes the secret itself.
    const argument = /[([]\s*$/.test(gap) && !/^\s*\($/.test(gap);
    const plain = kind === "code" ? value.length > 4 && !argument : kind === "prompt" && set;

    if (
      JOINS[kind].test(gap) &&
      literalSecret(value, name, set) &&
      (kind === "data" || plain || mixed(value))
    ) {
      return true;
    }

    // This one was the value; what follows belongs to other names.
    if (set) {
      break;
    }
  }

  if (shown(VALUE.exec(rest)?.[1]?.replace(/[,;})\]]+$/, ""))) {
    return true;
  }

  const below =
    /^\s*(?:-\s+)?(?:<\w+>|["']?(?:value|default)["']?\s*[:=]\s*)?(["'`]?)([^\s"'`<][^"'`<\n]{3,})/.exec(
      next,
    );

  if (
    below &&
    valueBelow(below[2] ?? "", below[1] !== "", name, rest, kind) &&
    (kind === "code" || shown(below[2]))
  ) {
    return true;
  }

  return (
    kind !== "code" &&
    [...rest.matchAll(LOOSE[kind])].some(
      (m) =>
        mixed(m[1] ?? "") &&
        shown(m[1]) &&
        !SETTING.test(m[1] ?? "") &&
        !(kind === "prompt" && ORDINARY.test(m[1] ?? "")),
    )
  );
}

/** Whether a line under a name can hold its value. In code only a quoted one, and only when the line
 *  above is left open (`password =`): what follows a function's head is its body. In prose only a
 *  single word. */
function valueBelow(
  value: string,
  quoted: boolean,
  name: string,
  rest: string,
  kind: Kind,
): boolean {
  if (kind === "code") {
    return quoted && /[:=(]\s*$/.test(rest) && literalSecret(value, name, true);
  }

  if (kind === "data") {
    return !quoted || literalSecret(value, name, true);
  }

  return !/\s/.test(value.trim()) && mixed(value);
}

/** Whether `written` seems to hold a secret, whatever its file is called. `path` only says how to
 *  read it (`Kind`); without one it is data. */
export function secretText(written: string, path = ""): boolean {
  // Runs of spaces say nothing and would cost time; a picture's data looks like one long key.
  const text = written
    .replaceAll("\r\n", "\n")
    .replaceAll(/[ \t]{2,}/g, " ")
    .replaceAll(/data:[a-z]+\/[^,\s]{1,60},[\w+/=]+/g, "");

  // An address whose password a variable fills in, `postgres://${user}:${pass}@host`, holds none
  // there. What stands before it is still read: a token can be the user name.
  const filled = text.replaceAll(
    /(:\/\/[^\s/@]{0,200}):(?:\$?\{[^}\s:=-]{1,100}\}|\$[A-Z_]\w{0,100})@/g,
    "$1 ",
  );

  if (privateKeyText(text) || maskSecretText(filled) !== filled) {
    return true;
  }

  if (KNOWN_SECRETS.some((re) => re.test(filled)) || (text.match(RUN) ?? []).some(random)) {
    return true;
  }

  if (secretManifest(written)) {
    return true;
  }

  if (/[0-9a-f]{64}/i.test(text) && text.split("\n").some(hexKey)) {
    return true;
  }

  const kind = kindOf(path);

  let names = 0;

  for (const m of text.matchAll(KEY)) {
    if (++names > NAMES || valueShown(text, m[0], m.index + m[0].length, kind)) {
      return true;
    }
  }

  return false;
}

/** The values a held-back file sets, to know them again in another file or in the prompt: a `.env`
 *  moved to a new name leaves as one deleted file and one new one, and a test signs in with the
 *  password the config sets. `all` takes every setting that looks made up, for a file held back by
 *  its name; else only what a secret's name is given. */
export function valuesIn(text: string, all: boolean): Array<string> {
  return [
    ...text.matchAll(/([\w.-]{1,60})["'\]]?\s{0,4}[:=]\s{0,4}(["'`]?)([^\s"'`,;]{6,200})/g),
  ].flatMap((m) => {
    const value = m[3] ?? "";
    const named = new RegExp(KEY.source, "i").test(m[1] ?? "");

    if (EMPTY.test(value) || label(value) || SETTING.test(value) || elsewhere(value)) {
      return [];
    }

    return named
      ? mixed(value)
        ? [value]
        : []
      : all && value.length >= 8 && mixed(value)
        ? [value]
        : [];
  });
}

/** How the review names a withheld file to the reviewing model. English only: a model reads it. */
export const WITHHELD_NOTE: Record<Withheld, string> = {
  secret: "not sent: looks like a secret",
  symlink: "not sent: a symbolic link",
  outside: "not sent: outside the workspace",
};
