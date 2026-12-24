// Offline self-check: bun src/box-folders.test.ts. The folder rules as pure functions, then through
// the routes with a fake `ssh` first on PATH that runs its script here under a temporary HOME. That
// part needs a POSIX shell, so Windows stops before it.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { mappedFolder, remoteCwdFor, setFolderRules } from "./adapter/config.js";
import { projectDirName } from "./adapter/transcript-watch.js";
import { folderOn, netMounts, suggestRules, validateFolderRules } from "./box-folders.js";
import { transcriptDirName } from "./remote-fs.js";
import { validateSshBoxes } from "./sessions.js";
import { fakeDsh } from "./test-dsh.js";
import { tempDir } from "./test-tmp.js";

{
  const rules = [
    { here: "/mnt/nas/code", there: "/srv/code/" },
    { here: "/mnt/nas/code/big", there: "/fast/big" },
    { here: String.raw`Z:\code`, there: "/mnt/code" },
    { here: String.raw`\\nas\Share`, there: "/mnt/share" },
    { here: "Y:\\", there: "/" },
  ];

  assert.equal(folderOn(rules, "/mnt/nas/code"), "/srv/code");
  assert.equal(folderOn(rules, "/mnt/nas/code/App/x"), "/srv/code/App/x");
  assert.equal(folderOn(rules, "/mnt/nas/code/big/a"), "/fast/big/a", "the deepest rule wins");
  assert.equal(folderOn(rules, "/mnt/nas/codex"), undefined, "a longer name is another folder");
  assert.equal(folderOn(rules, "/mnt/nas"), undefined);
  assert.equal(folderOn(rules, String.raw`z:\Code\App`), "/mnt/code/App", "case below is kept");
  assert.equal(folderOn(rules, "Z:/code/app"), "/mnt/code/app");
  assert.equal(folderOn(rules, String.raw`\\NAS\share\a b`), "/mnt/share/a b");
  assert.equal(folderOn(rules, "Y:\\"), "/", "a drive's root on the box's root");
  assert.equal(folderOn(rules, String.raw`Y:\etc`), "/etc");
  assert.equal(
    folderOn([{ here: String.raw`C:\İx`, there: "/s" }], String.raw`C:\İx\proj`),
    "/s/proj",
  );
  assert.equal(folderOn([], "/x"), undefined);
}

{
  const ok = (here: string, there: string) =>
    validateFolderRules([{ here, there }]).error === undefined;

  assert.ok(ok("/a", "/b") && ok("Z:\\", "/b") && ok("Z:", "/b") && ok(String.raw`\\nas\s`, "/b"));
  assert.ok(!ok("a", "/b") && !ok("/a", "~/b") && !ok("/a", "/b\nrm") && !ok("", "/b"));
  assert.ok(validateFolderRules("x").error);
  assert.ok(
    validateFolderRules([
      { here: "/a", there: "/b" },
      { here: "/a/", there: "/c" },
    ]).error,
  );
  assert.deepEqual(validateSshBoxes([{ name: "n", host: "h", folders: [] }]).boxes, [
    { name: "n", host: "h" },
  ]);
}

