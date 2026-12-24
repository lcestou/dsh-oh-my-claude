// The skills Claude Code can reach for a directory, with where each one comes from: the user's
// `~/.claude/skills`, the project's `.claude/skills`, and the skills of every installed plugin, read
// from the install paths the CLI records in `plugins/installed_plugins.json`. A skill is a directory
// holding a `SKILL.md` whose frontmatter names and describes it; the listing reads that head only.
// Box-aware through the same helpers the instructions list uses, so an ssh box lists its own.
import { stringOf } from "./decode.js";
import { parsedWith } from "./schema-fits.js";
import { join } from "./host-path.js";
import z from "@deepseek-ai/schemastery";
import { listDirsAt, readTextAt } from "./remote-fs.js";
import type { FsBox } from "./remote-fs.js";
import { projectLevels } from "./repo.js";

export interface SkillEntry {
  /** The name the frontmatter gives, else the directory's. */
  name: string;
  /** `user`, `project`, or `plugin:<name>` for a plugin's skill. */
  scope: string;
  /** The SKILL.md on the box. */
  path: string;
  description: string;
}

/** The frontmatter head of a SKILL.md: `name` and the first line of `description`. */
export interface SkillHead {
  name?: string;
  description?: string;
}

/** What a quoted header value says. Double quotes are read as JSON, which `skillTemplate` writes; a
 *  value JSON cannot read, and one in single quotes, only loses its quotes. */
function unquoted(value: string): string {
  try {
    return stringOf(JSON.parse(value)) ?? value.slice(1, -1);
  } catch {
    // Not JSON: a header somebody wrote by hand.
    return value.slice(1, -1);
  }
}

/**
 * Read `name:` and `description:` out of a SKILL.md's frontmatter. A quoted value loses its quotes;
 * a block value (`description: >` or `|`) takes its first indented line; anything else is the text
 * after the colon. Without a frontmatter fence there is nothing to read.
 */
export function parseSkillHead(text: string): SkillHead {
  const lines = text.split(/\r?\n/);

  if (lines[0]?.trim() !== "---") {
    return {};
  }

  const head: SkillHead = {};

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? "";

    if (line.trim() === "---") {
      break;
    }

    const m = /^(name|description):\s*(.*)$/.exec(line);

    if (m === null) {
      continue;
    }

    const key = m[1] === "name" ? "name" : "description";
    let value = (m[2] ?? "").trim();

    if (value === ">" || value === "|" || value === ">-" || value === "|-") {
      value = (lines[i + 1] ?? "").trim();
    }

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = unquoted(value);
    }

    head[key] = value;
  }

  return head;
}

/**
 * Every `<dir>/<skill>/SKILL.md` under one skills directory, read and parsed; absent dir = none.
 * On an ssh box the heads are not read: a hundred skills would be a hundred round trips, so the
 * rows carry the directory names alone and the listing costs one round trip per directory.
 */
async function skillsUnder(box: FsBox, dir: string, scope: string): Promise<Array<SkillEntry>> {
  const level = await listDirsAt(box, dir).catch(() => null);

  if (level === null) {
    return [];
  }

  if (box.sshHost) {
    return level.names.map((name) => ({
      name,
      scope,
      path: join(dir, name, "SKILL.md"),
      description: "",
    }));
  }

  const reads = await Promise.all(
    level.names.map(async (name) => {
      const path = join(dir, name, "SKILL.md");
      const text = await readTextAt(box, path).catch(() => null);

      if (text === null) {
        return null;
      }

      const head = parseSkillHead(text);

      return {
        name: head.name || name,
        scope,
        path,
        description: (head.description ?? "").slice(0, 200),
      };
    }),
  );

  return reads.filter((s): s is SkillEntry => s !== null);
}

/** The slice of `installed_plugins.json` this listing reads: each plugin's install records. */
const Installed = z.object({
  plugins: z.dict(z.array(z.object({ installPath: z.string() }))),
});

