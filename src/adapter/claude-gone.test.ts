// The `claude` binary is gone when a turn starts it: the failure says what to do, with the raw exit.
import assert from "node:assert/strict";
import { hostname, tmpdir } from "node:os";
import { asSessionId } from "../dsh.js";
import { setClientLocale } from "../locale.js";
import { fakeClaudeProcess, fakePluginContext } from "../test-context.js";
import { ClaudeCodeAdapter } from "./class.js";
import { Config } from "./config.js";

const adapter = new ClaudeCodeAdapter(fakePluginContext(), Config({}));

/** The failure text after Claude exited with `code` and `stderr`, started in `cwd`. */
const failure = (exitCode: number, stderr: string, cwd = tmpdir()): string => {
  const reason = adapter.endReason(
    fakeClaudeProcess({ exitCode, stderr, cwd }),
    { sessionId: asSessionId("s"), provider: "claude-code", model: "m", messages: [] },
    false,
  );

  return reason.kind === "error" ? reason.failure.message : "";
};

setClientLocale("en");

assert.equal(
  failure(-1, "spawn claude ENOENT\n"),
  `Claude Code is not installed on ${hostname()}, or not where dsh can find it. Open Settings → Oh My Claude → Boxes, copy the install command shown there, run it once, then press Refresh there. (claude exited -1: spawn claude ENOENT)`,
);

setClientLocale("zh");

assert.equal(
  failure(-1, "spawn claude ENOENT\n"),
  `${hostname()} 上没有安装 Claude Code，或者 dsh 找不到它。打开 设置 → Oh My Claude → 主机，复制那里显示的安装命令并运行一次，然后在那里点击刷新。 (claude 已退出（-1）：spawn claude ENOENT)`,
);

setClientLocale("en");

// Any other end, and a working folder that is gone (Node words it the same), stay as they were.
assert.equal(failure(1, "boom"), "claude exited 1: boom");

assert.equal(
  failure(-1, "spawn claude ENOENT", "/made-up/gone"),
  "claude exited -1: spawn claude ENOENT",
);

console.log("claude gone ok");

process.exit(0);
