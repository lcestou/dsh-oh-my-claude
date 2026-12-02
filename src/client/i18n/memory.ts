// Settings → Oh My Claude → Memory: the switch that holds a new Claude Code process while the
// machine is short of free memory, and its three numbers.

/** English. */
export const en = {
  "memory.title": "Wait for free memory before starting Claude",
  "memory.desc":
    "Stops a burst of sessions or subagents from starting more Claude Code processes than this machine can hold. While a new one waits, its status line says so; if no memory frees up in time, the turn stops and says why.",
  "memory.freeNow": "Free now: {free} of {total}",
  "memory.freeUnknown": "This system does not report free memory, so nothing waits here.",
  "memory.freeErr": "Free memory could not be read.",
  "memory.reserveLabel": "Keep free (MB)",
  "memory.reserveNote": "Keeps at least {amount} free on this machine.",
  "memory.reserveCapped":
    "Keeps at least {amount} free on this machine: the reserve is capped at 8% of its memory.",
  "memory.childLabel": "Each new Claude (MB)",
  "memory.waitLabel": "Longest wait (min)",
} as const;

/** Chinese. */
export const zh = {
  "memory.title": "启动 Claude 前等待空闲内存",
  "memory.desc":
    "防止大量会话或子智能体同时启动超出本机承受能力的 Claude Code 进程。新进程等待时，它的状态行会显示正在等待；如果在时限内没有空出内存，本轮会停止并说明原因。",
  "memory.freeNow": "当前空闲：{free} / {total}",
  "memory.freeUnknown": "此系统不报告空闲内存，因此这里不会等待。",
  "memory.freeErr": "无法读取空闲内存。",
  "memory.reserveLabel": "保留空闲 (MB)",
  "memory.reserveNote": "本机至少保留 {amount} 空闲。",
  "memory.reserveCapped": "本机至少保留 {amount} 空闲：预留值上限为内存的 8%。",
  "memory.childLabel": "每个新 Claude (MB)",
  "memory.waitLabel": "最长等待 (分钟)",
} as const;
