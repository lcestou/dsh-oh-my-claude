// Offline self-check: bun src/secret-text.test.ts. No I/O, pure functions only.
import assert from "node:assert/strict";
import { maskSecretText } from "./secret-text.js";

// Each token shape reads as `<token>`; the words around it stay.
for (const token of [
  `sk-ant-api03-${"z".repeat(20)}`,
  "sk-proj-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z_Q7",
  "sk-Ab3dEf6hIj9kLm2nOp5qRs8tUv1w",
  `ghp_${"a".repeat(36)}`,
  `gho_${"a".repeat(36)}`,
  `github_pat_${"A1_".repeat(20)}`,
  `npm_${"b".repeat(36)}`,
  "AKIAABCDEFGHIJKLMNOP",
  "xoxb-1234567890-abcdefghij",
  `xapp-1-A0${"B1".repeat(10)}`,
  `glpat-${"aB3".repeat(8)}`,
  `AIza${"aB3_x".repeat(7)}`,
  `sk_live_${"aB3".repeat(8)}`,
  `rk_test_${"aB3".repeat(8)}`,
  `hf_${"aB".repeat(17)}`,
  `tskey-auth-k${"A1".repeat(6)}-${"B2".repeat(12)}`,
  `eyJ${"hbGc".repeat(5)}.eyJ${"zdWI".repeat(5)}.${"s1G-".repeat(8)}`,
]) {
  assert.equal(maskSecretText(`Set X=${token} in CI.`), "Set X=<token> in CI.", token);
}

assert.equal(
  maskSecretText(`curl -H "Authorization: Bearer ${"t".repeat(20)}"`),
  'curl -H "Authorization: Bearer <token>"',
);

// The whole value goes, base64 characters and padding included, however the header is written.
assert.equal(
  maskSecretText(`authorization: bearer ${"ab1/".repeat(6)}+x== end`),
  "authorization: Bearer <token> end",
);

// A password inside an address goes; the user, the host and an address without one stay.
assert.equal(
  maskSecretText("postgres://app:s3cr3t@db:5432/x and https://me:pw1@host/p"),
  "postgres://app:<token>@db:5432/x and https://me:<token>@host/p",
);

// A whole block goes; the text after its END line stays.
assert.equal(
  maskSecretText(
    "a\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n-----END OPENSSH PRIVATE KEY-----\nz",
  ),
  "a\n<private key>\nz",
);

// A block cut before its END line takes the rest of the text with it.
assert.equal(maskSecretText("key: -----BEGIN RSA PRIVATE KEY----- MIIE"), "key: <private key>");

// Look-alikes pass: short or ordinary words, a public key, a certificate.
for (const plain of [
  "pip install sk-learn",
  "the ghp_ prefix",
  "-----BEGIN PUBLIC KEY-----\nAAA",
  "-----BEGIN CERTIFICATE-----\nAAA",
  "Bearer short",
  "the bearer authentication/authorization header",
  "the hf_ and sk_live_ prefixes",
  "http://localhost:3000/a?mail=me@example.com",
  "https://host:8080/@scope/package",
  "ssh://git@github.com:22/x",
  "https://a.example/ user: b@c",
]) {
  assert.equal(maskSecretText(plain), plain, plain);
}

// Words that only contain a prefix pass: no left boundary before it, or a kebab-case name.
for (const plain of [
  "risk-ant-review2024",
  "my-sk-generated-tokenizer-config-v2",
  "sk-generated-tokenizer-config-v2",
]) {
  assert.equal(maskSecretText(plain), plain, plain);
}

