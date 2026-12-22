#!/usr/bin/env bun
// Type-check the hand-written dsh mirrors in `src/dsh.ts` against the installed dsh's own
// declarations, and exit non-zero when one has drifted.
//
// `src/dsh.ts` copies the slice of each dsh service the plugin calls, because the plugin pins
// only three dsh packages as dev types. When dsh changes a shape there, `tsc` stays green and the
// feature fails at runtime, often quietly behind a `?.`. Both server breaks so far were exactly
// that: `resolveAgent` started answering `{ agent } | { error }`, and 0.2.3-alpha.3 removed
// `ToolsService.schemas()`. Run this after a dsh upgrade, beside `probe-notice-source.ts`:
//
//   bun tools/mirror-check.ts [--dsh <prefix>] [--keep]
//
// It writes one throwaway `.ts` file into a temp directory that imports each mirror from this
// checkout and the matching type from dsh's own `.d.ts` files, assigns one to the other, and runs
// this repo's `tsc` on it. "use" means dsh hands the value to the plugin, so dsh's type must fit
// the mirror; "give" means the plugin builds the value and hands it to dsh, so the mirror must fit
// dsh's type. Each failing pair is printed with tsc's reason. Not part of the gate: it needs the
// installed dsh, which CI does not have. `--keep` leaves the temp directory for reading.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { dshPackages, dshPrefix } from "./dsh-prefix.ts";

/** One mirror and the dsh type it copies. */
interface Pair {
  /** A type expression over `M`, the namespace of `src/dsh.ts`. */
  mirror: string;
  /** dsh's package folder name under `@deepseek-ai`. */
  pkg: string;
  /** The exported type in that package, or an expression over `R` (the package namespace). */
  real: string;
  /** Which way the value flows, and so which assignment must hold. */
  flow: "use" | "give";
}

/** Every mirror with a dsh counterpart, by where it lives in `src/dsh.ts`. */
export const PAIRS: ReadonlyArray<Pair> = [
  {
    mirror: "M.SessionController",
    pkg: "dsh-api-session-controller",
    real: "SessionController",
    flow: "use",
  },
  {
    mirror: "M.SessionWaitState",
    pkg: "dsh-api-session-controller",
    real: "SessionState",
    flow: "use",
  },
  {
    mirror: "M.SessionQueryReader",
    pkg: "dsh-session-query",
    real: "SessionQueryEngine",
    flow: "use",
  },
  { mirror: "M.SubagentMessenger", pkg: "dsh-subagent", real: "SubagentRuntime", flow: "use" },
  { mirror: "M.Agent", pkg: "dsh-agent", real: "Agent", flow: "use" },
  { mirror: "M.AgentRegistry", pkg: "dsh-agent", real: "AgentRegistry", flow: "use" },
  { mirror: "M.SubprocessHandle", pkg: "dsh-subprocess", real: "SubprocessHandle", flow: "use" },
  {
    mirror: "M.SubprocessSpawnSpec",
    pkg: "dsh-subprocess",
    real: "SubprocessSpawnSpec",
    flow: "give",
  },
  { mirror: "M.ApprovalService", pkg: "dsh-user-approval", real: "ApprovalService", flow: "use" },
  { mirror: "M.ApprovalRequest", pkg: "dsh-user-approval", real: "ApprovalRequest", flow: "give" },
  {
    mirror: "M.UserQuestionService",
    pkg: "dsh-user-questions",
    real: "UserQuestionService",
    flow: "use",
  },
  {
    mirror: "M.AskUserQuestionRequest",
    pkg: "dsh-user-questions",
    real: "AskUserQuestionRequest",
    flow: "give",
  },
  { mirror: "M.Workspace", pkg: "dsh-workspace", real: "Workspace", flow: "use" },
  { mirror: "M.WorkspaceRegistry", pkg: "dsh-workspace", real: "WorkspaceRegistry", flow: "use" },
  { mirror: "M.DshToolsRegistry", pkg: "dsh-tools", real: "ToolsService", flow: "use" },
  { mirror: "M.WebServer", pkg: "dsh-host-webserver", real: "WebServer", flow: "use" },
  {
    mirror: "M.SessionPersistence",
    pkg: "dsh-session-persistence",
    real: "SessionPersistence",
    flow: "use",
  },
  { mirror: "M.SessionStore", pkg: "dsh-session", real: "SessionStore", flow: "use" },
  { mirror: "M.SessionHeader", pkg: "dsh-session", real: "SessionHeader", flow: "use" },
  {
    mirror: "M.StoredImageAttachment",
    pkg: "dsh-attachment",
    real: "StoredImageAttachment",
    flow: "use",
  },
  {
    mirror: "M.ImageAttachmentRef",
    pkg: "dsh-attachment",
    real: "ImageAttachmentRef",
    flow: "use",
  },
  {
    mirror: "M.OptionalServices['sessionTitle']",
    pkg: "dsh-session-title",
    real: "SessionTitleService",
    flow: "use",
  },
  { mirror: "M.OptionalServices['skills']", pkg: "dsh-skill", real: "SkillRegistry", flow: "use" },
  {
    mirror: "M.OptionalServices['agentPresets']",
    pkg: "dsh-agent-preset-registry",
    real: "AgentPresetRegistry",
    flow: "use",
  },
  {
    mirror: "M.OptionalServices['workingDirectory']",
    pkg: "dsh-working-directory",
    real: "WorkingDirectoryService",
    flow: "use",
  },
  {
    mirror: "M.OptionalServices['compaction']",
    pkg: "dsh-compaction",
    real: "CompactionEngine",
    flow: "use",
  },
  {
    mirror: "NonNullable<M.PluginContext['permissionPresets']>",
    pkg: "dsh-permission-presets",
    real: "PermissionPresetService",
    flow: "use",
  },
  {
    mirror: "NonNullable<M.PluginContext['goals']>",
    pkg: "dsh-goal",
    real: "GoalService",
    flow: "use",
  },
  {
    mirror: "NonNullable<M.PluginContext['commands']>",
    pkg: "dsh-commands",
    real: "CommandRuntime",
    flow: "use",
  },
  {
    mirror: "M.PluginContext['attachments']",
    pkg: "dsh-attachment",
    real: "AttachmentStore",
    flow: "use",
  },
];

