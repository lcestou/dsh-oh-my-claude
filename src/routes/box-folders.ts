// The folder rules of one saved SSH box: `GET /box-folders?host=` offers some, read from the mounts
// of this PC and of the box; `PUT /box-folders` adds or removes one.
import { realpath } from "node:fs/promises";
import { hostname, networkInterfaces } from "node:os";
import { netMounts, suggestRules, validateFolderRules } from "../box-folders.js";
import type { FolderRule, MountedBox } from "../box-folders.js";
import { serverText } from "../locale.js";
import { stringOf } from "../decode.js";
import { errorText, shq, sshArgs } from "../process.js";
import { realDirAt } from "../remote-fs.js";
import type { JsonReply, readBody, SshBox } from "../sessions.js";
import { UNHANDLED } from "./context.js";
import type { RouteHandler } from "./context.js";

/** What the group needs from the session routes. */
export interface BoxFoldersCtx {
  ROUTE_PREFIX: string;
  json: JsonReply;
  readBody: typeof readBody;
  /** The saved boxes; only one of these is asked, so the route cannot ssh anywhere else. */
  sshBoxes: () => Promise<Array<SshBox>>;
  /** Runs `change` on the box list as saved, one save at a time, then writes what it returns, applies
   *  its rules and tells the open pages. Undefined from `change` writes nothing. */
  updateBoxes: (change: (boxes: Array<SshBox>) => Array<SshBox> | undefined) => Promise<void>;
  /** Runs a command and answers what it printed, with `error` set when it failed. */
  run: (
    cmd: string,
    args: Array<string>,
    env?: NodeJS.ProcessEnv,
    cwd?: string,
    timeout?: number,
  ) => Promise<{ out: string; error?: string }>;
}

const MARK = "<<omc-names>>";

/** Prints the box's mounts, then every name and address it goes by. `hostname -I` is Linux only and
 *  may fail; `sh -c` keeps the script the same under any login shell. */
const BOX_SCRIPT = `sh -c ${shq(`mount; echo '${MARK}'; hostname; hostname -I 2>/dev/null; true`)}`;

/** This PC's mounts and names. Windows has no `mount` that lists its drives, so it names none. */
async function thisPc(run: BoxFoldersCtx["run"]): Promise<MountedBox> {
  const mounts = process.platform === "win32" ? "" : (await run("mount", [])).out;

  const addresses = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => !a.internal)
    .map((a) => a.address);

  return { mounts: netMounts(mounts), names: new Set([hostname().toLowerCase(), ...addresses]) };
}

/**
 * `rule` with the real path of both folders, or why it cannot be saved. dsh names a workspace by its
 * real path, so a rule typed through a link matches, and on Windows one typed with a mapped drive's
 * letter. On the box the CLI files a chat under the real path, and the folder-trust check must judge
 * the folder itself, not a link or a `..` that passes through a trusted one. A mistyped folder is
 * refused, since every session would start in the box's home with nothing said.
 */
async function realRule(
  host: string,
  rule: FolderRule,
): Promise<{ rule: FolderRule; error?: undefined } | { error: string }> {
  const here = await realpath(rule.here).catch(() => undefined);

  if (here === undefined) {
    return { error: serverText("noFolder", { dir: rule.here }) };
  }

  try {
    const there = await realDirAt({ sshHost: host }, rule.there);

    return there === undefined
      ? { error: serverText("noFolderOn", { dir: rule.there, host }) }
      : { rule: { here, there } };
  } catch (error) {
    return { error: errorText(error) };
  }
}

/** Rules worth offering for `box`, without the ones already saved. An unreachable box offers none;
 *  its row in Boxes already says what is wrong. */
async function offersFor(run: BoxFoldersCtx["run"], box: SshBox): Promise<Array<FolderRule>> {
  const [pc, far] = await Promise.all([
    thisPc(run),
    run("ssh", sshArgs(box.host, BOX_SCRIPT), undefined, undefined, 12_000),
  ]);

  if (far.error !== undefined) {
    return [];
  }

  const [mounts = "", names = ""] = far.out.split(MARK);
  const address = box.host.replace(/^.*@/, "");

  const there = {
    mounts: netMounts(mounts),
    names: new Set(`${address} ${names}`.toLowerCase().trim().split(/\s+/)),
  };

  const known = new Set((box.folders ?? []).map((r) => r.here));

  return suggestRules(pc, there).filter((r) => !known.has(r.here));
}

/** The two routes. A change is `{ host, add: rule }` or `{ host, remove: here }`, never a whole
 *  list: looking a folder up can take as long as the box takes to answer, and what another tab saved
 *  meanwhile has to survive. */
export function boxFoldersRoutes(c: BoxFoldersCtx): RouteHandler {
  return async (req, res, url) => {
    if (url.pathname !== `${c.ROUTE_PREFIX}/box-folders`) {
      return UNHANDLED;
    }

    /** One saved box by host, read now. */
    const boxAt = async (host: string | undefined) =>
      (await c.sshBoxes()).find((b) => b.host === host);

    if (req.method === "GET") {
      const box = await boxAt(url.searchParams.get("host") ?? "");

      return box === undefined
        ? c.json(res, 400, { error: serverText("boxGone") })
        : c.json(res, 200, { suggestions: await offersFor(c.run, box) });
    }

    if (req.method !== "PUT") {
      return UNHANDLED;
    }

    const body = await c.readBody(req);
    const host = stringOf(body.host);

    if (host === undefined || (await boxAt(host)) === undefined) {
      return c.json(res, 400, { error: serverText("boxGone") });
    }

    let added: FolderRule | undefined;

    if (body.add !== undefined) {
      const asked = validateFolderRules([body.add]);

      if (asked.error !== undefined) {
        return c.json(res, 400, { error: asked.error });
      }

      for (const rule of asked.rules) {
        const real = await realRule(host, rule);

        if (real.error !== undefined) {
          return c.json(res, 400, { error: real.error });
        }

        added = real.rule;
      }
    }

    let folders: Array<FolderRule> = [];
    let refused: string | undefined = serverText("boxGone");

    // The list as it is now that the box has answered: it can have been removed meanwhile.
    await c.updateBoxes((boxes) => {
      const box = boxes.find((b) => b.host === host);

      if (box === undefined) {
        return undefined;
      }

      const kept = (box.folders ?? []).filter((r) => r.here !== body.remove);
      const next = validateFolderRules((added ? [...kept, added] : kept).map((r) => ({ ...r })));
      refused = next.error;

      if (next.error !== undefined) {
        return undefined;
      }

      folders = next.rules;

      return boxes.map((b) => (b === box ? { ...b, folders } : b));
    });

    return refused === undefined
      ? c.json(res, 200, { folders })
      : c.json(res, 400, { error: refused });
  };
}
