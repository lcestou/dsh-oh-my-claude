// Claude's login token lasts about eight hours and only a working Claude renews it. When every session
// waits for a usage limit none works, and the plugin could no longer see that the limit is gone.
import type { SubprocessHandle } from "../process.js";
import { readLines } from "../read-lines.js";

/** Read the login and answer from it: no settings, hooks or MCP servers, nothing kept. */
const ARGS = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--no-session-persistence",
  "--strict-mcp-config",
  "--setting-sources",
  "",
];

/** Start Claude for the few seconds it takes to answer one question about its usage, without a prompt
 *  and so without using any: with a token that ran out it renews that first (CLI 2.1.357). Answers
 *  whether it replied in time; the caller reads the login again either way. Never rejects. */
export async function renewLogin(
  start: (args: Array<string>) => SubprocessHandle,
  timeoutMs = 60_000,
): Promise<boolean> {
  const child = start(ARGS);
  let timer: NodeJS.Timeout | undefined;

  const answered = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
    readLines(child.stdout, (line) => {
      if (line.includes('"request_id":"usage"')) {
        resolve(true);
      }
    });
    child.done.then(
      () => resolve(false),
      () => resolve(false),
    );
  });

  child.stderr.resume();
  child.stdin.on("error", () => {}); // it ended before reading: `done` answers for that

  for (const [id, request] of [
    ["init", { subtype: "initialize" }],
    ["usage", { subtype: "get_usage", skip_behaviors: true }],
  ]) {
    child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: id, request })}\n`);
  }

  try {
    return await answered;
  } finally {
    clearTimeout(timer);
    child.terminate();
  }
}
