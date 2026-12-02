// Settings → Oh My Claude → Subagents: which MCP servers and plugins a dsh subagent's Claude loads,
// and the systemd slice its keeper starts in. Every choice is a box-wide hint (src/subagent-hints.ts)
// that the adapter reads at each subagent spawn; this block lists what there is to choose from via
// `GET /subagent-limits`.
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useState } from "react";
import type { SubagentLimitsInfo, SubagentServer } from "../routes/subagent-limits.js";
import {
  MCP_CHOSEN,
  MCP_DSH_ONLY,
  MCP_MODE_KEY,
  MCP_SERVER_KEY,
  PLUGIN_OFF_KEY,
  SLICE_KEY,
  SLICE_NAME,
  hintNames,
  subagentLimitsFrom,
} from "../subagent-hints.js";
import { HINTS_EVENT, loadHints, writeHints } from "./hints.js";
import { t, useLocale } from "./i18n.js";
import type { OmcKey } from "./i18n.js";
import { Chevron } from "./boxes.js";
import { ACCENT, ROUTE, T, code, inputStyle, nested, readJson } from "./shared.js";

/** The slice field's description and error ids, named together by its aria-describedby. */
const SLICE_DESC_ID = "omc-subagent-slice-desc";
const SLICE_ERROR_ID = "omc-subagent-slice-error";

/** The slice unit the example writes, never translated. */
const SLICE_EXAMPLE = "[Slice]\nMemoryMax=8G";

/** The hints store, live: re-read on every `HINTS_EVENT`, which a write here, in another tab or on
 *  another device raises. `patch` applies a write at once and sends it; null removes a key. */
function useHints(): [
  Record<string, boolean | number>,
  (p: Record<string, true | number | null>) => void,
] {
  const [hints, setHints] = useState<Record<string, boolean | number>>({});

  useEffect(() => {
    let live = true;

    // loadHints never rejects: a failed read answers `{}`.
    const load = () => {
      void loadHints().then((h) => live && setHints(h));
    };

    load();
    window.addEventListener(HINTS_EVENT, load);

    return () => {
      live = false;
      window.removeEventListener(HINTS_EVENT, load);
    };
  }, []);

  const patch = (p: Record<string, true | number | null>) => {
    setHints((h) => {
      const next = { ...h };

      for (const [k, v] of Object.entries(p)) {
        if (v === null) {
          delete next[k];
        } else {
          next[k] = v;
        }
      }

      return next;
    });
    writeHints(p);
  };

  return [hints, patch];
}

/** What the route lists: undefined while it loads, null when it failed. Read once per mount: the
 *  servers and plugins on the box change only by hand outside dsh, and Settings remounts this block
 *  every time it opens. The choices themselves follow other tabs through `useHints`. */
function useInfo(): SubagentLimitsInfo | null | undefined {
  const [info, setInfo] = useState<SubagentLimitsInfo | null | undefined>(undefined);

  useEffect(() => {
    let live = true;

    fetch(`${ROUTE}/subagent-limits`)
      .then((r) => readJson<SubagentLimitsInfo>(r))
      .then((b) => live && setInfo(b))
      .catch(() => live && setInfo(null));

    return () => {
      live = false;
    };
  }, []);

  return info;
}

const fieldset: CSSProperties = { border: 0, margin: "0 0 12px", padding: 0, minWidth: 0 };
const legend: CSSProperties = { padding: 0, marginBottom: 6, fontSize: 13, color: T.text };
const note: CSSProperties = { color: T.faint, fontSize: 12, margin: "4px 0 0" };

const row: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 8,
  fontSize: 13,
  padding: "3px 0",
  cursor: "pointer",
  overflowWrap: "anywhere",
};

const box: CSSProperties = { accentColor: ACCENT, margin: "3px 0 0", flex: "0 0 auto" };
const tag: CSSProperties = { color: T.faint, fontSize: 12, marginLeft: 6 };

