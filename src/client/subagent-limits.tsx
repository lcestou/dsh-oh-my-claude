// Settings → Oh My Claude → Lighter subagents: which MCP servers and plugins a dsh subagent's Claude loads,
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
  LIMITS_ON_KEY,
  SUBAGENT_IDLE_DEFAULT_MIN,
  SUBAGENT_IDLE_KEY,
} from "../subagent-hints.js";
import { HINTS_EVENT, loadHints, writeHints } from "./hints.js";
import { t, useLocale } from "./i18n.js";
import type { OmcKey } from "./i18n.js";
import { NumberField } from "./hint-number-field.js";
import { Switch } from "./switch.js";
import { ACCENT, ROUTE, T, code, inputStyle, nested, readJson, select } from "./shared.js";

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
  minHeight: 26,
  cursor: "pointer",
  overflowWrap: "anywhere",
};

/** 16 px in a 26 px row: with rows stacked, each checkbox keeps the 24 px spacing WCAG 2.5.8 asks
 *  of a target smaller than 24 px. */
const box: CSSProperties = {
  accentColor: ACCENT,
  width: 16,
  height: 16,
  margin: "2px 0 0",
  flex: "0 0 auto",
};

const tag: CSSProperties = { color: T.faint, fontSize: 12, marginLeft: 6 };

