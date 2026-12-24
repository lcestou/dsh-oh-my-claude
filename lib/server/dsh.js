// Hand-written slices of @deepseek-ai/dsh service types, copied from the .d.ts files on this box.
// The dsh packages are NOT dependencies of this repo; we mirror only what this plugin touches.
import { brandString } from "@deepseek-ai/dsh-brand";
/** Map of providerId → adapter on globalThis (hot-reload cross-plugin process adoption; per-instance). */
export const ADAPTER_CURRENT = Symbol.for("dsh-oh-my-claude.adapter");
/** Map of providerId → timer on globalThis (scoped outside cordis to survive plugin re-instantiation). */
export const RESUME_TIMER = Symbol.for("dsh-oh-my-claude.resume-timer");
/** One interval per dsh process that puts loaded sessions' transcripts under watch. */
export const WATCH_SWEEP = Symbol.for("dsh-oh-my-claude.watch-sweep");
/** One map per dsh process of Claude Code updaters by box host, and the timer that ticks them. */
export const CLAUDE_UPDATERS = Symbol.for("dsh-oh-my-claude.claude-updaters");
export const CLAUDE_UPDATE_TICK = Symbol.for("dsh-oh-my-claude.claude-update-tick");
/** Symbol for the Claude process registry on globalThis (adopted processes across hot reloads). */
export const PROCESS_REGISTRY = Symbol.for("dsh-oh-my-claude.processes");
/** Per-session turn accounting on globalThis: the route registered at boot must read the buffer a hot-reloaded adapter fills. */
export const TURN_RECORDS = Symbol.for("dsh-oh-my-claude.turns");
/** The CLI's last slash-command catalog, so a hot-reloaded adapter re-registers the bridge without a new init frame. */
export const COMMAND_CATALOG = Symbol.for("dsh-oh-my-claude.commands");
/** dsh session ids marked temporary (/temporary): their Claude processes keep no transcript. */
export const TEMPORARY_SESSIONS = Symbol.for("dsh-oh-my-claude.temporary");
/** Per-session permission-mode overrides on globalThis: the panel writes them through the default
 * mount while the mount that spawns the session reads them, so the map cannot be per-instance. */
export const PERMISSION_MODE_OVERRIDES = Symbol.for("dsh-oh-my-claude.permission-modes");
/** Each session's dsh access mode from its last turn, on globalThis for the same reason: the mount a
 * session's turn ran on records it, and whichever mount answers the shield's route reads it. */
export const ACCESS_MODES = Symbol.for("dsh-oh-my-claude.access-modes");
/** The mounts whose boot pass over the waiting messages has begun, kept across hot reloads: from then
 *  on a session's messages go back as soon as dsh loads it. */
export const WAITING_SWEPT = Symbol.for("dsh-oh-my-claude.waiting-swept");
/** Sessions being told about their lost jobs right now, shared by both copies across a hot reload. */
export const TELLING_JOBS = Symbol.for("dsh-oh-my-claude.telling-jobs");
/** Messages by session that a Stop took back before Claude began them, on globalThis: they wait for
 *  the person's next message, and the plugin can be reloaded before that comes. */
export const TAKEN_BACK = Symbol.for("dsh-oh-my-claude.taken-back");
/** The agents whose agent-scoped `/compact` is mounted, on globalThis: the registration lives under the agent, so it outlasts the adapter instance that made it and a reloaded instance must find it there instead of mounting a second. */
export const COMPACT_OWNED = Symbol.for("dsh-oh-my-claude.compact-owned");
/** dsh session ids are plain strings on the wire; this is the one place they get their brand. The
 *  brand only marks provenance: every id reaching the adapter came from dsh itself. */
export const asSessionId = (id) => brandString(id);
/** A tool call id for a block this plugin streams (Claude's own ids, or ones this plugin mints). */
export const asToolCallId = (id) => brandString(id);
/** A workspace id read back from the plugin's own files, where every one came from dsh's registry. */
export const asWorkspaceId = (id) => brandString(id);
//# sourceMappingURL=dsh.js.map