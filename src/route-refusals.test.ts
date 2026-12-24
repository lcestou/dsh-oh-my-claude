// Offline self-check: bun src/route-refusals.test.ts. The refusals behind the Boxes, Add workspace
// and usage views follow the page's language, and an unreachable box says that it is the box.
import assert from "node:assert/strict";
import { setClientLocale } from "./locale.js";
import { setPermissionRule } from "./permissions.js";
import { validateTailnetJoin } from "./reach.js";
import {
  probeBox,
  validateBoxes,
  validateRemoteWorkspaceInput,
  validateSshBoxes,
} from "./sessions.js";

const box = { name: "Attic", url: "http://attic.test" };

/** What a probe of `box` answers when its `fetch` does `reply`. */
const probed = async (reply: () => Promise<Response>): Promise<string> => {
  const r = await probeBox(box, reply);

  return r.ok ? "" : r.error;
};

/** `fetch`'s rejection when nothing listens: the socket's own words sit on `cause`. */
const refused = () =>
  Promise.reject(
    new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:1") }),
  );

const page = () => Promise.resolve(new Response("<html>hello</html>"));

const late = () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError"));

assert.equal(await probed(refused), "the box did not answer (connect ECONNREFUSED 127.0.0.1:1)");

assert.equal(await probed(late), "the box did not answer (The operation timed out.)");

assert.match(await probed(page), /not the way Oh My Claude does/, "a page is not a parser error");

setClientLocale("zh-CN");

const chinese = [
  validateBoxes([{ name: "", url: "" }]).error,
  validateBoxes([{ name: "Attic", url: "attic" }]).error,
  validateBoxes([box, { ...box, name: "Loft" }]).error,
  validateSshBoxes([{ name: "Attic", host: "a b" }]).error,
  validateSshBoxes([
    { name: "Attic", host: "a" },
    { name: "attic", host: "b" },
  ]).error,
  validateRemoteWorkspaceInput({ name: "x", host: "attic", remoteCwd: "src" }).error,
  validateTailnetJoin({ loginServer: "attic" }).error,
  await probed(refused),
  await probed(page),
  await probed(() => Promise.resolve(new Response("", { status: 404 }))),
  await probed(() => Promise.resolve(new Response("", { status: 500 }))),
];

for (const text of chinese) {
  assert.match(text ?? "", /[\u4e00-\u9fff]/, `not in Chinese: ${text}`);
}

setClientLocale(undefined);

// The rule editor runs in the browser, so its refusal is a code the page words.
assert.equal(setPermissionRule("{}", "allow", "not a rule", "add").error, "rule");

assert.equal(setPermissionRule("[]", "allow", "Bash", "add").error, "settings");

console.log("route-refusals: ok");
