// Offline self-check: bun src/adapter/opinion-secrets.test.ts. No CLI, no model, no network.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secretManifest, secretName, secretText } from "./opinion-secrets.js";
import { decodeWorkspaceDiff } from "../process.js";
import { privateKeyText } from "../secret-text.js";
import { plainSizeAt, plainSizeScript } from "../remote-fs.js";
import { spawnSync } from "node:child_process";

// Names that hold credentials, in any folder, with either slash, in any case.
for (const p of [
  ".env",
  ".env.local",
  ".env.production",
  "app/.env",
  String.raw`app\config\.env.dev`,
  ".ENV",
  "server.pem",
  "tls/server.KEY",
  "cert.p12",
  "cert.pfx",
  "release.keystore",
  "id_rsa",
  "home/.ssh/id_ed25519",
  "ID_ECDSA",
  ".npmrc",
  ".netrc",
  ".pgpass",
  "gcp/credentials.json",
  "kubeconfig",
  ".envrc",
  ".env-prod",
  "prod.env",
  ".env => settings.txt",
  "app/{.env => settings.txt}",
  "app/{id_rsa => key.txt}",
  '".env"',
  "config/secrets.yaml",
  "db-credentials.ini",
  "api_tokens.json",
  "passwords.txt",
  "token",
  ".ssh/config",
  ".aws/credentials",
  "infra/prod.tfvars",
  "infra/terraform.tfstate",
  "vault.kdbx",
  "app.jks",
  ".git-credentials",
  ".pypirc",
  ".htpasswd",
  "id_rsa_work",
  "prod.env.bak",
  "env.production",
  "infra/prod.tfvars.json",
  "gcp/service-account.json",
  "secrets/prod.yaml",
  "dbPassword.txt",
  "src/i18n/secrets.json",
  "src/locales/en/credentials.yaml",
]) {
  assert.ok(secretName(p), `${p} looks like a secret`);
}

// Text that holds a secret, whatever the file is called.
for (const text of [
  "DB_PASSWORD=correcthorse",
  "export API_KEY='abc123def456'",
  "password: hunter2hunter2",
  '{"clientSecret": "Zx81kPq0Lm77"}',
  'const authToken = "Zx81kPq0Lm77";',
  "<password>hunter2hunter2</password>",
  "- name: DB_PASSWORD\n  value: hunter2hunter2",
  "password:\n  hunter2hunter2",
  "mysql --password hunter2hunter2",
  "postgres://bob:s3cretpw@host/db",
  "Authorization: Basic Ym9iOnMzY3JldHB3",
  "Authorization: Bearer abcdefghijklmnop1234",
  "aws AKIAIOSFODNN7EXAMPLE",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9P",
  `glpat-${"a1B2".repeat(6)}`,
  'password: "it\'s-me-99!"',
  'password = os.getenv("PW", "hunter2hunter2")',
  "POSTGRES_PASSWORD=${PW:-hunter2hunter2}",
  "ALTER USER bob WITH PASSWORD 'hunter2hunter2';",
  "INSERT INTO users (name, password) VALUES ('bob', 'hunter2hunter2')",
  'variable "db_password" {\n  default = "hunter2hunter2"\n}',
  '<add key="DbPassword" value="hunter2hunter2"/>',
  '<password type="s">hunter2hunter2</password>',
  "password: Summer.2026!",
  "password: $ecret99pass",
  "password: |\r\n  hunter2hunter2",
  "curl -u bob:hunter2hunter2 https://x",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  "MIIEpAIBAAKCAQEA3Tz2mr7SZiAMfQyuvBjM9Oi8Z2XkQ1BjP5CEr0aQqYkzGmA9",
]) {
  assert.ok(secretText(text), `${text} holds a secret`);
}

// A page of prose, and the prompt.
for (const text of [
  "the password is hunter2hunter2, log in with it",
  "**Password:** hunter2hunter2",
  "| Password | hunter2hunter2 |",
  "The password is `hunter2hunter2`.",
  "la contraseña es hunter2hunter2",
]) {
  assert.ok(secretText(text, "notes.md"), `${text} holds a secret`);
}

for (const text of [
  "the token bug came back in v0.3.0-rc.4, look at src/state.ts",
  "`check.ts <token> [out.png]` needs a session running right now",
  "make the password field wider",
]) {
  assert.ok(!secretText(text, "notes.md"), `${text} goes out`);
}

// One name after the other, as a hostile file could hold, costs its length and not its square.
{
  const began = performance.now();
  secretText("password".repeat(32_000));
  secretText(`name=${"token".repeat(50_000)}`);
  assert.ok(performance.now() - began < 2000);
}