/** One radio or checkbox with its label and an optional quiet second line. */
function Choice(props: {
  type: "radio" | "checkbox";
  name?: string;
  checked: boolean;
  onChange: () => void;
  hook: string;
  children: ReactNode;
  desc?: string;
}) {
  return (
    <label style={row} data-omc-subagent-choice={props.hook}>
      <input
        type={props.type}
        name={props.name}
        checked={props.checked}
        onChange={props.onChange}
        style={box}
      />
      <span>
        {props.children}
        {props.desc && <span style={{ display: "block", ...note, margin: 0 }}>{props.desc}</span>}
      </span>
    </label>
  );
}

const SCOPE_KEY: Record<SubagentServer["scopes"][number], OmcKey> = {
  user: "subagents.scopeUser",
  local: "subagents.scopeLocal",
  project: "subagents.scopeProject",
};

/** The MCP mode radios and, under Choose, the server checkboxes. A server ticked earlier that this
 *  box no longer lists stays on screen, marked, so it can be unticked. */
function McpServers({
  hints,
  patch,
  info,
}: {
  hints: Record<string, boolean | number>;
  patch: (p: Record<string, true | number | null>) => void;
  info: SubagentLimitsInfo | null | undefined;
}) {
  const mode = hints[MCP_MODE_KEY];
  const ticked = new Set(hintNames(hints, MCP_SERVER_KEY));
  const listed = info?.servers ?? [];
  const missing = [...ticked].filter((n) => !listed.some((s) => s.name === n));

  return (
    <fieldset style={fieldset} data-omc-subagent-mcp="">
      <legend style={legend}>{t("subagents.mcpLegend")}</legend>
      <Choice
        type="radio"
        name="omc-subagent-mcp"
        hook="mcp-all"
        checked={mode !== MCP_DSH_ONLY && mode !== MCP_CHOSEN}
        onChange={() => patch({ [MCP_MODE_KEY]: null })}
        desc={t("subagents.mcpAllDesc")}
      >
        {t("subagents.mcpAll")}
      </Choice>
      <Choice
        type="radio"
        name="omc-subagent-mcp"
        hook="mcp-dsh"
        checked={mode === MCP_DSH_ONLY}
        onChange={() => patch({ [MCP_MODE_KEY]: MCP_DSH_ONLY })}
        desc={t("subagents.mcpDshDesc")}
      >
        {t("subagents.mcpDsh")}
      </Choice>
      <Choice
        type="radio"
        name="omc-subagent-mcp"
        hook="mcp-choose"
        checked={mode === MCP_CHOSEN}
        onChange={() => patch({ [MCP_MODE_KEY]: MCP_CHOSEN })}
        desc={t("subagents.mcpChooseDesc")}
      >
        {t("subagents.mcpChoose")}
      </Choice>
      {mode === MCP_CHOSEN && (
        <fieldset
          style={{ ...fieldset, margin: "4px 0 0", paddingLeft: 24 }}
          data-omc-subagent-servers=""
        >
          <legend style={{ ...legend, fontSize: 12, color: T.muted }}>
            {t("subagents.serversLegend")}
          </legend>
          {info === undefined && <p style={note}>{t("loading")}</p>}
          {info !== undefined && listed.length === 0 && missing.length === 0 && (
            <p style={note} data-omc-subagent-servers-empty="">
              {t("subagents.serversEmpty")}
            </p>
          )}
          {listed.map((s) => (
            <Choice
              key={s.name}
              type="checkbox"
              hook={`server:${s.name}`}
              checked={ticked.has(s.name)}
              onChange={() =>
                patch({ [MCP_SERVER_KEY + s.name]: ticked.has(s.name) ? null : true })
              }
            >
              {s.name}
              <span style={tag}>{s.scopes.map((sc) => t(SCOPE_KEY[sc])).join(", ")}</span>
            </Choice>
          ))}
          {missing.map((name) => (
            <Choice
              key={name}
              type="checkbox"
              hook={`server:${name}`}
              checked
              onChange={() => patch({ [MCP_SERVER_KEY + name]: null })}
            >
              {name}
              <span style={tag}>{t("subagents.serverMissing")}</span>
            </Choice>
          ))}
        </fieldset>
      )}
      {(mode === MCP_DSH_ONLY || mode === MCP_CHOSEN) && (
        <p style={note} data-omc-subagent-mcp-plugins="">
          {t("subagents.mcpPluginNote")}
        </p>
      )}
    </fieldset>
  );
}

