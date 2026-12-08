// Which running glyphs dsh draws for subagent work count as Claude's, so the stylesheet can paint
// them in the accent: a sidebar row spinning only because its subagents run, and the rows of the
// session panel's subagent tree.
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
 * its own turn runs and also while any subagent under it runs (dsh-client-ui-workspace's
 * `sessionStatuses`). The session's own turn decides when one runs; otherwise the row is Claude's
 * when a running subagent under it is, so a local-model subagent keeps dsh's grey.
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

/** Whether a subagent tree row's accessible label names `name`. dsh joins the label from the
 *  description, the name, the mode and the metrics with spaces, so the name is a whole run. */
export const labelNames = (label: string, name: string): boolean =>
  label === name ||
  label.startsWith(`${name} `) ||
  label.includes(` ${name} `) ||
  label.endsWith(` ${name}`);

/**
 * Mark the session panel's running subagent rows that are Claude's with `data-omc-claude`, and
 * clear the mark from the rest. The rows carry no session id, so each is matched to its subagent
 * by the name in its label, among the running subagents under the open session.
 * shortcut: name match, not id; two running subagents with one name share a tint. Swap for an id
 * the day dsh puts one on the row.
 * Sidebar rows (`data-row-key`) are left to the row-action mark. A hidden tab is skipped.
 */
export const markPanelSubagents = (ctx: ClientCtx): void => {
  if (document.hidden) {
    return;
  }

  const open = openSessionId(ctx);

  const names =
    open !== undefined && hasTheme("row")
      ? runningSubagentNames(ctx, open)
      : new Map<string, boolean>();

  for (const row of document.querySelectorAll('[role="treeitem"]:not([data-row-key])')) {
    const label = row.getAttribute("aria-label") ?? "";

    const want =
      row.querySelector('[data-state="ongoing"]') !== null &&
      [...names].some(([name, claude]) => claude && labelNames(label, name));

    if (want && !row.hasAttribute(ROW_MARK)) {
      row.setAttribute(ROW_MARK, "1");
    } else if (!want && row.hasAttribute(ROW_MARK)) {
      row.removeAttribute(ROW_MARK);
    }
  }
};