for (const text of [
  "const token = readToken(input);",
  "password: string;",
  "const apiKey = process.env.API_KEY;",
  "tokens += usage.outputTokens;",
  "maxTokens: 4096,",
  "if (token === undefined) {",
  "see https://example.com/a:b@c",
  "uses: actions/checkout@08c6903cd8c0fde910a37f88322edcfb5dd907a8",
]) {
  assert.ok(!secretText(text, "a.ts"), `${text} goes out`);
}

// The look-alikes people commit on purpose go out.
for (const p of [
  ".env.example",
  ".env.sample",
  ".env.template",
  "app/.ENV.Example",
  "id_ed25519.pub",
  "id_rsa.pub",
  "environment.ts",
  "monkey.ts",
  "keys.ts",
  "credentials.ts",
  "docs/kubeconfig.md",
  "src/credentials/form.ts",
  "tokens.css",
  "public.crt",
]) {
  assert.ok(!secretName(p), `${p} goes out`);
}

// Private key blocks are caught under any name; public keys and certificates are not.
for (const head of ["RSA ", "EC ", "OPENSSH ", "ENCRYPTED ", "DSA ", ""]) {
  assert.ok(privateKeyText(`x\n-----BEGIN ${head}PRIVATE KEY-----\nAAA\n`), head);
}

assert.ok(privateKeyText("-----BEGIN PGP PRIVATE KEY BLOCK-----"));

assert.ok(!privateKeyText("-----BEGIN PUBLIC KEY-----\nAAA"));

assert.ok(!privateKeyText("-----BEGIN CERTIFICATE-----\nAAA"));

assert.ok(!privateKeyText("const marker = 'PRIVATE KEY';"));

// Windows needs admin rights for a symlink and has no sh; the rest of the file still runs there.
if (process.platform !== "win32") {
  // The local reader: a plain file answers its size; a symlink (to a file inside or outside), a file
  // under a linked directory that leaves the checkout, and a missing file do not.
  const dir = mkdtempSync(join(tmpdir(), "omc-secrets-"));
  const ws = join(dir, "ws");
  const out = join(dir, "out");
  mkdirSync(join(ws, "sub"), { recursive: true });
  mkdirSync(out);
  writeFileSync(join(ws, "plain.txt"), "hello");
  writeFileSync(join(ws, "sub", "deep.txt"), "hi");
  writeFileSync(join(out, "creds"), "TOPSECRET");
  symlinkSync(join(out, "creds"), join(ws, "notes.txt"));
  symlinkSync(join(ws, "plain.txt"), join(ws, "inner.txt"));
  symlinkSync(out, join(ws, "linked"));
  const here = { sshHost: "" };

  assert.equal(await plainSizeAt(here, ws, join(ws, "plain.txt")), 5);
  assert.equal(await plainSizeAt(here, ws, join(ws, "sub", "deep.txt")), 2);
  assert.equal(await plainSizeAt(here, ws, join(ws, "notes.txt")), "symlink");
  assert.equal(await plainSizeAt(here, ws, join(ws, "inner.txt")), "symlink");
  assert.equal(await plainSizeAt(here, ws, join(ws, "linked", "creds")), "outside");
  assert.equal(await plainSizeAt(here, ws, join(ws, "gone.txt")), null);

  // The remote script, run here through sh, gives the same answers.
  /** Runs the box script locally and returns its exit code and output. */
  const sh = (path: string) => {
    const r = spawnSync("sh", ["-c", plainSizeScript(ws, path)], { encoding: "utf8" });

    return { code: r.status, out: r.stdout.trim() };
  };

  assert.deepEqual(sh(join(ws, "plain.txt")), { code: 0, out: "5" });
  assert.deepEqual(sh(join(ws, "notes.txt")), { code: 0, out: "symlink" });
  assert.deepEqual(sh(join(ws, "linked", "creds")), { code: 0, out: "outside" });
  assert.equal(sh(join(ws, "gone.txt")).code, 44);
  rmSync(dir, { recursive: true, force: true });
}