/**
 * Spots where the copy of `src/dsh.ts` the check compiles is looser than the real file, each for a
 * reason that is a TypeScript rule rather than drift. Every other line is checked as written.
 */
export const LOOSE: ReadonlyArray<{ from: string; to: string; why: string }> = [
  {
    from: "  time: number;\n  data: Record<string, JsonValue>;\n",
    to: "  time: number;\n  data: object;\n",
    why: "dsh types each event's data by its own interfaces, and an interface never fits an index signature; the plugin reads the fields one by one with typeof checks",
  },
  {
    from: "  description: string;\n  parameters: Record<string, JsonValue>;\n",
    to: "  description: string;\n  parameters: object;\n",
    why: "dsh types a tool's JSON Schema as a record of unknown values; the plugin passes it on to Claude Code as JSON without reading into it",
  },
  {
    from: "  ctx?: PluginContext;\n  followup(",
    to: "  ctx?: object;\n  followup(",
    why: "the plugin context is cordis plus every service augmentation dsh's packages declare, which this check does not load as a whole; the services the plugin reads from it are pairs of their own",
  },
  {
    from: "export interface ApprovalRequest {\n  readonly agent: Agent;",
    to: "export interface ApprovalRequest {\n  readonly agent: never;",
    why: "the agent in an approval request is the one dsh handed the plugin; the mirror's Agent is a narrowed view of it",
  },
  {
    from: "export interface AskUserQuestionRequest {\n  agent?: Agent;",
    to: "export interface AskUserQuestionRequest {\n  agent?: never;",
    why: "the agent in a question request is the one dsh handed the plugin, as in an approval request",
  },
  {
    from: "    serviceFor?(agent: Agent,",
    to: "    serviceFor?(agent: never,",
    why: "dsh's serviceFor takes anything with a context; the plugin passes the agent dsh gave it",
  },
  {
    from: "  compactNow(\n    agent: Agent,",
    to: "  compactNow(\n    agent: never,",
    why: "dsh's compactNow takes a narrower agent context than a whole agent; the plugin passes the agent dsh gave it",
  },
  {
    from: "      sessionId: SessionId;\n      requestId: string;",
    to: "      sessionId: SessionId;\n      requestId: never;",
    why: "dsh brands request ids at the type level only; the bridge mints a plain UUID, which dsh takes as is",
  },
  {
    from: "  execute(args: Record<string, JsonValue>, exec: ToolExec): Promise<JsonValue>;",
    to: "  execute(args: never, exec: never): Promise<unknown>;",
    why: "dsh types a tool's arguments and result as unknown and its run context as its own; the bridge passes JSON in and out and builds the context from what dsh gave it",
  },
  {
    from: "  readonly callId?: string;",
    to: "  readonly callId?: never;",
    why: "dsh brands tool call ids at the type level only; the plugin passes on the id the call came with",
  },
  {
    from: "  output?: { render?: (args: Record<string, JsonValue>, returned: JsonValue) => JsonValue };",
    to: "  output?: { render?: (args: never, returned: never) => unknown };",
    why: "dsh types a rendered result as content blocks, interfaces that never fit an index signature; the bridge forwards them as JSON",
  },
];

/** The generated check source and the line its first pair sits on. */
interface CheckFile {
  src: string;
  first: number;
}

/** The check file: one import per dsh package, then one assignment per pair, a pair per line so a
 *  tsc error's line names its pair. Returns the source and the first pair's line number. */