/** The plugin checkboxes: ticked means switched off in subagents. */
function PluginsOff({
  hints,
  patch,
  info,
}: {
  hints: Record<string, boolean | number>;
  patch: (p: Record<string, true | number | null>) => void;
  info: SubagentLimitsInfo | null | undefined;
}) {
  const off = new Set(hintNames(hints, PLUGIN_OFF_KEY));
  const plugins = info?.plugins ?? [];
  const missing = [...off].filter((id) => !plugins.some((p) => p.id === id));

  return (
    <fieldset style={fieldset} data-omc-subagent-plugins="">
      <legend style={legend}>{t("subagents.pluginsLegend")}</legend>
      <p style={{ ...note, margin: "0 0 4px" }}>{t("subagents.pluginsNote")}</p>
      {info === undefined && <p style={note}>{t("loading")}</p>}
      {info !== undefined && plugins.length === 0 && missing.length === 0 && (
        <p style={note} data-omc-subagent-plugins-empty="">
          {t("subagents.pluginsEmpty")}
        </p>
      )}
      {plugins.map((p) => (
        <Choice
          key={p.id}
          type="checkbox"
          hook={`plugin:${p.id}`}
          checked={off.has(p.id)}
          onChange={() => patch({ [PLUGIN_OFF_KEY + p.id]: off.has(p.id) ? null : true })}
        >
          {p.id}
          {p.mcp && <span style={tag}>{t("subagents.pluginMcp")}</span>}
        </Choice>
      ))}
      {missing.map((id) => (
        <Choice
          key={id}
          type="checkbox"
          hook={`plugin:${id}`}
          checked
          onChange={() => patch({ [PLUGIN_OFF_KEY + id]: null })}
        >
          {id}
          <span style={tag}>{t("subagents.serverMissing")}</span>
        </Choice>
      ))}
    </fieldset>
  );
}

/** The slice field. Saved on blur or Enter: empty clears it, a valid name replaces the old one in
 *  one write, anything else stays in the field with the reason beside it and saves nothing. */
function SliceField({
  hints,
  patch,
}: {
  hints: Record<string, boolean | number>;
  patch: (p: Record<string, true | number | null>) => void;
}) {
  const stored = hintNames(hints, SLICE_KEY);
  const storedText = stored.find((n) => SLICE_NAME.test(n)) ?? "";
  const [draft, setDraft] = useState(storedText);
  const [invalid, setInvalid] = useState(false);
  // A value saved here, in another tab or on another device replaces the draft as it arrives.
  const [draftOf, setDraftOf] = useState(storedText);

  if (draftOf !== storedText) {
    setDraftOf(storedText);
    setDraft(storedText);
    setInvalid(false);
  }

  const save = () => {
    const v = draft.trim();

    if (v !== "" && !SLICE_NAME.test(v)) {
      setInvalid(true);

      return;
    }

    setInvalid(false);

    if (v === storedText) {
      return;
    }

    const clear = Object.fromEntries(stored.map((n) => [SLICE_KEY + n, null]));

    patch(v === "" ? clear : { ...clear, [SLICE_KEY + v]: true });
  };

  return (
    <div data-omc-subagent-slice="" style={{ marginBottom: 12 }}>
      <label htmlFor="omc-subagent-slice" style={{ display: "block", fontSize: 13 }}>
        {t("subagents.sliceLabel")}
      </label>
      <p id={SLICE_DESC_ID} style={{ ...note, margin: "2px 0 6px" }}>
        {t("subagents.sliceDesc")}
      </p>
      <input
        id="omc-subagent-slice"
        type="text"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        data-omc-subagent-slice-input=""
        aria-invalid={invalid}
        aria-describedby={invalid ? `${SLICE_DESC_ID} ${SLICE_ERROR_ID}` : SLICE_DESC_ID}
        style={{ ...inputStyle, width: "100%", maxWidth: 260, fontFamily: T.mono }}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(false);
        }}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            save();
          }
        }}
      />
      <div
        id={SLICE_ERROR_ID}
        aria-live="polite"
        data-omc-subagent-slice-error=""
        style={{ color: T.err, fontSize: 12, marginTop: invalid ? 4 : 0 }}
      >
        {invalid ? t("subagents.sliceInvalid") : ""}
      </div>
      <details style={{ marginTop: 6 }}>
        <summary style={{ cursor: "pointer", color: T.muted, fontSize: 12 }}>
          {t("subagents.sliceExampleShow")}
        </summary>
        <p style={{ ...note, margin: "6px 0 4px" }}>{t("subagents.sliceExample")}</p>
        <pre
          data-omc-subagent-slice-example=""
          style={{
            ...code,
            margin: 0,
            fontFamily: T.mono,
            fontSize: 12,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {SLICE_EXAMPLE}
        </pre>
      </details>
    </div>
  );
}

