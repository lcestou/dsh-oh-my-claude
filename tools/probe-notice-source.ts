#!/usr/bin/env bun
// Ask the installed dsh whether it still accepts every message source this plugin appends to a
// session log, by feeding a synthetic log through dsh's own restore, the way it loads a session.
//
// dsh moves its session format between prereleases, and a rule like this lives in dsh's runtime
// checks, not its types, so the compiler cannot see a new one. 0.1.7 (format v4) refused the plugin's
// wake and restart notices at runtime with "format v4 message requires a producer-owned source
// kind" while `bun run validate` stayed green (2026-09-23). Run this after a dsh upgrade, before
// trusting a green gate:
//
//   bun tools/probe-notice-source.ts [--dsh <prefix>]
//
// Exit 0 when every shape is accepted, 1 with the refusing message otherwise.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { noticeSource, RESTART_TEXT, WAKE_TEXT } from "../src/adapter.js";
import { rawRowsLog } from "../src/rows-probe.js";
import type { RawRowsLog } from "../src/rows-probe.js";
import { dshPrefix } from "./dsh-prefix.ts";

/** A row of the synthetic log, the shape `rawRowsLog` builds. */
type Row = RawRowsLog["rows"][number];

/** A message source the plugin appends: a notice's, or the typed prompt's. */
type Source = ReturnType<typeof noticeSource> | { kind: "user" };

/** dsh's session-format catalog, as much of it as this check calls. */
interface Catalog {
  currentVersion?: number;
  createRestore(
    header: RawRowsLog["header"],
    options: { recovery: string; validation: string },
  ): { decodeRow(row: Row): void; finish(): void };
}

/** dsh's catalog module under `prefix`; throws with the path when dsh 0.1.5+ is not there. */
async function loadCatalog(prefix: string): Promise<Catalog> {
  const p = join(
    prefix,
    "lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-session-format-catalog/lib/index.js",
  );

  if (!existsSync(p)) {
    throw new Error(`no session-format catalog under ${prefix} (use --dsh)`);
  }

  // `p` is dsh's own catalog module, checked to exist above; a dsh that renames the export fails
  // the check below, which is the loud failure this check exists to surface.
  const mod: unknown = await import(p);

  const catalog =
    typeof mod === "object" && mod !== null && "sessionFormatCatalog" in mod
      ? mod.sessionFormatCatalog
      : undefined;

  if (!isCatalog(catalog)) {
    throw new TypeError(`${p} exports no sessionFormatCatalog with a createRestore function`);
  }

  return catalog;
}

/** Whether a module export is dsh's catalog as far as a cheap check goes: an object with a
 *  `createRestore` function. The rest of its shape is trusted; a mismatch fails on first use. */
function isCatalog(v: unknown): v is Catalog {
  return (
    typeof v === "object" &&
    v !== null &&
    "createRestore" in v &&
    typeof v.createRestore === "function"
  );
}

/** Restore a one-turn log plus a second turn opened by a user message carrying `source`, the way
 *  a wake notice reaches the log: an inbox splice, then the same message inside the turn. Returns
 *  the refusing message, or undefined when dsh accepts the whole log. */
function refusal(catalog: Catalog, version: number, source: Source): string | undefined {
  const base = rawRowsLog(version);
  // A deep copy detaches the rows `rawRowsLog` just built, so a restore consuming one run cannot
  // touch the next.
  const rows = structuredClone(base.rows);
  const n = rows.length;
  const msg = { content: [{ type: "text", text: "notice" }], source, role: "user", id: "n1" };

  /** A copy of row `i` renumbered to `seq` and given `type` and `data`; throws when the base log
   *  is shorter than the splice assumes. */
  const at = (i: number, seq: number, type: string, data: Row["data"]): Row => {
    const row = rows[i];

    if (!row) {
      throw new RangeError(`the base log has no row ${i}`);
    }

    return { ...row, seq, type, data };
  };

  const extra: Array<Row> = [
    at(0, n, "agent/inbox/spliced", {
      target: "next-turn",
      start: 0,
      removedCount: 0,
      inserted: [msg],
    }),
    at(0, n + 1, "turn/start", { turn: 2 }),
    at(1, n + 2, "step/start", { turn: 2, step: 1 }),
    at(2, n + 3, "user/message", msg),
    at(n - 2, n + 4, "step/end", { turn: 2, step: 1 }),
    at(n - 1, n + 5, "turn/end", { turn: 2, reason: "done" }),
  ];

  const restore = catalog.createRestore(base.header, {
    recovery: "strict",
    validation: version >= 4 ? "current" : "transformed",
  });

  try {
    for (const row of [...rows, ...extra]) {
      restore.decodeRow(row);
    }

    restore.finish();

    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Run every source the plugin appends through the installed dsh and report each verdict. */
async function main(): Promise<number> {
  const catalog = await loadCatalog(dshPrefix());
  const version = catalog.currentVersion ?? 3;
  console.log(`dsh session format v${version}`);

  const sources: Array<[string, Source]> = [
    ["wake notice", noticeSource(WAKE_TEXT, false)],
    ["restart notice, goal active", noticeSource(RESTART_TEXT, true)],
    ["restart notice, no goal", noticeSource(RESTART_TEXT, false)],
    ["typed prompt", { kind: "user" }],
  ];

  let bad = 0;

  for (const [label, source] of sources) {
    const why = refusal(catalog, version, source);
    console.log(`${why === undefined ? "ok     " : "REFUSED"} ${label}: ${JSON.stringify(source)}`);

    if (why !== undefined) {
      console.log(`        ${why}`);
      bad++;
    }
  }

  return bad === 0 ? 0 : 1;
}

process.exitCode = await main();
