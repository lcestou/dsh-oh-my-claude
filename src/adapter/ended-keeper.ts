// The folder a keeper leaves behind. Each start of Claude makes one, a busy day makes a thousand, and
// its spec holds Claude's whole environment, so it goes soon after its Claude has ended.
import { readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pidAlive, readKeeperInfo, readKeeperSpec } from "../process.js";
import type { SubprocessHandle } from "../process.js";
import { trace } from "../state.js";

/** A keeper stays three seconds after its Claude; this leaves room for a slow computer. */
const LINGER_MS = 15_000;

/** Remove the folder of an ended keeper and its socket, and leave a line in resume.log saying how it
 *  ended. An end nobody asked for takes the last lines of the keeper's own log with it: they are the
 *  only record of why. Never rejects. */
export async function dropEndedKeeper(
  dir: string,
  stateDir: string,
  orphanKilled = false,
): Promise<void> {
  const log = join(stateDir, "resume.log");
  const info = readKeeperInfo(dir);
  const spec = readKeeperSpec(dir);

  await trace(
    log,
    `dropping keeper ${basename(dir)} for ${info?.sessionId ?? "?"}: exit=${JSON.stringify(info?.exit ?? null)} endedBy=${info?.endedBy ?? "?"} keeperAlive=${info ? pidAlive(info.pid) : "?"} claudeAlive=${info ? pidAlive(info.claudePid) : "?"} spec=${spec ? "ok" : "missing"} orphanKilled=${orphanKilled}`,
  );

  if (info?.endedBy !== "client") {
    const text = await readFile(join(dir, "keeper.log"), "utf8").catch(() => "");

    for (const line of text.split("\n").slice(-20)) {
      if (line) {
        await trace(log, `  keeper.log: ${line}`);
      }
    }
  }

  // A socket moved out of the directory (keeper-socket.ts) outlives a keeper that was killed
  // before its exit handler ran; only a name that function makes is removed.
  if (spec?.sock && /^k-[0-9a-f]{24}\.sock$/.test(basename(spec.sock))) {
    await rm(spec.sock, { force: true }).catch(() => {});
  }

  await rm(dir, { recursive: true, force: true }).catch(() => {});
}

/** Once the handle's process is over, drop its folder. A handle also ends when only its connection
 *  did (dsh going down, another dsh taking over), so a keeper or Claude still running keeps the
 *  folder, and the next dsh start looks at it. */
export function dropWhenOver(
  handle: SubprocessHandle,
  dir: string,
  stateDir: string,
  lingerMs = LINGER_MS,
): SubprocessHandle {
  /** Look once, after the keeper has had its time to leave. */
  const clear = async () => {
    await handle.done;
    await sleep(lingerMs, undefined, { ref: false });
    const info = readKeeperInfo(dir);

    if (info?.exit && !pidAlive(info.pid) && !pidAlive(info.claudePid)) {
      await dropEndedKeeper(dir, stateDir);
    }
  };

  clear().catch(() => {}); // the next dsh start clears what this could not

  return handle;
}
