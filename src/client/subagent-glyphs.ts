// Which running glyphs dsh draws for subagent work count as Claude's, so the stylesheet can paint
// them in the accent: a sidebar row spinning only because its subagents run, and the rows of the
// session panel's subagent list and the header dropdown's subagent tree.
import { isClaudeSession, openSessionId } from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { hasTheme } from "./theme.js";

/** The mark the stylesheet reads on a treeitem whose running glyph is Claude's work. */
const ROW_MARK = "data-omc-claude";

type CatalogEntry = { id: string; mode?: string; name?: string };

/** The subagents dsh's catalog lists under `parentId`, empty when the projection is not loaded. */
const subagentsOf = (ctx: ClientCtx, parentId: string): Array<CatalogEntry> =>
  ctx.sessions.list.getSnapshot()?.projectionsBySession?.[parentId]?.values?.subagentCatalog ?? [];

/** Whether `id` is running a turn on a Claude mount this instant. */
const runningOnClaude = (ctx: ClientCtx, id: string): boolean =>
  ctx.sessions.list.getSnapshot()?.byId[id]?.running === true && isClaudeSession(ctx, id);

/**
 * Whether the running glyph dsh draws on `id`'s sidebar row is Claude's work. dsh spins a row while
 * its own turn runs and also while a subagent it started directly runs (dsh-client-ui-workspace's
 * `sessionStatuses`, which counts direct children only). The session's own turn decides when one
 * runs; otherwise the row is Claude's when one of those running subagents is, so a local-model
 * subagent keeps dsh's grey.
 */
export const claudeWorkOn = (ctx: ClientCtx, id: string): boolean => {
  if (ctx.sessions.list.getSnapshot()?.byId[id]?.running === true) {
    return isClaudeSession(ctx, id);
  }

  return subagentsOf(ctx, id).some((child) => runningOnClaude(ctx, child.id));
};

/** The name dsh's subagent tree shows for an entry (its `entryName`): the given name for a
 *  continuable or external row, else the session id. */
const entryName = (entry: CatalogEntry): string =>
  entry.mode === "continuable" || entry.mode === "external" ? (entry.name ?? entry.id) : entry.id;

/**
 * For every running subagent under `rootId`, at any depth, its tree name and whether it runs on
 * Claude. Two running subagents sharing a name are Claude's if either is. External rows have no
 * session to ask and are left out.
 */
export const runningSubagentNames = (ctx: ClientCtx, rootId: string): Map<string, boolean> => {
  const names = new Map<string, boolean>();
  const seen = new Set<string>([rootId]);
  const queue = [rootId];

  for (let parent = queue.pop(); parent !== undefined; parent = queue.pop()) {
    for (const child of subagentsOf(ctx, parent)) {
      if (child.mode === "external" || seen.has(child.id)) {
        continue;
      }

      seen.add(child.id);
      queue.push(child.id);

      if (ctx.sessions.list.getSnapshot()?.byId[child.id]?.running === true) {
        const name = entryName(child);
        names.set(name, names.get(name) === true || isClaudeSession(ctx, child.id));
      }
    }
  }

  return names;
};

/** Whether a subagent tree row's accessible label names `name`. dsh's SubagentCatalog builds the
 *  label as `<name> <mode> · <activity>…` for a row with no description, and as
 *  `<description> <name> · <mode> · <activity>…` for one with, so the name either opens the label
 *  or sits right before the first ` · `. */
export const labelNames = (label: string, name: string): boolean =>
  label.startsWith(`${name} `) || label.includes(` ${name} · `);

/** The top session of `id`'s subagent lineage, following dsh's `parentId` up; `id` itself when it
 *  has no parent. A cycle stops the climb where it would repeat. */
export const lineageRoot = (ctx: ClientCtx, id: string): string => {
  const byId = ctx.sessions.list.getSnapshot()?.byId ?? {};
  const seen = new Set<string>([id]);
  let root = id;

  for (let up = byId[id]?.parentId; up !== undefined && !seen.has(up); up = byId[up]?.parentId) {
    seen.add(up);
    root = up;
  }

  return root;
};

/** Where dsh draws its subagent tree (dsh-client-ui-subagent's CatalogTree): the header
 *  switcher's dropdown, which shows the whole lineage from its top session. */
const SUBAGENT_ROWS = '[data-subagent-panel] [role="treeitem"]';

/** The session panel's Subagents list (dsh 0.3's activity rows): one row per subagent of the open
 *  session, keyed by the subagent's session id, with its status beside it. */
const PANEL_ROWS = '[data-session-panel-activities="subagents"] [data-activity-row]';

/** Set or clear the Claude mark on one row, writing only on a change. */
const markRow = (row: Element, want: boolean): void => {
  if (want && !row.hasAttribute(ROW_MARK)) {
    row.setAttribute(ROW_MARK, "1");
  } else if (!want && row.hasAttribute(ROW_MARK)) {
    row.removeAttribute(ROW_MARK);
  }
};

/**
 * Mark the running subagent rows that are Claude's with `data-omc-claude`, and clear the mark from
 * the rest. A session panel row names its subagent's session id, so it is matched exactly. A tree
 * row in the header dropdown carries no id, so it is matched by the name in its label, among the
 * running subagents of the open session's whole lineage.
 * shortcut: name match in the dropdown, not id; two running subagents with one name share a tint,
 * and so does a row whose description starts with another running subagent's name. Swap for an id
 * the day dsh puts one on the tree row.
 * A hidden tab is skipped.
 */
export const markPanelSubagents = (ctx: ClientCtx): void => {
  if (document.hidden) {
    return;
  }

  const open = openSessionId(ctx);

  const names =
    open !== undefined && hasTheme("row")
      ? runningSubagentNames(ctx, lineageRoot(ctx, open))
      : new Map<string, boolean>();

  const claudeNames = [...names].flatMap(([name, claude]) => (claude ? [name] : []));

  for (const row of document.querySelectorAll(SUBAGENT_ROWS)) {
    const label = row.getAttribute("aria-label") ?? "";

    markRow(
      row,
      row.querySelector('[data-state="ongoing"]') !== null &&
        claudeNames.some((name) => labelNames(label, name)),
    );
  }

  const themed = open !== undefined && hasTheme("row");

  for (const row of document.querySelectorAll(PANEL_ROWS)) {
    markRow(
      row,
      themed &&
        row.getAttribute("data-activity-status") === "running" &&
        runningOnClaude(ctx, row.getAttribute("data-activity-row") ?? ""),
    );
  }
};