export function checkSource(pairs: ReadonlyArray<Pair>, entry: (pkg: string) => string): CheckFile {
  const pkgs = [...new Set(pairs.map((p) => p.pkg))];
  /** The namespace name the check file imports `pkg` under: `R` and its place in `pkgs`. */
  const alias = (pkg: string) => `R${pkgs.indexOf(pkg)}`;

  const head = [
    'import type * as M from "./dsh.ts";',
    ...pkgs.map((pkg) => `import type * as ${alias(pkg)} from ${JSON.stringify(entry(pkg))};`),
    "declare function a<T>(): T;",
  ];

  const lines = pairs.map((p, i) => {
    const real = `${alias(p.pkg)}.${p.real}`;
    const [from, to] = p.flow === "use" ? [real, p.mirror] : [p.mirror, real];

    return `export const p${i}: ${to} = a<${from}>();`;
  });

  return { src: [...head, ...lines, ""].join("\n"), first: head.length + 1 };
}

/** The declaration entry of the dsh package in `dir`, as an absolute `.js` specifier tsc maps to
 *  its `.d.ts`. Every dsh package declares `lib/types/index.d.ts`; one that moved it throws, which
 *  is drift in itself. */
function typesEntry(dir: string): string {
  const dts = join(dir, "lib/types/index.d.ts");

  if (!existsSync(dts)) {
    throw new Error(`mirror-check: no ${dts}; the package moved its declarations`);
  }

  return dts.replace(/\.d\.ts$/, ".js");
}

/** Run the check against the dsh under `prefix`; prints each drifted pair and returns how many. */
function run(prefix: string, keep: boolean): number {
  const repo = resolve(import.meta.dirname, "..");
  const pkgs = dshPackages(prefix);

  if (!existsSync(pkgs)) {
    throw new Error(`no dsh packages under ${pkgs} (use --dsh <prefix>)`);
  }

  // Under this checkout's own node_modules (ignored by git), so whatever the copy still resolves
  // by package name comes from where `src/dsh.ts` gets it.
  const dir = join(repo, "node_modules/.cache/omc-mirror-check");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  // The copy's own imports: this checkout's modules by path, and every dsh package from the dsh
  // under check, so a branded id is the same brand on both sides of each assignment.
  let mirrors = readFileSync(join(repo, "src/dsh.ts"), "utf8")
    .replaceAll('from "./', `from "${join(repo, "src")}/`)
    .replaceAll(/from "@deepseek-ai\/([\w-]+)"/g, (whole, pkg: string) =>
      existsSync(join(pkgs, pkg)) ? `from ${JSON.stringify(typesEntry(join(pkgs, pkg)))}` : whole,
    );

  for (const l of LOOSE) {
    if (!mirrors.includes(l.from)) {
      throw new Error(
        `mirror-check: LOOSE no longer matches src/dsh.ts: ${JSON.stringify(l.from)}`,
      );
    }

    mirrors = mirrors.replace(l.from, l.to);
  }

  writeFileSync(join(dir, "dsh.ts"), mirrors);
  const { src, first } = checkSource(PAIRS, (pkg) => typesEntry(join(pkgs, pkg)));
  writeFileSync(join(dir, "check.ts"), src);
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: join(repo, "tsconfig.json"),
      compilerOptions: {
        typeRoots: [join(repo, "node_modules/@types")],
        noUnusedLocals: false,
        // A mirror method takes the plugin's narrowed `Agent` or `Session` where dsh's takes its
        // full one, and the plugin only ever passes back what dsh handed it. Bivariant parameters
        // let that through while a changed return or a removed member still fails.
        strictFunctionTypes: false,
      },
      files: [join(dir, "check.ts")],
      include: [],
    }),
  );

  const tsc = spawnSync(join(repo, "node_modules/.bin/tsc"), ["-p", join(dir, "tsconfig.json")], {
    encoding: "utf8",
  });

  // A checkout without its own `node_modules` (a git worktree) has no compiler to run.
  if (tsc.error) {
    throw new Error(`mirror-check: tsc did not run: ${tsc.error.message}`);
  }

  const out = `${tsc.stdout}${tsc.stderr}`;
  const drifted = new Map<string, Array<string>>();

  for (const block of out.split(/\n(?=\S)/)) {
    const hit = /check\.ts\((\d+),\d+\): error TS\d+: ([\s\S]*)/.exec(block);
    const pair = hit ? PAIRS[Number(hit[1]) - first] : undefined;

    const name = pair
      ? `${pair.mirror} ${pair.flow === "use" ? "<-" : "->"} ${pair.pkg} ${pair.real}`
      : "check file";

    if (block.trim()) {
      drifted.set(name, [...(drifted.get(name) ?? []), (hit?.[2] ?? block).trim()]);
    }
  }

  if (!keep) {
    rmSync(dir, { recursive: true, force: true });
  }

  for (const [name, reasons] of drifted) {
    console.log(`DRIFT ${name}\n  ${reasons.join("\n  ").replaceAll("\n", "\n  ")}`);
  }

  console.log(
    drifted.size === 0
      ? `mirrors: ${PAIRS.length} of ${PAIRS.length} match dsh under ${prefix}`
      : `mirrors: ${drifted.size} drifted of ${PAIRS.length}${keep ? `; check file in ${dir}` : ""}`,
  );

  return tsc.status === 0 ? 0 : Math.max(drifted.size, 1);
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  process.exit(run(dshPrefix(), process.argv.includes("--keep")) === 0 ? 0 : 1);
}
