// What a person reads when a save met a full disk, in both languages; every other error as it came.
import assert from "node:assert/strict";
import { failureShown, setClientLocale } from "./locale.js";

const raw = "ENOSPC: no space left on device, write";

setClientLocale("en");

assert.equal(
  failureShown(raw, "box1"),
  `The disk of box1 is full and nothing can be saved. Free some space there, then try again. (${raw})`,
);

setClientLocale("zh");

assert.equal(
  failureShown(raw, "box1"),
  `box1 的磁盘已满，无法保存任何内容。请你在那里腾出一些空间，然后再试一次。(${raw})`,
);

assert.equal(failureShown("boom", "box1"), "boom");

setClientLocale(undefined);

console.log("disk full text ok");
