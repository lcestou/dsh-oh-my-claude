// Unsaved editor text: kept per file, forgotten when it says the same as the file, and flagged when the
// file changed since it was typed.
import assert from "node:assert/strict";
import { forgetDraft, keepDraft, openWithDraft, savedDraft } from "./editor-draft.js";

const plain = (text: string) => ({ text, restored: false, changed: false });

assert.deepEqual(openWithDraft("a", "file"), plain("file"));

keepDraft("a", "file and more", "file");

assert.deepEqual(openWithDraft("a", "file"), {
  text: "file and more",
  restored: true,
  changed: false,
});

assert.deepEqual(openWithDraft("b", "file"), plain("file"), "another file has none");

// Claude wrote the file meanwhile: the typed text stays, and it says so, also at the next opening.
for (let i = 0; i < 2; i += 1) {
  assert.deepEqual(openWithDraft("a", "new file"), {
    text: "file and more",
    restored: true,
    changed: true,
  });
  keepDraft("a", "file and more", "new file");
}

// Typed back to what the file says, or the file now says what was typed: nothing to keep.
assert.deepEqual(openWithDraft("a", "file and more"), plain("file and more"));

keepDraft("a", "new file", "new file");

assert.deepEqual(openWithDraft("a", "file"), plain("file"));

// A save that ends after more was typed, with the editor closed: the newer text stays.
keepDraft("a", "file, saved", "file");

keepDraft("a", "file, saved, and newer", "file");

savedDraft("a", "file, saved");

assert.deepEqual(openWithDraft("a", "file, saved"), {
  text: "file, saved, and newer",
  restored: true,
  changed: false,
});

savedDraft("a", "file, saved, and newer");

assert.deepEqual(openWithDraft("a", "other"), plain("other"), "a saved draft is gone");

keepDraft("a", "x", "file");

forgetDraft("a");

assert.deepEqual(openWithDraft("a", "file"), plain("file"), "a deleted file leaves no draft");

console.log("editor-draft: ok");
