// Offline self-check: bun src/secret-text.test.ts. No I/O, pure functions only.
import assert from "node:assert/strict";
import { maskSecretText } from "./secret-text.js";

// Each token shape reads as `<token>`; the words around it stay.
for (const token of [
  `sk-ant-api03-${"z".repeat(20)}`,
  `sk-proj-${"q".repeat(30)}`,
  `ghp_${"a".repeat(36)}`,
  `gho_${"a".repeat(36)}`,
  `github_pat_${"A1_".repeat(20)}`,
  `npm_${"b".repeat(36)}`,
  "AKIAABCDEFGHIJKLMNOP",
  "xoxb-1234567890-abcdefghij",
]) {
  assert.equal(maskSecretText(`Set X=${token} in CI.`), "Set X=<token> in CI.", token);
}

assert.equal(
  maskSecretText(`curl -H "Authorization: Bearer ${"t".repeat(20)}"`),
  'curl -H "Authorization: Bearer <token>"',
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
]) {
  assert.equal(maskSecretText(plain), plain, plain);
}

console.log("secret-text: ok");
