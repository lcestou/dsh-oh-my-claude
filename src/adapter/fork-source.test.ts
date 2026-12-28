// A fork copies the parent's Claude transcript, so the child Claude process resumes the parent's
// conversation instead of paying for the inherited context again. A subagent only does when dsh
// gave it a fork-inherited prefix (a fork subagent); an ordinary subagent starts fresh and is
// seeded from dsh's log instead. The header alone decides: nothing here starts a process or reads
// a file.
import { strict as assert } from "node:assert";
import { ToolCallId } from "@deepseek-ai/dsh-llm";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asSessionId } from "../dsh.js";
import { fakePluginContext } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";
import { forkSourceOf } from "./fork-source.js";
import type { LooseMessage } from "./prompt.js";
import { forkPoint } from "./turn.js";
import { claudeSessionId, projectDirName } from "./transcript-watch.js";

{
  // An ordinary fork names the session to copy from in parentSession and has no origin.
  assert.equal(
    forkSourceOf({ parentSession: "parent", isSeeded: true }),
    "parent",
    "an ordinary fork copies its parent's transcript",
  );
}

{
  // A fresh subagent: origin says subagent and nothing was inherited, so no transcript is copied.
  assert.equal(
    forkSourceOf({ parentSession: "parent", origin: "subagent", isSeeded: false }),
    undefined,
    "a subagent without the inherited prefix copies nothing",
  );
}

{
  // A fork subagent: origin still says subagent, but the inherited prefix makes it a fork of the
  // parent's conversation, so the same copy applies.
  assert.equal(
    forkSourceOf({ parentSession: "parent", origin: "subagent", isSeeded: true }),
    "parent",
    "a fork subagent copies its parent's transcript",
  );
}

{
  // A parent id is the one thing a copy needs: without it nothing is copied, whatever the rest says.
  assert.equal(forkSourceOf({ isSeeded: false }), undefined, "no parent id copies nothing");
  assert.equal(
    forkSourceOf({ isSeeded: true }),
    undefined,
    "a seeded session with no parent id copies nothing",
  );
  assert.equal(
    forkSourceOf({ origin: "subagent", isSeeded: false }),
    undefined,
    "a subagent with no parent id copies nothing",
  );
  assert.equal(
    forkSourceOf({ origin: "subagent", isSeeded: true }),
    undefined,
    "a fork subagent with no parent id copies nothing",
  );
  assert.equal(
    forkSourceOf({ parentSession: "", origin: "subagent", isSeeded: true }),
    undefined,
    "an empty parent id is no parent",
  );
}

{
  // A rewind continuation takes its archived source's place and copies its transcript like an
  // ordinary fork; origin `rewind` is not a reason to start fresh.
  assert.equal(
    forkSourceOf({ parentSession: "parent", origin: "rewind", isSeeded: true }),
    "parent",
    "a rewind child copies its source's transcript",
  );
}

{
  // A session dsh cannot name is not a fork of anything.
  assert.equal(forkSourceOf(undefined), undefined, "a missing header copies nothing");
}

