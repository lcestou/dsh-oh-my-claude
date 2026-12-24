// Offline self-check: bun src/box-missing-folder.test.ts. A remote workspace whose folder is not on
// its box, through a fake `ssh` first on PATH that runs its script here under a temporary HOME. That
// needs a POSIX shell, so Windows skips the file and the Linux run is its guard.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { projectDirName } from "./adapter/transcript-watch.js";
import { serverText, setClientLocale } from "./locale.js";
import { fakeDsh } from "./test-dsh.js";
import { tempDir } from "./test-tmp.js";

if (process.platform === "win32") {
  console.log("box-missing-folder skipped: the fake ssh needs a POSIX shell");
  process.exit(0);
}

const root = tempDir("omc-missing-folder-");
const farHome = join(root, "farhome");
const farApp = join(root, "srv", "app");
const gone = join(root, "srv", "gone");
const bin = join(root, "bin");

mkdirSync(farHome);

mkdirSync(farApp, { recursive: true });

mkdirSync(bin);

writeFileSync(
  join(bin, "ssh"),
  `#!/bin/sh\nfor last; do :; done\nHOME='${farHome}' exec sh -c "$last"\n`,
);

chmodSync(join(bin, "ssh"), 0o755);

process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;

/** Makes the workspace list slow to read, so the first request below arrives before it is in: a
 *  route has to wait for the list, or the save goes to the placeholder on this computer. */
const LIST_PADDING = 16 * 1024 * 1024;

const remoteWorkspacesPath = join(root, "remote-workspaces.json");

writeFileSync(
  remoteWorkspacesPath,
  JSON.stringify([
    { name: "gone", host: "far", remoteCwd: gone, path: "/stand-in", workspaceId: "w1" },
    { name: "app", host: "far", remoteCwd: farApp, path: "/stand-in-2", workspaceId: "w2" },
  ]) + " ".repeat(LIST_PADDING),
);

const dsh = fakeDsh(join(root, "dsh"));

for (const cwd of ["/stand-in", "/stand-in-2"]) {
  dsh.writeLog(dsh.sessionId(cwd), cwd, []);
}

const routes = await dsh.routes({
  remoteWorkspacesPath,
  instanceForHost: (host) => ({ configDir: join(root, "claude"), sshHost: host }),
});

const base = "/dsh-oh-my-claude";

const create = (cwd: string) =>
  routes.respond(
    "POST",
    `${base}/skills/create`,
    JSON.stringify({ cwd, scope: "project", name: "my-skill" }),
  );

const save = (cwd: string, scope: string) =>
  routes.respond("PUT", `${base}/settings`, JSON.stringify({ cwd, scope, text: "{}" }));

{
  assert.equal((await create("/stand-in-2")).status, 200);
  assert.equal((await save("/stand-in-2", "project")).status, 200);
  assert.equal((await save("/stand-in-2", "local")).status, 200);
  assert.ok(existsSync(join(farApp, ".claude", "skills", "my-skill", "SKILL.md")));
  assert.ok(existsSync(join(farApp, ".claude", "settings.json")));
  assert.ok(existsSync(join(farApp, ".claude", "settings.local.json")));
  console.log("project writes to a workspace folder ok");
}

{
  const refused = serverText("workspaceFolderMissing", { folder: gone, host: "far" });

  for (const answer of [
    await create("/stand-in"),
    await save("/stand-in", "project"),
    await save("/stand-in", "local"),
  ]) {
    assert.equal(answer.status, 400, JSON.stringify(answer.body));
    assert.equal(answer.body.error, refused);
  }

  setClientLocale("zh");
  const chinese = await save("/stand-in", "project");
  const inChinese = serverText("workspaceFolderMissing", { folder: gone, host: "far" });
  setClientLocale(undefined);
  assert.notEqual(inChinese, refused);
  assert.equal(chinese.body.error, inChinese, "the refusal follows the language on screen");

  assert.ok(!existsSync(join(farHome, ".claude")), "nothing among the user's own files");
  assert.ok(!existsSync(gone), "nor was the folder made");
  console.log("project writes to a missing workspace folder refused ok");
}

{
  const saved = await save("/stand-in", "user");
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const memory = await routes.respond(
    "GET",
    `${base}/memory?cwd=${encodeURIComponent("/stand-in")}`,
  );

  assert.equal(
    memory.body.dir,
    join(farHome, ".claude", "projects", projectDirName(farHome), "memory"),
    "a read still uses the box's home, where Claude runs",
  );
  console.log("user settings and reads with a missing folder ok");
}

console.log("box-missing-folder ok");