/** One checkbox with its label, an optional quiet second line and an optional tooltip. */
function Choice(props: {
  type: "radio" | "checkbox";
  name?: string;
  checked: boolean;
  onChange: () => void;
  hook: string;
  children: ReactNode;
  desc?: string;
  title?: string;
}) {
  return (
    <label style={row} data-omc-subagent-choice={props.hook} title={props.title}>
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

/** Lays checkboxes out in as many columns as fit, so a list of servers or plugins takes a few lines
 *  instead of one per item; one column at phone width. */
const grid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
  columnGap: 12,
};

/** The quiet line that says what MCP mode `mode` does (0 is All). */
const modeDesc = (mode: number): OmcKey =>
  mode === MCP_DSH_ONLY
    ? "subagents.mcpDshDesc"
    : mode === MCP_CHOSEN
      ? "subagents.mcpChooseDesc"
      : "subagents.mcpAllDesc";

/** The MCP mode as one dropdown, the way Second opinion picks its model, with one quiet line for
 *  what the chosen mode does; under Choose, the server checkboxes in columns. A server ticked
 *  earlier that this box no longer lists stays on screen, marked, so it can be unticked. */
function McpServers({
  hints,
  patch,
  info,
}: {
  hints: Record<string, boolean | number>;
  patch: (p: Record<string, true | number | null>) => void;
  info: SubagentLimitsInfo | null | undefined;
}) {
  const stored = hints[MCP_MODE_KEY];
  const mode = stored === MCP_DSH_ONLY || stored === MCP_CHOSEN ? stored : 0;
  const ticked = new Set(hintNames(hints, MCP_SERVER_KEY));
  const listed = info?.servers ?? [];
  const missing = [...ticked].filter((n) => !listed.some((s) => s.name === n));

  return (
    <div data-omc-subagent-mcp="" style={{ marginBottom: 10 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span>{t("subagents.mcpLegend")}</span>
        <select
          data-omc-subagent-mcp-mode=""
          style={select}
          value={mode}
          onChange={(e) => {
            const v = Number(e.target.value);

            patch({ [MCP_MODE_KEY]: v === 0 ? null : v });
          }}
        >
          <option value={0}>{t("subagents.mcpAll")}</option>
          <option value={MCP_DSH_ONLY}>{t("subagents.mcpDsh")}</option>
          <option value={MCP_CHOSEN}>{t("subagents.mcpChoose")}</option>
        </select>
      </label>
      <p style={{ ...note, margin: "4px 0 0" }} data-omc-subagent-mcp-desc="">
        {t(modeDesc(mode))}
        {mode !== 0 && ` ${t("subagents.mcpPluginNote")}`}
      </p>
      {mode === MCP_CHOSEN && (
        <fieldset style={{ ...fieldset, margin: "6px 0 0" }} data-omc-subagent-servers="">
          <legend style={{ ...legend, fontSize: 12, color: T.muted }}>
            {t("subagents.serversLegend")}
          </legend>
          {info === undefined && <p style={note}>{t("loading")}</p>}
          {info !== undefined && listed.length === 0 && missing.length === 0 && (
            <p style={note} data-omc-subagent-servers-empty="">
              {t("subagents.serversEmpty")}
            </p>
          )}
          <div style={grid}>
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
          </div>
        </fieldset>
      )}
    </div>
  );
}

/** A plugin's label: its name without the marketplace, unless another listed plugin has the same
 *  name, where the full `name@marketplace` tells them apart. */
export function pluginLabel(id: string, all: Array<string>): string {
  const name = id.split("@")[0] ?? id;

  return all.filter((o) => (o.split("@")[0] ?? o) === name).length > 1 ? id : name;
}

/** The plugin checkboxes in columns: ticked means switched off in subagents. Each shows its name
 *  only, with the full id as its tooltip; the tag marks the ones that ship an MCP server. */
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
  const ids = [...plugins.map((p) => p.id), ...missing];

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
      <div style={grid}>
        {plugins.map((p) => (
          <Choice
            key={p.id}
            type="checkbox"
            hook={`plugin:${p.id}`}
            title={p.id}
            checked={off.has(p.id)}
            onChange={() => patch({ [PLUGIN_OFF_KEY + p.id]: off.has(p.id) ? null : true })}
          >
            {pluginLabel(p.id, ids)}
            {p.mcp && <span style={tag}>{t("subagents.pluginMcp")}</span>}
          </Choice>
        ))}
        {missing.map((id) => (
          <Choice
            key={id}
            type="checkbox"
            hook={`plugin:${id}`}
            title={id}
            checked
            onChange={() => patch({ [PLUGIN_OFF_KEY + id]: null })}
          >
            {pluginLabel(id, ids)}
            <span style={tag}>{t("subagents.serverMissing")}</span>
          </Choice>
        ))}
      </div>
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
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <label htmlFor="omc-subagent-slice" style={{ fontSize: 13 }}>
          {t("subagents.sliceLabel")}
        </label>
        <input
          id="omc-subagent-slice"
          type="text"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          data-omc-subagent-slice-input=""
          aria-invalid={invalid}
          aria-describedby={invalid ? `${SLICE_DESC_ID} ${SLICE_ERROR_ID}` : SLICE_DESC_ID}
          style={{ ...inputStyle, flex: "0 1 180px", fontFamily: T.mono }}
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
      </div>
      <p id={SLICE_DESC_ID} style={{ ...note, margin: "4px 0 0" }}>
        {t("subagents.sliceDesc")}
      </p>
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

/**
 * The Subagents row: a switch like the rows around it, and once it is on a Customize fold that holds
 * the three choices, the way the dsh context row folds its own.
 * Off (the default) stores nothing and changes nothing a subagent loads; switching it off later
 * keeps the choices stored, and the server ignores them while it is off (`LIMITS_ON_KEY`). The slice
 * field shows only where the server says a slice can take effect (Linux with a systemd user manager
 * and a keeper) and the keeper switch is on; elsewhere it is left out rather than offered as a
 * setting that would do nothing.
 */
export function SubagentLimitsBlock() {
  useLocale();
  const [hints, patch] = useHints();
  const info = useInfo();
  const on = hints[LIMITS_ON_KEY] === true;
  const sliceShown = info?.slices === true && hints.keeperOff !== true;

  return (
    <>
      <div
        data-omc-subagent-limits=""
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 13,
          marginBottom: on ? 4 : 12,
        }}
      >
        <div>
          <div>{t("subagents.title")}</div>
          <div style={{ color: T.faint, fontSize: 12 }}>{t("subagents.desc")}</div>
        </div>
        <Switch
          on={on}
          onChange={(v) => patch({ [LIMITS_ON_KEY]: v ? true : null })}
          label={t("subagents.title")}
        />
      </div>
      {/* Only with the switch on, and folded like the dsh context row's Customize: choices that do
          nothing while it is off stay out of the way, and on they take one line until opened. */}
      {on && (
        <details
          data-omc-subagent-limits-options=""
          style={{ ...nested, marginBottom: 12, fontSize: 13 }}
        >
          <summary style={{ cursor: "pointer", color: T.muted }}>
            {t("main.settingsUi.customize")}
          </summary>
          <div style={{ padding: "8px 0 0 16px" }}>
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
      )}
    </>
  );
}

/**
 * Settings → Finished subagents: the minutes a dsh subagent's or team member's Claude process stays
 * after its last turn (1 when unset). No switch: it always applies, so the field is the whole
 * control. Box-wide; the server's 30 s sweep reads it, so a change from any tab applies within
 * that. The field follows a change made in another tab (`useHintValue`).
 */
export function SubagentIdleField() {
  useLocale();

  return (
    <div
      data-omc-subagent-idle=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 13,
        marginBottom: 12,
      }}
    >
      <div>
        <div>{t("subagents.idleTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("subagents.idleDesc")}</div>
      </div>
      <NumberField
        hint={SUBAGENT_IDLE_KEY}
        fallback={SUBAGENT_IDLE_DEFAULT_MIN}
        min={1}
        label="subagents.idleLabel"
        attr="data-omc-subagent-idle-field"
        field="minutes"
      />
    </div>
  );
}