// The adapter's copy for a fork subagent, made while its parent is in the middle of a turn. An
// earlier subagent's notice is a prompt row of its own, and dsh's context shares a prompt's row.
{
  const home = tempDir("omc-fork-source-");
  const cwd = join(home, "work");
  const projects = join(home, "projects", projectDirName(cwd));
  mkdirSync(projects, { recursive: true });

  const row = (type: string, content: string) => JSON.stringify({ type, message: { content } });

  const rows = [
    row("user", "one\n\n<system-reminder>\nthe time\n</system-reminder>"),
    row("assistant", "first"),
    row("user", "Background subagent kid finished"),
    row("assistant", "noted"),
    row("user", "two"),
    row("assistant", "second"),
  ];

  writeFileSync(
    join(projects, `${claudeSessionId("parent")}.jsonl`),
    [
      ...rows,
      row("user", "now fork"),
      row("assistant", "the call"),
      row("user", "sent since"),
    ].join("\n"),
  );

  const adapter = new ClaudeCodeAdapter(
    fakePluginContext({
      on() {},
      sessions: {
        get: () =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the copy reads only the header off a session
          ({ header: { parentSession: "parent", origin: "subagent", isSeeded: true } }) as never,
      },
    }),
    Config({ command: join(home, "no-claude") }),
  );

  adapter.claudeHome = home;
  adapter.sessionCwd = () => cwd;

  const said = (kind: string, text: string, form?: "snapshot"): LooseMessage => ({
    role: "user",
    source: { kind, ...(form && { form }) },
    content: [{ type: "text", text }],
  });

  const answer = (text: string): LooseMessage => ({
    role: "assistant",
    content: [{ type: "text", text }],
  });

  const inherited = [
    said("user", "one"),
    said("time-context", "the time", "snapshot"),
    answer("first"),
    said("subagent", "Background subagent kid finished"),
    answer("noted"),
    said("user", "two"),
    said("runtime-context", "the folder"),
    answer("second"),
  ];

  const copied = async (id: string, messages: Array<LooseMessage>) =>
    await adapter.forkTranscript(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as above: only these two are read
      { sessionId: asSessionId(id), messages } as never,
      cwd,
      id,
    );

  assert.equal(await copied("kid", [...inherited, said("agent-message", "a task")]), true);
  assert.equal(
    readFileSync(join(projects, "kid.jsonl"), "utf8"),
    `${rows.join("\n")}\n`,
    "every finished turn, and nothing of the open one",
  );

  // dsh's context sent alone is a finished turn whose row cannot be told apart.
  const alone = [...inherited, said("runtime-context", "moved"), answer("seen")];
  assert.equal(await copied("kid-2", [...alone, said("agent-message", "a task")]), false);

  // Prompts whose own row cannot be told: said twice, or sent mid-turn, after a tool's answer.
  const twice = [...inherited, said("user", "one"), answer("third")];
  assert.equal(await copied("kid-3", [...twice, said("agent-message", "a task")]), false);

  const steered = [...inherited, said("tool", "a result"), said("user", "now fork"), answer("ok")];
  assert.equal(await copied("kid-4", [...steered, said("agent-message", "a task")]), false);

  // An ordinary fork may start with the words of its last kept prompt: that prompt still places the cut.
  const plain = forkPoint([...inherited, said("user", "two")]);
  assert.equal(plain.newest, "two");
  assert.equal(forkPoint([...inherited, said("user", "two")], true).newest, undefined);

  // Forked after another tool call, dsh hands over that step as well: the copy ends at the call that
  // made the child, not at one it inherits that gave the same task.
  const task = { prompt: "a task" };

  const called = (id: string, name: string, input: object): LooseMessage => ({
    role: "assistant",
    content: [{ type: "tool-call", id: ToolCallId(id), name, arguments: JSON.stringify(input) }],
  });

  const toolUse = (id: string, name: string, input: object) =>
    JSON.stringify({
      type: "assistant",
      message: { id, content: [{ type: "tool_use", id: `toolu_${id}`, name, input }] },
    });

  const open = [
    ...rows,
    row("user", "now fork"),
    toolUse("m1", "Agent", task),
    toolUse("m2", "mcp__dsh__subagent_fork", task),
    row("user", "sent since"),
  ];

  const step = [...inherited, said("user", "now fork"), called("toolu_m1", "Agent", task)];
  const asked = said("agent-message", "Agent lead sent a message: \na task\nIts end");
  const file = join(projects, `${claudeSessionId("parent")}.jsonl`);

  writeFileSync(file, open.join("\n"));
  assert.equal(await copied("kid-5", [...step, asked]), true);
  assert.equal(
    readFileSync(join(projects, "kid-5.jsonl"), "utf8"),
    `${open.slice(0, 8).join("\n")}\n`,
  );

  const twiceOpen = [...open.slice(0, 9), toolUse("m3", "mcp__dsh__subagent_fork", task)];
  writeFileSync(file, twiceOpen.join("\n"));
  assert.equal(await copied("kid-6", [...step, called("d1", "subagent_fork", task), asked]), true);
  assert.equal(
    readFileSync(join(projects, "kid-6.jsonl"), "utf8"),
    `${twiceOpen.slice(0, 9).join("\n")}\n`,
  );

  // A child that has talked since and lost its transcript: its parent's has none of that.
  const talked = [...inherited, said("agent-message", "a task"), answer("done"), said("user", "x")];
  assert.equal(await copied("old-kid", talked), false, "dsh's log has the child's own turns");
}

console.log("fork-source ok");
