// Words several areas of the plugin share that dsh's own `common` namespace does not have. The
// shared words dsh does have (Copy, Cancel, Loading…) come from dsh itself; see ./dsh-common.ts.

/** English. */
export const en = {
  "common.remove": "Remove",
  "common.unknownError": "unknown error",
  "common.badReply": "dsh's answer could not be read. Reload the page.",
} as const;

/** Chinese, one per English key. */
export const zh = {
  "common.remove": "移除",
  "common.unknownError": "未知错误",
  "common.badReply": "无法读取 dsh 的回复。请刷新页面。",
} satisfies Record<keyof typeof en, string>;