/**
 * The install path of every plugin the CLI has installed, keyed by `name@marketplace`. The file is
 * `{ version, plugins: { key: [{ installPath, scope, version, ... }] } }`; a box without the file,
 * or a file off that shape, has no plugin skills to list.
 */
async function installedPlugins(box: FsBox, claudeHome: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();

  const text = await readTextAt(box, join(claudeHome, "plugins", "installed_plugins.json")).catch(
    () => null,
  );

  if (text === null) {
    return out;
  }

  const parsed = parsedWith(Installed, text);

  if (parsed === undefined) {
    return out;
  }

  for (const [key, records] of Object.entries(parsed.plugins ?? {})) {
    const at = records.find((r) => r.installPath)?.installPath;

    if (at) {
      out.set(key, at);
    }
  }

  return out;
}

/**
 * The skills the CLI can reach for `cwd` on the box: user, then project, then each plugin's.
 * Project skills come from `cwd`'s own `.claude/skills` and from each directory above it as far as
 * the CLI looks (`projectLevels`), nearest first, so a session opened in a subdirectory lists the
 * repository's skills too. A name two levels both have is listed once, from the nearer level,
 * which is the one the CLI runs.
 */
export async function listSkills(
  cwd: string,
  claudeHome: string,
  box: FsBox = {},
): Promise<Array<SkillEntry>> {
  const [installed, levels] = await Promise.all([
    installedPlugins(box, claudeHome),
    projectLevels(box, cwd),
  ]);

  const [user, project, plugins] = await Promise.all([
    skillsUnder(box, join(claudeHome, "skills"), "user"),
    Promise.all(levels.map((dir) => skillsUnder(box, join(dir, ".claude", "skills"), "project"))),
    Promise.all(
      [...installed].map(([key, at]) =>
        skillsUnder(box, join(at, "skills"), `plugin:${key.split("@")[0] ?? key}`),
      ),
    ),
  ]);

  const nearest = new Map<string, SkillEntry>();

  for (const entry of project.flat()) {
    if (!nearest.has(entry.name)) {
      nearest.set(entry.name, entry);
    }
  }

  return [...user, ...nearest.values(), ...plugins.flat()];
}

/** A skill directory name the routes accept: lowercase letters, digits and hyphens, starting on a
 *  letter or digit, 1 to 64 characters. Refuses "", uppercase, a leading hyphen, "..", and a slash,
 *  so a create can never write outside its skills root. */
export const validSkillName = (name: string): boolean => /^[a-z0-9][a-z0-9-]{0,63}$/.test(name);

/** The two scopes a person can write. A plugin's skills are edited where the plugin ships them. */
export const isWritableSkillScope = (scope: string): scope is "user" | "project" =>
  scope === "user" || scope === "project";

/** The SKILL.md a fresh skill starts as. The frontmatter is what the CLI loads; the body is a lean
 *  prompt for the person to replace. An empty description falls back to a placeholder line. */
export function skillTemplate(name: string, description: string): string {
  const desc = description.trim() || "One line: what this skill does and when to use it.";

  // Quoted: in plain YAML text a ` #` cuts the rest off and a `: ` makes the header unreadable.
  return `---\nname: ${name}\ndescription: ${JSON.stringify(desc)}\n---\n\n# ${name}\n\nWrite the skill here. The first paragraph tells Claude when to reach for it, so say what the skill does and when it applies.\n\n## Steps\n\n1. \n`;
}

/** Where a new skill's SKILL.md goes, or null for a scope with no writable directory (a project
 *  scope with no workspace, or a plugin scope, or an invalid name). */
export function skillTargetPath(
  scope: string,
  name: string,
  claudeHome: string,
  cwd: string | undefined,
): string | null {
  if (!validSkillName(name)) {
    return null;
  }

  if (scope === "user") {
    return join(claudeHome, "skills", name, "SKILL.md");
  }

  if (scope === "project") {
    return cwd ? join(cwd, ".claude", "skills", name, "SKILL.md") : null;
  }

  return null;
}
