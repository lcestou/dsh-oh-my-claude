import { modeForAccess } from "./cli.js";

/** How long a turn waits at boot for dsh's sandbox policy service before it counts as absent. */
export const SHIELD_WAIT_MS = 10_000;

/** The session events dsh writes when a person moves the shield, one per setting. */
export const SHIELD_EVENTS: ReadonlySet<string> = new Set([
  "permission/preset",
  "sandbox/mode",
  "approval/policy",
]);

/** What dsh says about a session's access right now. A part its service does not answer is absent. */
export interface Shield {
  /** The file policy its sandbox enforces. */
  sandbox?: string | undefined;
  /** `never` answers every approval with "rejected", with nobody asked. */
  approval?: string | undefined;
  /** The preset name on the shield; `custom` or a configured name says nothing by itself. */
  preset?: string | undefined;
}

/** The access mode a shield stands for, undefined when dsh answered nothing.
 *
 *  A preset with a name of its own is judged by its two settings, never by the name. Full access
 *  for Claude also means "do not ask", so a preset of that kind which wants to be asked counts as
 *  workspace-write, as does one whose settings or name cannot be read (at boot the presets may come
 *  after the sandbox policy): never more than the person chose. */
export function accessOf({ sandbox, approval, preset }: Shield): string | undefined {
  const named = preset === "auto" ? "danger-full-access" : preset;
  const known = named !== undefined && modeForAccess(named) !== undefined;

  if (sandbox === undefined) {
    return named === undefined || known ? named : "workspace-write";
  }

  if (sandbox === "danger-full-access" && !known && approval !== "never") {
    return "workspace-write";
  }

  return sandbox;
}
