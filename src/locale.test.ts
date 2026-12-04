import assert from "node:assert/strict";
import { busyEnterOf } from "./adapter/lane.js";
import { readFileSync } from "node:fs";
import { bindServerLocale, serverIsChinese, serverText } from "./locale.js";
import { HEADER_MARK, formatToolCall, formatToolResult, resetClock } from "./translator.js";

// Unbound (a test, an older dsh): English, placeholders filled.
assert.equal(serverText("planApprove"), "Approve");

assert.equal(serverText("notLoggedIn"), "not logged in");

assert.ok(serverText("loggedOutError", { host: "nova" }).startsWith("not logged in on nova."));

// The stored preference decides; any zh tag counts, anything else and a throwing read are English.
const reader = (preference?: string) => ({
  describe: () => [
    { ns: "other", value: {} },
    { ns: "locale", value: preference ? { preference } : {} },
  ],
});

assert.equal(serverIsChinese(reader("zh")), true);

assert.equal(serverIsChinese(reader("zh-CN")), true);

assert.equal(serverIsChinese(reader("en")), false);

assert.equal(serverIsChinese(reader()), false, "no stored pick");

// One read of dsh's settings answers for a second: a burst of server strings walks them once, and
// a language picked since shows once the second is up.
{
  let reads = 0;
  let tag = "en";

  const counted = {
    describe: () => {
      reads += 1;

      return [{ ns: "locale", value: { preference: tag } }];
    },
  };

  assert.equal(serverIsChinese(counted), false);
  assert.equal(serverIsChinese(counted), false);
  assert.equal(reads, 1, "the second call reused the first read");

  tag = "zh";

  const realNow = Date.now;
  Date.now = () => realNow() + 1000;

  try {
    assert.equal(serverIsChinese(counted), true, "read again once the second is up");
  } finally {
    Date.now = realNow;
  }

  assert.equal(reads, 2);
}

assert.equal(
  serverIsChinese({
    describe: () => {
      throw new Error("settings not mounted");
    },
  }),
  false,
);

// Bound to a Chinese pick: every string answers in Chinese, placeholders intact, and the disposer
// puts it back to English.
{
  const dispose = bindServerLocale(reader("zh"));
  assert.equal(serverText("planApprove"), "同意执行");
  const msg = serverText("loginFailure", { host: "nova", detail: "401" });
  assert.ok(msg.includes("nova") && msg.includes("401") && msg.includes("未登录"));
  dispose();
  assert.equal(serverText("planApprove"), "Approve");
}

// Tool headers: the words dsh translates on its own cards follow the stored language; Bash, Grep and
// Glob stay English as dsh keeps them. The glyph and HEADER_MARK the client folds on never change.
{
  const dispose = bindServerLocale(reader("zh"));
  const read = formatToolCall("read", JSON.stringify({ file_path: "/tmp/a.txt" }));
  assert.ok(read.startsWith(`▤${HEADER_MARK} 读取`), "Read is 读取, glyph and mark intact");
  assert.ok(
    formatToolCall("bash", JSON.stringify({ command: "ls" })).startsWith(`❯${HEADER_MARK} Bash`),
  );
  assert.ok(
    formatToolCall("pwsh", JSON.stringify({ command: "Get-ChildItem" })).startsWith(
      `❯${HEADER_MARK} PowerShell\n\`\`\`powershell\nGet-ChildItem`,
    ),
    "Claude's PowerShell tool draws as a shell card",
  );
  assert.ok(
    formatToolCall("grep", JSON.stringify({ pattern: "x" })).startsWith(`⌕${HEADER_MARK} Grep`),
  );
  assert.ok(
    formatToolResult("read", "/tmp/a.txt", "hi", false).startsWith(`▤${HEADER_MARK} 读取 · 输出`),
  );
  assert.ok(formatToolResult("bash", "", "boom", true).includes("Bash · 失败"));
  dispose();
  assert.ok(
    formatToolCall("read", "{}").startsWith(`▤${HEADER_MARK} Read`),
    "English when unbound",
  );
}

// Reset times in the limit lines read the Chinese way when the stored language is Chinese.
{
  const at = Date.parse("2026-09-24T15:00:00Z");
  const dispose = bindServerLocale(reader("zh"));
  const zh = resetClock(at, "UTC");
  dispose();
  const en = resetClock(at, "UTC");
  assert.ok(/周|月/.test(zh) || /\d{1,2}:\d{2}/.test(zh), `Chinese clock: ${zh}`);
  assert.ok(!/[ap]m/.test(zh), "no am/pm in Chinese");
  assert.ok(/[ap]m/.test(en), `English keeps am/pm: ${en}`);
}

// The package's own name and description on dsh's Plugins page. dsh 0.2.1 reads `meta.title` and
// `meta.description` from `locale/<lang>.json`; without them the card shows the npm name. The
// top-level pair stays for the dsh lines that read it there.
for (const lang of ["en", "zh"]) {
  const file: {
    title?: string;
    description?: string;
    meta?: { title?: string; description?: string };
  } = JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), "utf8"));

  assert.equal(file.meta?.title, "Oh My Claude", `${lang}: meta.title`);
  assert.ok((file.meta?.description ?? "").length > 20, `${lang}: meta.description`);
  assert.equal(file.title, file.meta?.title, `${lang}: top-level title matches`);
  assert.equal(file.description, file.meta?.description, `${lang}: top-level description matches`);
}

// The Claude-only refusal fills both placeholders in Chinese too.
{
  const dispose = bindServerLocale(reader("zh"));
  assert.equal(
    serverText("claudeOnly", { command: "btw", provider: "lutechi-llm" }),
    "/btw 只能在 Claude Code 会话中使用。此会话使用的是 lutechi-llm；请先选择一个 Claude 模型。",
  );
  dispose();
  // dsh's settings service hides secret fields only when asked with `redactSecrets`; any other
  // option name is ignored and every plugin's secrets come back in the clear. This stand-in does the
  // same, so the two readers must ask with the name dsh reads.
  {
    let leaked = 0;

    const dshLike = {
      describe: (options?: { redactSecrets?: boolean }) => {
        if (options?.redactSecrets !== true) {
          leaked++;
        }

        return [
          { ns: "locale", value: { preference: "zh-CN" } },
          { ns: "ui-conversation", value: { busyEnter: "steer" } },
        ];
      },
    };

    assert.equal(serverIsChinese(dshLike), true);
    assert.equal(busyEnterOf(dshLike), "steer");
    assert.equal(leaked, 0, "both reads asked dsh to hide secrets");
  }

  console.log("claude-only zh ok");
}
