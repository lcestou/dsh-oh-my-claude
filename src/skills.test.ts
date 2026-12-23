// Offline checks for the SKILL.md head parser: bun src/skills.test.ts.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isWritableSkillScope,
  listSkills,
  parseSkillHead,
  skillTargetPath,
  skillTemplate,
  validSkillName,
} from "./skills.js";
import { tempDir } from "./test-tmp.js";

{
  const plain =
    "---\nname: unslop\ndescription: Cut AI tells from any writing. Must always apply.\n---\n# Body\n";

  assert.deepEqual(parseSkillHead(plain), {
    name: "unslop",
    description: "Cut AI tells from any writing. Must always apply.",
  });
  const quoted = "---\nname: \"flux\"\ndescription: 'Local AI image generation'\n---\n";
  assert.deepEqual(parseSkillHead(quoted), {
    name: "flux",
    description: "Local AI image generation",
  });

  const block =
    "---\nname: research\ndescription: >\n  Investigate a question against primary sources.\n  Second line.\n---\n";

  assert.equal(
    parseSkillHead(block).description,
    "Investigate a question against primary sources.",
  );
  assert.deepEqual(parseSkillHead("# No frontmatter\nname: nope\n"), {}, "no fence, nothing read");
  assert.deepEqual(parseSkillHead("---\ntitle: x\n---\n"), {}, "fence without the two keys");
}

{
  assert.equal(validSkillName("unslop"), true);
  assert.equal(validSkillName("my-skill-2"), true);
  assert.equal(validSkillName("Unslop"), false);
  assert.equal(validSkillName("../evil"), false);
  assert.equal(validSkillName("a/b"), false);
  assert.equal(validSkillName(""), false);
  assert.equal(validSkillName("-lead"), false);
  assert.equal(validSkillName("x".repeat(65)), false);
  assert.equal(isWritableSkillScope("user"), true);
  assert.equal(isWritableSkillScope("project"), true);
  assert.equal(isWritableSkillScope("plugin:foo"), false);
  assert.ok(skillTemplate("foo", "bar").startsWith("---\n"));
  assert.ok(skillTemplate("foo", "bar").includes("name: foo"));

  // The header is YAML: a `#` or a `: ` in plain text would cut the description or break the header.
  for (const said of [
    "bar",
    "Triage issue #12 reports",
    'Deploy: build and "push"',
    String.raw`C:\new`,
  ]) {
    const text = skillTemplate("foo", said);
    assert.ok(
      text.includes(`\ndescription: ${JSON.stringify(said)}\n`),
      "quoted, as YAML reads it",
    );
    assert.equal(parseSkillHead(text).description, said);
  }

  assert.equal(
    parseSkillHead('---\ndescription: "not \\q json"\n---\n').description,
    String.raw`not \q json`,
    "a quoted value JSON cannot read keeps its text",
  );
  assert.ok(skillTemplate("foo", "").includes("One line: what this skill does"));
  assert.equal(
    skillTargetPath("user", "foo", "/home/u/.claude", undefined),
    "/home/u/.claude/skills/foo/SKILL.md",
  );
  assert.equal(
    skillTargetPath("project", "foo", "/h/.claude", "/w"),
    "/w/.claude/skills/foo/SKILL.md",
  );
  assert.equal(skillTargetPath("project", "foo", "/h/.claude", undefined), null);
  assert.equal(skillTargetPath("plugin:x", "foo", "/h/.claude", "/w"), null);
  assert.equal(skillTargetPath("user", "../x", "/home/u/.claude", undefined), null);
}

// Project skills come from the session's directory and from each directory above it up to the
// checkout root, so a session opened in a subdirectory lists the repository's skills too. A
// directory above the checkout is not a level, and neither is a sibling.
{
  const tmp = tempDir("omc-skills-");
  const root = join(tmp, "repo");
  const sub = join(root, "packages", "app");

  const skill = async (dir: string, name: string) => {
    await mkdir(join(dir, ".claude", "skills", name), { recursive: true });
    await writeFile(
      join(dir, ".claude", "skills", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: d\n---\n`,
    );
  };

  await mkdir(join(root, ".git"), { recursive: true });
  await skill(sub, "own");
  await skill(root, "shared");
  await skill(tmp, "outside");
  await skill(join(root, "other"), "sibling");
  // One name at two levels: the CLI runs the nearer one, so that is the one listed.
  await skill(sub, "both");
  await skill(root, "both");
  const listed = await listSkills(sub, join(tmp, "claude-home"));
  assert.deepEqual(listed.map((s) => `${s.scope}:${s.name}`).toSorted(), [
    "project:both",
    "project:own",
    "project:shared",
  ]);
  assert.equal(
    listed.find((s) => s.name === "both")?.path,
    join(sub, ".claude", "skills", "both", "SKILL.md"),
  );
}

console.log("skills ok");
