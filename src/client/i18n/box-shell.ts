// Strings for a computer's Shell choice in Settings → Boxes (src/client/box-shell.tsx).

/** English. */
export const en = {
  "boxShell.auto": "Shell: Automatic",
  "boxShell.bashOnly": "Shell: Bash only",
  "boxShell.powershellOnly": "Shell: PowerShell only",
  "boxShell.windowsOnly": "Shell (Windows only)",
  "boxShell.aria": "Shell on {name}",
  "boxShell.offAria": "Shell (Windows only) on {name}",
  "boxShell.autoNote": "Claude Code decides which shell tools Claude gets here.",
  "boxShell.bashNote": "Bash needs Git for Windows. Without it Claude has no shell.",
  "boxShell.powershellNote":
    "Claude Code asks before some harmless PowerShell commands. A session with approvals off denies them.",
} as const;

/** Chinese, one per English key. */
export const zh = {
  "boxShell.auto": "Shell：自动",
  "boxShell.bashOnly": "Shell：仅 Bash",
  "boxShell.powershellOnly": "Shell：仅 PowerShell",
  "boxShell.windowsOnly": "Shell（仅限 Windows）",
  "boxShell.aria": "{name} 上的 Shell",
  "boxShell.offAria": "{name} 上的 Shell（仅限 Windows）",
  "boxShell.autoNote": "由 Claude Code 决定 Claude 在这里有哪些 shell 工具。",
  "boxShell.bashNote": "Bash 需要 Git for Windows。没有它，Claude 就没有可用的 shell。",
  "boxShell.powershellNote":
    "有些无害的 PowerShell 命令，Claude Code 也会先请求批准。关闭了批准的会话会直接拒绝它们。",
} as const;
