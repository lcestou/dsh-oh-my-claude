// Offline self-check: bun src/mcp-add-remove.test.ts. No CLI, no file, no network.
import assert from "node:assert/strict";
import {
  buildAddServer,
  isMcpName,
  isMcpScope,
  isRemovableName,
  scopeNeedsCwd,
} from "./mcp-add-remove.js";
import { setClientLocale } from "./locale.js";

/** The built server of a form that was meant to be accepted; a refusal fails where it happened. */
const built = (out: ReturnType<typeof buildAddServer>) => {
  if ("error" in out) {
    assert.fail(out.error);
  }

  return out;
};

// A new name follows `claude mcp add-json` (2.1.355): letters, numbers, hyphens and underscores,
// and no dash in front, which argv would read as a flag.
{
  for (const ok of ["fs", "my_server", "a-b", "x1"]) {
    assert.ok(isMcpName(ok), ok);
  }

  for (const bad of ["", "-s", " fs", "a b", "a;b", "a$b", "@scope/name", "a.b", 7, null]) {
    assert.equal(isMcpName(bad), false, JSON.stringify(bad));
  }
}

// A name written by hand in `.mcp.json` has no such rule, and `claude mcp remove` takes it.
{
  for (const ok of ["fs", "a.b", "x y", "@scope/name"]) {
    assert.ok(isRemovableName(ok), ok);
  }

  for (const bad of ["", "-s", "--scope", 7, null, undefined]) {
    assert.equal(isRemovableName(bad), false, JSON.stringify(bad));
  }
}

// Only `user` is global; the other two are read from a directory, so the route needs the cwd.
{
  assert.equal(scopeNeedsCwd("user"), false);
  assert.equal(scopeNeedsCwd("local"), true);
  assert.equal(scopeNeedsCwd("project"), true);
  assert.ok(isMcpScope("project"));
  assert.equal(isMcpScope("managed"), false, "the CLI takes it, this form does not offer it");
}

// A stdio server: one argument per line, env only when there is some.
{
  const out = built(
    buildAddServer({
      name: "fs",
      scope: "user",
      transport: "stdio",
      command: "  npx  ",
      args: "-y\n@modelcontextprotocol/server-filesystem\n\n/tmp\n",
      env: "TOKEN=abc\nEMPTY=\n",
    }),
  );

  assert.equal(out.scope, "user");
  assert.deepEqual(out.json, {
    type: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
    env: { TOKEN: "abc", EMPTY: "" },
  });

  const bare = built(
    buildAddServer({ name: "x", scope: "local", transport: "stdio", command: "x" }),
  );

  assert.deepEqual(bare.json, { type: "stdio", command: "x", args: [] }, "no env key when empty");
  assert.deepEqual(
    built(
      buildAddServer({ name: "x", scope: "local", transport: "stdio", command: "x", env: "  " }),
    ).json,
    { type: "stdio", command: "x", args: [] },
    "blank lines are not env",
  );

  // A key named like the failure shape is still just a key.
  assert.deepEqual(
    built(
      buildAddServer({
        name: "x",
        scope: "local",
        transport: "stdio",
        command: "x",
        env: "error=1",
      }),
    ).json,
    {
      type: "stdio",
      command: "x",
      args: [],
      env: { error: "1" },
    },
  );
  assert.deepEqual(
    built(
      buildAddServer({
        name: "x",
        scope: "local",
        transport: "http",
        url: "https://h",
        headers: "error: 1",
      }),
    ).json,
    { type: "http", url: "https://h", headers: { error: "1" } },
  );
}

// An http or sse server: an absolute http(s) URL and optional headers.
{
  const out = built(
    buildAddServer({
      name: "api",
      scope: "project",
      transport: "http",
      url: " https://example.com/mcp ",
      headers: "Authorization: Bearer x\nX-Trace: 1",
    }),
  );

  assert.deepEqual(out.json, {
    type: "http",
    url: "https://example.com/mcp",
    headers: { Authorization: "Bearer x", "X-Trace": "1" },
  });
  assert.deepEqual(
    built(buildAddServer({ name: "s", scope: "user", transport: "sse", url: "http://h/e" })).json,
    {
      type: "sse",
      url: "http://h/e",
    },
  );
}

// Everything the form can get wrong is refused here, not by the CLI at spawn.
{
  const refused = (form: Parameters<typeof buildAddServer>[0], why: string) => {
    const out = buildAddServer(form);
    assert.ok("error" in out, why);
  };

  refused({ scope: "user", transport: "stdio", command: "x" }, "no name");
  refused(
    { name: "-rf", scope: "user", transport: "stdio", command: "x" },
    "a name read as a flag",
  );
  refused({ name: "a", scope: "managed", transport: "stdio", command: "x" }, "a scope not offered");
  refused(
    { name: "a", scope: "user", transport: "grpc", url: "http://h" },
    "a transport that is not one",
  );
  refused({ name: "a", scope: "user", transport: "stdio", command: "   " }, "no command");
  refused({ name: "a", scope: "user", transport: "http", url: "example.com" }, "no scheme");
  refused({ name: "a", scope: "user", transport: "http", url: "javascript:alert(1)" }, "not http");
  refused({ name: "a", scope: "user", transport: "http" }, "no url at all");
  refused(
    { name: "a", scope: "user", transport: "stdio", command: "x", env: "not an assignment" },
    "an env line without =",
  );
  refused(
    { name: "a", scope: "user", transport: "stdio", command: "x", env: "1BAD=x" },
    "an env name a shell would not take",
  );
  refused(
    { name: "a", scope: "user", transport: "http", url: "http://h", headers: "no colon here" },
    "a header line without a colon",
  );
}

// The form shows these refusals as they come, so each one a person can cause there is in the
// language the page shows.
{
  const base = { name: "a", scope: "user", transport: "stdio", command: "x" };
  setClientLocale("zh-CN");

  try {
    for (const form of [
      { ...base, name: "a b" },
      { ...base, command: "" },
      { ...base, env: "no equals sign" },
      { ...base, transport: "http", url: "example.com" },
      { ...base, transport: "http", url: "ftp://h" },
      { ...base, transport: "http", url: "http://h", headers: "no colon" },
    ]) {
      const out = buildAddServer(form);
      assert.match("error" in out ? out.error : "", /\p{Script=Han}/u, JSON.stringify(form));
    }
  } finally {
    setClientLocale(undefined);
  }
}

console.log("mcp-add-remove ok");
