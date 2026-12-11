import type { PluginContext } from "../dsh.js";
import type { OmcEvent } from "../events.js";
import type { TestGateRun } from "../test-gate.js";
/** Whose system prompt a session's turns carry: dsh's, or Claude Code's own. */
export type SystemPromptMode = "claude" | "dsh";
/** The mode a session's turns run with: the mount's own `dsh` always, else dsh's when engine mode
 *  sends it for the session's preset (`sends`), else the mount's own. */
export declare const systemPromptMode: (own: SystemPromptMode, sends: boolean) => SystemPromptMode;
/** The `GET /starter` body: the session's saved opener and the default one, "" for none. */
export declare const starterReply: (starters: ReadonlyMap<string, string> | undefined, session: string) => {
    session: string;
    fallback: string;
};
/** The `GET /test-gate/run` body for `session`, or undefined for an id that is not a session id
 *  (the path is built from it, so nothing else is read). */
export declare function runReply(stateDir: string, session: string): Promise<{
    run: TestGateRun | null;
} | undefined>;
/** What the late snapshot reads. `mounts` lists each Claude mount's id with its own
 *  `systemPrompt`, the ids the client passes as `provider`; `hints` reads the hints store, passed
 *  in because the reader lives beside the routes, which import this module. */
export interface LateSnapshotDeps {
    starters: ReadonlyMap<string, string> | undefined;
    stateDir: string;
    hints: () => Promise<Readonly<Record<string, boolean | number>>>;
    ctx: PluginContext | undefined;
    mounts: () => Iterable<readonly [string, SystemPromptMode | undefined]>;
}
/**
 * The open session's starter, test-gate run and system-prompt modes, for a stream that serves
 * `session`; nothing for the tab-wide stream. Each part that fails to read is left out: its
 * widget reads its route when no frame lands. The system-prompt frame answers for every mount,
 * so the client picks its own with the provider it already resolves; `fallback` is the answer
 * the route gives a provider it does not know (no mount of its own, so "claude" plus engine mode).
 */
export declare function lateSnapshot(deps: LateSnapshotDeps, session: string | null): Promise<Array<OmcEvent>>;
