// The panel's file editors against the real handlers: a save never replaces what somebody wrote after the
// file was opened, and a file that opens can be saved whatever its size.
import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMemoryName } from "../memory.js";
import { mtimeOf, readBody, writeWithBackup } from "../sessions.js";
import type { RouteCtx } from "../sessions.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { filesRoutes } from "./files.js";

const root = tempDir("omc-files-route-");
const cwd = join(root, "work");
const home = join(root, "claude");
const memory = join(root, "memory");

for (const dir of [cwd, memory, join(home, "skills", "big")]) {
  mkdirSync(dir, { recursive: true });
}

/** The members the editors' handlers read; the rest of a route context is left out. */
const stand = {
  ROUTE_PREFIX: "/p",
  json: (res: Parameters<RouteCtx["json"]>[0], status: number, value: unknown) => {
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  },
  log: () => {},
  readBody,
  mtimeOf,
  writeWithBackup,
  knownCwd: async () => cwd,
  targetOf: async () => ({ box: {}, cwd }),
  memoryDirAt: async () => memory,
  claudeHomeOf: async () => home,
  validMemoryName: (name: unknown) => typeof name === "string" && isMemoryName(name),
  applyReloadSkills: async () => undefined,
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the editors' handlers read only the fields above; the rest of RouteCtx belongs to blocks these requests never reach
const route = filesRoutes(stand as unknown as RouteCtx);

const { send } = await serveRoutes(() => async (req, res) => {
  await route(req, res, new URL(req.url ?? "/", "http://x"));
});

/** Open a file the way its editor does. */
const open = async (url: string) => {
  const got = await send("GET", url);
  assert.equal(got.status, 200, got.text);

  return objectOf(parseJson(got.text));
};

// Claude adds a memory while the file is open in the tab.
{
  const file = join(memory, "MEMORY.md");
  writeFileSync(file, "- one\n");
  const opened = await open("/p/memory?name=MEMORY.md");
  writeFileSync(file, "- one\n- added by Claude\n");

  /** Save the text over the file as it was at `mtime`. */
  const save = (mtime: unknown) =>
    send("PUT", "/p/memory", JSON.stringify({ name: "MEMORY.md", text: "- mine\n", mtime }));

  await assert.rejects(save(opened.mtime), "the save is refused");
  assert.equal(readFileSync(file, "utf8"), "- one\n- added by Claude\n", "and Claude's line stays");

  const again = await open("/p/memory?name=MEMORY.md");
  const saved = await save(again.mtime);
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(file, "utf8"), "- mine\n");
  // The answer carries the file's new time, so the next save from the same editor goes through.
  assert.equal((await save(objectOf(parseJson(saved.text)).mtime)).status, 200);

  const gone = await send("DELETE", "/p/memory?name=MEMORY.md");
  assert.equal(gone.status, 200);
  assert.ok(!existsSync(file) && !existsSync(`${file}.bak`), "a deleted memory leaves no copy");
}

// A file past 64 KB opens, so it has to save.
{
  const text = `${"x".repeat(100_000)}\n`;

  for (const [name, path] of [
    ["instructions", join(cwd, "CLAUDE.md")],
    ["skills", join(home, "skills", "big", "SKILL.md")],
  ] as const) {
    writeFileSync(path, text);
    const opened = await open(`/p/${name}/file?path=${encodeURIComponent(path)}`);

    const saved = await send(
      "PUT",
      `/p/${name}/file`,
      JSON.stringify({ path, text: `${text}more\n`, mtime: opened.mtime }),
    );

    assert.equal(saved.status, 200, saved.text);
    assert.equal(readFileSync(path, "utf8"), `${text}more\n`);
  }
}

console.log("files route ok");

process.exit(0);
