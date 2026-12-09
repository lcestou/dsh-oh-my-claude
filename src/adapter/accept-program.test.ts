// The accept-program card's server half: the path is read from the CLI's refusal, the command is
// built from it alone, and the route runs it only for a session with a refusal on record.
import { strict as assert } from "node:assert";
import type { IncomingMessage } from "node:http";
import { serverText } from "../locale.js";
import { acceptProgramRoutes } from "../routes/accept-program.js";
import { objectOf, parseJson, serveRoutes } from "../test-context.js";
import { acceptProgram, acceptProgramPath, cliArgv, withAcceptProgram } from "./accept-program.js";
import type { AcceptReply, CommandResult } from "./accept-program.js";

// The CLI's 2.1.339 phrasings: one names the program, the others name only the command.
assert.equal(
  acceptProgramPath(
    "PATH now finds /opt/new/git, in case a command put it there. If you installed it, run claude accept-program /opt/new/git and restart.",
  ),
  "/opt/new/git",
);

assert.equal(acceptProgramPath("run claude accept-program ~/bin/bwrap."), "~/bin/bwrap");

assert.equal(
  acceptProgramPath(String.raw`run claude accept-program C:\Tools\git.exe and restart`),
  String.raw`C:\Tools\git.exe`,
);

assert.equal(
  acceptProgramPath(
    "git: not installed, or the copy Claude Code saved has moved or cannot run (install it, or run claude accept-program with the full path of a copy you installed, then restart)",
  ),
  null,
);

assert.equal(acceptProgramPath("Sandbox is off: run claude accept-program for details"), null);

assert.equal(acceptProgramPath("claude exited 1: boom"), undefined);

// The explanation keeps the CLI's own words and names the machine.
{
  const refusal = "run claude accept-program for details";
  const shown = withAcceptProgram(refusal, "box1");
  assert.ok(shown.includes(refusal) && shown.includes("box1"));
  assert.equal(withAcceptProgram("claude exited 1: boom", "box1"), "claude exited 1: boom");
}

/** A runner that records the arguments it was given and answers `result`. */
const recorder = (result: CommandResult) => {
  const seen: Array<Array<string>> = [];

  return {
    seen,
    run: async (args: Array<string>) => {
      seen.push(args);

      return result;
    },
  };
};

// Accept runs with the named path; list, or no path known, runs bare.
{
  const ok = recorder({ out: "Claude Code will run /opt/new/git\n", err: "", exit: 0 });
  const accepted = await acceptProgram({ path: "/opt/new/git", label: "here" }, false, ok.run);
  assert.deepEqual(ok.seen, [["accept-program", "/opt/new/git"]]);
  assert.deepEqual(accepted, {
    ok: true,
    accepted: true,
    output: "Claude Code will run /opt/new/git",
  });

  const listed = await acceptProgram({ path: "/opt/new/git", label: "here" }, true, ok.run);
  assert.deepEqual(ok.seen[1], ["accept-program"]);
  assert.equal(listed.accepted, false, "listing accepts nothing");

  const bare = await acceptProgram({ path: null, label: "here" }, false, ok.run);
  assert.deepEqual(ok.seen[2], ["accept-program"]);
  assert.equal(bare.accepted, false);

  const refused = recorder({ out: "", err: 'Couldn\'t accept "/opt/new/git"', exit: 1 });
  const no = await acceptProgram({ path: "/opt/new/git", label: "here" }, false, refused.run);
  assert.deepEqual(no, { ok: false, accepted: false, output: 'Couldn\'t accept "/opt/new/git"' });
}

// The route: a session with no refusal on record gets 409 and runs nothing; the browser's body
// carries only the session and `list`, never a path.
{
  const calls: Array<[string, boolean]> = [];

  const route = acceptProgramRoutes({
    ROUTE_PREFIX: "/p",
    json: (res, status, value) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    },
    readBody: async (req: IncomingMessage) => {
      let s = "";

      for await (const c of req) {
        s += String(c);
      }

      return s ? objectOf(parseJson(s)) : {};
    },
    acceptProgram: async (sessionId, list): Promise<AcceptReply | undefined> => {
      calls.push([sessionId, list]);

      return sessionId === "s1" ? { ok: true, accepted: !list, output: "done" } : undefined;
    },
  });

  const { send } = await serveRoutes(() => async (req, res) => {
    const r = await route(req, res, new URL(req.url ?? "/", "http://x"));

    if (typeof r === "symbol") {
      res.writeHead(404).end();
    }
  });

  const a = await send(
    "POST",
    "/p/accept-program",
    JSON.stringify({ session: "s1", path: "/evil" }),
  );

  assert.equal(a.status, 200);
  assert.deepEqual(objectOf(parseJson(a.text)), { ok: true, accepted: true, output: "done" });

  const none = await send("POST", "/p/accept-program", JSON.stringify({ session: "s2" }));
  assert.equal(none.status, 409);
  assert.equal(
    objectOf(parseJson(none.text)).error,
    serverText("acceptNothing"),
    "shown text is translated",
  );

  const bad = await send("POST", "/p/accept-program", JSON.stringify({}));
  assert.equal(bad.status, 400);
  assert.equal(objectOf(parseJson(bad.text)).error, serverText("acceptSessionRequired"));

  const other = await send("GET", "/p/accept-program");
  assert.equal(other.status, 404);

  assert.deepEqual(calls, [
    ["s1", false],
    ["s2", false],
  ]);
}

console.log("ok accept-program");

process.exit(0);

// A home-relative program path: expanded here (no shell runs the command), left bare for the far
// box's shell to expand over ssh. Other arguments are unchanged.
{
  const [cmd, argv] = cliArgv("claude", ["accept-program", "~/bin/git"], undefined, "/home/u");
  assert.equal(cmd, "claude");
  assert.deepEqual(argv, ["accept-program", "/home/u/bin/git"]);

  const [, remote] = cliArgv("claude", ["accept-program", "~/bin/git"], "box", "/home/u");
  const line = remote.at(-1) ?? "";
  assert.equal(line.includes("~/'bin/git'") && !line.includes("'~/"), true, `~ left bare: ${line}`);
  console.log("accept-program home path ok");
}
