// Text typed in one of the panel's file editors and not saved: closing the panel, changing tab or going
// back used to throw it away without a word.
import { useEffect, useState } from "react";
import { btn, meta } from "../shared.js";
import { t } from "../i18n.js";

/** Unsaved text, and the file's text it was typed over. */
interface EditorDraft {
  text: string;
  base: string;
}

/** One draft per file, for as long as the page is open. Memory only: a reload of the page drops them,
 *  and what these files hold stays out of the browser's storage. */
const drafts = new Map<string, EditorDraft>();

/** Keep `text` for `key`, or forget the draft once it says the same as the file. */
export function keepDraft(key: string, text: string, saved: string): void {
  if (text === saved) {
    drafts.delete(key);

    return;
  }

  // The text it was first typed over stays: the file being read again must not hide that it changed.
  drafts.set(key, { text, base: drafts.get(key)?.base ?? saved });
}

/** What an editor opens with: the draft when there is one, else the file. `changed` is set when the
 *  file is no longer what the draft was typed over, so a save would replace somebody's work. */
export function openWithDraft(
  key: string,
  fileText: string,
): { text: string; restored: boolean; changed: boolean } {
  const draft = drafts.get(key);

  return draft === undefined || draft.text === fileText
    ? { text: fileText, restored: false, changed: false }
    : { text: draft.text, restored: true, changed: draft.base !== fileText };
}

/** The file now holds `now`. Newer text, typed while the save ran, stays a draft over it, also when the
 *  editor was closed before the save was through. */
export function savedDraft(key: string, now: string): void {
  const draft = drafts.get(key);

  if (draft !== undefined) {
    drafts.delete(key);
    keepDraft(key, draft.text, now);
  }
}

/** The text of one open editor. `key` names the file, on its box; null while no file is open. */
export function useEditorDraft(key: string | null) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [note, setNote] = useState<"" | "kept" | "changed">("");

  useEffect(() => {
    if (key !== null) {
      keepDraft(key, text, saved);
    }
  }, [key, text, saved]);

  /** Show a file just read. Called with the state that sets `key`, so both land in one render. */
  const open = (openKey: string, fileText: string) => {
    const from = openWithDraft(openKey, fileText);
    setText(from.text);
    setSaved(fileText);
    setNote(from.restored ? (from.changed ? "changed" : "kept") : "");
  };

  /** After a save of `now`: see `savedDraft`. */
  const wrote = (now: string) => {
    if (key !== null) {
      savedDraft(key, now);
    }

    setSaved(now);
    setNote("");
  };

  /** Back to the file's own text. */
  const drop = () => {
    setText(saved);
    setNote("");
  };

  return { text, setText, saved, note: text === saved ? "" : note, open, wrote, drop } as const;
}

/** Forget the draft of a file that was deleted. */
export const forgetDraft = (key: string): void => void drafts.delete(key);

/** The line over an editor that opened with kept text, and the way back to the file's text. */
export function DraftNote({ note, onDrop }: { note: "" | "kept" | "changed"; onDrop: () => void }) {
  return note === "" ? null : (
    <output
      data-omc-draft-note={note}
      style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
    >
      <span style={{ ...meta, flex: 1, minWidth: 0, whiteSpace: "normal" }}>
        {t(note === "changed" ? "panel.draft.changed" : "panel.draft.kept")}
      </span>
      <button
        type="button"
        data-omc-draft-drop=""
        style={btn}
        onClick={(e) => {
          // The button goes with its line, so the keyboard moves on to the text.
          e.currentTarget.closest("output")?.parentElement?.querySelector("textarea")?.focus();
          onDrop();
        }}
      >
        {t("panel.draft.drop")}
      </button>
    </output>
  );
}
