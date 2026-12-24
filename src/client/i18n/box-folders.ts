// Strings for an SSH box's shared folders in Settings → Boxes (src/client/box-folders.tsx).

/** English. */
export const en = {
  "boxFolders.button": "Shared folders",
  "boxFolders.buttonAria": "Shared folders of {name}",
  "boxFolders.countOne": "{n} shared folder",
  "boxFolders.countOther": "{n} shared folders",
  "boxFolders.hint":
    "For a folder this PC and {name} can both open, under different paths. A session in it that runs on {name} then works in the same folder there, not in {name}'s home.",
  "boxFolders.here": "Folder on this PC",
  "boxFolders.there": "The same folder on {name}",
  "boxFolders.add": "Add",
  "boxFolders.addAria": "Add {here}, which is {there} on {name}",
  "boxFolders.removeAria": "Remove {here}",
  "boxFolders.found": "Found on both machines",
  "boxFolders.looking": "Looking for folders both machines have mounted…",
} as const;

/** Chinese, one per English key. */
export const zh = {
  "boxFolders.button": "共享文件夹",
  "boxFolders.buttonAria": "{name} 的共享文件夹",
  "boxFolders.countOne": "{n} 个共享文件夹",
  "boxFolders.countOther": "{n} 个共享文件夹",
  "boxFolders.hint":
    "适用于本机和 {name} 都能打开、但路径不同的文件夹。在其中且运行于 {name} 的会话会使用那边的同一文件夹，而不是 {name} 的主目录。",
  "boxFolders.here": "本机上的文件夹",
  "boxFolders.there": "{name} 上的同一文件夹",
  "boxFolders.add": "添加",
  "boxFolders.addAria": "添加 {here}，在 {name} 上为 {there}",
  "boxFolders.removeAria": "移除 {here}",
  "boxFolders.found": "两台机器上都有",
  "boxFolders.looking": "正在查找两台机器都已挂载的文件夹…",
} as const;
