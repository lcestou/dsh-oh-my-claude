// The shared folders of one SSH box, under its row in Settings → Boxes: which folder of this PC is
// which folder there. Saved with the box, so the card's own save and BOXES_EVENT carry them.
import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import type { FolderRule } from "../box-folders.js";
import { t, useLocale } from "./i18n.js";
import { errText, inputStyle, meta, readJson, ROUTE, btn, T } from "./shared.js";

/** One pair of paths with its button. The paths wrap anywhere: a phone has no room for a long one. */
function FolderLine({
  rule,
  label,
  ariaLabel,
  disabled,
  onAct,
}: {
  rule: FolderRule;
  label: string;
  ariaLabel: string;
  disabled: boolean;
  onAct: () => void;
}) {
  return (
    <li style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontFamily: T.mono,
          fontSize: 12,
          color: T.text,
          overflowWrap: "anywhere",
        }}
      >
        {rule.here} <span style={{ color: T.faint }}>→</span> {rule.there}
      </span>
      <button type="button" style={btn} disabled={disabled} aria-label={ariaLabel} onClick={onAct}>
        {label}
      </button>
    </li>
  );
}

/** One change to a box's rules, as `PUT /box-folders` takes it. */
export type FolderChange = { add: FolderRule } | { remove: string };

const listStyle = { listStyle: "none", margin: "6px 0 0", padding: 0 };

/** The editor. `save` sends one change and answers why it was refused,
 *  or undefined once saved. The server looks a new folder up on both machines first. */
export function BoxFolders({
  id,
  name,
  host,
  rules,
  busy,
  save,
}: {
  id: string;
  name: string;
  host: string;
  rules: ReadonlyArray<FolderRule>;
  busy: boolean;
  save: (change: FolderChange) => Promise<string | undefined>;
}) {
  useLocale();
  const [draft, setDraft] = useState<FolderRule>({ here: "", there: "" });
  const [error, setError] = useState("");
  const [found, setFound] = useState<Array<FolderRule> | null>(null);

  // Asked once per opening: mounts do not change while someone fills in two fields.
  useEffect(() => {
    let live = true;

    void (async () => {
      const list = await fetch(`${ROUTE}/box-folders?host=${encodeURIComponent(host)}`)
        .then((r) => readJson<{ suggestions?: Array<FolderRule> }>(r))
        .then((b) => b.suggestions ?? [])
        .catch(() => []);

      if (live) {
        setFound(list);
      }
    })();

    return () => {
      live = false;
    };
  }, [host]);

  /** Adds one rule; true once it is in the list. */
  const add = async (rule: FolderRule): Promise<boolean> => {
    setError("");
    const refused = await save({ add: rule });
    setError(refused ?? "");

    return refused === undefined;
  };

  const remove = async (rule: FolderRule) => setError((await save({ remove: rule.here })) ?? "");

  const submit = async (e: FormEvent) => {
    e.preventDefault();

    if (await add({ here: draft.here.trim(), there: draft.there.trim() })) {
      setDraft({ here: "", there: "" });
    }
  };

  const offered = (found ?? []).filter((f) => !rules.some((r) => r.here === f.here));

  return (
    <div id={id} data-omc-box-folders={host}>
      <p style={{ ...meta, whiteSpace: "normal", margin: 0 }}>{t("boxFolders.hint", { name })}</p>
      {rules.length > 0 && (
        <ul style={listStyle}>
          {rules.map((rule) => (
            <FolderLine
              key={rule.here}
              rule={rule}
              label={t("common.remove")}
              ariaLabel={t("boxFolders.removeAria", { here: rule.here })}
              disabled={busy}
              onAct={() => void remove(rule)}
            />
          ))}
        </ul>
      )}
      <div aria-live="polite">
        {found === null && (
          <p style={{ ...meta, whiteSpace: "normal", margin: "8px 0 0" }}>
            {t("boxFolders.looking")}
          </p>
        )}
        {offered.length > 0 && (
          <>
            <p style={{ ...meta, margin: "8px 0 0" }}>{t("boxFolders.found")}</p>
            <ul style={listStyle}>
              {offered.map((rule) => (
                <FolderLine
                  key={rule.here}
                  rule={rule}
                  label={t("boxFolders.add")}
                  ariaLabel={t("boxFolders.addAria", { ...rule, name })}
                  disabled={busy}
                  onAct={() => void add(rule)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
      <form
        onSubmit={(e) => void submit(e)}
        style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}
      >
        <input
          style={{ ...inputStyle, flex: "1 1 180px" }}
          placeholder={t("boxFolders.here")}
          aria-label={t("boxFolders.here")}
          data-omc-folder-here=""
          value={draft.here}
          onChange={(e) => setDraft({ ...draft, here: e.target.value })}
        />
        <input
          style={{ ...inputStyle, flex: "1 1 180px" }}
          placeholder={t("boxFolders.there", { name })}
          aria-label={t("boxFolders.there", { name })}
          data-omc-folder-there=""
          value={draft.there}
          onChange={(e) => setDraft({ ...draft, there: e.target.value })}
        />
        <button
          type="submit"
          style={btn}
          disabled={busy || !draft.here.trim() || !draft.there.trim()}
        >
          {t("boxFolders.add")}
        </button>
      </form>
      <div role="alert">{error && <div style={errText}>{error}</div>}</div>
    </div>
  );
}
