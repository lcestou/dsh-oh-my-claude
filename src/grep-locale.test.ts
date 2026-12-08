// Offline self-check: bun src/grep-locale.test.ts. No subprocess, no files.
import assert from "node:assert/strict";
import { pickUtf8Locale } from "./grep-locale.js";

assert.equal(pickUtf8Locale("C\nC.utf8\nen_AG.utf8\nPOSIX\n"), "C.utf8", "the C one first");

assert.equal(pickUtf8Locale("C\nen_US.UTF-8\n"), "en_US.UTF-8");

assert.equal(pickUtf8Locale("C\nde_DE.utf8\nfr_FR.UTF-8\n"), "de_DE.utf8", "else the first UTF-8");

assert.equal(pickUtf8Locale("C\nPOSIX\n"), undefined, "no UTF-8 locale");

assert.equal(pickUtf8Locale(""), undefined, "no locale command");

console.log("grep-locale ok");