// A token glued to an identifier by `_` or `=` is still masked (the report masked these before),
// and a key of lower-case hex after `sk-` (DeepSeek's shape) is masked too.
for (const [text, want] of [
  ["TOKEN_sk-ant-api03-AbCdEf123456", "TOKEN_<token>"],
  ["xsk-ant-api03-AbCdEf123456", "x<token>"],
  ["sk-ant-oat01-AbCdEf123456", "<token>"],
  ["sk-ant-admin01-AbCdEf123456", "<token>"],
  ["KEY=sk-ant-api03-AbCdEf123456", "KEY=<token>"],
  ["GH_ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "GH_<token>"],
  ["sk-3f9a0c1d2e4b5a6f7e8d9c0b1a2f3e4d", "<token>"],
  ["key sk-3f9a0c1d2e4b5a6f7e8d9c0b1a2f3e4d.", "key <token>."],
] as const) {
  assert.equal(maskSecretText(text), want, text);
}

// One long unbroken run full of `sk-` answers quickly (the lookaheads are bounded).
{
  /** One run's time in milliseconds. */
  const run = () => {
    const started = performance.now();
    maskSecretText("sk-".repeat(8000));

    return performance.now() - started;
  };

  // Bounded lookaheads run this in about 10 ms; unbounded ones took 167 ms. The best of five, since
  // on a loaded box any single run can be held up.
  assert.ok(Math.min(run(), run(), run(), run(), run()) < 120, "a long run of sk- stays fast");
}

// A header with no END line on its own line takes only the base64 lines under it, so the rest of
// a multi-line text (the problem report) stays.
assert.equal(
  maskSecretText("lastError: -----BEGIN RSA PRIVATE KEY-----\nMIIE\nabc+/=\nnext: line"),
  "lastError: <private key>\nnext: line",
);

// An encrypted PEM keeps its `Proc-Type:` and `DEK-Info:` lines and one blank line before the body;
// the whole block goes, with or without its END line.
const encrypted =
  "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABCDEF0123\n\nMIIE\nabc=";

assert.equal(
  maskSecretText(`${encrypted}\n-----END RSA PRIVATE KEY-----\nnext: line`),
  "<private key>\nnext: line",
);

assert.equal(maskSecretText(`${encrypted}\nnext: line`), "<private key>\nnext: line");

// Any armor header (`Name: value`, RFC 4880 and RFC 1421) before the blank line is part of the
// block, as in a PGP key with `Version:` and `Comment:`.
assert.equal(
  maskSecretText(
    "-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\nComment: made by me\n\nlQOYBF\nabc=\n=x1Yz\n-----END PGP PRIVATE KEY BLOCK-----\nnext: line",
  ),
  "<private key>\nnext: line",
);

// A `Name: value` line with no blank line after it is the next line of the text, not a header.
assert.equal(
  maskSecretText("-----BEGIN RSA PRIVATE KEY-----\nplugin: 1.7.5\nos: linux"),
  "<private key>\nplugin: 1.7.5\nos: linux",
);

// The same for a run of JWT openings: each one used to read on to the end of the text, 2 to 3 s here.
{
  const started = performance.now();
  maskSecretText("-eyJaaaaaaaaaa".repeat(20_000));
  const took = performance.now() - started;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
}

// A JWT that carries its certificates has a first part of any length, and one may stand behind a
// name, a dash or another dotted part.
for (const [text, want] of [
  [`eyJ${"a".repeat(6000)}.eyJ${"b".repeat(60)}.${"c".repeat(60)} end`, "<token> end"],
  [`SSO_eyJ${"a".repeat(20)}.eyJ${"b".repeat(20)}.${"c".repeat(20)}`, "SSO_<token>"],
  [`v1.x-eyJ${"a".repeat(20)}.eyJ${"b".repeat(20)}.${"c".repeat(20)}`, "v1.x-<token>"],
  [
    "keyJar_settings_x.eyJsonParserx.somethingelse",
    "keyJar_settings_x.eyJsonParserx.somethingelse",
  ],
] as const) {
  assert.equal(maskSecretText(text), want, want);
}

// Long runs that almost are one stay fast as well.
for (const run of [
  `${"-eyJaaaaaaaaaa".repeat(20_000)}.eyJ${"b".repeat(200_000)}`,
  "eyJaaaaaaaaaa.x.".repeat(20_000),
  "_".repeat(300_000),
]) {
  const started = performance.now();
  maskSecretText(run);
  const took = performance.now() - started;
  assert.ok(took < 1000, `took ${Math.round(took)} ms`);
}

console.log("secret-text: ok");