{
  const linux = `/dev/sda1 on / type ext4 (rw,relatime)
10.0.0.9:/volume1/data on /mnt/nas/data type nfs (rw,vers=3)
//me@nas/Code on /mnt/code dir type cifs (rw)
sam@nova:/srv/app on /home/me/app type fuse.sshfs (rw,nosuid)
sam@nova: on /home/me/nova type fuse.sshfs (rw)
portal on /run/user/1000/doc type fuse.portal (rw)`;

  const mac = `//me@nas/code/Sub on /Volumes/code (smbfs, nodev, nosuid)
10.0.0.9:/volume1/data/deep on /Volumes/deep (nfs, nodev)`;

  assert.deepEqual(
    netMounts(linux).map((m) => m.at),
    ["/mnt/nas/data", "/mnt/code dir", "/home/me/app"],
  );

  const pc = { mounts: netMounts(linux), names: new Set(["10.0.0.5"]) };
  const box = { mounts: netMounts(mac), names: new Set(["nova"]) };

  assert.deepEqual(suggestRules(pc, box), [
    { here: "/mnt/nas/data/deep", there: "/Volumes/deep" },
    { here: "/mnt/code dir/Sub", there: "/Volumes/code" },
    { here: "/home/me/app", there: "/srv/app" },
  ]);

  const served = netMounts("10.0.0.5:/home/me/src on /mnt/src type nfs4 (rw)");
  assert.deepEqual(suggestRules(pc, { mounts: served, names: new Set() }), [
    { here: "/home/me/src", there: "/mnt/src" },
  ]);
  assert.deepEqual(suggestRules(pc, { ...pc, names: new Set() }), [], "same path needs no rule");
}

console.log("folder rules ok");

if (process.platform === "win32") {
  console.log("box-folders routes skipped: the fake ssh needs a POSIX shell");
  process.exit(0);
}

const root = realpathSync(tempDir("omc-box-folders-"));
const farHome = join(root, "farhome");
const far = join(root, "srv", "code");
const here = join(root, "here", "code");
const bin = join(root, "bin");

for (const dir of [farHome, join(far, "app"), here, bin]) {
  mkdirSync(dir, { recursive: true });
}

mkdirSync(join(root, "here", "other"));

symlinkSync(here, join(root, "link"));

writeFileSync(
  join(bin, "ssh"),
  `#!/bin/sh\nfor last; do :; done\nHOME='${farHome}' exec sh -c "$last"\n`,
);

chmodSync(join(bin, "ssh"), 0o755);

process.env.PATH = `${bin}${delimiter}${process.env.PATH ?? ""}`;

const dsh = fakeDsh(join(root, "dsh"));
const app = join(here, "app");
const other = join(root, "here", "other");

for (const cwd of [app, other]) {
  dsh.writeLog(dsh.sessionId(cwd), cwd, []);
}

const routes = await dsh.routes({
  sshBoxesPath: join(root, "ssh-boxes.json"),
  onSshBoxes: setFolderRules,
  sshHost: "far",
});

const base = "/dsh-oh-my-claude";

const put = (boxes: Array<object>) =>
  routes.respond("PUT", `${base}/ssh-boxes`, JSON.stringify({ boxes }));

const change = (body: object, host = "far") =>
  routes.respond("PUT", `${base}/box-folders`, JSON.stringify({ host, ...body }));

const saveSettings = (cwd: string) =>
  routes.respond("PUT", `${base}/settings`, JSON.stringify({ cwd, scope: "project", text: "{}" }));