// A name git puts in quotes is held like any other, through the decoding the diff gets. The folders
// are as git printed them (ñ, a quote, a tab, a backslash, a line break, two Japanese characters).
{
  const folders = [
    String.raw`\303\261`,
    String.raw`q\"uote`,
    String.raw`ta\tb`,
    String.raw`back\\slash`,
    String.raw`new\nline`,
    String.raw`\346\227\245\346\234\254`,
  ];

  /** Whether the file git lists as `path` is held for its name. */
  const heldAs = (path: string) =>
    decodeWorkspaceDiff({ perFileStats: [{ path, isUntracked: true }] }).files.map((f) =>
      secretName(f.path),
    );

  for (const folder of folders) {
    for (const name of [".env", ".env.local", "id_rsa", "server.pem", "db-credentials.ini"]) {
      assert.deepEqual(heldAs(`"${folder}/${name}"`), [true], `${folder}/${name}`);
      assert.deepEqual(
        heldAs(`"${folder}/${name}" => plain.txt`),
        [true],
        `${folder}/${name} moved`,
      );
    }

    assert.deepEqual(heldAs(`"${folder}/notes.txt"`), [false], `${folder}/notes.txt`);
  }

  assert.deepEqual(heldAs(String.raw`"\303\261.server.pem"`), [true]);
  assert.deepEqual(
    heldAs(String.raw`".env\n"`),
    [true],
    "a line break after the name hides nothing",
  );
}

// Secrets that no name beside them gives away, but their setting does: a login pair, a password piped
// into a login, and a Kubernetes Secret, whose values stand under names of their own.
{
  const manifest = (kind: string, value: string) =>
    `apiVersion: v1\nkind: ${kind}\nmetadata:\n  name: app\ndata:\n  db: ${value}\n`;

  const held: Array<[path: string, text: string]> = [
    ["a.ts", 'const auth = "bob:hunter2hunter2";'],
    ["a.yml", "url: postgres://bob:${DB_PASS:-hunter2hunter2}@db/x"],
    ["a.yml", `url: https://AKIA${"ABCD".repeat(4)}:\${PASS}@host/x`],
    ["a.sh", "echo hunter2hunter2 | docker login -u bob --password-stdin"],
    ["a.sh", "printf '%s' 'hunter2hunter2' | docker login --password-stdin"],
    ["conf/a.yml", manifest("Secret", "aHVudGVyMmh1bnRlcjI=")],
    ["conf/a.yml", 'stringData:\n  db: "hunter2"\nkind: "Secret"\n'],
    ["conf/a.yml", "kind: Secret # prod\ndata:\n  a: {{ .Values.a }}\n  # b\n  b: aHVudGVy\n"],
    ["conf/a.yml", "stringData:\n  app.ini: |\n    user bob\nkind: Secret\n"],
    ["conf/a.yml", 'kind: Secret\ndata: {a: $A, db: "zq7Lw_pt"}\n'],
    ["conf/a.json", '{"kind": "Secret", "data": {"db": "zq7Lw_pt"}}'],
    [
      "conf/a.json",
      '{"kind": "List", "items": [{"kind": "Secret", "stringData": {"db": "zq7Lw_pt"}}]}',
    ],
  ];

  assert.ok(
    !secretManifest("kind: Secret\ndata: {db: $DB_VALUE, a: {{ .Values.a }}}\n"),
    "a template",
  );
  assert.ok(!secretManifest('{"kind": "Secret", "data": {"db": "$DB_VALUE"}}'), "a variable");

  const passes: Array<[path: string, text: string]> = [
    ["a.ts", 'const auth = "scheme:basic";'],
    ["a.ts", "const url = `postgres://${user}:${pass}@${host}/db`;"],
    ["a.yml", "url: postgres://$DB_USER:$DB_PASS@db/x"],
    ["a.ts", 'const author = "bob:hunter2hunter2";'],
    ["a.ts", 'const auth = "http://localhost8080x";'],
    ["a.sh", 'echo "$REGISTRY" | docker login --password-stdin'],
    ["conf/a.yml", manifest("ConfigMap", "postgres-main")],
    ["conf/a.yml", "data:\n  db: {{ .Values.db | b64enc }}\nkind: Secret\n"],
    ["conf/a.yml", "data:\n  db: $DB_VALUE\nkind: Secret\n"],
    ["conf/a.json", '{"kind": "ConfigMap", "data": {"db": "zq7Lw_pt"}}'],
    ["conf/a.yml", "data:\n  db: |\n    {{ .Values.db }}\nkind: Secret\n"],
    ["conf/a.yml", "kind: Secret\ntype: Opaque\ndata:\n---\nkind: Service\n"],
  ];

  for (const [path, text] of held) {
    assert.ok(secretText(text, path), `${text} holds a secret`);
  }

  for (const [path, text] of passes) {
    assert.ok(!secretText(text, path), `${text} goes out`);
  }
}

console.log("opinion-secrets ok");
