// Offline self-check: bun src/adapter/opinion-secrets.test.ts. No CLI, no model, no network.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secretName } from "./opinion-secrets.js";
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
]) {
  assert.ok(secretName(p), `${p} looks like a secret`);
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

console.log("opinion-secrets ok");
