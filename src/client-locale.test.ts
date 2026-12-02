// Offline self-check: bun src/client-locale.test.ts. The language a client reports decides the
// server's text over dsh's stored pick, survives a restart through its file, and only tag-shaped
// values are kept.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clientLocaleFile,
  loadClientLocale,
  parseLocaleTag,
  saveClientLocale,
} from "./client-locale.js";
import { serverIsChinese, serverText, setClientLocale } from "./locale.js";

// Tag shape is the trust boundary.
{
  assert.equal(parseLocaleTag("zh-CN"), "zh-cn");

  assert.equal(parseLocaleTag("en"), "en");

  assert.equal(parseLocaleTag("../../etc"), undefined);

  assert.equal(parseLocaleTag(""), undefined);
}

// A stored English pick, but the browser shows Chinese: the client's word wins.
const english = { describe: () => [{ ns: "locale", value: { preference: "en" } }] };
const chinese = { describe: () => [{ ns: "locale", value: { preference: "zh" } }] };

assert.equal(serverIsChinese(english, "zh-cn"), true);

assert.equal(serverIsChinese(chinese, "en"), false);

assert.equal(serverIsChinese(chinese, undefined), true, "no report yet: the stored pick decides");

// Saved, it reaches serverText at once and comes back after a restart.
{
  const dir = mkdtempSync(join(tmpdir(), "omc-client-locale-"));
  await saveClientLocale(dir, "zh");

  assert.equal(serverText("planApprove"), "同意执行");

  setClientLocale(undefined);

  assert.equal(serverText("planApprove"), "Approve");

  await loadClientLocale(dir);

  assert.equal(serverText("planApprove"), "同意执行", "read back from the file");

  // A damaged file leaves the last value alone rather than throwing.
  setClientLocale(undefined);
  writeFileSync(clientLocaleFile(dir), "{not json");
  await loadClientLocale(dir);

  assert.equal(serverText("planApprove"), "Approve");
}

// The shield refusal reaches a Chinese reader in Chinese, its values filled.
{
  setClientLocale("zh");

  const text = serverText("modeLooserThanShield", {
    mode: "auto",
    access: "ask",
    ceiling: "default",
  });

  assert.ok(text.includes("auto") && text.includes("default") && !text.includes("looser"));

  setClientLocale(undefined);
}

// A client that reports while the startup read is still in flight keeps its word: the file holds
// the language from before the restart, and reading it late must not undo the newer report.
{
  const old = mkdtempSync(join(tmpdir(), "omc-locale-old-"));
  const fresh = mkdtempSync(join(tmpdir(), "omc-locale-new-"));
  setClientLocale(undefined);
  writeFileSync(clientLocaleFile(old), JSON.stringify({ locale: "zh" }));

  const startup = loadClientLocale(old);
  await saveClientLocale(fresh, "en");
  await startup;

  assert.equal(serverText("planApprove"), "Approve", "the report made after boot wins");
  setClientLocale(undefined);
}

console.log("client-locale: ok");