{
  assert.equal((await saveSettings(app)).status, 400, "no rule: the box was told of no folder");

  await put([{ name: "far", host: "far" }]);
  symlinkSync(far, join(root, "farlink"));

  const typed = { here: join(root, "link"), there: `${join(root, "farlink")}/app/..` };
  const saved = await change({ add: typed });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.folders, [{ here, there: far }], "both saved by their real path");
  assert.equal(mappedFolder("far", app), join(far, "app"));
  assert.equal(remoteCwdFor("far", app), join(far, "app"));
  assert.equal(remoteCwdFor("elsewhere", app), app, "a rule is for its own box");
  assert.equal(remoteCwdFor("far", other), other);

  await put([
    { name: "far", host: "far", folders: [] },
    { name: "second", host: "two" },
  ]);
  assert.equal(mappedFolder("far", app), join(far, "app"), "a box list never touches the rules");

  // A box added while the folder is being looked up is still there afterwards.
  const slow = change({ add: { here: other, there: farHome } });
  await put([
    { name: "far", host: "far" },
    { name: "second", host: "two" },
    { name: "third", host: "three" },
  ]);
  assert.equal((await slow).status, 200);
  const listed = await routes.respond("GET", `${base}/ssh-boxes`);
  assert.match(JSON.stringify(listed.body), /three/);
  assert.equal((await change({ remove: other })).status, 200);

  // Two tabs at once, and a box removed while its folder is being looked up.
  const [one, two] = [join(root, "here", "one"), join(root, "here", "two")];
  mkdirSync(one);
  mkdirSync(two);

  const both = await Promise.all(
    [one, two].map((dir) => change({ add: { here: dir, there: farHome } })),
  );

  assert.deepEqual(
    both.map((r) => r.status),
    [200, 200],
  );
  assert.ok(mappedFolder("far", one) && mappedFolder("far", two), "neither save lost the other");
  await Promise.all([one, two].map((dir) => change({ remove: dir })));
  assert.equal(mappedFolder("far", one) ?? mappedFolder("far", two), undefined);

  const late = change({ add: { here: one, there: farHome } }, "three");
  await put([
    { name: "far", host: "far" },
    { name: "second", host: "two" },
  ]);
  assert.equal((await late).status, 400, "its box is gone");
  assert.doesNotMatch(
    JSON.stringify((await routes.respond("GET", `${base}/ssh-boxes`)).body),
    /three/,
    "and does not come back",
  );
  assert.equal(mappedFolder("far", other), undefined);

  for (const add of [
    typed,
    { here, there: "/nope" },
    { here: "/nope", there: far },
    { here: "x" },
  ]) {
    assert.equal((await change({ add })).status, 400, JSON.stringify(add));
  }

  assert.equal(
    (await change({ add: typed }, "elsewhere")).status,
    400,
    "only a saved box is asked",
  );
  assert.equal(mappedFolder("far", app), join(far, "app"), "a refused save changes nothing");
  console.log("saving folder rules ok");
}

{
  assert.equal((await saveSettings(app)).status, 200);
  assert.ok(existsSync(join(far, "app", ".claude", "settings.json")), "written on the box");
  assert.ok(!existsSync(join(app, ".claude")), "and not here");
  assert.equal((await saveSettings(other)).status, 400, "a folder outside the rule is refused");
  assert.ok(!existsSync(join(farHome, ".claude", "settings.json")));
  console.log("panels follow the rule ok");
}

{
  const projects = join(farHome, ".claude", "projects");
  const box = { sshHost: "far" };
  const [home, moved] = [projectDirName(farHome), projectDirName(join(far, "app"))];
  mkdirSync(join(projects, home), { recursive: true });
  mkdirSync(join(projects, moved), { recursive: true });
  writeFileSync(join(projects, home, "old.jsonl"), "");
  writeFileSync(join(projects, moved, "new.jsonl"), "");

  assert.equal(await transcriptDirName(box, projects, moved, ["new"]), moved);
  assert.equal(
    await transcriptDirName(box, projects, moved, ["old", "x"]),
    home,
    "a chat from before the rule is still found",
  );
  assert.equal(await transcriptDirName(box, projects, moved, ["later"]), moved);
  writeFileSync(join(projects, home, "later.jsonl"), "");
  assert.equal(
    await transcriptDirName(box, projects, moved, ["later"]),
    home,
    "a miss is not kept",
  );
  writeFileSync(join(projects, moved, "old.jsonl"), "");
  assert.equal(await transcriptDirName(box, projects, moved, ["old", "x"]), moved, "its own first");
  assert.equal(await transcriptDirName({}, projects, moved, ["old"]), moved, "this PC never looks");
  console.log("transcripts from before a rule ok");
}

{
  await change({ remove: here });
  assert.equal(mappedFolder("far", app), undefined, "removed");
  const asked = await routes.respond("GET", `${base}/box-folders?host=far`);
  assert.equal(asked.status, 200);
  assert.ok(Array.isArray(asked.body.suggestions));
  assert.equal((await routes.respond("GET", `${base}/box-folders?host=nope`)).status, 400);
  console.log("suggestions route ok");
}

console.log("box-folders ok");
