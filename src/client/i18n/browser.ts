// Strings for the directory browser (src/client/browser.tsx).
//
// The dialog's copy (title, Home, New folder, Open, …) comes through the `t` prop, which reads
// dsh's own `directory-browser` dictionary first. The same keys are here in dsh's words for a dsh
// that did not register it, as with its native folder picker (Desktop). `folderPath`, the
// breadcrumb nav's label, has no key there.

/** English. */
export const en = {
  "browser.folderPath": "Folder path",
  "browser.title": "Select Workspace Directory",
  "browser.home": "Home",
  "browser.newFolder": "New folder",
  "browser.folderName": "Folder name",
  "browser.createIn": 'New folder in "{name}"',
  "browser.untitledFolder": "Untitled folder",
  "browser.create": "Create",
  "browser.cancel": "Cancel",
  "browser.open": "Open",
  "browser.editPath": "Edit path",
  "browser.loading": "Loading…",
  "browser.truncated": "Too many folders to list; only the beginning is shown.",
  "browser.showHidden": "Show hidden files",
} as const;

/** Chinese, one per English key. */
export const zh = {
  "browser.folderPath": "文件夹路径",
  "browser.title": "选择文件夹",
  "browser.home": "主目录",
  "browser.newFolder": "新建文件夹",
  "browser.folderName": "文件夹名称",
  "browser.createIn": '在"{name}"中新建文件夹',
  "browser.untitledFolder": "未命名文件夹",
  "browser.create": "创建",
  "browser.cancel": "取消",
  "browser.open": "打开",
  "browser.editPath": "编辑路径",
  "browser.loading": "加载中…",
  "browser.truncated": "文件夹过多，仅显示开头部分。",
  "browser.showHidden": "显示隐藏文件",
} satisfies Record<keyof typeof en, string>;