/** The folded block's one-line state: what the MCP choice keeps, how many plugins are off and the
 *  slice, or "no limits" when nothing is set. `withSlice` is false where the slice field is hidden
 *  (no systemd user manager, keeper off), since a stored slice does nothing there. */
export function limitsSummary(hints: Record<string, boolean | number>, withSlice: boolean): string {
  const limits = subagentLimitsFrom(hints);
  const parts: Array<string> = [];

  if (limits.mcp === "bridge-only") {
    parts.push(t("subagents.mcpDsh"));
  } else if (Array.isArray(limits.mcp)) {
    parts.push(t("subagents.summaryServers", { count: limits.mcp.length }));
  }

  if (limits.pluginsOff.length > 0) {
    parts.push(t("subagents.summaryPlugins", { count: limits.pluginsOff.length }));
  }

  if (withSlice && limits.slice) {
    parts.push(limits.slice);
  }

  return parts.length > 0 ? parts.join(" · ") : t("subagents.summaryOff");
}

/**
 * The Subagents block, folded: a `details` whose summary has the fold chevron on the left like the
 * Models fold, then the title and a quiet line with what is set, so it is one row until opened. Every control is off by default: no hints, no change to what a subagent
 * loads. The slice field shows only where the server says a slice can take effect (Linux with a
 * systemd user manager and a keeper) and the keeper switch is on; elsewhere it is left out rather
 * than offered as a setting that would do nothing.
 */
export function SubagentLimitsBlock() {
  useLocale();
  const [hints, patch] = useHints();
  const info = useInfo();

  const sliceShown = info?.slices === true && hints.keeperOff !== true;
  const [open, setOpen] = useState(false);

  return (
    <details
      data-omc-subagent-limits=""
      style={{ fontSize: 13, marginBottom: 12 }}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      {/* display:flex drops the native marker, so the chevron stands in for it on the left, where the
          Models fold and the other folds keep theirs: pointing right when shut, down when open. */}
      <summary
        style={{
          cursor: "pointer",
          display: "flex",
          alignItems: "flex-start",
          gap: 6,
        }}
      >
        <span
          style={{
            display: "inline-flex",
            marginTop: 2,
            transition: "transform .16s",
            transform: open ? "none" : "rotate(-90deg)",
          }}
        >
          <Chevron open={false} />
        </span>
        <span>
          <span style={{ display: "block" }}>{t("subagents.title")}</span>
          <span
            style={{ display: "block", color: T.faint, fontSize: 12 }}
            data-omc-subagent-limits-summary=""
          >
            {`${t("subagents.lead")} · ${limitsSummary(hints, sliceShown)}`}
          </span>
        </span>
      </summary>
      <div style={{ ...nested, marginTop: 8 }}>
        <p style={{ ...note, margin: "0 0 8px" }}>{t("subagents.desc")}</p>
        {info === null && (
          <p role="alert" style={{ ...note, color: T.err }} data-omc-subagent-limits-error="">
            {t("subagents.listFailed")}
          </p>
        )}
        <McpServers hints={hints} patch={patch} info={info} />
        <PluginsOff hints={hints} patch={patch} info={info} />
        {sliceShown && <SliceField hints={hints} patch={patch} />}
        <p style={{ ...note, margin: 0 }} data-omc-subagent-limits-applies="">
          {t("subagents.applies")}
        </p>
      </div>
    </details>
  );
}
