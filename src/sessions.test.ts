// Offline self-check: node src/sessions.test.js. No CLI, no network.
import assert from "node:assert/strict";
import type { Row } from "./session-repair.js";
import { execFileSync } from "node:child_process";
import {
  access,
  appendFile,
  chmod,
  mkdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FetchLike, RouteHost } from "./sessions.js";
import {
  boxMemoryDirSet,
  dshSessionsFor,
  failureText,
  openTranscriptOnce,
  createVersion,
  probeBox,
  cappedText,
  readPickerSettings,
  readRemoteWorkspaces,
  readSshBoxes,
  syncRemoteWorkspaces,
  registerSessionRoutes,
  withoutSubagents,
  slugForDir,
  settingsScopePath,
  isWindowsPathCommand,
  validCwd,
  isSettingsScope,
  SETTINGS_SCOPES,
  SSH_TRANSCRIPT_LISTER,
  readHints,
  knownCwd,
  sessionCwd,
  SESSION_INDEX_MS,
  addToSessionList,
  cachedSessionList,
  forgetSessionList,
  warmSessionLists,
} from "./sessions.js";
import { listedFileCount, storedHolds } from "./transcript.js";
import { pathRuns } from "./routes/transcripts.js";
import {
  resetSearchCacheLoad,
  saveSearchCache,
  searchCache,
  searchFill,
  searchSavePending,
} from "./search-cache.js";
import { projectDirName } from "./adapter.js";
import { managedDir } from "./instructions.js";
import type {
  FallbackRecord,
  LiveTurn,
  McpStatusReply,
  PermissionReadoutReply,
} from "./adapter.js";
import type { TurnRecord } from "./adapter/turn.js";
import { tempDir } from "./test-tmp.js";
import {
  fakePluginContext,
  fakeRouteHost,
  fakeSession,
  fakeWorkspace,
  notFaked,
  rowsOf,
  serveRoutes,
} from "./test-context.js";
import type { RouteHandler } from "./test-context.js";
import { asSessionId } from "./dsh.js";
import { setClientLocale } from "./locale.js";
import type {
  JsonValue,
  SessionEvent,
  SessionHeader,
  SessionId,
  SessionPersistence,
} from "./dsh.js";

// A failed command is reported by program name: node's own message quotes the whole command line,
// which for `tailscale up` holds the key and for `claude mcp add-json` the server's tokens.
{
  const line = "Command failed: sh -c tailscale up --auth-key 'k-1'";

  assert.equal(
    failureText("sh", { message: line, code: 1, killed: false }, ""),
    "Command failed: sh",
  );
  assert.equal(
    failureText("sh", { message: line, code: null, killed: true }, "\n"),
    "Command failed: sh (timed out)",
  );
  assert.equal(failureText("sh", { message: line, code: 1 }, "bad key\n"), "bad key");
  assert.equal(
    failureText("nope", { message: "spawn nope ENOENT", code: "ENOENT" }, ""),
    "spawn nope ENOENT",
  );
}

// probeBox forwards init.method and init.body, plus content-type when body is set. Fake fetch, no network.
{
  const calls: Array<[string, Parameters<FetchLike>[1] & { method?: string; body?: string }]> = [];

  // A fake for tests: the reply fields probeBox reads.
  const res = (
    status: number,
    headers: Record<string, string> = {},
    body: Record<string, unknown> = {},
  ) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

  // A fake for tests: the reply fields probeBox reads.
  const fakeFetch: FetchLike = async (u, init) => {
    calls.push([u, init]);

    if (u === "http://box/dsh-oh-my-claude/settings") {
      return res(
        200,
        {},
        { path: "~/.claude/settings.json", exists: true, text: "{}\n", mtime: 1 },
      );
    }

    throw new Error("unexpected call to " + u);
  };

  const result = await probeBox({ name: "box", url: "http://box" }, fakeFetch, "settings", {
    method: "PUT",
    body: JSON.stringify({ text: "{}\n" }),
  });

  assert.equal(result.ok, true);
  const lastCall = calls.at(-1)!;
  const url = lastCall[0];
  const init = lastCall[1];
  assert.equal(url, "http://box/dsh-oh-my-claude/settings");
  assert.equal(init?.method, "PUT");
  assert.equal(init?.body, JSON.stringify({ text: "{}\n" }));
  assert.equal(init?.headers?.["content-type"], "application/json");
}

// probeBox without init still works unchanged (existing callers).
{
  const calls: Array<string> = [];

  // A fake for tests: the reply fields probeBox reads.
  const fakeFetch: FetchLike = async (u) => {
    calls.push(u);

    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: async () => ({ host: "x" }),
      text: async () => JSON.stringify({ host: "x" }),
    };
  };

  await probeBox({ name: "b", url: "http://b" }, fakeFetch);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], "http://b/dsh-oh-my-claude/status");
}

// probeBox reads a reply through a 16 MB cap: an endless or huge stream is refused with a clear
// error and cancelled, never read whole into memory.
{
  let pulled = 0;
  let cancelled = false;

  const endless = new ReadableStream<Uint8Array>({
    pull: (c) => {
      pulled += 1;
      c.enqueue(new Uint8Array(1024 * 1024).fill(32));
    },
    cancel: () => void (cancelled = true),
  });

  // A fake for tests; only the status route is asked.
  const fakeFetch: FetchLike = async () => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    json: async () => ({}),
    text: async () => "",
    body: endless,
  });

  const result = await probeBox({ name: "b", url: "http://b" }, fakeFetch);

  assert.equal(result.ok, false);
  assert.match(result.error, /larger than 16 MB/);
  assert.ok(cancelled, "the rest of the stream is cancelled");
  assert.ok(pulled <= 18, `stopped near the cap, pulled ${pulled} chunks`);
  // A real-sized stream still reads whole.
  const small = new Response(JSON.stringify({ host: "x" })).body;
  assert.deepEqual(JSON.parse(await cappedText({ text: async () => "", body: small })), {
    host: "x",
  });
  await assert.rejects(cappedText({ text: async () => "x".repeat(11) }, 10), /larger than/);
}

// Boxes settings routes: 400 when url param missing, 404 when box not found.
{
  const tmp = tempDir("dsh-sessions-test-");
  const boxesPath = join(tmp, "boxes.json");
  // Two remote workspaces: the placeholder dirs dsh stores, and the real paths on their boxes.
  const localWorkspace = join(tmp, "remote-workspaces", "wsbox__app");
  const sshWorkspace = join(tmp, "remote-workspaces", "sshbox__app");
  // A session opened below a repository's root, for the scopes the CLI keys by repository.
  const repo = join(tmp, "repo");
  const repoSub = join(repo, "packages", "app");
  await mkdir(join(repo, ".git"), { recursive: true });
  await mkdir(repoSub, { recursive: true });
  const remoteWorkspacesPath = join(tmp, "remote-workspaces.json");
  await writeFile(
    remoteWorkspacesPath,
    JSON.stringify([
      {
        name: "app",
        host: "wsbox",
        remoteCwd: "/srv/app",
        path: localWorkspace,
        workspaceId: "w-ws",
      },
      {
        name: "far",
        host: "sshbox",
        remoteCwd: "/srv/far",
        path: sshWorkspace,
        workspaceId: "w-ssh",
      },
    ]),
    "utf8",
  );
  await writeFile(
    boxesPath,
    JSON.stringify(
      [
        { name: "a", url: "http://a" },
        { name: "b", url: "http://b" },
      ],
      null,
      2,
    ) + "\n",
    "utf8",
  );

  // A session with a dsh log as well as a transcript. The log holds a message sent mid-turn that
  // the transcript has no user row for; the transcript holds an image prompt with the plugin's note.
  const DSH_SID = "session-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  // A session whose transcript is gone: a repair moved it aside, or the CLI never wrote one.
  const NO_TRANSCRIPT_SID = "session-cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee";

  const typed = (seq: number, kind: string, text: string): SessionEvent => ({
    type: "user/message",
    seq,
    time: seq,
    data: { source: { kind }, content: [{ type: "text", text }] },
  });

  const dshLog = [
    typed(0, "user", "look at this"),
    typed(1, "user", "sent while busy"),
    typed(2, "subagent-settled", "Background subagent x finished"),
  ];

  const routes = fakeRouteHost({
    // The instructions routes only answer for a directory a dsh session is open in, so the
    // fake registry has to know the one the assertions below use.
    persisted: [
      { id: "sid1", cwd: "/work/app" },
      { id: DSH_SID, cwd: "/work/app" },
      { id: "sid2", cwd: localWorkspace },
      { id: "sid3", cwd: sshWorkspace },
      { id: "sid4", cwd: repoSub },
    ],
    logs: { [DSH_SID]: dshLog, [NO_TRANSCRIPT_SID]: [typed(0, "user", "only in the log")] },
  });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    remoteWorkspacesPath,
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    // A dsh id maps to a transcript id of its own, as `claudeSessionId` hashes one on a real box.
    claudeIdOf: (id: string) => id.replace(/^session-/, ""),
    configDir: join(tmp, "claude"),
    boxesPath,
    importedDir: join(tmp, "imported"),
    instanceFor: (provider) =>
      provider === "claude-code-other"
        ? { configDir: join(tmp, "other") }
        : provider === "claude-code-box"
          ? { configDir: join(tmp, "box"), sshHost: "box" }
          : undefined,
    // The workspace's box, found by hostname. `wsbox` is deliberately mounted without an sshHost so
    // the reads below stay offline; `sshbox` carries one, which is what the refusals hang on.
    instanceForHost: (host) =>
      host === "wsbox"
        ? { configDir: join(tmp, "wsbox") }
        : { configDir: join(tmp, "box"), sshHost: host },
    rewind: async (sid, uuid, dryRun) => ({ ok: true, dryRun, canRewind: true }),
    settingsPath: join(tmp, "claude", "settings.json"),
  });
  assert.ok(routes.handler());

  const { origin, send } = await serveRoutes(routes.handler);

  /** One request to the routes, its body parsed as JSON. */
  const respond = async (method: string, url: string, body?: string) => {
    const parsed: RouteReply["body"] = JSON.parse((await send(method, url, body)).text);

    return parsed;
  };

  // 400: missing url param
  let r = await respond("GET", "/dsh-oh-my-claude/boxes/settings");
  assert.equal(r.error, "url parameter required");

  // 404: unknown box url
  r = await respond("GET", "/dsh-oh-my-claude/boxes/settings?url=http://z");
  assert.match(String(r.error), /^This box is not in the list/);

  // Memory routes: list, read, write, delete under <project dir>/memory; names are bare .md files.
  const cwd = "/work/app";
  const mem = `/dsh-oh-my-claude/memory?cwd=${encodeURIComponent(cwd)}`;
  r = await respond("GET", "/dsh-oh-my-claude/memory");
  assert.equal(r.error, "cwd must be a directory a dsh session is open in");
  r = await respond("GET", "/dsh-oh-my-claude/memory?cwd=%2Fsomewhere%2Felse");
  assert.equal(
    r.error,
    "cwd must be a directory a dsh session is open in",
    "memory reads and writes are gated on an open session, like every other file route",
  );
  r = await respond("GET", mem);
  assert.deepEqual(r.files, [], "no memory dir lists empty");
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/memory",
    JSON.stringify({ cwd, name: "../x.md", text: "" }),
  );
  assert.equal(r.error, "name must be a .md file");
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/memory",
    JSON.stringify({ cwd, name: "a.md", text: "---\ndescription: fact a\n---\nA" }),
  );
  assert.equal(r.ok, true);
  r = await respond("GET", mem);
  assert.equal(r.files[0].name, "a.md");
  assert.equal(r.files[0].summary, "fact a");
  r = await respond("GET", `${mem}&name=a.md`);
  // Writes go through `remote-fs`, which ends every file it writes with a newline.
  assert.equal(r.text, "---\ndescription: fact a\n---\nA\n");
  r = await respond("DELETE", `${mem}&name=a.md`);
  assert.equal(r.ok, true);
  r = await respond("GET", `${mem}&name=a.md`);
  assert.equal(r.error, "not found");

  // Memory follows the session's own mount: a save from a session on another box lands in that
  // box's project dir, and this box's list never shows it.
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/memory?provider=claude-code-other",
    JSON.stringify({ cwd, name: "b.md", text: "---\ndescription: fact b\n---\nB\n" }),
  );
  assert.equal(r.ok, true);
  r = await respond("GET", `${mem}&provider=claude-code-other`);
  assert.deepEqual(
    rowsOf(r.files, { name: "string" }).map((f) => f.name),
    ["b.md"],
    "the other box lists its own memories",
  );
  assert.equal(
    await readFile(join(tmp, "other", "projects", projectDirName(cwd), "memory", "b.md"), "utf8"),
    "---\ndescription: fact b\n---\nB\n",
  );
  r = await respond("GET", mem);
  assert.deepEqual(r.files, [], "this box did not gain the other box's memory");
  assert.equal(r.dir, join(tmp, "claude", "projects", projectDirName(cwd), "memory"));

  // `autoMemoryDirectory` in the user settings moves the memory dir, `~/` and all; a value that is
  // not an absolute path is ignored, the way the CLI ignores it.
  const memorySettings = join(tmp, "claude", "settings.json");
  await mkdir(join(tmp, "claude"), { recursive: true });
  await writeFile(memorySettings, JSON.stringify({ autoMemoryDirectory: join(tmp, "moved") }));
  r = await respond("GET", mem);
  assert.equal(r.dir, join(tmp, "moved"));
  await writeFile(memorySettings, JSON.stringify({ autoMemoryDirectory: "~/omc-mem" }));
  r = await respond("GET", mem);
  assert.equal(r.dir, join(homedir(), "omc-mem"));
  await writeFile(memorySettings, JSON.stringify({ autoMemoryDirectory: "relative/dir" }));
  r = await respond("GET", mem);
  assert.equal(r.dir, join(tmp, "claude", "projects", projectDirName(cwd), "memory"));
  await rm(memorySettings);

  // Diagnostics: the tab renders on `ok`, so a reply without it reads as the failure shape and
  // draws an empty error line. Assert the flag is there, not only that the fields are.
  r = await respond("GET", `/dsh-oh-my-claude/diagnostics?cwd=${encodeURIComponent(cwd)}`);
  assert.equal(r.ok, true, "diagnostics reply must carry ok");
  assert.ok(r.runtime, "diagnostics reply carries a runtime block");
  assert.ok(Array.isArray(r.configFiles), "diagnostics reply carries the config file list");

  // The box a read is about follows the session's own mount, not whichever instance registered the
  // routes: a request naming another provider reads that provider's config dir, and one naming a
  // provider the registry has no adapter for falls back to the registering instance.
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/diagnostics?cwd=${encodeURIComponent(cwd)}&provider=claude-code-other`,
  );
  assert.equal(r.runtime.configDir, join(tmp, "other"), "provider picks its own box");
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/diagnostics?cwd=${encodeURIComponent(cwd)}&provider=claude-code-gone`,
  );
  assert.equal(r.runtime.configDir, join(tmp, "claude"), "unknown provider falls back");

  // The CLAUDE.md list follows the same mount: the user-scope file it names is the one in that
  // box's config dir, so the tab never offers this PC's file for a session running elsewhere.
  for (const dir of ["other", "claude"]) {
    await mkdir(join(tmp, dir), { recursive: true });
  }

  await writeFile(join(tmp, "other", "CLAUDE.md"), "# other box\n");
  await writeFile(join(tmp, "claude", "CLAUDE.md"), "# this box\n");

  const userFiles = async (at: string, provider: string): Promise<Array<string>> => {
    const reply = await respond(
      "GET",
      `/dsh-oh-my-claude/instructions?cwd=${encodeURIComponent(at)}&provider=${provider}`,
    );

    return rowsOf(reply.files, { kind: "string", path: "string" })
      .filter((f) => f.kind === "User")
      .map((f) => f.path);
  };

  assert.deepEqual(
    await userFiles(cwd, "claude-code-other"),
    [join(tmp, "other", "CLAUDE.md")],
    "the instructions list reads the named box's user file",
  );
  assert.deepEqual(
    await userFiles(cwd, "claude-code-gone"),
    [join(tmp, "claude", "CLAUDE.md")],
    "an unknown provider falls back to the registering instance",
  );

  // A mutation names its box the same way a read does. The CLI verbs behind these routes run this
  // instance's binary against this instance's config dir, so on an ssh box they would change this PC
  // while the roster beside them still reported the box: refuse rather than write the wrong machine.
  const onBox = "provider=claude-code-box";

  for (const [path, body, what] of [
    ["/plugins/toggle", { session: "sid1", scope: "user", key: "p@m" }, "plugin changes"],
    ["/plugins/uninstall", { session: "sid1", scope: "user", key: "p@m" }, "plugin changes"],
    [
      "/plugins/marketplace/add",
      { session: "sid1", scope: "user", source: "o/r" },
      "plugin changes",
    ],
    [
      "/plugins/marketplace/remove",
      { session: "sid1", scope: "user", name: "m" },
      "plugin changes",
    ],
    ["/mcp-servers/remove", { session: "sid1", name: "srv" }, "MCP server changes"],
    ["/mcp-servers/remove", { session: "sid1", name: "my.server" }, "MCP server changes"],
    [
      "/mcp-servers/add",
      { session: "sid1", name: "srv", scope: "user", transport: "stdio", command: "x" },
      "MCP server changes",
    ],
  ] as const) {
    r = await respond("POST", `/dsh-oh-my-claude${path}?${onBox}`, JSON.stringify(body));
    assert.equal(r.error, `${what} do not reach an SSH box yet`, `${path} refuses an ssh box`);

    setClientLocale("zh");
    r = await respond("POST", `/dsh-oh-my-claude${path}?${onBox}`, JSON.stringify(body));
    setClientLocale(undefined);
    assert.match(String(r.error), /SSH 主机/, `${path} refuses in the page's language`);
  }

  // A remote workspace's files are on its box under the real remote path, whichever model the
  // session runs. Every cwd-scoped read follows the workspace, not the `?provider=` beside it:
  // before this, a session on a remote workspace listed this PC's memories and CLAUDE.md files,
  // under a project dir slugged from the empty placeholder directory.
  const wsMem = `/dsh-oh-my-claude/memory?cwd=${encodeURIComponent(localWorkspace)}`;
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/memory",
    JSON.stringify({
      cwd: localWorkspace,
      name: "w.md",
      text: "---\ndescription: on the box\n---\nW",
    }),
  );
  assert.equal(r.ok, true);
  assert.equal(
    await readFile(
      join(tmp, "wsbox", "projects", projectDirName("/srv/app"), "memory", "w.md"),
      "utf8",
    ),
    "---\ndescription: on the box\n---\nW\n",
    "the write lands on the workspace's box, under the remote path",
  );
  r = await respond("GET", `${wsMem}&provider=claude-code-other`);
  assert.deepEqual(
    rowsOf(r.files, { name: "string" }).map((f) => f.name),
    ["w.md"],
    "another model selected does not move the workspace's memories",
  );
  await mkdir(join(tmp, "wsbox"), { recursive: true });
  await writeFile(join(tmp, "wsbox", "CLAUDE.md"), "# ws box\n");
  assert.deepEqual(
    await userFiles(localWorkspace, "claude-code-other"),
    [join(tmp, "wsbox", "CLAUDE.md")],
    "the instructions list reads the workspace box's user file, not the selected model's",
  );
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/diagnostics?cwd=${encodeURIComponent(localWorkspace)}`,
  );
  assert.equal(r.runtime.configDir, join(tmp, "wsbox"), "diagnostics report the workspace's box");

  // And a mutation for a workspace on a real ssh box is refused the same way a session on that
  // box's model is: without the cwd check it would have run the verb here, against a placeholder.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/plugins/toggle",
    JSON.stringify({ session: "sid3", scope: "user", key: "p@m" }),
  );
  assert.equal(
    r.error,
    "plugin changes do not reach an SSH box yet",
    "a remote workspace refuses a plugin change with no provider named at all",
  );

  // Export and import. An imported transcript lands in the plugin's own store, keeps the id its
  // records carry while that is free, and downloads back byte for byte.
  const transcript =
    JSON.stringify({
      type: "user",
      uuid: "i-1",
      sessionId: "11111111-2222-3333-4444-555555555555",
      cwd,
      timestamp: "2026-09-06T10:00:00Z",
      message: { role: "user", content: [{ type: "text", text: "imported prompt" }] },
    }) +
    "\n" +
    JSON.stringify({
      type: "assistant",
      uuid: "i-2",
      timestamp: "2026-09-06T10:00:01Z",
      message: { id: "m9", role: "assistant", content: [{ type: "text", text: "imported reply" }] },
    }) +
    "\n";

  r = await respond("POST", "/dsh-oh-my-claude/import", JSON.stringify({ text: "not jsonl" }));
  assert.equal(r.error, "not a Claude Code transcript", "a file with no turn is refused");
  r = await respond("POST", "/dsh-oh-my-claude/import", JSON.stringify({ text: transcript }));
  assert.equal(r.id, "11111111-2222-3333-4444-555555555555", "a free id is kept");
  assert.equal(r.turns, 1);

  const again = await respond(
    "POST",
    "/dsh-oh-my-claude/import",
    JSON.stringify({ text: transcript }),
  );

  assert.notEqual(again.id, r.id, "a second copy takes a fresh id rather than overwriting");
  r = await respond("GET", "/dsh-oh-my-claude/sessions?all=1");

  const row = rowsOf(r.sessions, { id: "string", imported: "boolean?" }).find(
    (x) => x.id === "11111111-2222-3333-4444-555555555555",
  );

  assert.equal(row?.imported, true, "the merged list shows it, marked as imported");

  const { text: file } = await send(
    "GET",
    "/dsh-oh-my-claude/transcript?id=11111111-2222-3333-4444-555555555555",
  );

  assert.equal(file, transcript, "the download is the file as it sits on disk");
  r = await respond("GET", "/dsh-oh-my-claude/transcript?id=00000000-0000-0000-0000-000000000000");
  assert.equal(r.error, "transcript not found");

  // Longer than one piece, and not valid text at the end: the bytes come as they are. One that opens
  // but cannot be read is still answered with an error.
  const long = Buffer.concat([Buffer.from("设计\r\n".repeat(60_000)), Buffer.from([0xff, 0xe8])]);
  await writeFile(join(tmp, "imported", "33333333-2222-3333-4444-555555555555.jsonl"), long);
  await mkdir(join(tmp, "imported", "44444444-2222-3333-4444-555555555555.jsonl"));

  const down = await globalThis.fetch(
    origin + "/dsh-oh-my-claude/transcript?id=33333333-2222-3333-4444-555555555555",
  );

  assert.equal(down.status, 200);
  assert.equal(down.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
  assert.equal(
    down.headers.get("content-disposition"),
    'attachment; filename="33333333-2222-3333-4444-555555555555.jsonl"',
  );
  assert.equal(down.headers.get("cache-control"), "no-store");
  assert.ok(Buffer.from(await down.arrayBuffer()).equals(long));

  const bad = await globalThis.fetch(
    origin + "/dsh-oh-my-claude/transcript?id=44444444-2222-3333-4444-555555555555",
  );

  assert.equal(bad.status, 500);
  assert.match(await bad.text(), /"error":"EISDIR/);

  // Rewind prompt list: user prompts of the session's transcript, newest first, by uuid.
  await mkdir(join(tmp, "claude", "projects", projectDirName(cwd)), { recursive: true });
  const rw = `/dsh-oh-my-claude/rewind?session=sid1&cwd=${encodeURIComponent(cwd)}`;
  r = await respond("GET", rw);
  assert.deepEqual(r.prompts, [], "no transcript: empty list");
  const line = (o: JsonValue) => JSON.stringify(o) + "\n";
  await writeFile(
    join(tmp, "claude", "projects", projectDirName(cwd), "sid1.jsonl"),
    line({
      type: "user",
      uuid: "u-1",
      timestamp: "2026-09-05T10:00:00Z",
      message: { role: "user", content: [{ type: "text", text: "first prompt" }] },
    }) +
      line({
        type: "assistant",
        uuid: "a-1",
        timestamp: "2026-09-05T10:00:01Z",
        message: { id: "m1", role: "assistant", content: [{ type: "text", text: "reply" }] },
      }) +
      line({
        type: "user",
        uuid: "u-2",
        timestamp: "2026-09-05T10:01:00Z",
        message: { role: "user", content: [{ type: "text", text: "second prompt" }] },
      }) +
      line({
        type: "assistant",
        uuid: "a-2",
        timestamp: "2026-09-05T10:01:01Z",
        message: { id: "m2", role: "assistant", content: [{ type: "text", text: "reply" }] },
      }),
  );
  r = await respond("GET", rw);
  assert.deepEqual(
    rowsOf(r.prompts, { id: "string", text: "string" }).map((p) => [p.id, p.text]),
    [
      ["u-2", "second prompt"],
      ["u-1", "first prompt"],
    ],
  );
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/rewind",
    JSON.stringify({ session: "sid1", uuid: "nope" }),
  );
  assert.equal(r.error, "session and uuid required");

  // A message sent mid-turn, marked when the plugin wrote it, folds as its own exchange: recall
  // walks it, the Rewind tab leaves it out (the CLI holds no user message to rewind to).
  {
    const { typedSteerUuid } = await import("./typed-steers.js");

    await writeFile(
      join(tmp, "claude", "projects", projectDirName(cwd), "steer1.jsonl"),
      line({
        type: "user",
        uuid: "s-1",
        timestamp: "2026-09-05T10:00:00Z",
        message: { role: "user", content: [{ type: "text", text: "start it" }] },
      }) +
        line({
          type: "assistant",
          uuid: "s-a1",
          timestamp: "2026-09-05T10:00:01Z",
          message: {
            id: "sm1",
            role: "assistant",
            content: [{ type: "tool_use", id: "toolu_s1", name: "Bash", input: {} }],
          },
        }) +
        line({
          type: "user",
          uuid: "s-r1",
          timestamp: "2026-09-05T10:00:02Z",
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "toolu_s1", content: "ok" }],
          },
        }) +
        line({
          type: "attachment",
          uuid: "s-q1",
          timestamp: "2026-09-05T10:00:03Z",
          attachment: {
            type: "queued_command",
            prompt: [{ type: "text", text: "sent while it ran" }],
            source_uuid: typedSteerUuid(),
            commandMode: "prompt",
          },
        }) +
        line({
          type: "assistant",
          uuid: "s-a2",
          timestamp: "2026-09-05T10:00:04Z",
          message: { id: "sm2", role: "assistant", content: [{ type: "text", text: "noted" }] },
        }),
    );

    const at = `session=steer1&cwd=${encodeURIComponent(cwd)}`;

    r = await respond("GET", `/dsh-oh-my-claude/rewind?${at}&full=1`);
    assert.deepEqual(
      rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
      ["start it"],
      "Rewind leaves the mid-turn message out",
    );
    r = await respond("GET", `/dsh-oh-my-claude/rewind?${at}&full=1&recall=1`);
    assert.deepEqual(
      rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
      ["sent while it ran", "start it"],
      "recall walks it",
    );
    // Gone again, so the workspace history below reads the transcripts it was written for.
    await rm(join(tmp, "claude", "projects", projectDirName(cwd), "steer1.jsonl"));
  }

  // Rewind and recall on a session that has a dsh log. The Rewind tab (`full=1`) needs each row's
  // transcript uuid, so it reads the transcript even then; recall (`recall=1`) reads the log.
  const sha = "a0e12ac038b85d09989d5303ca1dcfda743a17a89c5798719d8abed067aa3318";
  const note = `[Image "image.png" (sha256:${sha}): the copy shown above is saved at "/x.png" (image/png). Read that path with your file tools when it is needed again.]`;
  await writeFile(
    join(
      tmp,
      "claude",
      "projects",
      projectDirName(cwd),
      "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl",
    ),
    line({
      type: "user",
      uuid: "u-img",
      timestamp: "2026-09-05T10:00:00Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: `look at this\n\n${note}` },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "" } },
        ],
      },
    }) +
      line({
        type: "assistant",
        uuid: "a-img",
        timestamp: "2026-09-05T10:00:01Z",
        message: { id: "m3", role: "assistant", content: [{ type: "text", text: "reply" }] },
      }) +
      // Typed in a terminal on the same session: the transcript has it, the log does not.
      line({
        type: "user",
        uuid: "u-term",
        timestamp: "2026-09-05T10:02:00Z",
        message: { role: "user", content: [{ type: "text", text: "typed in a terminal" }] },
      }) +
      line({
        type: "assistant",
        uuid: "a-term",
        timestamp: "2026-09-05T10:02:01Z",
        message: { id: "m4", role: "assistant", content: [{ type: "text", text: "reply" }] },
      }),
  );
  const at = `session=${DSH_SID}&cwd=${encodeURIComponent(cwd)}`;
  r = await respond("GET", `/dsh-oh-my-claude/rewind?${at}&full=1`);
  assert.deepEqual(
    rowsOf(r.prompts, { id: "string", text: "string" }).map((p) => [p.id, p.text]),
    [
      ["u-term", "typed in a terminal"],
      ["u-img", "look at this\n[image]"],
    ],
    "the Rewind tab keeps its uuids, loses the image note, keeps the [image] marker",
  );
  r = await respond("GET", `/dsh-oh-my-claude/rewind?${at}`);
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["typed in a terminal", "look at this\n[image]"],
    "a Rewind label carries no image note either",
  );
  r = await respond("GET", `/dsh-oh-my-claude/rewind?${at}&full=1&recall=1`);
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["typed in a terminal", "sent while busy", "look at this"],
    "recall reads dsh's log: the mid-turn message is there, the notice is not",
  );
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/rewind?session=sid1&cwd=${encodeURIComponent(cwd)}&full=1&recall=1`,
  );
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["second prompt", "first prompt"],
    "an id with no dsh log falls back to the transcript",
  );
  r = await respond("GET", `/dsh-oh-my-claude/history?${at}&scope=session`);
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["typed in a terminal", "sent while busy", "look at this"],
    "Ctrl+R's session scope reads dsh's log too",
  );

  // The workspace scope reads each transcript a dsh session owns from that session's log, and
  // folds the rest (sid1 has no log). Recall by a bare transcript id, a fresh session's fallback,
  // finds the owning session's log the same way.
  r = await respond("GET", `/dsh-oh-my-claude/history?${at}&scope=workspace`);
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" })
      .map((p) => p.text)
      .toSorted(),
    ["first prompt", "look at this", "second prompt", "sent while busy", "typed in a terminal"],
    "the workspace scope holds the mid-turn message and no image note",
  );
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/rewind?session=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee&cwd=${encodeURIComponent(cwd)}&full=1&recall=1`,
  );
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["typed in a terminal", "sent while busy", "look at this"],
    "a transcript id finds the dsh session that owns it",
  );
  r = await respond(
    "GET",
    `/dsh-oh-my-claude/history?session=${NO_TRANSCRIPT_SID}&cwd=${encodeURIComponent(cwd)}&scope=session`,
  );
  assert.deepEqual(
    rowsOf(r.prompts, { text: "string" }).map((p) => p.text),
    ["only in the log"],
    "a session with a log and no transcript reads its log, not another session's transcript",
  );

  // Workspace search finds a transcript by its text, with grep and without it. An empty PATH
  // makes the grep spawn fail the way it does on a box that has none, and the server narrows the
  // listed transcripts itself; both answers have to be the same session.
  const searched = "11111111-1111-4111-8111-111111111111";
  await writeFile(
    join(tmp, "claude", "projects", projectDirName(cwd), `${searched}.jsonl`),
    line({
      type: "user",
      uuid: "u-s",
      timestamp: "2026-09-05T11:00:00Z",
      message: { role: "user", content: [{ type: "text", text: "find the quokka enclosure" }] },
    }),
  );
  const find = `/dsh-oh-my-claude/search?q=quokka%20enclosure&cwd=${encodeURIComponent(cwd)}`;
  r = await respond("GET", find);
  assert.deepEqual(
    rowsOf(r.hits, { id: "string" }).map((h) => h.id),
    [searched],
  );

  // A transcript an earlier search read answers from its kept records while its mtime and size
  // hold: unreadable now, it is still found, which a fresh read could not do.
  const searchedPath = join(tmp, "claude", "projects", projectDirName(cwd), `${searched}.jsonl`);

  await chmod(searchedPath, 0o000);

  try {
    r = await respond("GET", find);
  } finally {
    await chmod(searchedPath, 0o644);
  }

  assert.deepEqual(
    rowsOf(r.hits, { id: "string" }).map((h) => h.id),
    [searched],
    "kept records answer",
  );

  // A search that read a transcript queues a save; one answered from kept records does not.
  assert.equal(searchSavePending(), true, "the first search queued a save");

  resetSearchCacheLoad();

  r = await respond("GET", find);

  assert.equal(searchSavePending(), false, "a search from kept records queues none");

  // Saved and read back, as after a dsh restart: the records answer from the file alone.
  await saveSearchCache();

  searchCache.clear();
  resetSearchCacheLoad();

  await chmod(searchedPath, 0o000);

  try {
    r = await respond("GET", find);
  } finally {
    await chmod(searchedPath, 0o644);
  }

  assert.deepEqual(
    rowsOf(r.hits, { id: "string" }).map((h) => h.id),
    [searched],
    "records saved before the restart answer",
  );

  // A transcript that grew is read again: the appended record counts.
  await appendFile(
    searchedPath,
    `\n${line({
      type: "assistant",
      uuid: "a-s",
      timestamp: "2026-09-05T11:01:00Z",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "the quokka enclosure is here" }],
      },
    })}`,
  );

  const realPath = process.env.PATH;
  process.env.PATH = "";

  try {
    r = await respond("GET", find);
  } finally {
    process.env.PATH = realPath;
  }

  assert.deepEqual(
    rowsOf(r.hits, { id: "string", count: "number" }).map((h) => [h.id, h.count]),
    [[searched, 2]],
    "no grep on the box, and the grown transcript read again",
  );

  // A save carries the mtime the tab read. The CLI writes settings.json itself while a tab sits
  // open, and a whole-file write that ignored that would put the file back without its change.
  const userSettings = join(tmp, "claude", "settings.json");
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/settings",
    JSON.stringify({ text: '{"a":1}\n', scope: "user" }),
  );
  assert.ok(r.mtime > 0, "a save with no mtime is unchecked, as before");
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/settings",
    JSON.stringify({ text: '{"a":2}\n', scope: "user", mtime: 1 }),
  );
  assert.match(String(r.error), /changed since it was opened/, "a stale mtime is refused");
  assert.equal(
    JSON.parse(await readFile(userSettings, "utf8")).a,
    1,
    "the refused save left the file alone",
  );
  // An extra account on this computer has a user file of its own, and a save from its session goes
  // there, not into the main account's.
  await mkdir(join(tmp, "other"), { recursive: true });
  await respond(
    "PUT",
    "/dsh-oh-my-claude/settings?provider=claude-code-other",
    JSON.stringify({ text: '{"a":9}\n', scope: "user" }),
  );
  assert.equal(JSON.parse(await readFile(join(tmp, "other", "settings.json"), "utf8")).a, 9);
  assert.equal(JSON.parse(await readFile(userSettings, "utf8")).a, 1);
  // Settings can hold API keys: a file the person made private is still private after a save.
  await chmod(userSettings, 0o600);
  await writeFile(`${userSettings}.bak`, "{}");
  await chmod(`${userSettings}.bak`, 0o644);
  r = await respond("GET", "/dsh-oh-my-claude/settings");
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/settings",
    JSON.stringify({ text: '{"a":3}\n', scope: "user", mtime: r.mtime }),
  );
  assert.ok(r.mtime > 0, "the mtime the read answered is accepted");
  assert.equal(JSON.parse(await readFile(userSettings, "utf8")).a, 3);

  if (process.platform !== "win32") {
    for (const file of [userSettings, `${userSettings}.bak`]) {
      assert.equal((await stat(file)).mode & 0o777, 0o600, `${file} is private`);
    }

    // A read-only backup, which a read-only file leaves behind, does not stop the next save.
    await chmod(`${userSettings}.bak`, 0o400);
    r = await respond(
      "PUT",
      "/dsh-oh-my-claude/settings",
      JSON.stringify({ text: '{"a":3}\n', scope: "user" }),
    );
    assert.ok(r.mtime > 0, "saved over a read-only backup");
  }

  // Below a repository's root the local file is the root's, where the CLI reads and writes it,
  // while the project file stays the session directory's own. A local save lands in the root.
  const inRepo = `cwd=${encodeURIComponent(repoSub)}`;
  r = await respond("GET", `/dsh-oh-my-claude/settings/scopes?${inRepo}`);

  const scopePaths = Object.fromEntries(
    rowsOf(r.scopes, { scope: "string", path: "string" }).map((s) => [s.scope, s.path]),
  );

  assert.equal(scopePaths.local, join(repo, ".claude", "settings.local.json"));
  assert.equal(scopePaths.project, join(repoSub, ".claude", "settings.json"));
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/settings",
    JSON.stringify({ text: '{"b":1}\n', scope: "local", cwd: repoSub }),
  );
  assert.ok(r.mtime > 0);
  assert.equal(
    JSON.parse(await readFile(join(repo, ".claude", "settings.local.json"), "utf8")).b,
    1,
  );
  // The session directory's own local file is still read, below the root's: a plugin only it
  // enables is on the roster, and one both name takes the root's value.
  await writeFile(
    join(repo, ".claude", "settings.local.json"),
    JSON.stringify({ enabledPlugins: { "both@m": false } }),
  );
  await mkdir(join(repoSub, ".claude"), { recursive: true });
  await writeFile(
    join(repoSub, ".claude", "settings.local.json"),
    JSON.stringify({ enabledPlugins: { "both@m": true, "own@m": true } }),
  );
  r = await respond("GET", `/dsh-oh-my-claude/plugins?${inRepo}`);

  const roster = Object.fromEntries(
    rowsOf(r.plugins, { key: "string", enabled: "boolean" }).map((p) => [p.key, p.enabled]),
  );

  assert.deepEqual(roster, { "both@m": false, "own@m": true });
}

type RouteReply = { status: number; body: Record<string, any> };

/**
 * Serves one route handler over a real socket and hands back a caller that answers the status beside
 * the parsed body. The status is half of what the route tests assert: a 400, a 404 and a 409 all carry an
 * `error`, so a test that reads the text alone passes on the wrong one. Takes a getter rather than
 * the handler, because every block below registers its routes twice - once without the bag entry to
 * prove the 404, once with it - and the second registration replaces the handler the first captured.
 */
const responder = async (handler: () => RouteHandler | undefined) => {
  const { send } = await serveRoutes(handler);

  return async (method: string, url: string, body?: string): Promise<RouteReply> => {
    const { status, text } = await send(method, url, body);

    return { status, body: JSON.parse(text) };
  };
};

// The steer card's routes: GET /side-questions carries the waiting and held steers, and POST
// /steer-edit validates its body and passes each action through (remove is a hold and a drop).
{
  const tmp = tempDir("dsh-steer-edit-test-");
  const calls: Array<{ sid: string; op: string; arg: Array<string> }> = [];

  const routes = fakeRouteHost();

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    steersFor: (sid: string) =>
      sid === "s1"
        ? { waiting: [{ id: "m1", text: "first", at: 1 }], held: [{ id: "m0", text: "zero" }] }
        : { waiting: [], held: [] },
    holdSteers: async (sid: string, ids: Array<string>) => {
      calls.push({ sid, op: "hold", arg: ids });

      return ids.includes("late")
        ? { ok: false as const, reason: "sent" as const }
        : { ok: true as const, holdId: ids[0]!, text: "t" };
    },
    releaseHold: async (
      sid: string,
      holdId: string,
      how: "restore" | "drop" | { text: string },
    ) => {
      calls.push({ sid, op: "release", arg: [holdId, typeof how === "string" ? how : how.text] });

      return { ok: true as const };
    },
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  const post = (body: JsonValue) =>
    respond("POST", "/dsh-oh-my-claude/steer-edit", JSON.stringify(body));

  let r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=s1");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.steers, {
    waiting: [{ id: "m1", text: "first", at: 1 }],
    held: [{ id: "m0", text: "zero" }],
  });
  r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=s2");
  assert.deepEqual(r.body.steers, { waiting: [], held: [] });

  assert.equal((await post({ action: "hold", ids: ["m1"] })).status, 400, "no session");
  assert.equal((await post({ session: "s1", action: "hold" })).status, 400, "no ids");
  assert.equal((await post({ session: "s1", action: "hold", ids: [1] })).status, 400);
  assert.equal((await post({ session: "s1", action: "save" })).status, 400, "no holdId");
  assert.equal(
    (await post({ session: "s1", action: "save", holdId: "m1", text: 1 })).status,
    400,
    "text that is not a string is refused",
  );
  assert.equal((await post({ session: "s1", action: "zap", holdId: "m1" })).status, 400);
  assert.equal(calls.length, 0);
  // Blank text reaches releaseHold, which sends it when the hold keeps a file or image and refuses
  // it otherwise; the route no longer decides.
  assert.equal(
    (await post({ session: "s1", action: "save", holdId: "m1", text: "  " })).status,
    200,
    "blank text goes to releaseHold",
  );
  assert.deepEqual(calls.at(-1), { sid: "s1", op: "release", arg: ["m1", "  "] });

  r = await post({ session: "s1", action: "hold", ids: ["m1", "m2"] });
  assert.equal(r.status, 200);
  assert.equal(r.body.holdId, "m1");
  assert.deepEqual(calls.at(-1), { sid: "s1", op: "hold", arg: ["m1", "m2"] });
  r = await post({ session: "s1", action: "save", holdId: "m1", text: "second" });
  assert.equal(r.status, 200);
  assert.deepEqual(calls.at(-1), { sid: "s1", op: "release", arg: ["m1", "second"] });
  await post({ session: "s1", action: "restore", holdId: "m1" });
  assert.deepEqual(calls.at(-1), { sid: "s1", op: "release", arg: ["m1", "restore"] });
  await post({ session: "s1", action: "drop", holdId: "m1" });
  assert.deepEqual(calls.at(-1), { sid: "s1", op: "release", arg: ["m1", "drop"] });

  // Remove is a hold and a drop in one request.
  calls.length = 0;
  r = await post({ session: "s1", action: "remove", ids: ["m1"] });
  assert.equal(r.status, 200);
  assert.deepEqual(
    calls.map((c) => c.op),
    ["hold", "release"],
  );
  assert.deepEqual(calls[1]!.arg, ["m1", "drop"]);

  r = await post({ session: "s1", action: "hold", ids: ["late"] });
  assert.equal(r.status, 409);
  assert.equal(r.body.reason, "sent");
}

// POST /side-questions: 400 when session or question is missing, 404 when askAside is absent,
// and 200 that proves the callback received the parsed body.
{
  const tmp = tempDir("dsh-side-question-test-");

  const routes = fakeRouteHost();

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
  });
  assert.ok(routes.handler());

  const respond = await responder(routes.handler);

  // 404: askAside is absent from the bag.
  let r = await respond(
    "POST",
    "/dsh-oh-my-claude/side-questions",
    JSON.stringify({ session: "s", question: "q" }),
  );

  assert.equal(r.status, 404);
  assert.equal(r.body.error, "not found");

  // Now register with askAside and sideQuestions in place.
  const ring = new Map<string, Array<any>>();
  let received: { session: string; question: string; withDiff: boolean; path: string } | undefined;

  const askAside = async (
    sid: string,
    question: string,
    seed: { withDiff: boolean; path: string },
  ) => {
    received = { session: sid, question, withDiff: seed.withDiff, path: seed.path };
    ring.set(sid, (ring.get(sid) ?? []).concat([{ id: "a1", question, pending: false }]));

    return { ok: true };
  };

  // Re-register with the callbacks; registerSessionRoutes is called once per ctx but we pass a new one.

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    askAside,
    sideQuestions: ring,
  });

  // 400: missing session.
  r = await respond("POST", "/dsh-oh-my-claude/side-questions", JSON.stringify({ question: "q" }));
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session and question required");

  // 400: missing question.
  r = await respond("POST", "/dsh-oh-my-claude/side-questions", JSON.stringify({ session: "s" }));
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session and question required");

  // 400: a JSON object where a string belongs. Coerced with String() it would read
  // "[object Object]", pass the non-empty check and reach the ring as a question nobody wrote.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/side-questions",
    JSON.stringify({ session: {}, question: ["a", "b"] }),
  );
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session and question required");

  // 200: valid body; the callback received session, trimmed question, withDiff, and path.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/side-questions",
    JSON.stringify({
      session: "sid1",
      question: "  what changed?  ",
      withDiff: true,
      path: "a.ts",
    }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(received?.session, "sid1");
  assert.equal(received?.question, "what changed?");
  assert.equal(received?.withDiff, true);
  assert.equal(received?.path, "a.ts");
  assert.equal(ring.get("sid1")?.[0]?.question, "what changed?");

  // What askAside was handed since the last look, clearing as it reads. A plain re-read would not
  // do: assigning `received = undefined` narrows it for the rest of the block, and the compiler has
  // no way to know the next request writes it again from inside the callback.
  const took = () => {
    const seen = received;
    received = undefined;

    return seen;
  };

  // A recap is asked once per session however many tabs notice the same return. The second post
  // answers ok so the tab that lost has nothing to report, but it never reaches askAside.
  took();
  const recap = JSON.stringify({ session: "sid2", question: "recap", recap: true });
  r = await respond("POST", "/dsh-oh-my-claude/side-questions", recap);
  assert.equal(r.body.duplicate, undefined, "the first tab's recap goes out");
  assert.equal(took()?.session, "sid2");
  r = await respond("POST", "/dsh-oh-my-claude/side-questions", recap);
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, true, "the second tab's copy is dropped");
  assert.equal(took(), undefined, "and never reaches askAside");

  // Another session is another return: the guard is per session, not a lock on the feature.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/side-questions",
    JSON.stringify({ session: "sid3", question: "recap", recap: true }),
  );
  assert.equal(r.body.duplicate, undefined);
  assert.equal(took()?.session, "sid3");

  // Only recaps are deduplicated. A question someone typed twice was meant twice.
  const typed = JSON.stringify({ session: "sid2", question: "again?" });
  await respond("POST", "/dsh-oh-my-claude/side-questions", typed);
  took();
  r = await respond("POST", "/dsh-oh-my-claude/side-questions", typed);
  assert.equal(r.body.duplicate, undefined);
  assert.equal(took()?.question, "again?", "a typed repeat goes out both times");
  console.log("ask-route ok");
}

// GET /permissions: 400 when session is missing, 404 when permissionReadout is absent,
// and 200 that returns both lists with decoded content.
{
  const tmp = tempDir("dsh-permissions-test-");

  const routes = fakeRouteHost();

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
  });
  assert.ok(routes.handler());

  const respond = await responder(routes.handler);

  // 404: permissionReadout is absent from the bag.
  let r = await respond("GET", "/dsh-oh-my-claude/permissions?session=sid1");
  assert.equal(r.status, 404);
  assert.equal(r.body.error, "permission readout not available");

  // Now register with permissionReadout in place.
  const permissionReadout = async (sid: string): Promise<PermissionReadoutReply> => ({
    ok: true,
    rules: [{ behavior: "allow", source: "project", rule: "ReadFile", text: "Allow reading" }],
    directories: [{ path: "/home/user/proj", source: "workspace" }],
    managedOnly: false,
    hooks: [{ event: "PreToolUse", matcher: "Bash", source: "", text: `Before bash in ${sid}` }],
  });

  // Re-register with the callback; registerSessionRoutes is called once per ctx but we pass a new one.

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    permissionReadout,
  });

  // 400: missing session.
  r = await respond("GET", "/dsh-oh-my-claude/permissions");
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session param required");

  // 200: valid request; the callback returned both lists.
  r = await respond("GET", "/dsh-oh-my-claude/permissions?session=sid1");
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.rules.length, 1);
  assert.equal(r.body.rules[0].behavior, "allow");
  assert.equal(r.body.directories.length, 1);
  assert.equal(r.body.managedOnly, false);
  assert.equal(r.body.hooks.length, 1);
  assert.equal(r.body.hooks[0].event, "PreToolUse");
  console.log("permissions-route ok");
}

// GET /live-turn: `{}` when no turn is running; with a turn parked on a dsh tool, the tool's name
// and how long the relay has been out, so the status row can say what the turn is waiting on.
{
  const tmp = tempDir("dsh-live-turn-test-");

  const routes = fakeRouteHost();

  const liveTurn = new Map<string, LiveTurn>([
    ["waiting", { at: 1, output: 120, tool: true, relay: { name: "bash", at: Date.now() - 5000 } }],
    ["writing", { at: 1, output: 40 }],
  ]);

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    liveTurn,
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  let r = await respond("GET", "/dsh-oh-my-claude/live-turn");
  assert.equal(r.status, 400, "no session param");

  r = await respond("GET", "/dsh-oh-my-claude/live-turn?session=nobody");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {}, "no turn running: an empty reply");

  r = await respond("GET", "/dsh-oh-my-claude/live-turn?session=waiting");
  assert.equal(r.status, 200);
  assert.equal(r.body.tokens, 120);
  assert.equal(r.body.tool, true);
  assert.equal(r.body.relayName, "bash", "the dsh tool the turn is parked on");
  assert.ok(
    r.body.relayMs >= 5000 && r.body.relayMs < 6000,
    `how long the relay has been out, got ${r.body.relayMs}`,
  );

  r = await respond("GET", "/dsh-oh-my-claude/live-turn?session=writing");
  assert.equal(r.status, 200);
  assert.equal(r.body.tokens, 40);
  assert.equal(r.body.relayName, undefined, "no relay out: no name");
  assert.equal(r.body.relayMs, undefined, "and no age");
  console.log("live-turn-route ok");
}

// POST /mcp-servers/ask: 400 when session or name is missing, 404 when mcp.ask is absent,
// and 200 that proves the callback received session, name and the boolean.
{
  const tmp = tempDir("dsh-mcp-ask-test-");

  const routes = fakeRouteHost();

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
  });
  assert.ok(routes.handler());

  const respond = await responder(routes.handler);

  // 404: mcp is absent from the bag.
  let r = await respond(
    "POST",
    "/dsh-oh-my-claude/mcp-servers/ask",
    JSON.stringify({ session: "s", name: "n", ask: true }),
  );

  assert.equal(r.status, 404);
  assert.equal(r.body.error, "not found");

  // Now register with mcp.ask in place.
  let receivedMcpAsk: { session: string; name: string; ask: boolean } | undefined;

  const mcp = {
    status: async (): Promise<McpStatusReply> => ({ ok: true, servers: [] }),
    reconnect: async () => ({ ok: true }),
    ask: async (sid: string, name: string, ask: boolean) => {
      receivedMcpAsk = { session: sid, name, ask };

      return { ok: true };
    },
    authenticate: async () => ({ ok: true }),
  };

  // Re-register with the callback; registerSessionRoutes is called once per ctx but we pass a new one.

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    mcp,
  });

  // 400: missing session.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/mcp-servers/ask",
    JSON.stringify({ name: "n", ask: true }),
  );
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session and name required");

  // 400: missing name.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/mcp-servers/ask",
    JSON.stringify({ session: "s", ask: true }),
  );
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "session and name required");

  // 200: valid body with ask true; the callback received session, name and true.
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/mcp-servers/ask",
    JSON.stringify({ session: "sid1", name: "my-server", ask: true }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(receivedMcpAsk?.session, "sid1");
  assert.equal(receivedMcpAsk?.name, "my-server");
  assert.equal(receivedMcpAsk?.ask, true);

  // 200: valid body with ask false (missing asks defaults to false per the side-questions pattern).
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/mcp-servers/ask",
    JSON.stringify({ session: "sid2", name: "other" }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(receivedMcpAsk?.session, "sid2");
  assert.equal(receivedMcpAsk?.name, "other");
  assert.equal(receivedMcpAsk?.ask, false);

  console.log("mcp-ask-route ok");
}

// readPickerSettings: the two picker keys out of settings.json, and undefined for anything else.
{
  const tmp = tempDir("dsh-picker-test-");
  const path = join(tmp, "settings.json");
  await writeFile(
    path,
    JSON.stringify({
      model: "opus",
      availableModels: ["opus", "haiku", 7],
      modelPicker: {
        replaceBuiltInOptions: true,
        options: [
          { model: "opus-4-5", label: "Cheap Opus", description: "ignored here" },
          { label: "no model" },
        ],
      },
    }),
  );
  assert.deepEqual(await readPickerSettings(path), {
    availableModels: ["opus", "haiku"],
    options: [{ model: "opus-4-5", label: "Cheap Opus" }],
    replaceBuiltInOptions: true,
  });

  await writeFile(path, JSON.stringify({ model: "opus" }));
  assert.equal(await readPickerSettings(path), undefined, "neither key: no picker settings");

  await writeFile(path, "{ not json");
  assert.equal(await readPickerSettings(path), undefined, "broken JSON never empties the picker");

  assert.equal(await readPickerSettings(join(tmp, "gone.json")), undefined, "missing file");

  await writeFile(path, JSON.stringify({ maxEffortLevel: "high" }));
  assert.deepEqual(
    await readPickerSettings(path),
    { options: [], replaceBuiltInOptions: false, maxEffortLevel: "high" },
    "a lone maxEffortLevel yields a picker with the cap",
  );

  await writeFile(
    path,
    JSON.stringify({ modelSettings: { "opus-4-5": { maxEffortLevel: "low" } } }),
  );
  assert.deepEqual(
    await readPickerSettings(path),
    { options: [], replaceBuiltInOptions: false, modelEffortCaps: { "opus-4-5": "low" } },
    "a lone modelSettings cap yields per-model caps",
  );

  await writeFile(path, JSON.stringify({ availableModels: ["opus"], maxEffortLevel: "banana" }));
  assert.deepEqual(
    await readPickerSettings(path),
    { options: [], replaceBuiltInOptions: false, availableModels: ["opus"] },
    "an out-of-enum cap is dropped, the rest stays",
  );
}

// isWindowsPathCommand: only a Windows host with a path-shaped command skips `where`, which cannot
// take a drive letter; a bare name still goes to `where` and POSIX hosts are unaffected.
{
  assert.equal(isWindowsPathCommand(String.raw`C:\Users\me\claude.exe`, "win32"), true);
  assert.equal(isWindowsPathCommand("C:/Users/me/claude.exe", "win32"), true);
  assert.equal(isWindowsPathCommand("claude", "win32"), false);
  assert.equal(isWindowsPathCommand("/usr/local/bin/claude", "linux"), false);
}

// validCwd: a POSIX absolute path anywhere, a drive path only on a Windows host, and never a
// relative path, a drive-relative one, a UNC share, a device path or anything holding a NUL.
{
  assert.equal(validCwd("/home/me/app"), true);
  assert.equal(validCwd("/home/me/app", "win32"), true, "a WSL or SSH path on a Windows host");
  assert.equal(validCwd(String.raw`C:\work\repo`, "win32"), true);
  assert.equal(validCwd("d:/work/repo", "win32"), true, "forward slashes and a lowercase drive");
  assert.equal(
    validCwd(String.raw`C:\work\repo`, "linux"),
    false,
    "a drive path is relative off Windows",
  );

  for (const bad of [
    "",
    "app",
    "C:",
    "C:repo",
    String.raw`\\server\share`,
    String.raw`\\?\C:\x`,
    "C:\\a\0b",
  ]) {
    assert.equal(validCwd(bad, "win32"), false, JSON.stringify(bad));
  }

  assert.equal(validCwd(null, "win32"), false);
}

// settingsScopePath names the file each scope writes, and only project and local need a directory.
{
  const user = "/home/user/.claude/settings.json";
  const cwd = "/home/user/Projects/myapp";

  assert.equal(settingsScopePath("user", user, cwd), user);
  assert.equal(settingsScopePath("user", user, null), user, "the user file needs no directory");
  assert.equal(
    settingsScopePath("managed", user, null, managedDir({}, "linux")),
    "/etc/claude-code/managed-settings.json",
  );
  assert.equal(settingsScopePath("project", user, cwd), `${cwd}/.claude/settings.json`);
  assert.equal(settingsScopePath("local", user, cwd), `${cwd}/.claude/settings.local.json`);
  assert.equal(settingsScopePath("project", user, null), undefined, "no directory, no path");
  assert.equal(settingsScopePath("local", user, null), undefined, "no directory, no path");
}

// Only the four names the CLI merges are scopes; anything else a browser sends is rejected.
{
  for (const scope of SETTINGS_SCOPES) {
    assert.ok(isSettingsScope(scope));
  }

  assert.equal(isSettingsScope("managed-settings"), false);
  assert.equal(isSettingsScope(""), false);
  assert.equal(isSettingsScope(undefined), false);
  assert.equal(isSettingsScope(null), false);
  assert.equal(isSettingsScope(7), false);
}

// dshSessionsFor reads dsh 0.1.5's list() snapshots, which wrap the header, as well as the bare
// headers older dsh returned. Under 0.1.5 the bare read found nothing, so no archived row was ever
// marked as dsh's own: Open re-seeded a session dsh already held, and archive/unarchive never applied.
{
  const owned = dshSessionsFor(
    [{ header: { id: "s-new", cwd: "/w" } }, { id: "s-old", cwd: "/w" }],
    "/w",
    (id) => id,
    new Set(["s-new"]),
  );

  assert.deepEqual(
    owned.get("s-new"),
    { id: "s-new", archived: true, cwd: "/w" },
    "snapshot shape is read",
  );
  assert.deepEqual(
    owned.get("s-old"),
    { id: "s-old", archived: false, cwd: "/w" },
    "bare header still read",
  );
}

// `autoMemoryDirectory` on an SSH box: a drive path counts on a Windows box only, where refusing it
// would show and edit the default folder instead of the one Claude reads there.
{
  const on = (dir: string, home: string) =>
    boxMemoryDirSet(
      [{ text: JSON.stringify({ autoMemoryDirectory: dir }) }],
      () => home,
      `${home}/.claude/settings.json`,
    );

  assert.equal(await on(String.raw`C:\notes\mem`, "/c/Users/me"), "C:/notes/mem");
  assert.equal(await on(String.raw`~\notes\mem`, "/c/Users/me"), "/c/Users/me/notes/mem");
  assert.equal(await on("~/notes", "/home/me"), "/home/me/notes");
  assert.equal(await on(String.raw`C:\notes`, "/home/me"), undefined);
}

// dshSessionsFor flags a subagent-origin session so the archive can drop it: dsh cannot open one
// standalone. Both the dsh id and the derived Claude id resolve to the same flagged entry.
{
  const claudeIdOf = (id: string) => `claude-${id}`;

  const owned = dshSessionsFor(
    [
      { id: "top", cwd: "/w" },
      { id: "sub", cwd: "/w", origin: "subagent" },
    ],
    "/w",
    claudeIdOf,
  );

  assert.equal(owned.get("top")?.subagent, undefined);
  assert.equal(owned.get("sub")?.subagent, true);
  assert.equal(owned.get("claude-sub")?.subagent, true);
  // Every listing drops it, not just this cwd's: the all-boxes view used to keep the row, whose
  // Show answered "subagent Sessions require their durable parent address".
  assert.deepEqual(
    withoutSubagents([
      { id: "a", dsh: owned.get("top") },
      { id: "b", dsh: owned.get("sub") },
      { id: "c" },
    ]),
    [{ id: "a", dsh: { id: "top", archived: false, cwd: "/w" } }, { id: "c" }],
  );
}

// slugForDir bounds to one path segment and disambiguates truncated slugs so two long cwds
// sharing a 48-char prefix never collide onto one workspace dir.
{
  assert.equal(slugForDir("/home/me/app"), "home-me-app");
  assert.equal(slugForDir(""), "x");
  const a = "/home/me/projects/really-long-workspace-name-that-goes-past-forty-eight/alpha";
  const b = "/home/me/projects/really-long-workspace-name-that-goes-past-forty-eight/beta";
  assert.notEqual(slugForDir(a), slugForDir(b), "distinct long cwds get distinct slugs");
  assert.equal(slugForDir(a), slugForDir(a), "same input is stable");
}

// openTranscriptOnce under dsh 0.1.5: a session reaches the sidebar only once it is on its
// workspace's list, and dsh validates the attach against the live session (while entered) or
// persistence (which does not list a session flushed a moment ago). Four ways in, one contract:
// the workspace for the cwd gets attachSession(id), and a fresh seed is attached before leave().
{
  const tmp = tempDir("omc-open-");
  const cwd = join(tmp, "work");
  await mkdir(cwd, { recursive: true });
  const dir = join(tmp, "projects", projectDirName(cwd));
  await mkdir(dir, { recursive: true });
  const line = (o: JsonValue) => JSON.stringify(o) + "\n";
  const id = "0ba11aa4-46c8-4a48-a360-3ab1bdaf4204";
  await writeFile(
    join(dir, `${id}.jsonl`),
    line({
      type: "user",
      uuid: "u-1",
      sessionId: id,
      cwd,
      timestamp: "2026-09-05T10:00:00Z",
      permissionMode: "bypassPermissions",
      message: { role: "user", content: [{ type: "text", text: "hi" }] },
    }) +
      line({
        type: "assistant",
        uuid: "a-1",
        sessionId: id,
        cwd,
        timestamp: "2026-09-05T10:00:01Z",
        message: { id: "m1", role: "assistant", content: [{ type: "text", text: "hello" }] },
      }),
  );

  const run = async (opts: {
    inStore: boolean;
    persisted: boolean;
    archived: boolean;
    /** dsh's id for the persisted session when it differs from the transcript's. */
    dshId?: string;
    /** create() throws SessionAlreadyExistsError: the log is on disk but neither list nor store had it. */
    createCollision?: boolean;
  }) => {
    const dshId = opts.dshId ?? id;
    const calls: Array<string> = [];
    const attached: Array<{ id: string; events: number }> = [];
    let written: { header: SessionHeader; events: Array<SessionEvent> } | undefined;

    const ws = fakeWorkspace("w1", {
      title: "work",
      attachSession: async (sid) =>
        void attached.push({ id: sid, events: written?.events.length ?? 0 }),
    });

    let state: { archivedSessionIds: Array<SessionId> } = {
      archivedSessionIds: opts.archived ? [asSessionId(dshId)] : [],
    };

    // The function reads only these members; the rest throw if reached.
    const ctx: RouteHost = {
      webServer: { port: 0, register: notFaked("webServer.register") },
      sessions: fakePluginContext({
        sessions: { get: () => (opts.inStore ? fakeSession({ id: asSessionId(id) }) : undefined) },
      }).sessions,
      sessionPersistence: {
        list: async () =>
          opts.persisted
            ? [
                {
                  header: {
                    version: 0,
                    id: asSessionId(dshId),
                    cwd,
                    createdAt: 0,
                    isSeeded: false,
                  },
                },
              ]
            : [],
        open: notFaked("sessionPersistence.open"),
        create: async (header) => {
          calls.push("create");

          if (opts.createCollision) {
            const err = new Error(`session "${id}" already exists`);
            err.name = "SessionAlreadyExistsError";
            throw err;
          }

          written = { header, events: [] };

          return {
            append: async (events) => {
              calls.push("append");
              written?.events.push(...events);
            },
            flush: async () => void calls.push("flush"),
            close: async () => void calls.push("close"),
          };
        },
      },
    };

    const registry = fakePluginContext({
      workspaceRegistry: {
        get archivedSessionIds() {
          return state.archivedSessionIds;
        },
        resolveByPath: async (p) => (p === cwd ? ws : undefined),
        create: async () => ws,
        unarchiveSession: async (sid) =>
          void (state = {
            ...state,
            archivedSessionIds: state.archivedSessionIds.filter((x) => x !== sid),
          }),
      },
    }).workspaceRegistry;

    const out = await openTranscriptOnce(
      ctx,
      [dir],
      cwd,
      id,
      (x) => (x === dshId ? id : x),
      registry,
    );

    return { out, calls, attached, state, written };
  };

  // Fresh transcript: the seed reaches storage through a persistence write handle, and the
  // workspace attach names a session whose log is already on disk.
  let r = await run({ inStore: false, persisted: false, archived: false });
  assert.equal(r.out.existed, false);
  assert.equal(r.out.permissionMode, "bypassPermissions", "the mode the transcript ran under");
  assert.deepEqual(r.calls, ["create", "append", "flush", "close"]);
  assert.equal(r.written?.header.id, id);
  assert.equal(r.written?.header.cwd, cwd);
  assert.equal(r.written?.header.isSeeded, false);
  // No dsh above this checkout, so the catalog read fails as it did on Windows (#246): the seed
  // still says v4, the only version a supported dsh creates.
  assert.equal(r.written?.header.version, 4, "a catalog that cannot be read falls back to v4");
  assert.equal(r.written?.events.length, r.out.events, "every seed event was appended");
  assert.ok((r.out.events ?? 0) > 0, "the transcript's turn produced events");
  assert.deepEqual(
    r.attached,
    [{ id, events: r.out.events }],
    "attached after the log was written",
  );
  // Already in the store ("Show"): no seed, still attached.
  r = await run({ inStore: true, persisted: true, archived: false });
  assert.equal(r.out.existed, true);
  assert.equal(r.out.permissionMode, undefined, "a session dsh already has keeps its own pick");
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.attached, [{ id, events: 0 }]);
  // Archived while the store still holds it: the early return used to skip the unarchive, and the
  // client hides archived sessions, so Restore opened nothing.
  r = await run({ inStore: true, persisted: true, archived: true });
  assert.equal(r.out.existed, true);
  assert.deepEqual(r.state.archivedSessionIds, []);
  assert.deepEqual(r.attached, [{ id, events: 0 }]);
  // Persisted but unloaded after a restart: the owned branch attaches too.
  r = await run({ inStore: false, persisted: true, archived: false });
  assert.equal(r.out.existed, true);
  assert.deepEqual(r.calls, [], "no second seed for a session dsh already holds");
  assert.deepEqual(r.attached, [{ id, events: 0 }]);
  // Archived: unarchived through the registry state, then attached.
  r = await run({ inStore: false, persisted: true, archived: true });
  assert.equal(r.out.existed, true);
  assert.deepEqual(r.state.archivedSessionIds, []);
  assert.deepEqual(r.attached, [{ id, events: 0 }]);
  // A session the plugin started: the row carries the transcript's id, dsh knows its own. The
  // attach must name dsh's, or dsh answers "session persistence holds no such session".
  const dshId = "d5h00000-0000-4000-8000-000000000001";
  r = await run({ inStore: false, persisted: true, archived: true, dshId });
  assert.equal(r.out.id, dshId);
  assert.deepEqual(r.attached, [{ id: dshId, events: 0 }], "attached under dsh's id");
  // Neither in the store nor in the persistence list, so the open falls through to create — but the
  // log is already on disk (a session dropped from the running catalog whose file survived, e.g. a
  // failed load or a log restored by hand). create() throws SessionAlreadyExistsError; the route
  // must attach and open the existing session instead of surfacing the throw as a 500.
  r = await run({ inStore: false, persisted: false, archived: false, createCollision: true });
  assert.equal(r.out.existed, true, "the on-disk session is opened, not reseeded");
  assert.deepEqual(r.calls, ["create"], "create was attempted once and its collision caught");
  assert.deepEqual(r.attached, [{ id, events: 0 }], "attached so it reaches the sidebar");
  // The collision is unarchived on the way in, same as every other existing-session path.
  r = await run({ inStore: false, persisted: false, archived: true, createCollision: true });
  assert.equal(r.out.existed, true);
  assert.deepEqual(r.state.archivedSessionIds, [], "unarchived before attach");
}

// The format a restore creates when dsh's catalog cannot be read (no dsh above this checkout, as
// on Windows before #246): a stored log dsh marks current names it, and 4 stands when none does.
{
  /** A stored session header at `version`; only the version matters to createVersion. */
  const header = (version: number): SessionHeader => ({
    id: asSessionId("s"),
    version,
    createdAt: 0,
    isSeeded: false,
  });

  /** A persistence whose list() answers `entries`, or rejects when given an Error. createVersion
   *  reads only list(). */
  const persistence = (
    entries: Awaited<ReturnType<SessionPersistence["list"]>> | Error,
  ): Pick<SessionPersistence, "list"> => ({
    list: async () => {
      if (entries instanceof Error) {
        throw entries;
      }

      return entries;
    },
  });

  assert.equal(
    await createVersion(persistence([{ header: header(5), formatStatus: "current" }])),
    5,
    "a log at the version dsh writes names it",
  );
  assert.equal(
    await createVersion(
      persistence([
        { header: header(3), formatStatus: "migration-required" },
        { header: header(4), formatStatus: "current" },
      ]),
    ),
    4,
    "a log waiting for migration does not count",
  );
  assert.equal(await createVersion(persistence([])), 4, "no stored session: 4");
  assert.equal(await createVersion(persistence([header(3)])), 4, "a bare header says nothing");
  assert.equal(await createVersion(persistence(new Error("disk"))), 4, "a failed list: 4");
}

// The two on-disk lists the panel reads at boot, and how each treats a file it does not like. They
// differ on purpose: a bad SSH box entry fails the whole file (a half-applied roster would mount a
// box under the wrong name), while a bad remote-workspace entry is dropped and the rest still load
// (one broken redirect must not take every other workspace's sessions off its box). Neither may
// throw: both are read before anything is on screen, and a throw there is a blank panel.
{
  const tmp = tempDir("dsh-readers-test-");

  const write = async (name: string, text: string) => {
    const path = join(tmp, name);
    await writeFile(path, text, "utf8");

    return path;
  };

  const boxes = await readSshBoxes(
    await write("boxes.json", JSON.stringify([{ name: "box1", host: "host1" }])),
  );

  assert.deepEqual(boxes, [{ name: "box1", host: "host1" }]);
  assert.deepEqual(
    await readSshBoxes(
      await write(
        "boxes-bad.json",
        JSON.stringify([{ name: "good", host: "host1" }, { host: "host2" }]),
      ),
    ),
    [],
    "an entry with no name fails the file, rather than mounting the boxes around it",
  );
  assert.deepEqual(await readSshBoxes(await write("boxes-broken.json", "{ not json")), []);
  assert.deepEqual(
    await readSshBoxes(join(tmp, "gone.json")),
    [],
    "never added: no boxes, no throw",
  );

  const ws = (name: string, extra: Record<string, string> = {}) => ({
    name,
    host: "box1",
    remoteCwd: `/srv/${name}`,
    path: `/local/${name}`,
    workspaceId: `ws-${name}`,
    ...extra,
  });

  assert.deepEqual(
    await readRemoteWorkspaces(await write("ws.json", JSON.stringify([ws("app")]))),
    [ws("app")],
  );
  const partial = { ...ws("bad"), workspaceId: "" };
  assert.deepEqual(
    (
      await readRemoteWorkspaces(
        await write("ws-partial.json", JSON.stringify([ws("good"), partial, ws("also-good")])),
      )
    ).map((w) => w.name),
    ["good", "also-good"],
    "an entry with no workspace id is dropped; the workspaces beside it still redirect",
  );
  assert.deepEqual(await readRemoteWorkspaces(await write("ws-broken.json", "{ broken")), []);
  assert.deepEqual(await readRemoteWorkspaces(join(tmp, "gone.json")), []);
}

// The lister that runs on an SSH box, run here against a fake home. It is a string of JavaScript
// rather than an import, so nothing else type-checks it and nothing else notices when it drifts
// from `listTranscripts`. Both must survive a transcript whose first prompt is one enormous line.
{
  const home = tempDir("dsh-oh-my-claude-ssh-home-");
  const proj = join(home, ".claude", "projects", "-proj-app");
  await mkdir(proj, { recursive: true });
  const line = (o: unknown) => JSON.stringify(o) + "\n";
  const small = "aaaaaaaa-1111-4111-8111-111111111111";
  const huge = "bbbbbbbb-2222-4222-8222-222222222222";
  await writeFile(
    join(proj, `${small}.jsonl`),
    line({ type: "user", cwd: "/proj/app", message: { role: "user", content: "fix the widget" } }),
  );
  await writeFile(
    join(proj, `${huge}.jsonl`),
    line({
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", data: "A".repeat(400 * 1024) } },
          { type: "text", text: "what is in this image" },
        ],
      },
    }),
  );

  // Run by whatever runtime runs this suite; a box runs it under node. The script sticks to the
  // CommonJS subset both accept, which is the point of checking it here rather than over ssh.
  const out = execFileSync(process.execPath, ["-"], {
    input: SSH_TRANSCRIPT_LISTER,
    env: { ...process.env, HOME: home },
    maxBuffer: 1 << 24,
  }).toString();

  // The script writes `JSON.stringify` of the array it built; a parse failure is the failure this
  // check is for.
  const rows = rowsOf(JSON.parse(out), {
    id: "string",
    title: "string",
    cwd: "string?",
    turns: "number",
  });

  assert.deepEqual(
    rows.map((r) => r.id).toSorted(),
    [small, huge].toSorted(),
    "a first prompt past the 256 KB head still lists",
  );
  const one = rows.find((r) => r.id === small);
  assert.ok(one);
  assert.equal(one.title, "fix the widget");
  assert.equal(one.cwd, "/proj/app");
  assert.equal(one.turns, 1);
  const big = rows.find((r) => r.id === huge);
  assert.ok(big);
  assert.equal(big.title, "what is in this image");
  assert.equal(big.turns, 1);
}

// The remote-workspace file follows dsh's registry. The sidebar's trash deletes a workspace in the
// registry and never tells this plugin, so a row whose id the registry no longer has is dropped on
// the next read: gone from the answer, from the file, and its placeholder dir with it. Without a
// registry nothing is dropped, since "cannot ask" is not "deleted".
{
  const tmp = tempDir("dsh-rws-sync-test-");
  const kept = join(tmp, "remote-workspaces", "box__kept");
  const ghost = join(tmp, "remote-workspaces", "box__ghost");
  await mkdir(kept, { recursive: true });
  await mkdir(ghost, { recursive: true });

  const rows = [
    { name: "kept", host: "box", remoteCwd: "/srv/kept", path: kept, workspaceId: "w-kept" },
    { name: "ghost", host: "box", remoteCwd: "/srv/ghost", path: ghost, workspaceId: "w-ghost" },
  ];

  const remoteWorkspacesPath = join(tmp, "remote-workspaces.json");
  await writeFile(remoteWorkspacesPath, JSON.stringify(rows), "utf8");

  // No registry: the rows come back as they are and the file is left alone.
  const blind = await syncRemoteWorkspaces(remoteWorkspacesPath, undefined);
  assert.equal(blind.workspaces.length, 2, "no registry: both rows answered");
  assert.equal(blind.dropped.length, 0, "no registry: nothing dropped");
  assert.equal(JSON.parse(await readFile(remoteWorkspacesPath, "utf8")).length, 2);

  const published: Array<Array<string>> = [];

  const routes = fakeRouteHost({
    // dsh's registry after a sidebar trash: it knows `w-kept` and nothing else.
    workspaceRegistry: { get: (id) => (id === "w-kept" ? fakeWorkspace(id) : undefined) },
  });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    remoteWorkspacesPath,
    onRemoteWorkspaces: (ws) => {
      published.push(ws.map((w) => w.workspaceId));
    },
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  const r = await respond("GET", "/dsh-oh-my-claude/remote-workspaces");
  assert.equal(r.status, 200);
  assert.deepEqual(
    rowsOf(r.body.workspaces, { workspaceId: "string" }).map((w) => w.workspaceId),
    ["w-kept"],
    "GET answers only the row the registry still has",
  );
  const onDisk = JSON.parse(await readFile(remoteWorkspacesPath, "utf8"));
  assert.deepEqual(
    rowsOf(onDisk, { workspaceId: "string" }).map((w) => w.workspaceId),
    ["w-kept"],
    "the ghost row left the file",
  );
  await assert.rejects(access(ghost), "the ghost's placeholder dir is removed");
  await access(kept);
  assert.deepEqual(
    published,
    [["w-kept", "w-ghost"], ["w-kept"]],
    "the redirect map gets the seed, then the reconciled list, and nothing per read",
  );
  console.log("remote-workspace sync ok");
}

// A new remote workspace records its placeholder folder itself, links resolved, since that is the cwd
// its sessions carry. dsh's row is asked for its id only: from dsh 0.4 it holds no path.
{
  const tmp = tempDir("dsh-rws-create-test-");
  await mkdir(join(tmp, "real"));
  await symlink(join(tmp, "real"), join(tmp, "state"));
  const remoteWorkspacesPath = join(tmp, "state", "remote-workspaces.json");
  const created: Array<string> = [];

  const routes = fakeRouteHost({
    workspaceRegistry: {
      get: (id) => fakeWorkspace(id),
      create: async (path) => {
        created.push(path);

        return fakeWorkspace("w9");
      },
    },
  });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    remoteWorkspacesPath,
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
  });
  const respond = await responder(routes.handler);

  const r = await respond(
    "POST",
    "/dsh-oh-my-claude/remote-workspaces",
    JSON.stringify({ name: "App", host: "devbox", remoteCwd: "/srv/app" }),
  );

  assert.equal(r.status, 200);
  assert.equal(created.length, 1);
  assert.ok(created[0]?.startsWith(join(await realpath(tmp), "real", "remote-workspaces")));
  const [row] = await readRemoteWorkspaces(remoteWorkspacesPath);
  assert.equal(row?.path, created[0], "the row names the folder the sessions run in");
  assert.equal(row?.workspaceId, "w9");
}

// Removing a box removes the remote workspaces pinned to it, through the same deletion the card's
// own Remove does. A row whose dsh delete threw stays whole, file row and placeholder dir both:
// dsh still draws that workspace, and a row dropped under it would be a sidebar entry nothing
// redirects and nothing puts back.
{
  const tmp = tempDir("dsh-rws-cascade-test-");
  const dirOf = (slug: string) => join(tmp, "remote-workspaces", slug);

  const row = (id: string, host: string) => ({
    name: id,
    host,
    remoteCwd: `/srv/${id}`,
    path: dirOf(id),
    workspaceId: id,
  });

  const rows = [row("wa", "hosta"), row("wb1", "hostb"), row("wb2", "hostb")];

  for (const r of rows) {
    await mkdir(r.path, { recursive: true });
  }

  const remoteWorkspacesPath = join(tmp, "remote-workspaces.json");
  const sshBoxesPath = join(tmp, "ssh-boxes.json");
  await writeFile(remoteWorkspacesPath, JSON.stringify(rows), "utf8");
  const boxA = { name: "A", host: "hosta" };
  const boxB = { name: "B", host: "hostb" };
  await writeFile(sshBoxesPath, JSON.stringify([boxA, boxB]), "utf8");

  const deleted: Array<string> = [];
  const failing = new Set<string>(["wb2"]);
  const mounted: Array<Array<string>> = [];

  const routes = fakeRouteHost({
    // Every row is a live workspace to dsh; a delete of an id in `failing` throws the way a
    // failed table write does.
    workspaceRegistry: {
      get: (id) => fakeWorkspace(id),
      delete: async (id) => {
        deleted.push(id);

        if (failing.has(id)) {
          throw new Error("table write failed");
        }

        return true;
      },
    },
  });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    remoteWorkspacesPath,
    sshBoxesPath,
    onSshBoxes: (boxes) => {
      mounted.push(boxes.map((b) => b.host));
    },
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  const idsOnDisk = async () =>
    (await readRemoteWorkspaces(remoteWorkspacesPath)).map((w) => w.workspaceId);

  const hintsPath = join(tmp, "hints.json");
  await writeFile(hintsPath, JSON.stringify({ "claudeShell:hosta": 1, "claudeShell:hostb": 2 }));

  // Box B goes: wb1 leaves with it, wb2's delete throws so wb2 stays whole, wa is another box's.
  let r = await respond("PUT", "/dsh-oh-my-claude/ssh-boxes", JSON.stringify({ boxes: [boxA] }));
  assert.equal(r.status, 200, "the box list is saved even when one workspace would not go");
  assert.deepEqual(r.body.boxes, [boxA]);
  assert.deepEqual(deleted, ["wb1", "wb2"], "only the removed box's workspaces are deleted in dsh");
  assert.deepEqual(
    JSON.parse(await readFile(hintsPath, "utf8")),
    { "claudeShell:hosta": 1 },
    "a box added later at that host starts on Automatic",
  );
  await rm(hintsPath);
  assert.deepEqual(await idsOnDisk(), ["wa", "wb2"], "a row whose delete failed stays in the file");
  await assert.rejects(access(dirOf("wb1")), "the removed workspace's placeholder is gone");
  await access(dirOf("wb2"));
  await access(dirOf("wa"));
  assert.deepEqual(mounted, [["hosta"]], "the mounts are reconciled after the cascade");

  // The same list again removes no box, so it touches no workspace.
  r = await respond("PUT", "/dsh-oh-my-claude/ssh-boxes", JSON.stringify({ boxes: [boxA] }));
  assert.equal(r.status, 200);
  assert.deepEqual(deleted, ["wb1", "wb2"], "no box removed, no workspace deleted");

  // The card's Remove on the stuck row: refused while dsh refuses, gone once dsh lets go.
  r = await respond(
    "DELETE",
    "/dsh-oh-my-claude/remote-workspaces",
    JSON.stringify({ path: dirOf("wb2") }),
  );
  assert.equal(r.status, 502, "a delete dsh refused is an error, not a silent success");
  assert.match(r.body.error, /still in the sidebar/);
  assert.deepEqual(await idsOnDisk(), ["wa", "wb2"]);
  await access(dirOf("wb2"));
  failing.clear();
  r = await respond(
    "DELETE",
    "/dsh-oh-my-claude/remote-workspaces",
    JSON.stringify({ path: dirOf("wb2") }),
  );
  assert.equal(r.status, 200);
  assert.deepEqual(
    rowsOf(r.body.workspaces, { workspaceId: "string" }).map((w) => w.workspaceId),
    ["wa"],
  );
  assert.deepEqual(await idsOnDisk(), ["wa"]);
  await assert.rejects(access(dirOf("wb2")));
  console.log("remote-workspace cascade ok");
}

console.log("sessions ok");

// CLI calls made by the routes export CLAUDE_CONFIG_DIR only for a dir that is not the CLI's own
// default: exporting the default moves the CLI's .claude.json into the config dir, a shadow file
// nothing else reads.
{
  const { cliEnvFor } = await import("./sessions.js");
  const { CLAUDE_HOME } = await import("./state.js");
  assert.equal(cliEnvFor(undefined), process.env, "no dir: the process env as is");
  assert.equal(cliEnvFor(CLAUDE_HOME), process.env, "the default dir: nothing exported");
  assert.equal(cliEnvFor("/tmp/omc-other-home").CLAUDE_CONFIG_DIR, "/tmp/omc-other-home");
}

// readHints keeps true and finite non-negative numbers; drops everything else.
{
  const dir = tempDir("omc-hints-");
  const hintsPath = join(dir, "hints.json");
  await writeFile(
    hintsPath,
    '{"a": true, "b": false, "n": 3.5, "neg": -1, "s": "x", "inf": 1e999}\n',
  );
  assert.deepStrictEqual(await readHints(hintsPath), { a: true, n: 3.5 });
  const emptyPath = join(dir, "missing.json");
  assert.deepStrictEqual(await readHints(emptyPath), {});

  // A write in the same clock tick as the last read keeps that read's mtime; the size moves, so
  // the new answer is read.
  const tick = 1_788_000_000;

  await writeFile(hintsPath, "{}");
  await utimes(hintsPath, tick, tick);

  assert.deepStrictEqual(await readHints(hintsPath), {});

  await writeFile(hintsPath, '{"memoryGateOn":true}');
  await utimes(hintsPath, tick, tick);

  assert.deepStrictEqual(
    await readHints(hintsPath),
    { memoryGateOn: true },
    "same mtime, new size",
  );
}

// GET /side-questions carries the session's fallback record in the `fallback` field, and a session
// with no record answers null. Mirrors the POST block's fake ctx and route registration.
{
  const tmp = tempDir("dsh-fallback-route-test-");

  const routes = fakeRouteHost();

  const rec: FallbackRecord = {
    sessionId: "sid1",
    kind: "model_refusal_fallback",
    from: "Fable 5.1",
    to: "Opus 4.8",
    direction: "sticky",
    scope: "session",
    category: "cyber",
    at: 1_700_000_000_000,
  };

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    sessionFallbacks: new Map([["sid1", rec]]),
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  let r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=sid1");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.fallback, rec, "the session's fallback record rides the response");

  r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=other");
  assert.equal(r.status, 200);
  assert.equal(r.body.fallback, null, "a session with no fallback answers null");
  console.log("fallback-route ok");
}

// GET side-questions carries the accept card's need: the dock takes this poll's value over the
// event's, so a field left out here would wipe the card three seconds after it showed.
{
  const tmp = tempDir("dsh-accept-route-test-");
  const routes = fakeRouteHost();
  const { EventHub } = await import("./events.js");
  const need = { path: "/usr/local/bin/git", label: "box" };
  const stoppedSeen = { count: 1, tasks: ["Sleep"], at: 5 };
  const untrustedSeen = { folder: "repo", repo: "/w/repo", shown: "/w/repo", ships: ["CLAUDE.md"] };

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    events: {
      hub: new EventHub(),
      snapshot: () => [],
      replies: {
        liveTurn: () => ({}),
        turns: () => ({
          turns: [],
          total: {
            costUsd: 0,
            durationMs: 0,
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            count: 0,
          },
        }),
        asides: (sid) => ({
          items: [],
          loginNeeded: null,
          acceptNeeded: sid === "acc1" ? need : null,
          fallback: null,
          stoppedTasks: sid === "acc1" ? stoppedSeen : null,
          untrusted: sid === "acc1" ? untrustedSeen : null,
          steers: { waiting: [], held: [] },
          suggestion: null,
        }),
        idle: () => ({ deadline: null, timeoutMs: 7 }),
        permissionMode: () => ({
          mode: "default",
          override: null,
          accessMode: null,
          ceiling: "default",
          defaultModes: {},
          allowed: ["default"],
          liveMode: null,
          respawns: false,
          modes: ["default"],
        }),
      },
    },
  });
  const respond = await responder(routes.handler);

  let r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=acc1");
  assert.deepEqual(r.body.acceptNeeded, need, "the poll carries the accept card's need");
  assert.deepEqual(r.body.stoppedTasks, stoppedSeen, "the poll carries the stopped-tasks card");
  assert.deepEqual(r.body.untrusted, untrustedSeen, "the poll carries the trust card");
  r = await respond("GET", "/dsh-oh-my-claude/side-questions?session=other");
  assert.equal(r.body.acceptNeeded, null, "a session with no refusal answers null");
  console.log("accept-route ok");
}

// Skill routes: create validates scope and name and refuses a duplicate; file PUT and remove refuse
// a path the listing does not name and a plugin-scope skill.
{
  const tmp = tempDir("dsh-skills-edit-test-");
  const cwd = "/work/app";
  // A plugin skill on disk, so the listing carries a plugin-scope entry the guards must refuse.
  await mkdir(join(tmp, "claude", "plugins"), { recursive: true });
  await writeFile(
    join(tmp, "claude", "plugins", "installed_plugins.json"),
    JSON.stringify({ plugins: { "p@m": [{ installPath: join(tmp, "plug") }] } }),
    "utf8",
  );
  await mkdir(join(tmp, "plug", "skills", "pfoo"), { recursive: true });
  await writeFile(
    join(tmp, "plug", "skills", "pfoo", "SKILL.md"),
    "---\nname: pfoo\ndescription: a plugin skill\n---\nbody\n",
    "utf8",
  );
  const pluginPath = join(tmp, "plug", "skills", "pfoo", "SKILL.md");

  const routes = fakeRouteHost({ persisted: [{ id: "s1", cwd }] });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (c: string) => [join(tmp, "claude", "projects", projectDirName(c))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    reloadSkills: async () => ({ ok: true, live: true }),
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);

  // create: a plugin scope is refused
  let r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/create",
    JSON.stringify({ session: "s1", cwd, name: "ok-name", scope: "plugin" }),
  );

  assert.equal(r.status, 400);
  assert.equal(r.body.error, "scope is user or project");

  // create: a bad name is refused
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/create",
    JSON.stringify({ session: "s1", cwd, name: "../x", scope: "user" }),
  );
  assert.equal(r.status, 400);
  assert.equal(
    r.body.error,
    "A skill name is lowercase letters, digits and hyphens, e.g. my-skill.",
  );

  // create: ok, then the same name again is a 409
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/create",
    JSON.stringify({ session: "s1", cwd, name: "dup", scope: "user", description: "d" }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.path, join(tmp, "claude", "skills", "dup", "SKILL.md"));
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/create",
    JSON.stringify({ session: "s1", cwd, name: "dup", scope: "user" }),
  );
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "A skill called dup already exists in user skills.");

  // file PUT: a path the listing does not name is refused
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/skills/file",
    JSON.stringify({ session: "s1", cwd, path: join(tmp, "nope", "SKILL.md"), text: "x" }),
  );
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "not a listed skill");

  // file PUT: a plugin-scope skill is read-only
  r = await respond(
    "PUT",
    "/dsh-oh-my-claude/skills/file",
    JSON.stringify({ session: "s1", cwd, path: pluginPath, text: "x" }),
  );
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "Plugin skills are read-only; edit them where the plugin ships them.");

  // remove: a plugin-scope skill is read-only
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/remove",
    JSON.stringify({ session: "s1", cwd, path: pluginPath }),
  );
  assert.equal(r.status, 403);
  assert.equal(
    r.body.error,
    "Plugin skills are read-only; remove them where the plugin ships them.",
  );

  // remove: an unlisted path is refused
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/remove",
    JSON.stringify({ session: "s1", cwd, path: join(tmp, "nope", "SKILL.md") }),
  );
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "not a listed skill");

  // remove: the created user skill is deleted, and its SKILL.md is gone from disk
  const dupPath = join(tmp, "claude", "skills", "dup", "SKILL.md");
  r = await respond(
    "POST",
    "/dsh-oh-my-claude/skills/remove",
    JSON.stringify({ session: "s1", cwd, path: dupPath }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(
    await access(dupPath).then(
      () => "exists",
      () => "gone",
    ),
    "gone",
  );
  console.log("skills-routes ok");
}

// GET /turns with only `turnRecords` wired (no `events`): the route's own body sums the records.
{
  const tmp = tempDir("dsh-live-turn-test-");

  const routes = fakeRouteHost();

  const turnRecords = new Map<string, Array<TurnRecord>>([
    [
      "s1",
      [
        {
          at: 0,
          costUsd: 0.5,
          durationMs: 100,
          apiMs: 0,
          turns: 1,
          input: 10,
          output: 20,
          cacheRead: 5,
          cacheWrite: 1,
        },
      ],
    ],
  ]);

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    turnRecords,
  });
  assert.ok(routes.handler());
  const respond = await responder(routes.handler);
  let r = await respond("GET", "/dsh-oh-my-claude/turns");
  assert.equal(r.status, 400, "no session param");
  r = await respond("GET", "/dsh-oh-my-claude/turns?session=s1");
  assert.equal(r.status, 200);
  assert.equal(r.body.turns.length, 1, "one record");
  assert.equal(r.body.total.count, 1, "the total counts it");
  assert.equal(r.body.total.costUsd, 0.5, "the total sums cost");
  assert.equal(r.body.total.input, 10, "the total sums input");
  console.log("turns-route-fallback ok");
}

// GET /events: an event stream, read over a real socket. The hub writes the headers, the connected
// comment and the snapshot, and holds the response open (no `end`).
{
  const tmp = tempDir("dsh-live-turn-test-");

  const routes = fakeRouteHost();

  const { EventHub } = await import("./events.js");
  const hub = new EventHub();
  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (cwd: string) => [join(tmp, "claude", "projects", projectDirName(cwd))],
    projectsDir: [join(tmp, "claude", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(tmp, "claude"),
    boxesPath: join(tmp, "boxes.json"),
    importedDir: join(tmp, "imported"),
    instanceFor: () => undefined,
    instanceForHost: () => ({ configDir: join(tmp, "box") }),
    events: {
      hub,
      snapshot: (session) => [
        { kind: "awaiting", session: null, data: { s9: { kind: "question", id: "q1", since: 1 } } },
        ...(session ? [{ kind: "idle", session, data: { deadline: null, timeoutMs: 7 } }] : []),
      ],
      replies: {
        liveTurn: () => ({ tokens: 3, elapsedMs: 9, tool: false }),
        turns: () => ({
          turns: [],
          total: {
            costUsd: 0,
            durationMs: 0,
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            count: 0,
          },
        }),
        asides: () => ({
          items: [],
          loginNeeded: null,
          acceptNeeded: null,
          fallback: null,
          stoppedTasks: null,
          untrusted: null,
          steers: { waiting: [], held: [] },
          suggestion: null,
        }),
        idle: () => ({ deadline: null, timeoutMs: 7 }),
        permissionMode: () => ({
          mode: "default",
          override: null,
          accessMode: null,
          ceiling: "default",
          defaultModes: {},
          allowed: ["default"],
          liveMode: null,
          respawns: false,
          modes: ["default"],
        }),
      },
    },
  });
  assert.ok(routes.handler());
  const served = await serveRoutes(routes.handler);
  const opened = new AbortController();

  const stream = await fetch(`${served.origin}/dsh-oh-my-claude/events?session=s1`, {
    signal: opened.signal,
  });

  assert.equal(stream.status, 200, "events status");
  assert.equal(stream.headers.get("content-type"), "text/event-stream", "events content type");
  assert.ok(stream.body, "events has a body");

  // Frames arrive in whatever pieces the socket hands over, so read until the connected comment and
  // both snapshot frames are in; a stream that ends first fails the open-stream check.
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let received = "";

  while (received.split("\n\n").length < 4) {
    const { value, done } = await reader.read();

    assert.equal(done, false, "the stream stays open");
    received += decoder.decode(value, { stream: true });
  }

  const chunks = received
    .split("\n\n")
    .slice(0, 3)
    .map((frame) => `${frame}\n\n`);

  assert.equal(chunks[0], ": connected\n\n", "events opens with the connected comment");
  assert.equal(
    chunks[1],
    'event: awaiting\ndata: {"session":null,"data":{"s9":{"kind":"question","id":"q1","since":1}}}\n\n',
    "the awaiting snapshot frame",
  );
  assert.equal(
    chunks[2],
    'event: idle\ndata: {"session":"s1","data":{"deadline":null,"timeoutMs":7}}\n\n',
    "the session's idle snapshot frame",
  );
  assert.equal(hub.connections.size, 1, "the hub holds the connection");
  // The same registration answers /live-turn through the builder now.
  const respond = await responder(routes.handler);
  const r = await respond("GET", "/dsh-oh-my-claude/live-turn?session=s1");
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.body,
    { tokens: 3, elapsedMs: 9, tool: false },
    "live-turn answers with the builder when events is wired",
  );
  hub.close();
  opened.abort();
  console.log("events-route ok");
}

// openTranscriptOnce's owned branch with a heal host, against the dsh stand-in: a log dsh loads is
// attached as before; a refusal the plugin mends is healed first and the open says so; any other
// refusal is answered as an error and nothing is attached; no heal host keeps the old behaviour.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR } = await import("./state.js");
  const f = fakeDsh(join(STATE_DIR, "open-heal"));
  const cwd = join(f.root, "work");
  const id = f.sessionId("open-heal");
  const tid = f.transcriptId(id);

  const row = (
    seq: number,
    type: string,
    data: JsonValue,
    extra: Record<string, JsonValue> = {},
  ) => ({
    type,
    seq,
    time: seq,
    data,
    ...extra,
  });

  const stopped = () => [
    row(
      0,
      "system/message",
      {
        turn: 1,
        step: 1,
        message: { id: "sys", role: "system", content: [], source: { kind: "system-prompt" } },
      },
      { surfaceOp: "append" },
    ),
    row(1, "turn/start", { turn: 1 }),
    row(2, "step/start", { turn: 1, step: 1 }),
    row(
      3,
      "assistant/message",
      {
        turn: 1,
        step: 1,
        message: {
          role: "assistant",
          id: "m",
          source: { kind: "model", provider: "p", model: "m" },
          content: [{ type: "tool-call", id: "open", name: "bash" }],
        },
      },
      { surfaceOp: "append", sourceEventSeqs: [] },
    ),
    row(4, "tool/call", { turn: 1, step: 1, callId: "open", name: "bash", arguments: "{}" }),
    row(5, "step/end", { turn: 1, step: 1 }),
    row(6, "turn/end", { turn: 1, reason: "aborted" }),
  ];

  /** dsh 0.1.7's rule for an open call, read against the rows on every open. */
  const unresolved = (rows: Array<Row>) => {
    const open = new Set<string>();

    for (const r of rows) {
      if (r.type === "tool/call" && typeof r.data?.callId === "string") {
        open.add(r.data.callId);
      }

      if (r.type === "tool/result" && typeof r.data?.message?.toolCallId === "string") {
        open.delete(r.data.message.toolCallId);
      }

      if (r.type === "step/end" && open.size > 0) {
        return "step/end leaves unresolved tool call";
      }
    }

    return undefined;
  };

  const run = async (withHeal = true) => {
    const { registry, attached } = f.registry(cwd);
    const before = f.calls.length;

    const out = await openTranscriptOnce(
      f.ctx(),
      [f.projectDir(cwd)],
      cwd,
      tid,
      f.transcriptId,
      registry,
      withHeal ? f.heal(f.root) : undefined,
    );

    return {
      out,
      attached,
      opens: f.calls.slice(before).filter((x) => x.startsWith("open:")).length,
    };
  };

  f.writeLog(id, cwd, stopped());
  let r = await run();
  assert.deepEqual([r.out.existed, r.out.healed, r.attached, r.opens], [true, false, [id], 1]);
  f.refuse(id, unresolved);
  r = await run();
  assert.deepEqual([r.out.existed, r.out.healed, r.attached], [true, true, [id]]);
  assert.equal(
    f.readLog(id, cwd).rows.some((e) => e.type === "tool/result"),
    true,
    "the heal closed the call",
  );
  f.refuse(id, "V3 catalog migration requires explicit historical child facts");
  await assert.rejects(
    run(),
    /dsh refuses this session's stored log: V3 catalog migration/,
    "an unknown refusal is the route's error",
  );
  r = await run(false);
  assert.deepEqual([r.out.existed, r.attached, r.opens], [true, [id], 0], "no heal host: no probe");
  f.refuse(id, undefined);
  console.log("open-heal ok");
}

// The delta fold on open, against the dsh stand-in: a stored two-turn log and a five-turn
// transcript gain three turns through dsh's write handle, seqs from the cursor and turns from the
// last stored one; a log owned elsewhere, a repeated prompt text, an open tail turn, a prompt the
// adapter sent with context appended and the CLI's interrupt echo each leave the log alone.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { toSessionEvents, foldTranscript } = await import("./transcript.js");
  const { STATE_DIR } = await import("./state.js");
  const f = fakeDsh(join(STATE_DIR, "fold-delta"));
  const cwd = join(f.root, "work");
  const id = f.sessionId("fold");
  const tid = f.transcriptId(id);

  /** A transcript of `n` completed turns, prompt i reading `prompt <i>` (or `texts[i]`). */
  /** One line of the Claude Code transcript this block writes: a prompt or its answer. */
  interface TranscriptLine {
    type: "user" | "assistant";
    uuid: string;
    parentUuid?: string;
    cwd: string;
    timestamp: string;
    message: { id?: string; role: string; content: string | Array<{ type: string; text: string }> };
  }

  const transcript = (n: number, texts: Array<string> = []) => {
    const rows: Array<TranscriptLine> = [];

    for (let i = 1; i <= n; i++) {
      rows.push(
        {
          type: "user",
          uuid: `u${i}`,
          cwd,
          timestamp: `2026-09-05T10:0${i}:00Z`,
          message: {
            role: "user",
            content: [{ type: "text", text: texts[i - 1] ?? `prompt ${i}` }],
          },
        },
        {
          type: "assistant",
          uuid: `a${i}`,
          parentUuid: `u${i}`,
          cwd,
          timestamp: `2026-09-05T10:0${i}:01Z`,
          message: {
            id: `m${i}`,
            role: "assistant",
            content: [{ type: "text", text: `answer ${i}` }],
          },
        },
      );
    }

    return rows;
  };

  const stored = toSessionEvents(
    foldTranscript(
      transcript(2)
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n",
    ),
    4,
  );

  const run = async (
    transcriptRows: ReadonlyArray<object>,
    opts: { owned?: boolean; openTail?: boolean; log?: ReadonlyArray<SessionEvent> } = {},
  ) => {
    const log = opts.log ?? stored;

    f.writeLog(
      id,
      cwd,
      opts.openTail ? log.filter((e) => !(e.type === "turn/end" && e.data.turn === 2)) : log,
    );
    f.writeTranscript(tid, cwd, transcriptRows);
    f.own(id, opts.owned === true);
    f.appended.length = 0;
    const { registry } = f.registry(cwd);

    const out = await openTranscriptOnce(
      f.ctx(),
      [f.projectDir(cwd)],
      cwd,
      tid,
      f.transcriptId,
      registry,
      f.heal(f.root),
    );

    return { out, appended: [...f.appended] };
  };

  let r = await run(transcript(5));
  assert.equal(r.out.turnsAdded, 3, "three transcript turns were missing");
  assert.equal(r.appended[0]?.seq, stored.length, "seqs continue from the stored length");
  assert.equal(
    r.appended.find((e) => e.type === "turn/start")?.data?.turn,
    3,
    "turns count on from the last stored one",
  );
  assert.equal(
    r.appended.some((e) => e.type === "system/message"),
    false,
    "no second head",
  );
  assert.equal(
    f.readLog(id, cwd).rows.length,
    stored.length + r.appended.length,
    "the log holds the stored rows plus the fold",
  );
  r = await run(transcript(5), { owned: true });
  assert.deepEqual([r.out.turnsAdded, r.appended.length], [0, 0], "owned elsewhere: untouched");
  r = await run(transcript(5, ["prompt 1", "prompt 2", "prompt 2", "prompt 4", "prompt 5"]));
  assert.equal(
    r.out.turnsAdded,
    2,
    "a repeated prompt text reads as stored: the documented wrong case",
  );
  r = await run(transcript(5), { openTail: true });
  assert.deepEqual([r.out.turnsAdded, r.appended.length], [0, 0], "an open tail turn: untouched");
  r = await run(
    transcript(4, [
      "prompt 1",
      "prompt 2\n\nCurrent runtime context. This snapshot supersedes earlier snapshots.",
      "[Request interrupted by user]",
      "prompt 4",
    ]),
  );
  assert.equal(r.out.turnsAdded, 1, "only the genuinely new prompt folds");
  // A slash command typed at a terminal after the session was stored is caught up like a prompt.
  const withCommand = transcript(3);
  // transcript(3) builds six rows; index 4 is the third prompt
  const thirdPrompt = withCommand[4];

  assert.ok(thirdPrompt);
  thirdPrompt.message.content =
    "<command-message>ship</command-message>\n<command-name>/ship</command-name>\n<command-args>no restart</command-args>";
  r = await run(withCommand);
  assert.equal(r.out.turnsAdded, 1, "a command turn the log lacks folds");
  assert.equal(
    JSON.stringify(r.appended.find((e) => e.type === "user/message")?.data).includes(
      "/ship no restart",
    ),
    true,
  );

  // Shapes read off this box's logs on 2026-11-30, where a reopen appended a turn dsh already had,
  // with all of its steps. Each must leave the log alone; the last, a new terminal turn with a new
  // tool call, must still fold.
  /** `rows` serialised and folded into the events a stored log would hold. */
  const storedFrom = (rows: ReadonlyArray<object>) =>
    toSessionEvents(foldTranscript(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"), 4);

  /** Transcript rows: `transcript(2)` with prompt 2 replaced by `content` under `uuid`, and an
   *  answer to it that calls one tool, `call`. A stored log is built with another uuid than the
   *  transcript's, as dsh gives a prompt it sends an id of its own. */
  const withSecond = (content: unknown, call = "toolu_two", uuid = "u2") => {
    const rows: Array<object> = transcript(2).slice(0, 2);

    rows.push(
      {
        type: "user",
        uuid,
        cwd,
        timestamp: "2026-09-05T10:02:00Z",
        message: { role: "user", content },
      },
      {
        type: "assistant",
        uuid: "a2",
        parentUuid: "u2",
        cwd,
        timestamp: "2026-09-05T10:02:01Z",
        message: {
          id: "m2",
          role: "assistant",
          content: [{ type: "tool_use", id: call, name: "Bash", input: { command: "ls" } }],
        },
      },
      {
        type: "user",
        uuid: "r2",
        parentUuid: "a2",
        cwd,
        timestamp: "2026-09-05T10:02:02Z",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: call, content: "ok" }],
        },
      },
    );

    return rows;
  };

  /** The CLI's markup for a slash command `/name` sent with `args`. */
  const command = (name: string, args: string) =>
    `<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`;

  const reminder =
    "<system-reminder>\nThe following information describes your current session:\n\nCurrent working directory: x\n</system-reminder>";

  // dsh stored the bare command as typed; the CLI's markup holds dsh's block as the whole args.
  const typedBurn = storedFrom(
    withSecond([{ type: "text", text: "/burn " }], "toolu_burn", "dsh-2"),
  );

  r = await run(withSecond(command("burn", reminder), "toolu_burn"), { log: typedBurn });
  assert.equal(r.out.turnsAdded, 0, "a bare command carrying dsh's reminder is the stored command");
  r = await run(
    withSecond(
      command(
        "burn",
        "[model changed: assistant turns above this point were generated by a; the session continues with b]",
      ),
      "toolu_burn",
    ),
    { log: typedBurn },
  );
  assert.equal(
    r.out.turnsAdded,
    0,
    "a bare command carrying dsh's model note is the stored command",
  );

  /** `transcript(2)` with prompt 2 a bare `/burn` whose args are `args`, and no tool call: only
   *  the prompt can say the turn is stored. */
  const textOnly = (args: string) => {
    const rows = transcript(2);
    const second = rows[2];

    assert.ok(second);
    second.message.content = command("burn", args);

    return rows;
  };

  const typedBurnText = storedFrom(
    transcript(2, ["prompt 1", "/burn "]).map((row) =>
      row.uuid === "u2" ? { ...row, uuid: "dsh-2" } : row,
    ),
  );

  r = await run(textOnly(reminder), { log: typedBurnText });
  assert.equal(r.out.turnsAdded, 0, "with no tool call, the blank line before dsh's block matches");

  // A turn dsh ran whose prompt the transcript holds in another form (an image sent alone reaches
  // the CLI as "(see attached)"): its tool call is in the log.
  const imageOnly = storedFrom(
    withSecond([{ type: "text", text: "the stored form" }], "toolu_image", "dsh-2"),
  );

  r = await run(withSecond([{ type: "text", text: "(see attached)" }], "toolu_image"), {
    log: imageOnly,
  });
  assert.equal(r.out.turnsAdded, 0, "a turn whose tool call the log holds is stored");

  // Claude Code's compaction summary is not a prompt: no turn opens on it.
  const compacted: Array<object> = [
    ...transcript(2),
    {
      type: "user",
      uuid: "c1",
      cwd,
      isCompactSummary: true,
      timestamp: "2026-09-05T10:03:00Z",
      message: {
        role: "user",
        content:
          "This session is being continued from a previous conversation that ran out of context.",
      },
    },
    {
      type: "assistant",
      uuid: "ac",
      parentUuid: "c1",
      cwd,
      timestamp: "2026-09-05T10:03:01Z",
      message: { id: "mc", role: "assistant", content: [{ type: "text", text: "picking up" }] },
    },
  ];

  r = await run(compacted);
  assert.equal(r.out.turnsAdded, 0, "a compaction summary opens no turn");

  // Control: a terminal turn after all that, with a call the log has never seen, still folds.
  const later = withSecond(command("burn", reminder), "toolu_burn");

  later.push(
    {
      type: "user",
      uuid: "u3",
      cwd,
      timestamp: "2026-09-05T10:04:00Z",
      message: { role: "user", content: [{ type: "text", text: "typed at a terminal" }] },
    },
    {
      type: "assistant",
      uuid: "a3",
      parentUuid: "u3",
      cwd,
      timestamp: "2026-09-05T10:04:01Z",
      message: {
        id: "m3",
        role: "assistant",
        content: [{ type: "tool_use", id: "toolu_fresh", name: "Bash", input: { command: "pwd" } }],
      },
    },
    {
      type: "user",
      uuid: "r3",
      parentUuid: "a3",
      cwd,
      timestamp: "2026-09-05T10:04:02Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "toolu_fresh", content: "/x" }],
      },
    },
  );
  r = await run(later, { log: typedBurn });
  assert.equal(r.out.turnsAdded, 1, "a genuinely new terminal turn still folds");

  // What dsh stored against what the CLI's transcript holds for the same message. Each pair below
  // was read off a real log and its transcript; the comparison before this one called all but the
  // first two missing and would have appended them a second time.
  const held = (storedText: string, prompt: string) =>
    storedHolds(new Set([storedText.replaceAll(/[ \t]+/g, " ").trim()]), prompt);

  assert.ok(held("fix it", "fix it"));
  assert.ok(held("fix it", "fix it\n\nCurrent runtime context. x"));
  assert.ok(held("/ship what else we got banked ", "/ship what else we got banked"));
  assert.ok(held("/lwm-raisedonors  its been awhile", "/lwm-raisedonors its been awhile"));
  assert.ok(
    held("/sachmc subject line ", '/sachmc subject line\n[File "a.html" (1 bytes, sha256:x)'),
  );
  assert.ok(held("see attached", 'see attached\n[File "a.docx" (1 bytes, sha256:x)'));
  assert.equal(held("fix it", "fix it now"), false, "a longer prompt on the same line is new");
  assert.ok(held("resize this to 150px", "resize this to 150px\n[image]"));
  assert.equal(held("fix it", "please fix it"), false);
  assert.equal(storedHolds(new Set([""]), "anything"), false);
  console.log("fold-delta ok");
}

// POST /reseed: the person's click on a refused log, driven against the dsh stand-in. The log is
// moved to .bak, the record says reseeded, and the session is seeded again from its transcript
// through create and append; no transcript answers 409 with the log untouched; no record answers
// 404; a seed that fails puts the log back and leaves the click retryable; the reply names the
// transcript id the tab's open helper needs.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR, recordRepair, loadSessionRepairs } = await import("./state.js");
  const { existsSync, readdirSync } = await import("node:fs");
  const f = fakeDsh(join(STATE_DIR, "reseed-route"));
  const cwd = join(f.root, "work");
  const id = f.sessionId("reseed");
  const logPath = f.logPath(id, cwd);
  const row = (seq: number, type: string, data: JsonValue) => ({ type, seq, time: seq, data });
  f.writeLog(id, cwd, [row(0, "turn/start", { turn: 1 }), row(1, "turn/end", { turn: 1 })]);
  const { respond } = await f.routes();
  const reseed = () => respond("POST", "/dsh-oh-my-claude/reseed", JSON.stringify({ id }));
  let r = await reseed();
  assert.equal(r.status, 404, "no record yet");
  await recordRepair(STATE_DIR, id, {
    path: logPath,
    mtimeMs: 1,
    size: 1,
    verdict: "unknown",
    reason: "x",
    at: 5,
  });
  r = await reseed();
  assert.equal(r.status, 409, "a record but no transcript");
  const refused = r.body.error;

  assert.ok(typeof refused === "string", "a refusal carries its reason");
  assert.match(refused, /nothing to reseed from/);
  assert.equal(existsSync(logPath), true, "no transcript: the log stays");
  f.writeTranscript(f.transcriptId(id), cwd, [
    {
      type: "user",
      uuid: "u1",
      cwd,
      timestamp: "2026-09-05T10:00:00Z",
      message: { role: "user", content: [{ type: "text", text: "hello" }] },
    },
    {
      type: "assistant",
      uuid: "a1",
      parentUuid: "u1",
      cwd,
      timestamp: "2026-09-05T10:00:01Z",
      message: { id: "m1", role: "assistant", content: [{ type: "text", text: "hi" }] },
    },
  ]);
  f.failCreate(true);
  r = await reseed();
  assert.equal(r.status, 500, "the seed failed");
  assert.equal(existsSync(logPath), true, "a failed seed puts the log back");
  assert.equal((await loadSessionRepairs(STATE_DIR)).logs[id]?.verdict, "unknown");
  f.failCreate(false);
  f.calls.length = 0;
  r = await reseed();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(
    readdirSync(join(logPath, "..")).some((x) => x.startsWith("session.v4.jsonl.zstd.bak-")),
    true,
    "the refused log is kept as .bak",
  );
  assert.deepEqual(
    f.calls,
    ["create", "append", "flush", "close"],
    "seeded again through the write handle",
  );
  assert.equal(
    f.readLog(id, cwd).rows.filter((e) => e.type === "user/message").length,
    1,
    "the transcript's one prompt is in the new log",
  );
  assert.equal(
    r.body.transcriptId,
    f.transcriptId(id),
    "the reply names the transcript for the tab's open",
  );
  assert.equal((await loadSessionRepairs(STATE_DIR)).logs[id]?.verdict, "reseeded");
  console.log("reseed-route ok");
}

// POST /side-questions with a selected passage: a blank question is allowed beside a quote, the
// quote is capped at 4000 characters, and a quote beside `withDiff` is dropped.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR } = await import("./state.js");
  const f = fakeDsh(join(STATE_DIR, "selection-ask"));

  const seen: Array<{
    sid: string;
    question: string;
    seed: { withDiff: boolean; path: string; quote: string };
  }> = [];

  const { respond } = await f.routes({
    askAside: async (sid, question, seed) => {
      seen.push({ sid, question, seed });

      return { ok: true };
    },
  });

  const post = (body: JsonValue) =>
    respond("POST", "/dsh-oh-my-claude/side-questions", JSON.stringify(body));

  let r = await post({ session: "s", question: "", quote: "x".repeat(5000) });
  assert.equal(r.status, 200, "a blank question beside a quote is accepted");
  assert.equal(seen.at(-1)?.question, "", "the blank question reaches the adapter as blank");
  assert.equal(seen.at(-1)?.seed.quote.length, 4000, "the quote is capped at 4000 characters");
  r = await post({ session: "s", question: "" });
  assert.equal(r.status, 400, "a blank question with no quote is refused");
  assert.equal(seen.length, 1, "a refused post never reaches the adapter");
  r = await post({ session: "s", question: "q" });
  assert.equal(r.status, 200, "a plain question is accepted");
  assert.equal(seen.at(-1)?.seed.quote, "", "a plain question carries no quote");
  r = await post({ session: "s", question: "", quote: "p", withDiff: true, path: "" });
  assert.equal(r.status, 400, "a quote beside withDiff is dropped, leaving a blank question");
  console.log("side-questions selection route ok");
}

// dsh checks the login cookie before a plugin route runs, so the routes answer on their own and a
// switch flipped in Settings is kept.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR } = await import("./state.js");
  const f = fakeDsh(join(STATE_DIR, "route-auth"));
  const unified = await f.routes({ sshBoxesPath: join(f.root, "unified", "ssh-boxes.json") });
  let r = await unified.respond("GET", "/dsh-oh-my-claude/hints");
  assert.equal(r.status, 200, "the routes answer");
  r = await unified.respond("POST", "/dsh-oh-my-claude/hints", JSON.stringify({ costOff: true }));
  assert.equal(r.status, 200, "and takes a switch flipped in Settings");
  r = await unified.respond("GET", "/dsh-oh-my-claude/hints");
  assert.equal(r.body.costOff, true, "which reads back");

  // The client's language report: a tag is kept and answered back, anything else is a 400.
  r = await unified.respond(
    "POST",
    "/dsh-oh-my-claude/client-locale",
    JSON.stringify({ locale: "zh-CN" }),
  );
  assert.equal(r.status, 200);
  assert.equal(r.body.locale, "zh-cn");
  r = await unified.respond(
    "POST",
    "/dsh-oh-my-claude/client-locale",
    JSON.stringify({ locale: "../x" }),
  );
  assert.equal(r.status, 400, "a value that is not a language tag never reaches the file");
  setClientLocale(undefined);
  f.dispose();
  console.log("route auth on old and new dsh ok");
}

// The Add workspace dialog lists this PC through /box-dirs when dsh's native picker cannot list
// (#419): an empty host is this PC, any other host must still be a saved box.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR } = await import("./state.js");
  const { localCrumbs } = await import("./remote-fs.js");
  const f = fakeDsh(join(STATE_DIR, "box-dirs-local"));
  const routes = await f.routes({ sshBoxesPath: join(f.root, "ssh-boxes.json") });
  const at = join(f.root, "pick");
  await mkdir(join(at, "alpha"), { recursive: true });
  await writeFile(join(at, "file.txt"), "", "utf8");

  let r = await routes.respond(
    "GET",
    `/dsh-oh-my-claude/box-dirs?host=&path=${encodeURIComponent(at)}`,
  );

  assert.equal(r.status, 200, "an empty host lists this PC");
  assert.equal(r.body.path, at);
  assert.deepEqual(
    r.body.entries,
    [{ name: "alpha", path: `${at}/alpha`, hidden: false }],
    "folders only",
  );
  assert.deepEqual(
    r.body.crumbs,
    localCrumbs(at),
    "this PC's crumbs come with the listing, split by the host's own path rules",
  );
  r = await routes.respond(
    "POST",
    "/dsh-oh-my-claude/box-dirs?host=",
    JSON.stringify({ path: at, name: "beta" }),
  );
  assert.equal(r.status, 200, "and makes a folder on it");
  assert.equal((await stat(join(at, "beta"))).isDirectory(), true);

  // A backslash is a separator on Windows only; here it is an ordinary character in a name.
  if (process.platform !== "win32") {
    r = await routes.respond(
      "POST",
      "/dsh-oh-my-claude/box-dirs?host=",
      JSON.stringify({ path: at, name: String.raw`a\b` }),
    );
    assert.equal(r.status, 200, "a backslash is a legal folder name off Windows");
    assert.equal((await stat(join(at, String.raw`a\b`))).isDirectory(), true);
  }

  r = await routes.respond(
    "GET",
    `/dsh-oh-my-claude/box-dirs?host=nobox&path=${encodeURIComponent(at)}`,
  );
  assert.equal(r.status, 400, "a host that is not a saved box is still refused");
  r = await routes.respond("GET", "/dsh-oh-my-claude/box-dirs?host=&path=pick");
  assert.equal(r.status, 400, "a relative path on this PC is refused");
  r = await routes.respond(
    "GET",
    `/dsh-oh-my-claude/box-dirs?host=&path=${encodeURIComponent(`${at}/none\n`)}`,
  );
  assert.equal(r.status, 404, "a folder that is not there answers 404");
  f.dispose();
  console.log("box-dirs lists this PC ok");
}

// A project skill on a box session with no workspace there is refused before the box is asked: the
// folder it would go to is the box's home, whose skills are the user's.
{
  const { fakeDsh } = await import("./test-dsh.js");
  const { STATE_DIR } = await import("./state.js");
  const f = fakeDsh(join(STATE_DIR, "box-project-skill"));

  const routes = await f.routes({
    sshHost: "no-such-box.invalid",
    sshBoxesPath: join(f.root, "ssh-boxes.json"),
  });

  const r = await routes.respond(
    "POST",
    "/dsh-oh-my-claude/skills/create",
    JSON.stringify({ scope: "project", name: "from-a-box", cwd: f.root }),
  );

  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.body), /needs a workspace on that box/);
  f.dispose();
  console.log("project skill on a box ok");
}

// knownCwd and sessionCwd share one `list()` of dsh's sessions, and ask dsh again only about a
// cwd or session that list did not hold.
{
  let lists = 0;

  const header = (id: string, cwd: string) => ({
    header: { version: 0, id: asSessionId(id), cwd, createdAt: 0, isSeeded: false },
  });

  const stored = [header("s1", "/work/a")];

  const store = {
    list: async () => {
      lists += 1;

      return [...stored];
    },
    open: notFaked("sessionPersistence.open"),
    create: notFaked("sessionPersistence.create"),
  };

  assert.equal(await knownCwd("/work/a", store), "/work/a");
  assert.equal(await sessionCwd("s1", store), "/work/a");
  assert.equal(lists, 1, "one list serves both lookups");

  stored.push(header("s2", "/work/b"));

  assert.equal(await knownCwd("/work/b", store), "/work/b", "a session made since is found");
  assert.equal(await sessionCwd("s2", store), "/work/b");
  assert.equal(lists, 2, "only the miss asked dsh again");

  assert.equal(await knownCwd("/elsewhere", store), null, "a cwd with no session stays refused");
  assert.equal(await sessionCwd("s9", store), null);
  assert.equal(lists, 4);

  // A deleted session's cwd counts until the index is SESSION_INDEX_MS old, then it is refused.
  stored.splice(0, 1);

  assert.equal(await knownCwd("/work/a", store), "/work/a", "within the window the index answers");
  assert.equal(lists, 4);

  const realNow = Date.now;
  Date.now = () => realNow() + SESSION_INDEX_MS;

  try {
    assert.equal(await knownCwd("/work/a", store), null, "an old index is read again");
    assert.equal(lists, 5);
  } finally {
    Date.now = realNow;
  }

  // The session routes read the same kept list; a made session drops it, and a failed list() is
  // neither kept nor read as "no sessions" by the list's callers.
  const before = lists;
  const entries = await cachedSessionList(store);

  assert.deepEqual(
    entries.map((e) => ("header" in e ? e.header.id : e.id)),
    ["s2"],
    "the list the index was built from",
  );

  assert.equal(lists, before, "served from the index");

  forgetSessionList(store);
  stored.push(header("s3", "/work/c"));

  assert.equal((await cachedSessionList(store)).length, 2, "a forgotten list is read again");
  assert.equal(lists, before + 1);

  const broken = {
    ...store,
    list: async (): Promise<typeof stored> => {
      throw new Error("store down");
    },
  };

  // A list() already running when the list is forgotten answers its caller but is not kept: it may
  // lack the session the forget was for.
  let release: () => void = () => {};
  let slowLists = 0;

  const slow = {
    ...store,
    list: async (): Promise<typeof stored> => {
      slowLists += 1;

      if (slowLists === 1) {
        await new Promise<void>((done) => {
          release = done;
        });
      }

      return [...stored];
    },
  };

  const inFlight = cachedSessionList(slow);

  forgetSessionList(slow);
  release();

  assert.equal((await inFlight).length, 2, "the caller still gets its answer");

  await cachedSessionList(slow);

  assert.equal(slowLists, 2, "the answer from before the forget was not kept");

  await cachedSessionList(slow);

  assert.equal(slowLists, 2, "the next one was");

  // A session announced while a list() runs may be missing from its answer, so that is not kept.
  slowLists = 0;
  forgetSessionList(slow);
  const during = cachedSessionList(slow);
  addToSessionList(slow, { id: "s9", cwd: "/work/s9" });
  release();
  await during;
  await cachedSessionList(slow);
  assert.equal(slowLists, 2, "read again after a session was announced mid-read");

  // Callers that arrive while a build started since the latest forget runs share it: 20 subagents
  // spawned at once used to run a `list()` for every request in between (2026-12-04). One that
  // arrives after a newer forget reads again, so it never misses the session that forget was for.
  let sharedLists = 0;
  const waiting: Array<() => void> = [];

  /** Let every `list()` waiting on the gate answer. */
  const open = () => {
    for (const done of waiting.splice(0)) {
      done();
    }
  };

  const gated = {
    ...store,
    list: async (): Promise<typeof stored> => {
      sharedLists += 1;
      await new Promise<void>((done) => {
        waiting.push(done);
      });

      return [...stored];
    },
  };

  const first = cachedSessionList(gated);
  const second = cachedSessionList(gated);

  open();
  await Promise.all([first, second]);
  assert.equal(sharedLists, 1, "two callers during one build share its list()");

  forgetSessionList(gated);
  const early = cachedSessionList(gated);

  forgetSessionList(gated);
  const late = cachedSessionList(gated);

  open();
  await Promise.all([early, late]);
  assert.equal(sharedLists, 3, "a caller after a newer forget does not share the older build");

  // A caller that shares a build which lacks what it asks about reads again, and counts forgets
  // after its wait: a session made during the wait must not leave that read unkept, or the next
  // lookup reads every session once more.
  forgetSessionList(gated);
  const lacking = knownCwd("/work/late", gated);
  const sharing = knownCwd("/work/late", gated);

  forgetSessionList(gated);
  open();
  assert.equal(await lacking, null, "the shared build predates the session");
  stored.push(header("s9", "/work/late"));
  await new Promise<void>((done) => {
    setImmediate(done);
  });
  open();
  assert.equal(await sharing, "/work/late", "the sharer read again and found the new session");

  const before9 = sharedLists;

  const again = knownCwd("/work/late", gated);

  await new Promise<void>((done) => {
    setImmediate(done);
  });
  open();
  assert.equal(await again, "/work/late");
  assert.equal(sharedLists, before9, "and its read was kept");

  // A shared read that fails fails its builder only: a joiner reads for itself.
  let flakyLists = 0;
  let fail: () => void = () => {};

  const flaky = {
    ...store,
    list: async (): Promise<typeof stored> => {
      flakyLists += 1;

      if (flakyLists === 1) {
        await new Promise<void>((_, reject) => {
          fail = () => reject(new Error("store busy"));
        });
      }

      return [...stored];
    },
  };

  const builder = cachedSessionList(flaky);
  const joiner = cachedSessionList(flaky);

  fail();
  await assert.rejects(builder, /store busy/);
  assert.equal((await joiner).length > 0, true, "the joiner got its own answer");
  assert.equal(flakyLists, 2);

  await assert.rejects(cachedSessionList(broken), /store down/);
  assert.equal(await knownCwd("/work/c", broken), null, "a failed list refuses the cwd");
  assert.equal(await knownCwd("/work/c", store), "/work/c", "the working store is unaffected");

  console.log("session index ok");
}

// dsh's `session/created` adds the session to the kept list, so a transcript it owns is listed with
// it on the next Sessions request, and a burst of new sessions does not read every stored one again.
{
  const root = tempDir("omc-owned-");
  const cwd = "/work/owned";
  const tid = "55555555-5555-4555-8555-555555555555";
  const dir = join(root, "projects", projectDirName(cwd));

  await mkdir(dir, { recursive: true });

  await writeFile(
    join(dir, `${tid}.jsonl`),
    [
      {
        type: "user",
        uuid: "u",
        timestamp: "2026-12-03T08:00:00.000Z",
        message: { role: "user", content: "hello owned" },
      },
      {
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text: "hi" }] },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n"),
  );

  const persisted = [{ id: "other", cwd }];
  const routes = fakeRouteHost({ persisted });
  const created: Array<(session?: unknown) => void> = [];

  routes.ctx.on = (event, cb) => {
    if (event === "session/created") {
      created.push((session) => cb(session));
    }
  };

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: (c: string) => [join(root, "projects", projectDirName(c))],
    projectsDir: [join(root, "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(root, "claude"),
  });

  const { send } = await serveRoutes(routes.handler);

  /** The dsh session the Sessions list names as the transcript's owner, if any. */
  const owner = async (): Promise<string | undefined> => {
    const url = `/dsh-oh-my-claude/sessions?cwd=${encodeURIComponent(cwd)}`;

    const body: { sessions: Array<{ id: string; dsh?: { id: string } }> } = JSON.parse(
      (await send("GET", url)).text,
    );

    return body.sessions.find((s) => s.id === tid)?.dsh?.id;
  };

  assert.equal(await owner(), undefined, "no dsh session owns it yet");

  persisted.push({ id: tid, cwd });

  assert.equal(await owner(), undefined, "the kept list answers until dsh says otherwise");
  assert.equal(created.length, 1, "registration listens for session/created");

  // The fake store's `list()` maps over `persisted` once per read.
  let reads = 0;
  const map = persisted.map.bind(persisted);

  persisted.map = <U>(
    fn: (row: (typeof persisted)[number], i: number, all: typeof persisted) => U,
  ) => {
    reads += 1;

    return map(fn);
  };

  created[0]?.({ header: { id: tid, cwd } });
  assert.equal(await owner(), tid, "the new session is in the kept list");

  for (const n of [1, 2, 3]) {
    created[0]?.({ header: { id: `child-${n}`, cwd } });
    await owner();
  }

  created[0]?.({ header: { id: "other", cwd } });
  await owner();
  assert.equal(reads, 0, "no new or loaded session reads the stored ones again");

  created[0]?.({});
  await owner();
  assert.equal(reads, 1, "an announcement that names no session drops the list instead");
  console.log("owned list follows session/created ok");
}

// Search keys each transcript by its path: one id in two homes' project dirs (the mirror and the
// real one) is stamped with its own row, so the copy that grows is read again. Hits come newest
// first, which is the order the cap keeps.
{
  const root = tempDir("omc-search-homes-");
  const cwd = "/work/homes";
  const dup = "66666666-6666-4666-8666-666666666666";
  const older = "77777777-7777-4777-8777-777777777777";
  const dirA = join(root, "a", "projects", projectDirName(cwd));
  const dirB = join(root, "b", "projects", projectDirName(cwd));

  /** One user record saying `text`, at `at`. */
  const said = (text: string, at: string) =>
    JSON.stringify({
      type: "user",
      uuid: `u-${at}`,
      timestamp: at,
      message: { role: "user", content: [{ type: "text", text }] },
    });

  await mkdir(dirA, { recursive: true });
  await mkdir(dirB, { recursive: true });
  // The id's matching copy sits in the first dir listed and its twin in the second, whose row the
  // listing sees last. The oldest match is in the first dir and the newest in the second, so only
  // the sort puts the newest first.
  const newest = "88888888-8888-4888-8888-888888888888";

  await writeFile(join(dirA, `${dup}.jsonl`), said("alpha wombat in a", "2026-12-01T00:00:00Z"));
  await writeFile(join(dirA, `${older}.jsonl`), said("an old wombat", "2026-01-01T00:00:00Z"));
  await utimes(join(dirA, `${older}.jsonl`), 1_700_000_000, 1_700_000_000);
  await writeFile(join(dirB, `${dup}.jsonl`), said("beta in b", "2026-12-01T00:00:00Z"));
  await writeFile(join(dirB, `${newest}.jsonl`), said("a fresh wombat", "2026-12-03T00:00:00Z"));
  await utimes(join(dirB, `${newest}.jsonl`), 1_900_000_000, 1_900_000_000);

  const routes = fakeRouteHost({ persisted: [{ id: "owner", cwd }] });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: () => [dirA, dirB],
    projectsDir: [join(root, "a", "projects"), join(root, "b", "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(root, "claude"),
  });

  const { send } = await serveRoutes(routes.handler);

  // How many transcripts the last search grepped.
  let grepped = -1;

  /** The hits for `q` in the workspace, as [id, count] pairs in answer order. */
  const hitsFor = async (q: string): Promise<Array<[string, number]>> => {
    const url = `/dsh-oh-my-claude/search?q=${q}&cwd=${encodeURIComponent(cwd)}`;

    const body: { hits: Array<{ id: string; count: number }>; grepped: number } = JSON.parse(
      (await send("GET", url)).text,
    );

    grepped = body.grepped;

    return body.hits.map((h) => [h.id, h.count]);
  };

  assert.deepEqual(await hitsFor("wombat"), [
    [newest, 1],
    [dup, 1],
    [older, 1],
  ]);

  assert.equal(grepped, 4, "every transcript grepped the first time");

  await hitsFor("wombat");

  assert.equal(grepped, 0, "a repeat greps neither the read ones nor the one without the word");

  await appendFile(join(dirA, `${dup}.jsonl`), `\n${said("wombat again", "2026-12-02T00:00:00Z")}`);

  assert.deepEqual(
    await hitsFor("wombat"),
    [
      [newest, 1],
      [dup, 2],
      [older, 1],
    ],
    "the copy that grew is read again, though its twin did not change",
  );

  assert.equal(grepped, 1, "only the copy that changed is grepped again");

  // A grep that could not read every file (exit 2, here an unreadable transcript) proves nothing
  // about the files it did not list, so a repeat greps them again rather than skipping them. Root
  // and Windows read a mode-000 file anyway, so there the grep cannot be made to fail this way.
  if (process.getuid?.() !== 0 && process.platform !== "win32") {
    const locked = join(dirB, "99999999-0000-4000-8000-000000000001.jsonl");

    await writeFile(locked, said("nothing to see", "2026-12-01T00:00:00Z"));

    await hitsFor("wombat");

    await chmod(locked, 0o000);

    try {
      await hitsFor("platypus");
      await hitsFor("platypus");
    } finally {
      await chmod(locked, 0o644);
    }

    assert.ok(grepped > 0, "a grep that failed on a file marked nothing absent");
  }

  console.log("search by path, newest first ok");
}

// The grep that narrows a search reads raw JSONL, so a word that JSON escapes (`"`, `\`) or one
// whose case grep cannot fold (an accented word under a C locale) must still find its transcript,
// on the first search and on the repeat that trusts what grep said was absent.
{
  const root = tempDir("omc-search-escaped-");
  const cwd = "/work/escaped";
  const dir = join(root, "projects", projectDirName(cwd));
  const quoted = "aaaaaaaa-1111-4111-8111-111111111111";
  const slashed = "bbbbbbbb-2222-4222-8222-222222222222";
  const accented = "cccccccc-3333-4333-8333-333333333333";
  const cyrillic = "dddddddd-4444-4444-8444-444444444444";
  const turkish = "eeeeeeee-5555-4555-8555-555555555555";

  /** One user record saying `text`, written as the CLI writes it: one JSON line. */
  const said = (text: string) =>
    JSON.stringify({
      type: "user",
      uuid: `u-${text.length}`,
      timestamp: "2026-12-01T00:00:00Z",
      message: { role: "user", content: [{ type: "text", text }] },
    });

  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${quoted}.jsonl`), said('she said "quokka" twice'));
  await writeFile(join(dir, `${slashed}.jsonl`), said(String.raw`open C:\quokka\den now`));
  await writeFile(join(dir, `${accented}.jsonl`), said("ÉCLAIRCISSEMENT at noon"));
  await writeFile(join(dir, `${cyrillic}.jsonl`), said("ПРИВЕТ from the ik office"));
  await writeFile(join(dir, `${turkish}.jsonl`), said("İSTANBUL ALİ"));

  const routes = fakeRouteHost({ persisted: [{ id: "owner", cwd }] });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: () => [dir],
    projectsDir: [join(root, "projects")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(root, "claude"),
  });

  const { send } = await serveRoutes(routes.handler);

  // How many transcripts the last search had no kept records or absent mark for.
  let grepped = -1;

  /** The ids of the transcripts that hold `q`. */
  const idsFor = async (q: string): Promise<Array<string>> => {
    const url = `/dsh-oh-my-claude/search?q=${encodeURIComponent(q)}&cwd=${encodeURIComponent(cwd)}`;

    const body: { hits: Array<{ id: string }>; grepped: number } = JSON.parse(
      (await send("GET", url)).text,
    );

    grepped = body.grepped;

    return body.hits.map((h) => h.id);
  };

  const locale = process.env.LC_ALL;

  // The grep child inherits this process's env, as it inherits dsh-web's on a box.
  process.env.LC_ALL = "C";

  try {
    for (let round = 1; round <= 2; round += 1) {
      assert.deepEqual(await idsFor('"quokka"'), [quoted], `a quoted word, search ${round}`);
      assert.deepEqual(
        await idsFor(String.raw`c:\quokka\den`),
        [slashed],
        `a backslash, search ${round}`,
      );
      assert.deepEqual(await idsFor("éclaircissement"), [accented], `accented, search ${round}`);
      assert.deepEqual(await idsFor("istanbul"), [], `JS does not fold İ to i, search ${round}`);
      assert.deepEqual(await idsFor("İstanbul ali"), [turkish], `İ and ALİ, search ${round}`);
      assert.deepEqual(await idsFor("привет"), [cyrillic], `Cyrillic, search ${round}`);
    }

    // A word with no piece grep can match is filtered in JS; the repeat checks no file again, as
    // each one is either read and kept or marked absent.
    assert.deepEqual(await idsFor("ik"), [cyrillic], "a word grep cannot narrow");
    await idsFor("ik");
    assert.equal(grepped, 0, "and its misses are remembered");
  } finally {
    if (locale === undefined) {
      delete process.env.LC_ALL;
    } else {
      process.env.LC_ALL = locale;
    }
  }

  console.log("search finds escaped and accented words ok");
}

// The boot warm-up leaves every project dir's rows and dsh's session list kept, so the first
// Sessions request reads neither.
{
  const root = tempDir("omc-warm-");
  const dir = join(root, "projects", "-work-warm");
  const id = "99999999-9999-4999-8999-999999999999";

  await mkdir(dir, { recursive: true });

  await writeFile(
    join(dir, `${id}.jsonl`),
    JSON.stringify({
      type: "user",
      uuid: "u",
      timestamp: "2026-12-04T00:00:00Z",
      message: { role: "user", content: "warm me" },
    }),
  );

  let lists = 0;

  const store = {
    list: async () => {
      lists += 1;

      return [];
    },
    open: notFaked("sessionPersistence.open"),
    create: notFaked("sessionPersistence.create"),
  };

  const held = listedFileCount();

  await warmSessionLists([join(root, "projects")], undefined, store);

  assert.equal(listedFileCount(), held + 1, "the transcript's row is kept");
  assert.equal(lists, 1);

  await cachedSessionList(store);

  assert.equal(lists, 1, "the session list is kept");
  console.log("warm-up ok");
}

// pathRuns cuts a long file list into grep calls a command line can hold, in order, each run's
// characters (plus a separator per path) within the bound; one path over the bound runs alone.
{
  assert.deepEqual(pathRuns([], 10), []);
  assert.deepEqual(pathRuns(["aaaa", "bbbb", "cccc"], 10), [["aaaa", "bbbb"], ["cccc"]]);
  assert.deepEqual(pathRuns(["a".repeat(20), "b"], 10), [["a".repeat(20)], ["b"]]);

  const many = Array.from({ length: 5000 }, (_, i) => `/home/u/.claude/projects/p/${i}.jsonl`);
  const runs = pathRuns(many, 24_000);

  assert.deepEqual(runs.flat(), many, "every path, in order");
  assert.ok(runs.every((r) => r.reduce((n, p) => n + p.length + 1, 0) <= 24_000));
  console.log("pathRuns ok");
}

// A search with more matching transcripts than it reads reads the newest: 400 old matches in the
// first dir listed and the newest in the second, which grep's order puts past the cap.
{
  const root = tempDir("omc-search-cap-");
  const cwd = "/work/cap";
  const dirA = join(root, "a", projectDirName(cwd));
  const dirB = join(root, "b", projectDirName(cwd));
  const newest = "aaaaaaaa-0000-4000-8000-000000000000";

  await mkdir(dirA, { recursive: true });
  await mkdir(dirB, { recursive: true });

  /** One user record saying `text`. */
  const said = (text: string) =>
    JSON.stringify({
      type: "user",
      uuid: "u",
      timestamp: "2026-12-01T00:00:00Z",
      message: { role: "user", content: [{ type: "text", text }] },
    });

  for (let i = 0; i < 400; i++) {
    const path = join(dirA, `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, "0")}.jsonl`);

    await writeFile(path, said("an old numbat"));
    await utimes(path, 1_700_000_000 + i, 1_700_000_000 + i);
  }

  await writeFile(join(dirB, `${newest}.jsonl`), said("the newest numbat"));

  const routes = fakeRouteHost({ persisted: [{ id: "owner", cwd }] });

  registerSessionRoutes(routes.ctx, {
    log: () => {},
    projectDir: () => [dirA, dirB],
    projectsDir: [join(root, "a"), join(root, "b")],
    startedIds: async () => [],
    claudeIdOf: (id: string) => id,
    configDir: join(root, "claude"),
  });

  const { send } = await serveRoutes(routes.handler);
  const url = `/dsh-oh-my-claude/search?q=numbat&cwd=${encodeURIComponent(cwd)}`;
  const body: { hits: Array<{ id: string }> } = JSON.parse((await send("GET", url)).text);

  assert.equal(body.hits[0]?.id, newest, "the newest match was read and leads");

  // The one match past the cap is read in the background; the next search answers from memory.
  await searchFill();

  const again: { scanned: number; grepped: number } = JSON.parse((await send("GET", url)).text);

  assert.deepEqual(
    [again.scanned, again.grepped],
    [401, 0],
    "every match kept after the fill, none grepped",
  );
  console.log("search reads the newest first ok");
}
