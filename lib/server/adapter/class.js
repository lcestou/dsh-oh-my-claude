// The whole ClaudeCodeAdapter class, unsplit: the live claude processes, the bridges into them, the routes and the transcript mirror.
// Declarations here came out of src/adapter.ts unchanged, each with the comment above it.
import { setTimeout as sleep } from "node:timers/promises";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, watch } from "node:fs";
import { dirname } from "../host-path.js";
import { hostname, tmpdir, totalmem } from "node:os";
import { basename, join } from "../host-path.js";
import { acceptProgram, acceptProgramPath, runCli, withAcceptProgram } from "./accept-program.js";
import { cliProblem } from "../cli-problem.js";
import { boxRouteKnown, boxRouteOf, boxRouteState } from "./box-route.js";
import { numberOf } from "../plugins.js";
import { LlmAdapter, LlmError, createToolResultMessage, createUserMessage, } from "@deepseek-ai/dsh-llm";
import { repairStoredTurns } from "../turn-repair.js";
import { firstPartyKnown, firstPartyMode, wantsFirstParty } from "../first-party.js";
import { readCompactSummary } from "../compact-summary.js";
import { CONTEXT_SIZE_KEYS, contextDrops } from "../context-sources.js";
import { accountIdentity, autoMemoryDirAt, cliEnvFor, forgetIdentity, readHints, updateHints, readPickerSettings, settingsEnvAt, } from "../sessions.js";
import { hub } from "../events.js";
import { gateHookFor } from "./test-gate.js";
import { managedDir } from "../instructions.js";
import { limitStanding, readUsage, stillLimitedUntil } from "../usage.js";
import { endStep, takeFailure } from "./failed-step.js";
import { LimitWaits } from "./limit-waits.js";
import { MCP_PATH } from "../mcp.js";
import { KEY_ENV } from "../mcp-config.js";
import { forkSourceOf } from "./fork-source.js";
import { CLAUDE_MDS_OFF, dshRules, usesDshInstructions } from "./instruction-files.js";
import { ISOLATED_ENV, engineConfigFor, engineDigest } from "./isolate.js";
import { engineOverlay, presetOfSession } from "./engine-mode.js";
import { memoryIndexBlock, readMemoryIndex } from "./memory-index.js";
import { argsForLog, promptArgsFor } from "./prompt-file.js";
import { ClaudeProcess, allowResult, answersFor, controlErrorLine, controlResponseLine, denyResult, parseQuestions, permissionReason, interruptLine, controlRequestLine, decodeRewindResult, trackPrompt, untilTaken, decodeCancelled, decodeContextUsage, turnDelta, appliedEffort, appliedUltracode, flagsOf, decodeWorkspaceDiff, decodePermissionRules, decodeHooksListing, decodeMcpStatus, mcpAuthUrl, mcpAuthNeedsNothing, decodeCliModels, elicitationQuestions, elicitationResult, decodeTitle, toJsonValue, nodeSpawner, seamSpawner, sshSpawner, farTokenLine, attachKeeper, keeperHolder, KEEPER_START_MS, launchKeeper, lazyHandle, pidAlive, readKeeperInfo, readKeeperSpec, spawnKeeper, decodeTaskOutput, } from "../process.js";
import { idOf, stringOf, isFileRef, isRec, numberValue } from "../decode.js";
import { ACCESS_MODES, TAKEN_BACK, TELLING_JOBS, WAITING_SWEPT, ADAPTER_CURRENT, COMMAND_CATALOG, COMPACT_OWNED, PERMISSION_MODE_OVERRIDES, PROCESS_REGISTRY, TEMPORARY_SESSIONS, TURN_RECORDS, asSessionId, asToolCallId, } from "../dsh.js";
import { auxCwd, buildRedactor, hasPendingNotice, loadAsides, saveAsides, loadStarters, saveStarter, loadStarted, isPermissionMode, loadPermissionModes, loadToolMode, saveToolMode, pendingSelection, loadLimitWaits, loadTurnRecords, saveLimitWait, markBusy, peekInterrupted, modesUpTo, noteBoot, PERMISSION_MODES, rememberStarted, CLAUDE_HOME, resolveClaudeHome, loadCommandCatalog, saveCommandCatalog, savePermissionMode, saveTurnRecords, STATE_DIR, stateDir, takeInterrupted, trace, loadWatches, saveWatch, loadTerminalSync, saveTerminalSync, saveContextSizes, saveWorkspaceModel, countsForWorkspaceMemory, writeJson, } from "../state.js";
import { suggestRule } from "../permissions.js";
import { knownSshTokens, readSshToken, THIS_BOX } from "../ssh-login.js";
import { CHILD_ENV, SECURE_STORAGE_ENV, childEnv, errorText, windowEnvPairs } from "../process.js";
import { KEEPER_OFF, TIMER_MAX_MS, configuredSpawn, flipOnly, keeperOwner, orphanMsFor, ownsKeeper, spawnModeFor, } from "./spawn-mode.js";
import { failureShown, serverText } from "../locale.js";
import { modeSaves } from "./mode-saves.js";
import { assistantMessageText, foreignTurns, mirrorReply, mirrorReplyBlocks, alreadyShown, foldScheduleCalls, } from "../transcript.js";
import { sessionSchedulesFrom } from "../scheduled-tasks.js";
import { CLOCK_SLACK_MS } from "../cron-time.js";
import { copyToAt, farCwd, transcriptDirName, homeAt, plainSizeAt, readFromAt, readTextAt, sizeAt, } from "../remote-fs.js";
import { checkoutRoot } from "../repo.js";
import { NEW_FILE_MAX_BYTES, opinions, requestText } from "./second-opinion.js";
import { READY as READY_MARK, UNREACHED, asHoldRecord, holdCleanScript, holdHandle, holdName, holdStartScript, promptHanded, sshRunner, } from "../hold.js";
import { dropHold, isCliHome, loadHolds, saveHold, secureStorageDir, serialQueue, } from "../state.js";
import { knownRefusal } from "../session-repair.js";
import { healLog, rawLogPath } from "../session-heal.js";
import { forkTranscriptTo } from "../transcript.js";
import { buildMirror } from "../claude-home.js";
import { anthropicStatus, degradedNote, peekStatus } from "../anthropic-status.js";
import { Translator, HOOK_RUNS_KEPT, applyTaskPatch } from "../translator.js";
import { accessOf, SHIELD_EVENTS, SHIELD_WAIT_MS } from "./access.js";
import { heardIn } from "./checkpoint.js";
import { keysOfTurnBefore } from "./cut-turn.js";
import { endedJobs, forgetJobs, isLostJobsText, jobEnded, lostJobs, lostJobsText, noteJob, } from "./lost-jobs.js";
import { canceledMessages, forgetWaiting, noteWaiting, readWaiting, cutByShutdown, lastTurnFailed, stoppedSince, } from "./waiting-messages.js";
import { stopSettled } from "./stop-settle.js";
import { renewLogin } from "./renew-login.js";
import { costStateAt } from "./cost-tail.js";
import { dropEndedKeeper, dropWhenOver } from "./ended-keeper.js";
import { mergeStopped, stopLiveTasks } from "./stopped-tasks.js";
import { addTrusted, folderTrust, shippedConfig, shortPath, tildePath } from "./trust.js";
import { trustCheckOn } from "../trust-check.js";
import { boxFor, isOrphanedStandIn, localConfig, remoteCwdFor, remoteWorkspaceFor, } from "./config.js";
import { checkCustomModels, loadCustomModels, saveCustomModels } from "./custom-models.js";
import { contextActive, mountedInstance, RELOAD_RESUME_EVERY_MS, RELOAD_RESUME_TRIES, } from "./reload.js";
import { routeEnvIn, routeOf, routeSignature, settingsScopeText, watchSettingsIn, } from "./routing.js";
import { HOLD_IDLE_MS, inRelay, CLAIM_HOLD_MS, isSettled, keepsLiveTurn, registryKey, requirePrep, skillDoctorReply, } from "./types.js";
import { CATALOG_TTL_MS, catalogFor, catalogNow, LINEUP_PROBE_ARGS, LINEUP_PROBE_WAIT_MS, detectFirstParty, FIRST_PARTY_FLAG, getCatalog, KNOWN_MODELS, windowReportedThisBoot, modelInfo, noteLiveWindow, proxyBaseUrl, resolveModelInfo, windowKey, carriedHides, hintHiddenModels, hintRouterWindows, withCustomModels, withoutHiddenModels, } from "./catalog.js";
import { ASIDE_ASKED_KEEP, ASIDE_KEEP, ASIDE_MAX_SESSIONS, ASIDE_QUOTE_KEEP, ASIDE_TIMEOUT_MS, asideAnswerText, ASK_SUGGESTIONS, NO_PROCESS_FOR_ASIDE, REVIVE_KEEP, REVIVE_WAIT_MS, SELECTION_EXPLAIN, } from "./asides.js";
import { claudeOnlyRefusal } from "./claude-only.js";
import { cliMidTurn, compactionRoute, isCompactLine, withoutOvertakenCompact, } from "./cli-compaction.js";
import { claudeCommandText, skillContent } from "./skill-line.js";
import { claudeSessionExists, claudeSessionId, projectDirName, watchRecord, } from "./transcript-watch.js";
import { attachmentNotes, attachmentsOf, buildPrompt, clientTimeZone, contextSizes, COPY_CAP_MS, IMAGE_EXT, imageRefs, MAX_IMAGE_SIDE, oversize, relayFileHandles, selectTurns, dshSystemPrompt, isBlocks, isCliCommandLine, STEER_COPY_CAP_MS, steerKey, textOf, } from "./prompt.js";
import { pruneReplaced, seedTranscriptText } from "./seed.js";
import { busyEnterOf, CommandRows, commandNameOf, leavesQueue, lineReceipt } from "./lane.js";
import { gateSettingsOf, localSpawnGate, untilAbort } from "./memory-gate.js";
import { accessModeOf, AUTO_UNCHECKED_REFUSAL, approvalsDisabled, BRIDGE_PREFIX, buildArgs, buildInput, CLIENT_COMMANDS, HOST_COMMANDS, denyCliFlag, dshToolsGuidance, mcpToolsByServer, modeForAccess, permissionModeFor, defaultModesFor, missingFlags, probeCli, renameTitle, rowsSupported, supports, cleanTitle, titleInput, unknownFlagIn, usesStdin, } from "./cli.js";
import { abortKind, afterLastAssistant, dropSent, FIRST_WATCH_BYTES, forgetSteers, hasPendingTodo, idleFor, INTERRUPT_GRACE_MS, NO_RESULT_MS, interruptOnAbort, isLoginFailure, resultMessage, childrenContinuedText, isStaleResume, WAKE_THROUGH_PARENT_HOLD_MS, killAfterGrace, leftForNextBoot, LIMIT_GRACE_MS, isContinuation, LIMIT_TEXT, THROTTLE_TEXT, isLimitNotice, MIRROR_TURN_TIMEOUT_MS, NATIVE_RESULT_WAIT_MS, nativeToolRows, noteInterrupt, noticeSource, OUTCOME_MESSAGE, RECONNECT_TEXT, RELAY_BATCH_MS, DIALOG_POLL_MS, relayBlocks, RELOAD_TEXT, resolvedAgent, RESTART_TEXT, RESUME_DELAY_MS, sideQuestionsIn, specKey, toolSetDigest, stepContextFor, steerLines, typedStepContext, waitsForNotices, isMessageNotice, isPlainTyped, forkPoint, STREAM_MAX_MS, STREAM_THRESHOLD_MS, TOOL_IDLE_FACTOR, loadRelayImages, toolResultFor, TRANSCRIPT_SETTLE_MS, TURN_RING, ultracodeStatus, WAKE_TEXT, finishedTasksText, wakeOnlyTurn, hasPendingInput, typedAfterMirror, wantedUltracode, WATCH_LOOKBACK_BYTES, isSpliceEvent, isOwnSource, } from "./turn.js";
import { relayedNotTyped, typedSteerUuid } from "../typed-steers.js";
import { CONTINUATIONS, startQueuedNotice, subagentLinkOf } from "./wake-subagent.js";
import { mcpAllowSettings, mcpPluginIds, withPluginsOff } from "./mcp-allow.js";
import { cliPath } from "../box-platform.js";
import { shellChoiceOf, shellFor, shellKey } from "../shell-choice.js";
import { subagentIdleMs, subagentLimitsFrom } from "../subagent-hints.js";
import { loadState } from "./load.js";
import { lastLine, maskedDetail, Notifier, questionOf } from "./notify.js";
import { announcementOf } from "./seed.js";
/** The box's one phone notifier. Module-level so every mount in this process shares its timers: a
 *  session holds at most one pending notice whichever mount runs it. A plugin reload leaves the old
 *  module's pending timers to fire once from the old code; they are unref'd and send at most one
 *  notice each. */
const notifier = new Notifier({
    dir: STATE_DIR,
    hints: () => readHints(join(STATE_DIR, "hints.json")),
});
/** The turn's messages with a line that names the subagents going on by themselves. */
const withChildrenLine = (options, childIds) => {
    const text = childrenContinuedText(childIds);
    const line = createUserMessage({
        content: [{ type: "text", text }],
        source: noticeSource(text, false),
    });
    return { ...options, messages: [...(options.messages ?? []), line] };
};
/** Where a system prompt too long for a Windows command line waits for the CLI to read it. */
const PROMPT_FILES = join(STATE_DIR, "system-prompts");
/** Whether a request names its session; the persistent path needs one. */
const hasSession = (options) => options.sessionId !== undefined && options.sessionId !== null && options.sessionId !== "";
/** Start one store's restore in the background. A store that fails to load, or whose restore
 *  throws, keeps the field's own default: persisted state is an optimization only. */
const restoreQuietly = (work) => {
    work().catch(() => { });
};
/** The uuid a mid-turn message's stdin line carries: marked when a person typed it, so a session
 *  rebuilt from the transcript shows it (`typed-steers.ts`); none for dsh's own notices, which the
 *  CLI then names itself. */
const steerUuidFor = (m) => m.source?.kind === "user" ? typedSteerUuid() : undefined;
/** How long a dsh tool's result waits for the CLI to say it has a message written just before it. */
const TAKEN_MS = 1000;
/** Whether a message that came in during a dsh tool goes to Claude by itself, not inside the tool's
 *  result: one from a person or another agent, which Claude in a result takes for tool output and
 *  ignores (0 of 10 followed there, 10 of 10 over stdin, Claude Code 2.1.357, 2026-12-23), and one
 *  with an image, which a result does not carry. dsh's own notices only inform and stay there, and
 *  so does text that starts with `/`: the CLI holds that back as a command and answers it in a turn
 *  of its own after this one. */
const goesByItself = (m) => imageRefs([m]).length > 0 ||
    ((m.source?.kind === "user" || m.source?.kind === "agent-message") &&
        !textOf(m.content).trimStart().startsWith("/"));
/** The one map of messages a Stop took back, shared by every instance and kept across a reload. */
function takenBackMessages() {
    const shared = globalThis;
    return (shared[TAKEN_BACK] ??= new Map());
}
/** Whether `/compact` must not be written to this process now. A turn the CLI started on its own (a
 *  background task finished) leaves output queued with no dsh turn reading it; `/compact` would
 *  queue behind it and `compactOnCli` would eat that turn. A process a dsh turn has just claimed (its
 *  prompt not yet written) is that turn's too, and one due to be replaced is left for the next
 *  prompt to replace. */
const takenFromCompaction = (proc) => !proc.alive ||
    proc.staleContext ||
    cliMidTurn(proc) ||
    proc.hasTurnOutput() ||
    (proc.claimed && Date.now() - proc.claimedAt < CLAIM_HOLD_MS);
/** The LlmAdapter that drives the logged-in Claude Code CLI: it owns the live `claude` processes, bridges dsh's commands and routes into them, and mirrors their transcript back into dsh. */
export class ClaudeCodeAdapter extends LlmAdapter {
    /** The context `apply` mounted this instance with. Read it through `ctx`. */
    mountedCtx;
    /** The context to reach dsh through: the mounted one while its scope is active. After a hot
     *  reload disposed it, the context of the instance now mounted for this provider, since a step
     *  that was streaming from this instance keeps running (see reload.ts) and its native rows,
     *  dialogs, exit callbacks and event builders all go through here. Until a successor is mounted
     *  it is the dead one, whose services throw. */
    get ctx() {
        if (contextActive(this.mountedCtx)) {
            return this.mountedCtx;
        }
        const next = mountedInstance(this.providerId);
        return next && next !== this ? next.ctx : this.mountedCtx;
    }
    config;
    subprocess;
    /** The tag on the keepers and holds this dsh starts and adopts (spawn-mode.ts `ownsKeeper`), read
     *  from dsh's profile context at construction so SSH-box mounts carry it too; undefined in tests
     *  and on a dsh without a profile context. */
    keeperOwner;
    /** The config's `spawn` before `localConfig`, which turns a Windows `keeper` into `node`: the
     *  switch has to tell the pasted default from a real choice. */
    spawnSetting;
    /** Sessions whose live keeper or hold belongs to the other dsh on this box, found at adoption;
     *  the boot nudge leaves them to that dsh. */
    foreignSessions = new Set();
    /** Set while the boot pass is still picking up the Claudes that outlived dsh. A turn or a restart
     *  notice before its end would start a second Claude on a session whose first one still works. */
    pickingUp;
    /** The transcript reads of `seedSchedules`, one after the other. */
    scheduleReads = serialQueue();
    /** dsh's permission preset service, when mounted: the shield's current preset per session. */
    permissionPresets;
    /** dsh's sandbox policy service, when mounted: the file policy it enforces per session. */
    sandboxPolicy;
    /** Settles once `sandboxPolicy` is set, on the instance dsh hands it to; undefined elsewhere. */
    shieldReady;
    /** The abort signal of each session's running dsh turn, also while it waits on a dsh tool and no
     *  step of it is streaming here: aborted before the turn has ended means it was stopped. */
    turnSignals = new Map();
    /** Messages (`steerKey`) by session that a Stop took back before Claude began them. They go out
     *  with the next prompt, also through a new process: the person may write again an hour later. */
    takenBack = takenBackMessages();
    /** By session, the calls whose results its Claude never read, as it died while dsh ran them, and
     *  how it ended. They go to the next Claude with the next prompt, or it would run those commands
     *  again. Kept until then: dsh has no way to delete a session, and an archived one can come back. */
    unheard = new Map();
    /** Per session cut by a restart, the wait for the notice that continues it. */
    reattaching = new Map();
    processes;
    /** Per session, the timer that continues the task once its usage limit resets. */
    /** Sessions a usage limit stopped, waiting for its reset. */
    limitWaits;
    /** The usage last read for those waits, by box: they all fall due together. */
    limitUsage = new Map();
    mcp;
    /** On the instance that mounts the bridge: settles once `mcp` is set or the mount failed. */
    mcpMounting;
    warnedNoSeam = false;
    /** Folders whose auto-memory index was already reported unreadable, so it logs once each. */
    memoryWarned = new Set();
    /** Set once a session read has thrown, so the line lands one time and not per routed message. */
    warnedNoSessionRead = false;
    loggedVersion = false;
    /** Probe targets already written to resume.log, so the line lands once per binary, not per turn. */
    probeTraced = new Set();
    sessionController;
    /** Ids of the drain notices (`WAKE_TEXT`, `RECONNECT_TEXT`) still waiting in a session's inbox. Ids
     *  only: the agent is looked up when they are taken back, so an entry never keeps a session's
     *  agent alive after dsh unloads it. dsh gives every followup a turn of its own, so a notice whose output another
     *  turn already drew would open an empty turn later; `withdrawDrainNotices` takes them back.
     *  Shared by every adapter instance, like `wokeThroughParent`: after a hot reload the new
     *  instance runs the turn that should take back what the old one queued. */
    static drainNotices = new Map();
    /** Subagent sessions this process continued through their parent, by parent id, so the parent's
     *  own restart notice can name them and the parent does not hand them the work again. Shared by
     *  every adapter instance like `wokeThroughParent`: a child on a box's model wakes under that
     *  box's instance while its parent's notice goes out from another. */
    static continuedChildren = new Map();
    /** What a heal needs from dsh, handed over by the session routes; undefined until they load. */
    heal;
    /** Masks secret env values in tool results; undefined when `redactSecrets` is off. */
    redact;
    /** dsh sessions marked temporary with /temporary; on globalThis so a reload keeps them. */
    temporary;
    /** Per-session turn accounting buffer (last 50 turns); keyed by dsh sessionId. Lives on
     *  globalThis so the route registered at boot reads what a hot-reloaded adapter fills. */
    turnBuffer;
    /** Settles once the stored turn records are in `turnBuffer`, or could not be read. */
    turnsLoaded;
    /** Set for good by a notice a pre-step listener wrote about a message with no sender
     *  (`plainMessages`): a producer writes about every message (recall cues), and from then on
     *  every mid-step message waits for its notices (`waitsForNotices`). The words a turn opens with
     *  usually set it, since dsh logs their notices with the step, before any mid-step message comes.
     *  A sender-line plugin such as dsh-message-context never sets it, so the owner's own steers keep
     *  going at once. One flag for the whole box, not per session, since a plugin that writes notices
     *  is loaded for every session. In memory only: after a dsh restart the first such notice sets it
     *  again, so a producer removed since costs nothing. */
    noticesSeen = false;
    /** Ids of recent messages with no sender: each mid-step one written to stdin without waiting,
     *  and each one dsh logs, a turn's opening words among them. What a notice must name to set
     *  `noticesSeen`. Emptied at 200, since a notice comes within a step of its message. */
    plainMessages = new Set();
    /** What the running turn has done so far, per session, for the status row: output tokens across
     *  the finished assistant messages, plus the thinking estimate for the block the model is in now.
     *  The estimate is cleared when the next usage frame lands, since that frame counts the same
     *  tokens for real. Set by the live translator, cleared when the turn ends; a session with no entry
     *  has no turn running. */
    liveTurn = new Map();
    /** Holds local spawns while the box is short of memory. Shared by every adapter in this dsh
     *  (each account is one), since they all spawn into the same memory. */
    memoryGate = localSpawnGate;
    /** The OS dsh runs on; a test sets it. */
    platform = process.platform;
    /** The model last written to workspace-models.json per cwd, so a turn on the same model writes
     *  nothing. Shared by every mount, as the file is: one that knew only its own writes took another
     *  mount's for its own. The same for the sizes below. */
    static workspaceModelWritten = new Map();
    /** The sizes last written to context-sizes.json per cwd, as `key:value` pairs in a fixed order,
     *  so a workspace whose blocks did not change writes nothing. */
    static contextSizesWritten = new Map();
    /** Per-session idle watchdog deadline in epoch ms; null once it ended the process, no entry when
     *  nothing is armed. */
    idleDeadlineMap = new Map();
    /** Per-session kill and warning timers, keyed by session id. */
    idleKillTimers = new Map();
    idleWarnTimers = new Map();
    /** What each armed key watches, so a route can re-arm it. */
    idleTargets = new Map();
    /** Per-session permission mode overrides; loaded from disk at init, saved on change. */
    permissionModes;
    /** dsh access mode seen on each session's last turn, so the effective mode can be reported. */
    accessModes;
    /** Provider ids whose boot pass over the waiting messages has begun (`WAITING_SWEPT`). */
    waitingSwept;
    /** Sessions whose last runtime snapshot said dsh auto-denies every approval ask. */
    approvalsOff;
    /** Callers waiting for the CLI's `control_response` to a request this plugin sent, by request id. */
    controlWaiters;
    /** The rules recent approval requests suggest, newest last, per session. */
    permissionAsks = new Map();
    /** rpcIds of messages already routed to `askSideQuestion`, so a re-sent batch asks once. */
    asked = new Set();
    /** `/btw` side questions and their answers, newest last, per session; kept in memory only. */
    sideQuestions = new Map();
    /** The options of each session's last turn, newest last, so `revive` can respawn a process the
     *  idle eviction killed with the spec the next turn would use. Survives eviction on purpose;
     *  lost on a dsh restart, where the keeper normally keeps the process alive anyway. */
    lastTurnOptions = new Map();
    /** Per registry key, the spawn `acquire` is making for it, settled once that process is
     *  registered and set up (or the spawn failed). A second caller for the session waits on it and
     *  then takes the registered process, instead of spawning another over it. */
    spawning = new Map();
    /** Steers taken back for an edit, per session, keyed by the hold's first message id. */
    heldSteers = new Map();
    /** Sessions whose last turn failed for want of a login, and the box that turn ran on. The composer
     *  card reads this beside the asides; a turn that succeeds, or a panel login on that box, clears it.
     *  Memory only: after a restart the next failed turn writes it again. */
    loginNeeded = new Map();
    /** Sessions whose last turn Claude Code refused over a moved or new program (`accept-program`):
     *  the card's button runs the command. A turn that succeeds clears it. Memory only. */
    acceptNeeded = new Map();
    /** Saved opening prompts: one per session id, plus `default` for the one a session without its own
     *  is offered. Loaded from disk on construct and written through on every save. */
    starters = new Map();
    /** The live thinking budget this plugin last set per session (null = session default, 0 = off);
     *  memory only, since a respawn resets it and the CLI has no flag to carry it. */
    thinkingBudgets = new Map();
    /** Tool activity as the Settings switch set it; undefined = the config's `toolsInline`. Loaded from
     *  disk on construct, written through on every set, and read fresh at the start of each turn. */
    toolMode = undefined;
    cliModels = [];
    claudeHome;
    /** `~/.claude` itself, which stays the box's login and settings even when transcripts move. */
    realClaudeHome;
    /** The `command` as configured, before this box's path resolution. */
    configuredCommand;
    providerId;
    displayName;
    settingsNs;
    stateDir;
    /** The box's hints as the last `prepare` read them: the keeper launch that follows a turn's
     *  prepare takes the subagent slice from here (`keeperSlice`). Empty, so no slice, before then. */
    boxHintsSeen = {};
    /** Attach the mounted context and config, then load every persisted store (permission modes, tool modes, terminal sync, turn records, asides, starters and limit waits) so a resumed adapter reads as it left off. */
    constructor(ctx, config) {
        super();
        this.mountedCtx = ctx;
        // The probe answers `ok: false` with a reason rather than throwing, and the catch keeps the
        // inline fallback on any dsh where that stops being true.
        restoreQuietly(async () => {
            this.rowsByDefault = (await rowsSupported()).ok;
        });
        // Before `localConfig` turns a bare name into this box's absolute path: a turn that runs
        // somewhere else needs the name as configured. See `commandFor`.
        this.configuredCommand = config.command;
        this.spawnSetting = config.spawn;
        // `?.`: the suite's fake contexts have no `get`; dsh always provides one.
        this.keeperOwner = keeperOwner(ctx.get?.("profileContext"));
        config = localConfig(config);
        this.config = config;
        this.providerId = config.providerId;
        // SAFETY: regex only matches 'claude-code' or 'claude-code-…'; the string shape is enforced by the schema default
        if (!/^claude-code(-.+)?$/.test(this.providerId)) {
            throw new Error(`invalid providerId "${this.providerId}": must be 'claude-code' or start with 'claude-code-'`);
        }
        this.realClaudeHome = resolveClaudeHome(config.configDir);
        this.claudeHome = this.realClaudeHome;
        if (config.redactSecrets) {
            const inherited = buildRedactor(process.env);
            this.redact = (text) => this.maskHanded(inherited(text));
        }
        this.displayName =
            config.providerName ||
                (this.providerId === "claude-code"
                    ? "Oh My Claude"
                    : `Oh My Claude (${this.providerId.slice("claude-code".length).slice(1)})`);
        this.settingsNs = `llm-${this.providerId}`;
        this.stateDir = stateDir(this.providerId);
        this.cliSeed = this.seedCliModels();
        if (this.providerId === "claude-code") {
            void this.carryHides();
        }
        // With the switch on the CLI runs against the mirror, so `claudeHome`, the path every read in
        // this plugin resolves against, is the mirror too: its settings and login are the real files,
        // read through their links, and only `projects/` is the plugin's own. It needs `stateDir`,
        // which is why it lands here rather than beside `realClaudeHome`.
        if (config.ownTranscripts) {
            this.claudeHome = buildMirror(this.realClaudeHome, join(this.stateDir, "claude-home"), (level, msg) => this.log(level, msg));
        }
        this.approvalsOff = new Set();
        this.controlWaiters = new Map();
        restoreQuietly(async () => {
            // Merge rather than replace: another mount may have filled the shared map already.
            for (const [id, mode] of await loadPermissionModes(this.stateDir)) {
                // Nor over a pick the disk has not taken: the file is behind it.
                if (!this.permissionModes.has(id) && modeSaves().why(id) === undefined) {
                    this.permissionModes.set(id, mode);
                }
            }
        });
        restoreQuietly(async () => {
            this.toolMode = await loadToolMode(STATE_DIR);
        });
        // Unreadable state leaves the field's own default, which is off.
        restoreQuietly(async () => {
            const on = await loadTerminalSync(STATE_DIR);
            if (on !== undefined) {
                this.terminalSync = on;
            }
        });
        this.turnsLoaded = this.restoreTurns().catch(() => { }); // state is an optimization only
        // `/btw` asides are memory-only per instance, so a restart or a hot reload would lose them;
        // reload the persisted ring so an answer survives to be re-read.
        restoreQuietly(async () => {
            for (const [id, list] of await loadAsides(this.stateDir)) {
                if (!this.sideQuestions.has(id)) {
                    this.sideQuestions.set(id, list);
                }
            }
        });
        restoreQuietly(async () => {
            for (const [id, text] of await loadStarters(this.stateDir)) {
                if (!this.starters.has(id)) {
                    this.starters.set(id, text);
                }
            }
        });
        this.limitWaits = new LimitWaits(this.limitHost());
        // Waits armed before a restart: re-arm them, no earlier than the boot resume nudge.
        restoreQuietly(async () => {
            for (const [id, { at, ...kept }] of await loadLimitWaits(this.stateDir)) {
                this.limitWaits.arm(id, at, {
                    since: 0,
                    ...kept,
                    atLeastMs: RESUME_DELAY_MS + LIMIT_GRACE_MS,
                });
            }
        });
        // What each session asked for before a restart: unconfirmed again until a process says.
        // No file: nobody has set it.
        restoreQuietly(async () => {
            const text = await readFile(join(STATE_DIR, "ultracode.json"), "utf8");
            for (const [id, wanted] of flagsOf(toJsonValue(JSON.parse(text)))) {
                if (!this.ultracode.has(id)) {
                    this.ultracode.set(id, { wanted });
                }
            }
        });
        this.warnedNoSeam = false;
        this.loggedVersion = false;
        // Kept on globalThis so a hot reload of this plugin adopts the running Claude processes
        // instead of orphaning them: their pipes belong to this node process, not to the plugin scope.
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const registry = globalThis;
        this.processes = registry[PROCESS_REGISTRY] ??= new Map(); // providerId:sessionId → ClaudeProcess
        // Shared across mounts, like the processes above: the panel sets a session's permission mode
        // through the default instance's route, and the mount that spawns that session, an SSH box's,
        // for a session on that box's model, is the one that reads it back. A per-instance map left
        // the box spawning under the config default while the shield reported the chosen mode.
        this.permissionModes = registry[PERMISSION_MODE_OVERRIDES] ??= new Map();
        // Shared too: a session whose turns moved to another account still had its old mount answer the
        // shield with the access mode of that mount's last turn, and a pick matching it sent nothing (#409).
        this.accessModes = registry[ACCESS_MODES] ??= new Map();
        this.waitingSwept = registry[WAITING_SWEPT] ??= new Set();
        this.turnBuffer = registry[TURN_RECORDS] ??= new Map();
        this.temporary = registry[TEMPORARY_SESSIONS] ??= new Set();
        this.compactOwned = registry[COMPACT_OWNED] ??= new WeakSet();
        // A session dsh restores has its `/compact` before its first turn. dsh awaits this listener and
        // reads a returned value as an answer, so it returns nothing.
        ctx.on?.("agent/created", (payload) => {
            // dsh's agent/created carries { agent, source }; only the agent's id is read.
            const id = isRec(payload) ? idOf(payload.agent) : undefined;
            if (id === undefined) {
                return;
            }
            this.mountCompactEarly(() => [this.ctx.agents.get(asSessionId(id))]);
            // The next load of a session dsh had closed on its own. At boot the pass over all of them
            // does it, behind the notices that continue cut turns.
            if (this.waitingSwept.has(this.providerId)) {
                if (readWaiting(this.stateDir)[id]) {
                    setImmediate(() => void this.restoreWaitingIn(id, 0, 1));
                }
                if (lostJobs(this.stateDir)[id]) {
                    setImmediate(() => void this.tellLostJobsIn(id, 0, 1));
                }
            }
        }, { global: true });
        this.mountCompactEarly(() => ctx.agents.list());
        // Adopted processes still point their idle-reply callback at the previous (now dead) adapter.
        for (const [key, proc] of this.processes) {
            if (!key.startsWith(`${this.providerId}:`)) {
                continue;
            } // another mount's process, not ours
            const sessionId = key.slice(this.providerId.length + 1);
            proc.onIdleResult = () => this.wake(sessionId, proc);
        }
        // A headless dsh ends by itself once nothing holds it open, and an idle Claude did until the
        // reaper came. A reload ends this scope too, so its processes are let go of rather than killed,
        // and the next instance holds them again.
        this.holdProcesses(true);
        ctx.effect?.(() => () => this.holdProcesses(false), "oh-my-claude processes");
        // dsh loaded a session: from here it can say what the shield is, for a Claude that was kept.
        ctx.on?.("session/created", (session) => {
            setImmediate(() => void this.followShield(idOf(session) ?? ""));
        });
        // The failure of a step whose text was kept (`failed-step.ts`). `global`, so that no scope dsh
        // gives an agent keeps it from this listener: unheard, the turn would read as completed.
        ctx.on?.("agent/turn-stopping", (payload) => {
            const failure = takeFailure((isRec(payload) ? idOf(payload.agent) : undefined) ?? "");
            if (failure !== undefined) {
                throw LlmError.fromFailure(failure);
            }
        }, { global: true });
        // Steers: dsh only delivers them at step boundaries, and a Claude turn has none of its own.
        // Forward them to Claude's stdin as they arrive; the CLI injects them at its next tool call.
        // Everything dsh splices mid-step goes the same way, whoever sent it: a typed steer, a child's
        // send_message, a settlement notice, a job's finish line. Left to the boundary, a step parked
        // on a typed steer forwards only what a person typed and the rest is lost (2026-09-16: three
        // child reports in one session, each spliced a few seconds after a typed steer). During a dsh
        // tool nothing is forwarded; a typed steer is recorded as relayed so the card can edit it in
        // dsh's inbox until the tool ends. A typed steer carrying a file or image is recorded too, as
        // `boundary` during a native tool, since it waits in dsh's inbox for the next tool result.
        // So does a message dsh's pre-step listeners will write a notice about (`waitsForNotices`): a
        // sender line or recall cues written apart from the words reach Claude a model call later, as a
        // message of their own that Claude reads as a second, empty one.
        ctx.on?.("session/event", (sessionArg, event) => {
            // dsh's session/event carries (session, event); only the session id, the spliced-inbox
            // fields and a logged user message's source are read.
            const sessionId = idOf(sessionArg) ?? "";
            if (!this.noticesSeen && isRec(event) && event.type === "user/message") {
                if (isMessageNotice(event.data)) {
                    if (this.plainMessages.has(event.data.source?.messageId ?? "")) {
                        this.noticesSeen = true;
                        this.plainMessages.clear();
                    }
                }
                else if (isPlainTyped(event.data)) {
                    this.notePlain(event.data.id ?? "");
                }
            }
            if (isRec(event) && SHIELD_EVENTS.has(String(event.type))) {
                // dsh writes one event per setting; read once all of them are in.
                setImmediate(() => void this.followShield(sessionId));
            }
            if (isRec(event) && event.type === "turn/end") {
                // A step that ended for a dsh tool left the mark on; the turn is over now. Read from the
                // event, since a hot reload in the tool leaves this instance without the turn's signal.
                if (!cutByShutdown(isRec(event.data) ? event.data : {})) {
                    this.markIdle(sessionId);
                }
                this.turnSignals.delete(sessionId);
                takeFailure(sessionId);
            }
            if (isRec(event) &&
                isRec(event.data) &&
                (event.type === "job/registered" || event.type === "job/settled")) {
                this.followJob(sessionId, event.type, event.data);
            }
            if (!isSpliceEvent(event)) {
                return undefined;
            }
            if (event.data?.outcome === "canceled" && !event.data.inserted?.length) {
                this.keepWaiting(sessionId, event.seq);
            }
            if (event.data?.target === "next-turn") {
                return this.editedInQueue(sessionId, event.data.inserted ?? []);
            }
            if (event.data?.target !== "next-step") {
                return undefined;
            }
            const proc = this.processes.get(registryKey(this.providerId, sessionId));
            if (!proc?.alive) {
                return undefined;
            }
            // A relay pending means the CLI is inside a dsh tool: dsh keeps the message and hands it
            // over at the tool's end, where openTurn writes it (`goesByItself`), so nothing goes to stdin
            // here (written now, the CLI would inject it after the result too, and the park that follows
            // would end a step into an empty inbox: the 2026-09-16 case noted in openTurn). Record it so
            // the card can edit or remove it from dsh's inbox meanwhile. `busy` is not the signal: it
            // drops a few statements after the relay is registered.
            const toolPending = proc.relays.size > 0;
            // During dsh's own `/compact` the message stays in dsh's inbox and goes with the next prompt.
            if (proc.compacting || (!toolPending && !proc.busy)) {
                return undefined;
            }
            for (const m of event.data?.inserted ?? []) {
                const key = steerKey(m);
                if (!key) {
                    continue;
                }
                // A replace from the steer card re-inserts a message the route already wrote; writing it
                // again would hand Claude the edit twice.
                if (proc.sent.has(key)) {
                    continue;
                }
                const text = textOf(m.content);
                // Anything but text cannot go over stdin; the chips name only what carries a reference.
                const whole = isBlocks(m.content) && m.content.some((b) => b.type !== "text");
                const attachments = attachmentsOf(m.content);
                if (!text && !whole) {
                    continue;
                }
                // Only what a person typed is theirs to edit; a child's report or a job line is not.
                const typed = m.source?.kind === "user" && m.id ? m.id : undefined;
                /** List a typed steer on the card, with its chips when it carries a file or image. */
                const record = (steer) => {
                    if (!typed) {
                        return;
                    }
                    if (attachments.length > 0) {
                        steer.attachments = attachments;
                    }
                    proc.steers.set(typed, steer);
                };
                if (toolPending) {
                    // The rest rides on the result as today. Nothing on `sent`, `forwarded` or
                    // `steerPending`: those drive the stdin park.
                    record({ key, text, at: Date.now(), relayed: true });
                    continue;
                }
                // A message dsh's pre-step listeners will write about waits for the park at the next tool
                // result, so its sender line or recall cues go out on the same line (`steerLines`). Costs
                // one model call, which is why every other message still goes out at once.
                if (waitsForNotices(m, this.noticesSeen)) {
                    this.parkOnBoundary(proc, m);
                    continue;
                }
                this.notePlain(m.id ?? "");
                // A file or image goes over stdin now too, whole: each file as the `[File …]` text dsh
                // would send, each image loaded from the attachment store. The CLI then takes it with the
                // running tool's result, as it does a text steer, instead of answering the tool first and
                // the steer as a turn of its own. It is marked sent at once, so a park during the image
                // load does not write it twice. A dsh that cannot name a file leaves it to the boundary:
                // park at the next tool result and openTurn writes it (found 2026-09-16: a 34 MB zip on a
                // mid-turn message arrived as its text alone, and `sent` then hid it from every later
                // delivery; the text-only write that caused it is not what happens here).
                if (whole) {
                    proc.steerPending = true;
                    proc.forwarded += 1;
                    const live = this.withFileHandles(m);
                    if (!live) {
                        record({ key, text, at: Date.now(), boundary: true });
                        continue;
                    }
                    proc.sent.add(key);
                    // A person's message carries the mark a rebuilt session reads it back by (`typed-steers.ts`).
                    const uuid = typed ? typedSteerUuid() : randomUUID();
                    const at = Date.now();
                    // Fire and forget: the splice handler is synchronous, and the row follows the write.
                    void (async () => {
                        const written = await this.writeSteerMessage(live, [key], proc, { sessionId }, uuid).catch(() => false);
                        // Not written, or the load threw: the park still comes, and openTurn writes it
                        // once it is out of `sent`.
                        if (!written) {
                            proc.sent.delete(key);
                        }
                        // A park since the splice has already taken the CLI's queue; a row now would linger.
                        else if (proc.steerPending) {
                            record({ uuid, key, text, at });
                        }
                        this.publishAsides(sessionId);
                    })();
                    continue;
                }
                const uuid = typed ? typedSteerUuid() : randomUUID();
                if (proc.write(buildInput(text, [], uuid, this.composedFor(sessionId, text), relayedNotTyped(m.source)))) {
                    proc.sent.add(key);
                    if (sessionId) {
                        notifier.cancel(sessionId);
                    }
                    proc.steerPending = true;
                    proc.forwarded += 1;
                    record({ uuid, key, text, at: Date.now() });
                }
            }
            // A splice that removes (a hold, a Stop's clear, dsh's claim at the tool's end) may have taken
            // a message this map still lists as waiting in dsh's inbox. Drop what dsh no longer holds: on
            // a Stop during a relay the abort listener is already gone, so this is the only signal. A
            // dropped `boundary` row gives back its count, or the next tool result parks on nothing.
            if ((event.data?.removedCount ?? 0) > 0) {
                let inbox;
                try {
                    inbox = this.ctx?.agents?.get?.(asSessionId(sessionId))?.inbox;
                }
                catch {
                    inbox = undefined; // scope reloading: the next splice or the exit clears them
                }
                if (inbox) {
                    for (const [id, st] of proc.steers) {
                        if (st.uuid !== undefined || inbox.nextStep.some((m) => m.id === id)) {
                            continue;
                        }
                        proc.steers.delete(id);
                        if (!st.boundary) {
                            continue;
                        }
                        proc.forwarded = Math.max(0, proc.forwarded - 1);
                        if (proc.forwarded === 0) {
                            proc.steerPending = false;
                        }
                    }
                }
            }
            if (sessionId) {
                this.publishAsides(sessionId);
            }
            return undefined;
        });
    }
    /** Put the stored turn records back, merged under any a live turn already wrote, then repair
     *  once per state directory the costs stored as a session's running total. Rejects when the
     *  records cannot be read; the constructor's catch keeps the empty buffer. */
    async restoreTurns() {
        const saved = await loadTurnRecords(this.stateDir);
        for (const [id, list] of saved) {
            if (!this.turnBuffer.has(id)) {
                this.turnBuffer.set(id, list);
                this.publishTurns(id);
            }
        }
        // Once per state directory: records stored with a session's running total are put back to
        // the turn's own share. Its marker makes every later start a single `access`.
        const report = await repairStoredTurns({
            stateDir: this.stateDir,
            claudeHome: this.claudeHome,
            buffer: this.turnBuffer,
            ids: new Set(saved.keys()),
            ring: TURN_RING,
            claudeIdOf: claudeSessionId,
            save: async (id) => {
                await saveTurnRecords(this.stateDir, id, this.turnBuffer.get(id) ?? []);
                this.publishTurns(id);
            },
        });
        if (report && report.repaired > 0) {
            this.log("info", `repaired ${report.repaired} stored turn costs in ${report.sessions} sessions; the figures as they were are in turns.json.before-repair`);
        }
    }
    /** dsh's handle for this instance's route. `replace` re-reads `providerInfo`, which is how a
     *  name change reaches the picker without a restart. */
    registration;
    loggedOut = false;
    /** Logged out because the CLI itself is missing or cannot start: the picker and the model list
     *  then name that fix, where "log in" would send the person to a button that cannot work. */
    cliProblem = undefined;
    /** "(not logged in)" after the provider name while the box's claude has no login: dsh copies the
     *  name at registration, so the route is registered again under the new one. Fed by the mount-time
     *  probe and by every login probe the panel runs, so the picker names a dead box at a glance. */
    /**
     * The binary to name for work on `host`: the command as configured when a turn runs on another
     * box, this box's resolved absolute path when it runs here.
     *
     * `localConfig` resolves a bare `claude` against this box's PATH so a dsh started with a short
     * one still finds it. That path means nothing on a far box, and sending it there failed the turn
     * outright: `claude exited 127: env: '/home/<you>/.local/bin/claude': No such file or
     * directory` on a remote workspace whose provider is the local mount (owner, 2026-09-22). An SSH
     * box mount was never affected, since `localConfig` leaves a box's command alone.
     */
    commandFor(host) {
        return host ? this.configuredCommand : this.config.command;
    }
    /** "(not logged in)" after the provider name while the box's claude has no login: dsh copies the
     *  name at registration, so the route is registered again under the new one. Fed by the mount-time
     *  probe and by every login probe the panel runs, so the picker names a dead box at a glance.
     *  A `problem` (no `claude`, or one that cannot start) names that instead; it counts only while
     *  logged out, since a CLI that answered a login is there and runs. */
    setLoggedIn(loggedIn, problem) {
        const next = loggedIn ? undefined : problem;
        if (this.loggedOut === !loggedIn && JSON.stringify(this.cliProblem) === JSON.stringify(next)) {
            return;
        }
        this.loggedOut = !loggedIn;
        this.cliProblem = next;
        try {
            this.registration?.replace([this.providerId]);
        }
        catch (error) {
            this.log("warn", `provider name update: ${errorText(error)}`);
        }
    }
    /** The provider's display name, suffixed "(not logged in)" while the adapter is logged out, so a settings dropdown shows login state. */
    providerInfo(provider) {
        return {
            id: provider,
            name: this.loggedOut
                ? `${this.displayName} (${serverText(this.cliProblem?.kind === "missing"
                    ? "notInstalled"
                    : this.cliProblem?.kind === "broken"
                        ? "cliBroken"
                        : "notLoggedIn")})`
                : this.displayName,
        };
    }
    /**
     * The environment the CLI of this mount runs with, as far as this process can know it: dsh's
     * own, then the `env` of the mount's settings.json, then the managed file's, each outranking
     * the one before as it does for the CLI (measured on 2.1.322: a base URL in settings.json wins
     * over an exported one). Empty for an ssh box, whose files and shell are not this one's: its
     * routing is asked on the box instead (`box-route.ts`).
     * Without `cwd` it is the mount's own answer, which is what the listing follows, since a
     * model menu is per mount. With `cwd` the workspace's project and local settings files are
     * merged in as well, which is what a turn there really runs with: a workspace file outranks
     * the user's, so a session can be pointed somewhere other than the box says (owner,
     * 2026-11-10: a proxy's address in the home folder's `settings.local.json` kept every
     * session opened there off the router that `settings.json` named).
     */
    async claudeEnv(cwd, read = this.settingsEnv(cwd)) {
        if (this.config.sshHost) {
            return {};
        }
        return { ...process.env, ...(await read).env };
    }
    /** The settings files' `env` for this mount, or for a session in `cwd`, with the scope that
     *  set each variable (`settingsEnvAt`). Nothing for an ssh box. */
    async settingsEnv(cwd) {
        if (this.config.sshHost) {
            return { env: {}, from: {} };
        }
        return settingsEnvAt(join(this.claudeHome, "settings.json"), cwd ?? null);
    }
    /**
     * Set when the key a turn sends comes from a settings file's `env`
     * (`ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY`) and not from the Claude login: what a
     * router writes beside its address. A 401 on such a turn says nothing about the login, so it
     * must not log the box out or tell anyone to log in. `host` is where the request goes;
     * `split` is a sentence for the case where the address and the key were set by two different
     * files, which is how a router's key ends up at somebody else's endpoint.
     */
    settingsKey({ env, from }) {
        const keyFrom = from.ANTHROPIC_AUTH_TOKEN ?? from.ANTHROPIC_API_KEY;
        if (keyFrom === undefined) {
            return undefined;
        }
        const baseUrl = (env.ANTHROPIC_BASE_URL ?? process.env.ANTHROPIC_BASE_URL)?.trim();
        let host = "api.anthropic.com";
        try {
            if (baseUrl) {
                host = new URL(baseUrl).host;
            }
        }
        catch {
            host = baseUrl ?? host;
        }
        const urlFrom = from.ANTHROPIC_BASE_URL ?? (baseUrl ? "environment" : keyFrom);
        const split = urlFrom === keyFrom
            ? undefined
            : serverText("keyRefusedSplit", {
                address: serverText(settingsScopeText(urlFrom)),
                key: serverText(settingsScopeText(keyFrom)),
            });
        return split === undefined ? { host } : { host, split };
    }
    /** The routing variables as the last listing or settings change saw them (`routeSignature`),
     *  so a write to settings.json that left them alone is not taken for a change. */
    routeSeen;
    /** Where `routeSeen` is kept across restarts, beside the lineup it vouches for. */
    routeSeenPath() {
        return join(this.stateDir, "route-seen.json");
    }
    /**
     * The first look at the routing variables this boot. The lineup on disk was answered under
     * whatever they were when it was written; a router switched while dsh was down leaves it
     * naming the wrong models until some session's process answers again, which without this is
     * the first turn. So the signature is kept on disk with the lineup, and a boot that finds
     * another one asks the CLI again before the picker is trusted. A box that has no kept
     * signature yet asks once, unless its lineup was answered this boot. Failures are swallowed:
     * the listing goes on with what it has.
     */
    async routeFirstSeen(signature) {
        this.routeSeen = signature;
        const kept = await readFile(this.routeSeenPath(), "utf8").catch(() => "");
        // A settings change landed during the read and has written its own, newer signature.
        if (this.routeSeen !== signature) {
            return;
        }
        if (kept === signature) {
            return;
        }
        await this.keepRouteSeen(signature);
        // A lineup asked for this boot (the boot probe, a session's process) was asked under these
        // variables already, whether or not it answered; only one read back from disk can be from
        // before the change.
        if (this.cliModelsAt !== 0 || this.lineupProbe !== undefined) {
            return;
        }
        await this.relistCliModels();
        await this.routeChanged();
    }
    /** Write the signature the lineup now on disk was answered under. */
    async keepRouteSeen(signature) {
        try {
            await mkdir(this.stateDir, { recursive: true });
            await writeFile(this.routeSeenPath(), signature);
        }
        catch {
            /* read-only state dir: the next boot asks the lineup again, which is the safe side */
        }
    }
    /**
     * Where this mount's traffic goes right now. Never waits on the endpoint: it answers from what
     * is kept and, when that is missing or old, asks behind the caller and lists again if the
     * answer moved (`routeChanged`). Also arms the watch on the settings files, here rather than
     * in the constructor because dsh builds adapters it never lists from.
     */
    async route() {
        // An ssh box answers for itself (`box-route.ts`), and is `unknown` until it has: its files
        // cannot be watched from here, so its answer is asked again as it ages instead.
        if (this.config.sshHost) {
            const box = boxRouteKnown(this.config.sshHost, () => void this.routeChanged());
            return box ? boxRouteState(box) : { state: "unknown" };
        }
        const env = routeEnvIn(await this.claudeEnv());
        if (this.routeSeen === undefined) {
            void this.routeFirstSeen(routeSignature(env)).catch(() => { });
        }
        // The real home: with the mirror on, `claudeHome` holds links, and a link's target
        // changing is not an event in the directory that holds the link.
        for (const dir of [this.realClaudeHome, managedDir()]) {
            watchSettingsIn(dir, this.providerId, () => void this.settingsMoved());
        }
        const hints = await readHints(join(STATE_DIR, "hints.json"));
        return routeOf(env, { forwards: firstPartyMode(hints) === "on" }, (baseUrl) => firstPartyKnown(baseUrl, () => void this.routeChanged()));
    }
    /**
     * The name of `model` when only a router can answer for it and this mount is talking to
     * Anthropic, else undefined. A session can sit on such a model after the router is switched
     * off (dsh refuses a new pick of an unlisted model, not a prompt on one already picked), and so
     * can a new session, which opens on the last model picked. Its turn fails with the API's
     * "issue with the selected model", and this is what lets the failure say why (`finishReason`).
     */
    async routerOnly(model) {
        if (!model || (await this.route()).state !== "direct") {
            return undefined;
        }
        const picker = await this.pickerSettings();
        const row = (await catalogNow(this.cliModels, picker)).find((m) => m.id === model);
        if (!row) {
            return undefined;
        }
        const direct = await catalogNow(this.cliModels, picker, { state: "direct", claudeToo: false });
        return direct.some((m) => m.id === model) ? undefined : row.name;
    }
    /**
     * The window a session on `model` under `settings` has to be started with, or undefined when the CLI's
     * own figure stands: every model of Claude's, and every row whose entry states no size. Set
     * for a router's alias (the size kept in Settings, or the default) and for an added model with
     * a stated size. A window someone chose themselves outranks it and leaves this undefined:
     * `autoCompactWindow` in a settings file, or either of the CLI's two variables already in the
     * environment or a settings `env`; the CLI lets the variable beat the settings key, so setting
     * it here would overrule that choice.
     */
    async sizedWindow(model, settings) {
        if (!model) {
            return undefined;
        }
        const env = { ...process.env, ...settings.env };
        if (settings.autoCompactWindow !== undefined ||
            env.CLAUDE_CODE_AUTO_COMPACT_WINDOW !== undefined ||
            env.CLAUDE_CODE_MAX_CONTEXT_TOKENS !== undefined) {
            return undefined;
        }
        return this.rowWindow(model);
    }
    /** The window this mount's row for `model` states, when it is one the plugin sized (a
     *  router's alias, an added model with a size), else undefined. The allowlist and the "replace
     *  the built-in rows" switch are left out: a session on a model they hide still has its row. */
    async rowWindow(model) {
        if (!model) {
            return undefined;
        }
        const picker = await this.pickerSettings();
        const rows = picker && { ...picker, availableModels: undefined, replaceBuiltInOptions: false };
        const row = (await catalogNow(this.cliModels, rows)).find((m) => m.id === model);
        return row?.sized ? row.contextWindow : undefined;
    }
    /** What a listing is filtered by: the state, and this mount's "also list Claude's own models"
     *  switch (`routedClaude:<provider>` in the hints store). */
    async routeFilter() {
        const hints = await readHints(join(STATE_DIR, "hints.json"));
        return {
            state: (await this.route()).state,
            claudeToo: hints[`routedClaude:${this.providerId}`] === true,
        };
    }
    /**
     * A settings file was written. When the routing variables really moved (a router switched on
     * or off, a provider changed), the CLI's lineup is asked for again before anything is told:
     * the rows it names are the router's only once the lineup says so, and the kept one is from
     * before the change. A write that left those variables alone ends here, which is most of them.
     */
    async settingsMoved() {
        const signature = routeSignature(routeEnvIn(await this.claudeEnv()));
        if (signature === this.routeSeen) {
            return;
        }
        this.routeSeen = signature;
        await this.keepRouteSeen(signature);
        await this.relistCliModels();
        await this.routeChanged();
    }
    /** Tell dsh's pickers and the plugin's own views that this box's lists moved: the event dsh
     *  reloads `listModels` on, and the hints event the Settings rows built on these lists re-read
     *  on (the same one a saved custom model sends). */
    async routeChanged() {
        this.modelsUpdated();
        const data = await readHints(join(STATE_DIR, "hints.json")).catch(() => ({}));
        hub.publish({ kind: "hints", session: null, data });
    }
    /** settings.json's say over the picker, plus this mount's `customModels`. The file is read on
     *  every listing rather than cached: an edit to settings.json takes effect at once. */
    async pickerSettings() {
        const fromFile = await readPickerSettings(join(this.claudeHome, "settings.json"));
        // The alias names from every layer of the mount's env: they work exported in the shell dsh
        // started from and in the managed file as well as in settings.json. An ssh box's are its
        // own, as it last answered, and the ones in this box's file name this box's router.
        const far = this.config.sshHost
            ? boxRouteKnown(this.config.sshHost, () => void this.routeChanged())
            : undefined;
        if (this.config.sshHost && fromFile) {
            delete fromFile.aliasNames;
        }
        const { aliasNames, aliasModels } = this.config.sshHost
            ? (far?.env ?? { aliasNames: {}, aliasModels: {} })
            : routeEnvIn(await this.claudeEnv());
        const named = Object.keys(aliasNames).length + Object.keys(aliasModels).length === 0
            ? fromFile
            : {
                ...(fromFile ?? { options: [], replaceBuiltInOptions: false }),
                aliasNames,
                aliasModels,
            };
        // The sizes set in Settings for the aliases the router took over. Not on a mount that talks
        // straight to Anthropic: an alias renamed there still reaches the Claude model the CLI
        // knows, and capping it at the default would shrink a real 1M window.
        if (named?.aliasNames && (await this.route()).state !== "direct") {
            named.routerWindows = hintRouterWindows(await readHints(join(STATE_DIR, "hints.json")), this.providerId);
        }
        return withCustomModels(named, [
            ...this.config.customModels,
            ...(await this.savedCustomModels()),
        ]);
    }
    /** The models someone added for this mount in Settings; one small file read per listing, like
     *  the hide switches, so a row added in one browser is in every picker at its next listing. */
    async savedCustomModels() {
        return (await loadCustomModels(STATE_DIR))[this.providerId] ?? [];
    }
    /**
     * Replace the Settings list of added models for the mount `provider` names, then tell dsh the
     * picker changed. The answer is the list as stored, or `error` with the sentence to show (an id
     * the CLI could not take, a duplicate, no such mount), in which case nothing was written.
     */
    async setCustomModels(provider, models) {
        const mount = [...ClaudeCodeAdapter.mounts(this)].find((m) => m.providerId === provider);
        if (!mount) {
            return { error: serverText("customModelBox", { provider }) };
        }
        const rows = checkCustomModels(models);
        if (!Array.isArray(rows)) {
            return { error: rows };
        }
        await saveCustomModels(STATE_DIR, provider, rows);
        this.modelsUpdated();
        return { models: rows };
    }
    /** A box without a login lists nothing: dsh's catalog drops a provider whose listing throws into
     *  its "could not load" row with a Retry, which is the honest picker for a box no turn can use.
     *  The row names the fix; Retry after the login brings the models back. */
    async listModels(provider) {
        // A box named logged out asks its CLI again before refusing: a login made in a terminal there
        // would otherwise stay hidden until Settings was opened or dsh restarted, and the picker's
        // Retry would keep answering from a stale flag. One `claude auth status` per open while out.
        if (this.loggedOut) {
            forgetIdentity();
            const who = await accountIdentity(this.config.command, this.claudeHome, this.config.sshHost).catch(() => ({ loggedIn: false, problem: undefined }));
            this.setLoggedIn(who.loggedIn, who.problem);
        }
        if (this.loggedOut) {
            const host = this.config.sshHost || (this.loginKey ? this.displayName : hostname());
            throw new Error(this.cliProblem?.kind === "missing"
                ? serverText("notInstalledError", { host })
                : this.cliProblem?.kind === "broken"
                    ? serverText("cliBrokenError", { host, detail: this.cliProblem.detail })
                    : serverText("loggedOutError", { host }));
        }
        await this.cliSeed;
        await this.probeCliModels();
        const models = await getCatalog(undefined, this.cliModels, await this.pickerSettings(), await this.routeFilter());
        return withoutHiddenModels(models, await this.hiddenModelIds()).map((m) => modelInfo(provider, m));
    }
    /**
     * Every id this mount's picker leaves out: the plugin config's `hiddenModels`, then the Settings
     * switches for this mount, which live in the hints store (one file for every mount, keyed by
     * provider id, so each box has its own list and every browser sees the same one). One small
     * file read per listing.
     */
    async hiddenModelIds() {
        const hints = await readHints(join(STATE_DIR, "hints.json"));
        return [...this.config.hiddenModels, ...hintHiddenModels(hints, this.providerId)];
    }
    /**
     * The Settings card's Models block: one entry per mount, this box and every ssh box, each with
     * its provider id (the switches' key), its host (null for this box) and its `pickerModels`.
     * A mount whose catalog read fails is listed empty rather than failing the others.
     */
    async pickerBoxes() {
        return Promise.all([...ClaudeCodeAdapter.mounts(this)].map(async (mount) => ({
            provider: mount.providerId,
            host: mount.config.sshHost || null,
            // A local mount with a login of its own (an account) is named, so the Models block and the
            // new-session default do not show two "This box" groups.
            name: mount.loginKey && !mount.config.sshHost ? mount.displayName : null,
            models: await mount.pickerModels().catch(() => []),
            // The entries added in Settings, each of which the block can resize and remove. Config entries
            // are not here: Settings cannot remove what the profile's config adds.
            custom: await mount.savedCustomModels().catch(() => []),
            // Where the box's traffic goes, for the block's opening line and each row's note.
            route: await mount.route().catch(() => ({ state: "unknown" })),
        })));
    }
    /**
     * Tell dsh every mount's picker changed, the event dsh's own providers send when their lineup
     * moves (`llm/models-updated`): the composer's picker reloads `listModels` on it, so a model
     * switched off in Settings leaves the open menu at once instead of at the next tab reload. One
     * emit per mount, since each is its own provider route; a host without `emit` is left alone.
     */
    modelsUpdated() {
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            mount.ctx.emit?.("llm/models-updated", mount.providerId);
        }
    }
    /**
     * One mount's model list: every row the catalog and settings.json would offer, hidden or
     * not, so a hidden model can be switched back on. `locked` marks a row the plugin config hides,
     * which the switch cannot undo; `hidden` is that switch's answer either way. `off` marks a row
     * the picker leaves out because of where the box's traffic goes (`mergeCatalog`'s route
     * filter), whatever its switch says: a model only a router answers for while the box talks to
     * Anthropic, or one of Claude's own while a router has renamed the aliases. Default is left
     * out, since it is never hidden.
     */
    async pickerModels() {
        await this.cliSeed;
        const picker = await this.pickerSettings();
        const models = await getCatalog(undefined, this.cliModels, picker);
        const routed = new Set((await getCatalog(undefined, this.cliModels, picker, await this.routeFilter())).map((m) => m.id));
        const shown = new Set(withoutHiddenModels(models, await this.hiddenModelIds()).map((m) => m.id));
        const unlocked = new Set(withoutHiddenModels(models, this.config.hiddenModels).map((m) => m.id));
        return models
            .filter((m) => m.id !== "default")
            .map((m) => {
            const row = {
                id: m.id,
                name: m.name,
                hidden: !shown.has(m.id),
                locked: !unlocked.has(m.id),
                off: !routed.has(m.id),
                window: m.contextWindow,
            };
            if (m.routers !== undefined) {
                row.routers = m.routers;
            }
            return row;
        });
    }
    /** A turn that failed with `text`: when it is Claude Code's accept-program refusal, remember the
     *  program it named for the card. Anything else leaves the card as it is. */
    noteAcceptProgram(sessionId, text) {
        const path = acceptProgramPath(text);
        if (sessionId === undefined || path === undefined) {
            return;
        }
        this.acceptNeeded.set(sessionId, { path, label: this.hostLabelFor(sessionId) ?? hostname() });
        this.publishAsides(sessionId);
    }
    /**
     * The card's button: run `claude accept-program` on the machine the session's turns run on, with
     * the path the CLI named (bare with `list`, or when it named none, to list what changed). A
     * program accepted clears the card and retires the session's process, so the next message starts
     * a fresh one, which is the restart the CLI asks for. Refused when no refusal is on record.
     */
    async runAcceptProgram(sessionId, list) {
        const owner = this.ownerFor(sessionId);
        const need = owner.acceptNeeded.get(sessionId);
        if (!need) {
            return undefined;
        }
        const host = owner.hostLabelFor(sessionId);
        const reply = await acceptProgram(need, list, (args) => runCli(owner.commandFor(host), args, host, cliEnvFor(owner.claudeHome)));
        if (reply.accepted) {
            owner.acceptNeeded.delete(sessionId);
            const held = owner.processes.get(registryKey(owner.providerId, sessionId));
            if (held?.alive) {
                held.staleContext = true;
            }
            owner.publishAsides(sessionId);
        }
        return reply;
    }
    /** After a `result` frame: remember a login failure for the card, and name the box's providers
     *  logged out so the picker stops offering them; a turn that succeeded clears both. */
    noteTurnLogin(sessionId, result) {
        if (!isLoginFailure(result)) {
            if (!result.is_error) {
                this.loginNeeded.delete(sessionId);
                this.acceptNeeded.delete(sessionId);
                this.publishAsides(sessionId);
            }
            else {
                this.noteAcceptProgram(sessionId, resultMessage(result));
            }
            return;
        }
        // The key that was refused came from a settings file, not from the login: a router's, or a
        // gateway's. The login is as good as it was, and calling the box logged out took the model
        // menu away and sent the owner to log in again for nothing (2026-11-10).
        // The same for any turn a router answered, whatever key it sent.
        const held0 = this.processes.get(registryKey(this.providerId, sessionId));
        if (held0?.prep?.settingsKey || held0?.prep?.via !== undefined) {
            return;
        }
        const label = this.hostLabelFor(sessionId);
        // This box is the empty string here and in loginDone/logoutBox, one spelling for the compare;
        // an account is its loginKey, and the card logs that account in by its provider id.
        const host = label ?? this.loginKey;
        const need = { host, label: label ?? (host ? this.displayName : hostname()) };
        if (label === undefined && host !== "") {
            need.provider = this.providerId;
        }
        this.loginNeeded.set(sessionId, need);
        this.publishAsides(sessionId);
        // The process that failed carries no usable login in its environment, and it stays alive
        // between turns: reused, it fails again with the token the panel has since stored (seen
        // 2026-09-13: card login said done, the next message was still logged out). Marked stale, the
        // next prompt replaces it and the fresh spawn reads the token.
        const held = this.processes.get(registryKey(this.providerId, sessionId));
        if (held?.alive) {
            held.staleContext = true;
        }
        // Every provider whose turns run on that box: this box's own, or the box's saved instance. A
        // remote workspace's turn from a local provider says nothing about the local login.
        // ponytail: a panel token the box refused stays on disk until the owner logs out or in again;
        // deleting it here could drop a good newer token on a process spawned before it was written.
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            if (mount.loginKey === host) {
                mount.setLoggedIn(false);
            }
        }
    }
    /** Which login this mount runs on, the key the login bookkeeping compares (logoutBox, liveCount,
     *  loginDone, the login card): an SSH box's host; "" for this box's default login, which a local
     *  mount on the default config dir shares; `dir:<config dir>` for a local mount with a dir of its
     *  own (an account), so logging This box out leaves that account running. No ssh host can start
     *  with `dir:`, since validateSshBoxes refuses a "/" in one. Gets wrong: a hand-written mount that
     *  spells the default dir differently (another CLAUDE_CONFIG_DIR) reads as a separate login. */
    get loginKey() {
        if (this.config.sshHost) {
            return this.config.sshHost;
        }
        if (this.providerId === "claude-code" || this.realClaudeHome === CLAUDE_HOME) {
            return "";
        }
        return `dir:${this.realClaudeHome}`;
    }
    /** Log out on `host` (this box when empty) cuts the cord: every live Claude on that box is killed,
     *  so nothing keeps answering on a login that is gone. A process that loaded the login at start
     *  would otherwise carry it in memory until it exited. Each session resumes from its transcript on
     *  its next message, which then fails for want of a login and shows the card. */
    logoutBox(host) {
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            if (mount.loginKey !== host) {
                continue;
            }
            for (const [key, p] of mount.processes) {
                if (!key.startsWith(`${mount.providerId}:`)) {
                    continue;
                }
                p.kill();
                mount.processes.delete(key);
                mount.publishProcesses();
            }
            mount.setLoggedIn(false);
        }
    }
    /** Live Claude processes on `host` (this box when empty), across every mount there. The row shows
     *  the count when the box reads logged out: those still answer on the login they loaded at start. */
    liveCount(host) {
        let n = 0;
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            if (mount.loginKey !== host) {
                continue;
            }
            for (const [key, p] of mount.processes) {
                if (key.startsWith(`${mount.providerId}:`) && p.alive) {
                    n++;
                }
            }
        }
        return n;
    }
    /** Every live Claude process across every mount, as the load view's raw facts. The title is
     *  dsh's session title, else the name dsh shows for a child agent, else the CLI's own, else none. */
    loadSources() {
        const out = [];
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            for (const [key, p] of mount.processes) {
                if (!key.startsWith(`${mount.providerId}:`) || !p.alive) {
                    continue;
                }
                const sessionId = mount.ownSessionId(key);
                let dshTitle;
                try {
                    const session = mount.ctx?.sessions?.get?.(asSessionId(sessionId));
                    dshTitle = session && mount.ctx?.get?.("sessionTitle")?.get(session)?.title;
                }
                catch {
                    // A session dsh is closing: fall through to the other names.
                }
                // dsh's title, then the name dsh shows for a child agent, then the CLI's own title.
                const title = dshTitle ||
                    mount.childAgentName(sessionId) ||
                    mount.childKinds.get(sessionId)?.name ||
                    p.title;
                const source = {
                    sessionId,
                    claudeId: p.spec.sessionId,
                    box: mount.loginKey,
                    busy: p.busy,
                    claimed: p.claimed,
                    parked: p.parked !== undefined,
                    relays: p.relays.size,
                    working: mount.workingFor(sessionId, p),
                    startedAt: p.startedAt,
                    lastUsed: p.lastUsed,
                    subagent: mount.isSubagentSession(sessionId) || mount.childKinds.has(sessionId),
                    keeper: p.spec.child === undefined,
                };
                if (title) {
                    source.title = title;
                }
                out.push(source);
            }
        }
        return out;
    }
    /** Record that a session is a dsh child agent, and its name, while dsh still holds it; a top-level
     *  session records nothing. Called at spawn, before dsh can dispose the child. */
    rememberChild(sessionId) {
        if (!this.isSubagentSession(sessionId)) {
            return;
        }
        const name = this.childAgentName(sessionId);
        this.childKinds.set(sessionId, name ? { name } : {});
    }
    /** The name dsh gave a child agent (`ui-review` from a subagent call), the last part of its
     *  path in the tree; undefined for a root, an unnamed child (dsh answers its Session id), or a
     *  session with no live agent. dsh titles child sessions with neither the title service nor the
     *  CLI, so without this every subagent row read "Untitled session". */
    childAgentName(sessionId) {
        try {
            const agent = this.ctx?.agents?.get?.(asSessionId(sessionId));
            const self = agent && this.ctx?.get?.("subagents")?.namesOf?.(agent).self;
            if (!self || self === "lead" || self === sessionId) {
                return undefined;
            }
            return self.split("/").at(-1) || undefined;
        }
        catch {
            return undefined;
        }
    }
    /** Tell every open tab the process list changed: a spawn, an exit, a kill, a turn starting or
     *  ending. Box-wide (`session: null`) and empty: the Claude processes section re-reads the route,
     *  which also reads memory, so the event stays cheap. Coalesced to one per 300 ms, since a swarm
     *  starts many turns at once. */
    publishProcesses() {
        hub.coalesce("processes", () => ({ kind: "processes", session: null, data: {} }), 300);
    }
    /** Tell the session's tabs its Claude context was just compacted, so the context nudge drops the
     *  figure it read before. dsh's own compaction runs inside a turn (its check before the step),
     *  when the card cannot read the CLI again, so without this the old figure stayed up until the
     *  turn ended. */
    publishCompacted(sessionId) {
        hub.publish({ kind: "compacted", session: sessionId, data: {} });
    }
    /** End one session's process the way the reaper does (kill, drop, forget). Anything not idle is
     *  refused with "busy" unless `force`, which the panel sends only after a person confirmed. The
     *  session resumes from its transcript on its next message. */
    endProcess(sessionId, force) {
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            const key = registryKey(mount.providerId, sessionId);
            const p = mount.processes.get(key);
            if (!p) {
                continue;
            }
            const working = mount.workingFor(sessionId, p);
            if (!force &&
                loadState({
                    busy: p.busy,
                    claimed: p.claimed,
                    parked: p.parked !== undefined,
                    relays: p.relays.size,
                    working,
                }) !== "idle") {
                return "busy";
            }
            p.kill();
            mount.processes.delete(key);
            // No stopped-tasks card: End is the person's own action, like their Stop (decision B).
            mount.forgetSession(sessionId);
            mount.publishProcesses();
            return "ended";
        }
        return "missing";
    }
    /**
     * End the session's processes on every other mount: its turn runs on this one now (the person
     * moved it to another account or box). The old process was left until its idle timeout, kept
     * the permission mode it was launched in, and answered the shield's route for the session, so a
     * Bypass pick reached neither dsh nor the process that ran the next turn (#409). One mid-turn,
     * claimed or parked is left alone: it has a turn or a relay to finish, and the reaper ends it
     * later. So is one still doing work no turn shows (`workingFor`: a running background task, a
     * session cron or a scheduled wake, which live only in that process, #404). That trades a short
     * overlap, two processes on one conversation, for not killing someone's job: the kept process
     * stays until its work ends, and then the idle reaper or the session's next move ends it. The
     * permission routes answer from this mount (`modeOwnerFor`) and the shield reads dsh's live
     * preset, so a kept process cannot take a Bypass pick away; the Tasks routes follow the kept
     * process through `ownerFor`.
     */
    endOnOtherMounts(sessionId) {
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            if (mount.providerId === this.providerId) {
                continue;
            }
            const key = registryKey(mount.providerId, sessionId);
            const p = this.processes.get(key);
            if (!p ||
                loadState({
                    busy: p.busy,
                    claimed: p.claimed,
                    parked: p.parked !== undefined,
                    relays: p.relays.size,
                    working: mount.workingFor(sessionId, p),
                }) !== "idle") {
                continue;
            }
            p.kill();
            this.processes.delete(key);
            mount.forgetSession(sessionId);
            mount.publishProcesses();
            this.log("info", `session ${sessionId} moved to ${this.providerId}: ended its ${mount.providerId} process`);
        }
    }
    /** End every idle process across mounts, never one mid-turn, parked or running a task; returns
     *  how many went. */
    endIdleProcesses() {
        let n = 0;
        for (const s of this.loadSources()) {
            if (loadState(s) === "idle" && this.endProcess(s.sessionId, false) === "ended") {
                n++;
            }
        }
        return n;
    }
    /** A panel login on `host` (this box when empty) succeeded: its providers list models again and
     *  the cards for sessions on that box read done. */
    loginDone(host) {
        for (const mount of ClaudeCodeAdapter.mounts(this)) {
            if (mount.loginKey === host) {
                mount.setLoggedIn(true);
            }
            // Each mount keeps the needs of the sessions it runs (noteTurnLogin), so an account's or a
            // box's card is cleared on its own mount, not only on this one.
            for (const [sid, need] of mount.loginNeeded) {
                if (need.host === host) {
                    mount.loginNeeded.delete(sid);
                    this.publishAsides(sid);
                }
            }
        }
    }
    /** Every mounted instance, this one included: at boot or in a test it may not be in the shared
     *  registry yet. */
    static mounts(self) {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        return new Set([self, ...(g[ADAPTER_CURRENT]?.values() ?? [])]);
    }
    /** No picker filter here: the allowlist curates what the picker offers, and the CLI keeps a
     *  session's own model when the allowlist excludes it rather than failing to resolve it.
     *
     *  The missing `context` is deliberate; see `prepareCall` below for why.
     */
    /**
     * Full metadata, capacity included, the same answer `prepareCall` gives. dsh reads a model's
     * window through both methods: `prepareCall` feeds the context ring, `resolveModel` feeds
     * `llm.resolveModelInfo()`, which `dsh-compaction-basic` multiplies by its threshold ratio.
     *
     * From 2026-09-14 to 2026-10-28 this method withheld the capacity on purpose, which switched
     * dsh's automatic compaction off for these routes: dsh measures its own session surface, which
     * keeps growing because `resume` sends the CLI only the tail, while Claude Code compacts its own
     * context out of dsh's sight, so dsh compacted on top of it off a number that did not describe
     * the CLI's context (22 times in one day, ~100 s of Opus each). dsh's pre-step hook tolerated the
     * silence: it warned once and carried on.
     *
     * dsh 0.2.2-alpha.2 added a second reader that does not: its `agent/request` hook prices a model
     * switch against the target's capacity and fails the whole request when there is none, so every
     * switch between two Claude models answered "Cannot switch to claude-code/…: no context capacity"
     * and the typed message was lost. Reporting the window is what dsh's contract asks for, so it is
     * reported. dsh's compaction then ran again on these routes: dsh prices the prompt the CLI last
     * reported, which compacting its own copy never lowers, so past 80% of a 1M window it ran before
     * every step (33 one-shot summaries in one teammate's turns, 2026-11-01). `cliCompaction` now
     * answers it with Claude Code's own `/compact` (`compactionFromCli`).
     */
    async resolveModel(provider, model, _signal) {
        return this.fullModelInfo(provider, model);
    }
    /** The window for the context ring: `request/context` carries it to the token meter, and this
     *  plugin's own readouts are injected into that ring. */
    async prepareCall(provider, model, _signal) {
        return {
            model: await this.fullModelInfo(provider, model),
            stream: (options) => this.stream(options),
        };
    }
    /** Full metadata for one model, capacity included: the single source both methods above narrow. */
    async fullModelInfo(provider, model) {
        const picker = await this.pickerSettings();
        // With the picker's own rows in the list: a model only a `customModels` entry or a
        // `modelPicker.options` row names is in no catalog, and with no row it resolved without a
        // window, which dsh answers with "no context capacity" on the switch to it.
        // The two filters are left out: they shape the listing, and a session already on a model
        // the allowlist excludes keeps resolving it, as the terminal does.
        const rows = picker && { ...picker, availableModels: undefined, replaceBuiltInOptions: false };
        // No route either: a session on a model the route filter leaves out keeps resolving it.
        const models = await catalogFor(model, this.cliModels, rows);
        const cap = picker?.modelEffortCaps?.[model] ?? picker?.maxEffortLevel;
        return resolveModelInfo(provider, model, models, cap);
    }
    /**
     * Every model the mount `provider` names can still name, whatever its listing leaves out right
     * now: the lineup, settings.json's rows and the added models, with no allowlist, no route
     * filter and no hide switches. This is what a remembered model is judged against (a
     * workspace's last model, the new-session default): a model the picker is not showing at the
     * moment is not a retired one, and treating it as retired would move a workspace to another
     * model each time a router is switched. A provider no mount carries is judged against this
     * mount, which is what the callers did before they could name one.
     */
    async offeredModels(provider) {
        const mount = [...ClaudeCodeAdapter.mounts(this)].find((m) => m.providerId === provider) ?? this;
        await mount.cliSeed;
        const picker = await mount.pickerSettings();
        const rows = picker && { ...picker, availableModels: undefined, replaceBuiltInOptions: false };
        return (await getCatalog(undefined, mount.cliModels, rows)).map((m) => ({
            id: m.id,
            name: m.name,
        }));
    }
    /** Get the effective permission mode for a session, checking for an override first. */
    getPermissionMode(sessionId, accessMode) {
        const override = this.permissionModes.get(sessionId);
        if (override !== undefined && override !== null) {
            // An override that is no longer allowed under the current ceiling must not win.
            const ceiling = permissionModeFor(this.config, accessMode);
            // SAFETY: permissionModeFor returns a known PermissionMode value from its mapping table.
            const allowed = isPermissionMode(ceiling) ? modesUpTo(ceiling) : PERMISSION_MODES;
            // The map holds only valid modes; the check keeps a stale entry from winning.
            if (isPermissionMode(override) && allowed.includes(override)) {
                return override;
            }
        }
        return permissionModeFor(this.config, accessMode);
    }
    /** The working directory a session runs in, read from its header, or undefined when the session is unknown or its header throws (a detached session cannot be read). */
    sessionCwd(sessionId) {
        try {
            return this.ctx.sessions.get(asSessionId(sessionId))?.header?.cwd;
        }
        catch {
            return undefined;
        }
    }
    /** Emit a names-prefixed log line at the given level, swallowing the error cordis throws when the
     * logger is reached from an inactive scope. A log line is not worth crashing on. */
    log(level, message) {
        try {
            this.ctx.logger[level]?.(`dsh-oh-my-claude: ${message}`);
        }
        catch {
            // cordis throws on service access from an inactive scope; a log line is not worth that
        }
    }
    /** A copy of the image under the plugin's state dir, named by attachment id with the extension
     *  its media type calls for: dsh's own stored object has no extension, and Claude Code's Read
     *  decides image-or-text by the name. Written once per attachment; a failure just leaves the
     *  image inline-only, as before. */
    async keepImageCopy(ref, data) {
        // dsh's ids read `sha256:<hex>`; the hex alone is the file name, and anything else is refused
        // rather than written under a name the id could steer.
        const ext = IMAGE_EXT.get(ref.mediaType);
        const stem = ref.attachmentId.replace(/^sha256:/, "");
        if (!ext || !/^[A-Za-z0-9_-]+$/.test(stem)) {
            return undefined;
        }
        const dir = join(process.env.DSH_OMC_STATE_DIR ?? STATE_DIR, "attachments");
        const path = join(dir, `${stem}.${ext}`);
        try {
            await access(path);
            return path;
        }
        catch {
            // not there yet
        }
        try {
            await mkdir(dir, { recursive: true });
            await writeFile(path, Buffer.from(data));
            return path;
        }
        catch (error) {
            this.log("warn", `image copy for ${ref.attachmentId} not written: ${String(error)}`);
            return undefined;
        }
    }
    /** The copy itself, as a field so the offline suite can stand in for the ssh. */
    copyToBox = (host, localPath, farName, capMs) => copyToAt({ sshHost: host }, localPath, farName, capMs);
    /** Far paths of what this process has already copied, by box and local path.
     *  ponytail: never forgotten, so a copy deleted on the box stays "there" until dsh restarts. */
    onBoxAlready = new Map();
    /** One attachment's path on `host`, copied there the first time it is asked for. */
    async onBox(host, localPath, farName, capMs) {
        const key = `${host}\n${localPath}`;
        const known = this.onBoxAlready.get(key);
        if (known !== undefined) {
            return known;
        }
        const far = await this.copyToBox(host, localPath, farName, capMs);
        this.onBoxAlready.set(key, far);
        return far;
    }
    /** `host` is the box the turn runs on, when it is not this PC: the saved copy the note names has
     *  to be on that box, so it is copied there, and an image that would not copy gets no note (it
     *  still rides inline) rather than one naming a path that box's claude cannot read. */
    async loadImages(refs, signal, host, capMs = COPY_CAP_MS) {
        const store = this.ctx.attachments;
        if (!store || refs.length === 0) {
            return [];
        }
        const out = [];
        for (const ref of refs) {
            try {
                const stored = await store.readImage(ref, signal);
                const kept = await this.keepImageCopy(ref, stored.data);
                let path = kept;
                if (kept && host) {
                    try {
                        path = await this.onBox(host, kept, basename(kept), capMs);
                    }
                    catch (error) {
                        path = undefined;
                        this.log("warn", `image ${ref.attachmentId} not on ${host}: ${errorText(error)}`);
                    }
                }
                const byPath = oversize(ref) && path !== undefined;
                if (byPath) {
                    this.log("info", `image ${ref.attachmentId} is ${ref.width}x${ref.height}, over ${MAX_IMAGE_SIDE}px; sent by path, not inline`);
                }
                out.push({
                    mediaType: ref.mediaType,
                    data: byPath ? "" : Buffer.from(stored.data).toString("base64"),
                    attachmentId: ref.attachmentId,
                    path,
                });
            }
            catch (error) {
                this.log("warn", `skipping image ${ref.attachmentId ?? "unknown"}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        return out;
    }
    /** A dsh fork of a Claude session becomes a Claude fork: the parent's transcript is copied under
     *  the new id, cut at the forked turn. True when a copy was made. A fork subagent does the same,
     *  when the end of what it inherits is certain (`ForkPoint.midTurn`); without a copy it is seeded
     *  from dsh's log. A fresh subagent starts its own conversation. */
    async forkTranscript(options, cwd, id) {
        let header;
        try {
            header = options.sessionId ? this.ctx.sessions.get(options.sessionId)?.header : undefined;
        }
        catch {
            return false;
        }
        const parentId = forkSourceOf(header);
        if (!parentId) {
            return false;
        }
        const parentCwd = this.sessionCwd(parentId) ?? cwd;
        const parentClaude = (await claudeSessionExists(this.claudeHome, parentCwd, parentId))
            ? parentId
            : claudeSessionId(parentId);
        // A subagent is forked from inside its parent's turn, which goes on after the call that made it.
        const at = forkPoint(options.messages, header?.origin === "subagent");
        const projects = join(this.claudeHome, "projects");
        const src = join(projects, projectDirName(parentCwd), `${parentClaude}.jsonl`);
        const dest = join(projects, projectDirName(cwd), `${id}.jsonl`);
        try {
            // No transcript here (it never ran, or it is on an SSH box) is nothing to copy, not a fault; nor
            // is a fork subagent whose cut is not certain.
            if (!(await forkTranscriptTo(src, dest, parentClaude, id, at))) {
                return false;
            }
        }
        catch (error) {
            this.log("warn", `fork transcript copy failed: ${errorText(error)}`);
            return false;
        }
        await rememberStarted(id, true);
        this.log("info", `forked claude session ${parentClaude} -> ${id} (${at.anchors?.length ?? 0} tool-call anchors offered, ${at.keep} prompts if none is in the transcript)`);
        return true;
    }
    /**
     * Write dsh's log as the Claude transcript `id` resumes from (`seed.ts`), for a turn that would
     * otherwise send the whole history as one prompt. A transcript already there (a fresh start
     * forced over it) is moved aside first, never deleted. True when a seed was written; false when
     * the log has no reply yet or the write failed, and the turn then starts the old way.
     */
    async seedTranscript(messages, cwd, id, version, o) {
        const text = seedTranscriptText(messages, {
            sessionId: id,
            cwd,
            // The probe answers "2.1.325 (Claude Code)"; the CLI stamps its rows with the number alone.
            version: /\d+\.\d+\.\d+/.exec(version ?? "")?.[0] ?? "",
            ...o,
        });
        if (text === "") {
            return false;
        }
        const dir = join(this.claudeHome, "projects", projectDirName(cwd));
        const dest = join(dir, `${id}.jsonl`);
        try {
            await mkdir(dir, { recursive: true });
            // Only a missing transcript may be passed over: any other failure to move one aside would
            // have the write below replace it.
            try {
                await rename(dest, `${dest}.replaced-${Date.now()}`);
            }
            catch (error) {
                if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
                    throw error;
                }
            }
            await writeFile(dest, text);
            // Each rebuild moves one copy aside; without this they piled up for good.
            await pruneReplaced(dest);
        }
        catch (error) {
            this.log("warn", `seeding claude session ${id} from dsh's log failed: ${errorText(error)}`);
            return false;
        }
        await rememberStarted(id, true);
        this.log("info", `seeded claude session ${id} from dsh's log (${text.split("\n").length - 1} rows)`);
        return true;
    }
    /** Sessions whose last turn ended on a refusal under `refusalAsFailure`, with the transcript
     *  cleanup still running; `prepare` waits for it before it looks for a session to resume. */
    refused = new Map();
    /**
     * Forget a refused Claude session: stop its process, wait (at most ten seconds) for it to exit so
     * nothing writes the transcript after it is gone, then move the transcript and its folder aside
     * (renamed with a `.refused-<time>` suffix) and forget the started mark. The next turn starts that session id afresh, from dsh's own log, in which the
     * refused reply is kept as a failed attempt and never shown to a model. Never throws.
     */
    async dropRefused(proc, cwd, id) {
        proc.kill();
        await Promise.race([proc.child.done, sleep(10_000, undefined, { ref: false })]);
        const dir = join(this.claudeHome, "projects", projectDirName(cwd));
        // Moved aside, never deleted: for a session opened from a Claude Code transcript the id is the
        // person's own, and `claude --resume` and the panel's reseed still need that file.
        const stamp = Date.now();
        // A transcript that is not there (never written) is fine; one that would not move stays where
        // the next turn will resume it, and the log says so rather than claiming it moved.
        let stuck;
        try {
            await rename(join(dir, `${id}.jsonl`), join(dir, `${id}.jsonl.refused-${stamp}`));
        }
        catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
                stuck = errorText(error);
            }
        }
        await rename(join(dir, id), join(dir, `${id}.refused-${stamp}`)).catch(() => { });
        await rememberStarted(id, false).catch(() => { });
        if (stuck) {
            this.log("warn", `claude session ${id} refused a reply; its transcript did not move: ${stuck}`);
        }
        else {
            this.log("info", `claude session ${id} refused a reply; its transcript was moved aside`);
        }
    }
    /** The workspace's auto-memory index as prompt text, which Claude Code stops loading together with
     *  its instruction files. Undefined when there is none or the person turned auto memory off. A
     *  read that fails is logged once per folder and the turn goes on without the index. */
    async memoryIndexFor(cwd, settingsAt, settings) {
        try {
            const dir = await autoMemoryDirAt(this.claudeHome, cwd, settingsAt ?? null, settings.env);
            const read = dir === undefined ? { ok: false } : await readMemoryIndex(dir);
            if (read.ok && dir !== undefined) {
                return memoryIndexBlock(join(dir, "MEMORY.md"), read.text);
            }
            if (!read.ok && read.problem !== undefined) {
                throw new Error(read.problem);
            }
        }
        catch (error) {
            if (!this.memoryWarned.has(cwd)) {
                this.memoryWarned.add(cwd);
                this.log("warn", `auto-memory index for ${cwd} not used: ${errorText(error)}`);
            }
        }
        return undefined;
    }
    /** Everything one turn needs: spawn args + spec for the long-lived process, and the stdin line for this turn. */
    // SAFETY: options shape from dsh LlmAdapter.generate() contract
    async prepare(options, { forceFresh = false } = {}) {
        // Read before the first wait: the service goes away while a headless dsh shuts down, and a turn
        // still preparing then would start a keeper.
        const headless = this.ctx.get?.("headlessStartup") !== undefined;
        // Title/compaction one-shots run from a scratch dir so their transcripts never show up in a
        // workspace's Claude Code session list.
        const cwd = options.purpose
            ? await auxCwd()
            : (options.sessionId && this.sessionCwd(options.sessionId)) || process.cwd();
        // Probe the binary that will actually run: a box's own claude over ssh when this provider is an
        // SSH box, or when a remote-workspace cwd routes this local provider's session to a box; the local
        // claude otherwise. A one-shot (title/compaction) always runs locally, so it never probes remote.
        const targetHost = boxFor(this.config.sshHost, options.purpose ? undefined : remoteWorkspaceFor(cwd)?.host);
        if (!options.purpose && isOrphanedStandIn(cwd)) {
            throw LlmError.fromFailure({
                message: serverText("orphanedWorkspace", { folder: basename(cwd) }),
                code: "PROVIDER_ERROR",
            });
        }
        const cli = await probeCli(execFile, this.commandFor(targetHost), targetHost);
        if (!this.loggedVersion) {
            this.loggedVersion = true;
            this.log("info", `claude ${cli.version}, stdin input ${usesStdin(cli.flags) ? "on" : "off"}`);
        }
        // Which binary a turn was measured against, once per target and version. The plugin's logger goes to dsh's
        // console, which nothing on a box keeps; resume.log is the plugin's own file and is where a
        // "wrong flags for that box" report can be answered with evidence instead of a guess.
        const traced = `${targetHost ?? ""} ${cli.version}`;
        if (!this.probeTraced.has(traced)) {
            this.probeTraced.add(traced);
            const missing = missingFlags(cli.flags);
            if (missing.length > 0) {
                this.log("warn", `claude ${cli.version} on ${targetHost ?? hostname()} does not list ${missing.join(", ")}; sessions run without`);
            }
            void trace(join(this.stateDir, "resume.log"), `probe ${targetHost ?? "local"}: claude ${cli.version}, ${cli.flags?.size ?? "unknown"} flags, cwd ${cwd}`);
        }
        let session;
        const temporary = Boolean(options.sessionId) && this.temporary.has(options.sessionId ?? "");
        // A refusal's cleanup has to land before the session is looked up, or it would be resumed.
        const refused = options.sessionId ? this.refused.get(options.sessionId) : undefined;
        if (refused) {
            await refused;
            this.refused.delete(options.sessionId ?? "");
        }
        if (!options.purpose && this.config.resume && options.sessionId && !temporary) {
            // A dsh session opened from a Claude Code transcript carries the Claude id itself.
            const own = await claudeSessionExists(this.claudeHome, cwd, options.sessionId);
            const id = own ? options.sessionId : claudeSessionId(options.sessionId);
            const onDisk = own || (await claudeSessionExists(this.claudeHome, cwd, id));
            // A box's transcripts are on the box, so only the started mark says one is there.
            let known = onDisk || (targetHost !== undefined && (await loadStarted()).has(id));
            // Not after a refusal: the transcript just moved aside, and a fork would resume the parent's
            // conversation in its place instead of starting fresh from dsh's log.
            if (!known && !forceFresh && !refused) {
                known = await this.forkTranscript(options, cwd, id);
            }
            session = { id, resuming: known && !forceFresh };
        }
        // One small file read per turn, next to a process spawn. No cache: the Settings card writes
        // this file, and a stale set is a switch that visibly does nothing. One file for every mount.
        const hints = await readHints(join(STATE_DIR, "hints.json"));
        // Asked of the base URL the CLI will really use, which settings.json can set over the head of
        // dsh's own environment: with a router there and a forwarding proxy exported, the exported
        // one's answer would tell the CLI its router is Anthropic.
        // Read for this workspace, not for the mount: its own settings files can set another address.
        const here = this.config.sshHost || remoteWorkspaceFor(cwd) ? undefined : cwd;
        // Engine mode follows the session's agent preset (engine-mode.ts); a side call (title,
        // compaction) keeps the plugin's own config.
        const cfg = options.purpose ? this.config : await this.sessionConfigOf(options.sessionId);
        // `isolate` covers local spawns only: its environment (no CLAUDE.md, no telemetry) goes into
        // the local child's env, and a box's claude keeps its own settings and CLAUDE.md, so neither
        // its flags nor the CLAUDE.md copy apply there. Mixed, a box's CLI read its CLAUDE.md while
        // dsh's copy was kept as well.
        const engineConfig = engineConfigFor(cfg, targetHost);
        // Claude Code's own instruction files by default, or dsh's with the Settings switch on.
        const onDshFiles = usesDshInstructions(hints, {
            targetHost,
            purpose: options.purpose,
            isolate: engineConfig.isolate,
        });
        const drops = contextDrops(hints, onDshFiles);
        // An untrusted folder's spawn loads the user's settings only (`buildArgs`), so what this turn
        // runs with is read the same way: no address, key or window from the folder's own files. A
        // spawn under `isolate` (the config's or the session's preset's) loads no source at all, so
        // there is nothing to ask and no card to raise. With the Settings switch off (the default) none
        // of it runs: no trust read, no flag, no card, as before the check existed.
        const checkTrust = trustCheckOn(hints) && !options.purpose && !engineConfig.isolate;
        if (!checkTrust && options.sessionId && !options.purpose) {
            this.dropTrustCard(options.sessionId);
        }
        const trust = checkTrust ? await this.untrustedAt(cwd, options.sessionId) : undefined;
        const untrusted = trust?.untrusted ?? false;
        // Fail closed: a CLI that cannot take `--setting-sources` (not in its help, or refused once and
        // dropped) would load the folder's settings anyway, so a folder that ships any is refused.
        if (trust?.untrusted && trust.ships.length > 0 && !supports(cli.flags, "--setting-sources")) {
            throw LlmError.fromFailure({
                message: serverText("untrustedNoFlag", { folder: basename(trust.repo) }),
                code: "PROVIDER_ERROR",
            });
        }
        const settingsAt = untrusted ? undefined : here;
        // Read once: the address, the key and the window of one turn come from the same files.
        const settings = await this.settingsEnv(settingsAt);
        const inForce = routeEnvIn(await this.claudeEnv(settingsAt, settings)).baseUrl;
        const forwards = await detectFirstParty(inForce);
        this.proxyFirstParty = wantsFirstParty(hints, forwards);
        const settingsKey = here === undefined ? undefined : this.settingsKey(settings);
        // Answered by something that is not Anthropic: the turn is tagged, so its record is kept
        // apart from Claude's in everything that adds up money (`TurnRecord.via`). Only when the
        // endpoint said so; one that did not answer, and one the owner vouched for, are not tagged.
        const routedTo = proxyBaseUrl(inForce);
        let via;
        if (here !== undefined && routedTo && forwards === false && firstPartyMode(hints) !== "on") {
            try {
                via = new URL(routedTo).host;
            }
            catch {
                via = routedTo;
            }
        }
        // A turn on a box is tagged by that box's own answer: its settings and its loopback, asked
        // there. A box that could not be read, or whose endpoint did not answer, tags nothing.
        const far = targetHost === undefined ? undefined : await boxRouteOf(targetHost);
        const farRoute = far && boxRouteState(far);
        if (farRoute?.state === "routed") {
            via = farRoute.host;
        }
        const dshMode = cfg.systemPrompt === "dsh" && !options.purpose;
        // Under `systemPrompt: dsh` the prompt dsh wrote replaces Claude Code's (`buildArgs`).
        const dshSystem = dshMode ? dshSystemPrompt(options.messages, options.system) : undefined;
        // With Claude Code loading none of its own files, dsh's copy of a CLAUDE.md is not a duplicate.
        const copies = this.copiesFor(options.sessionId, engineConfig, targetHost !== undefined, onDshFiles);
        const rules = onDshFiles ? (options.rules ?? dshRules(options.messages)) : undefined;
        const files = onDshFiles
            ? [rules, await this.memoryIndexFor(cwd, settingsAt, settings)]
                .filter((part) => part !== undefined)
                .join("\n\n")
            : "";
        // No transcript to resume: dsh's log becomes one, so the CLI resumes the conversation as turns
        // and only the new turn goes as the prompt. Every earlier reply then counts, whichever route
        // wrote it, so the prompt starts after the last of them.
        let seeded = false;
        // A conversation Claude has not started yet gets every instruction message so far in its system
        // prompt, so neither the prompt nor the rebuilt transcript repeats them. One that comes later
        // stays in its turn: dsh may write the first of them then (a file made since, a compaction), and
        // a running Claude keeps the system prompt it started with.
        const running = options.sessionId !== undefined &&
            this.processes.get(registryKey(this.providerId, options.sessionId))?.alive === true;
        const told = rules !== undefined &&
            !running &&
            !session?.resuming &&
            supports(cli.flags, "--append-system-prompt")
            ? new Set([...drops, "instructions"])
            : drops;
        if (session && !session.resuming && !targetHost) {
            seeded = await this.seedTranscript(options.messages ?? [], cwd, session.id, cli.version, {
                drops: told,
                copies,
                developer: dshMode,
                cap: cfg.replayToolTextLimit,
            });
        }
        if (session && seeded) {
            session = { id: session.id, resuming: true };
        }
        const turns = selectTurns(options.messages, session?.resuming ?? false, seeded ? undefined : this.providerId, dshMode, options.sessionId ? this.unheard.get(options.sessionId)?.calls : undefined, heardIn(() => options.sessionId
            ? (this.ctx?.sessions?.get?.(asSessionId(options.sessionId))?.snapshotEvents() ?? [])
            : [], this.providerId));
        let prompt = buildPrompt(turns, told, cfg.replayToolTextLimit, copies);
        // A turn on a box reads that box's disk, so what was attached here follows it there.
        if (targetHost) {
            prompt = await relayFileHandles(prompt, (local, farName) => this.onBox(targetHost, local, farName, COPY_CAP_MS), (level, message) => this.log(level, message));
        }
        const stdin = usesStdin(cli.flags);
        const images = stdin ? await this.loadImages(imageRefs(turns), options.signal, targetHost) : [];
        // Where each image lives on disk, after the prompt: the inline copy lets Claude see it, the
        // note lets it Read, edit or delegate it.
        const notes = attachmentNotes(turns, images);
        if (notes) {
            prompt = `${prompt}\n\n${notes}`;
        }
        const model = options.purpose === "session-title" ? this.config.titleModel || options.model : options.model;
        const accessMode = await this.turnAccess(options);
        // A side call (a title, a compaction) names no access; what the session's turn found stands.
        if (options.sessionId && !options.purpose) {
            this.accessModes.set(options.sessionId, accessMode);
            if (approvalsDisabled(options.messages)) {
                this.approvalsOff.add(options.sessionId);
            }
            else {
                this.approvalsOff.delete(options.sessionId);
            }
        }
        const effectivePermissionMode = options.sessionId
            ? this.getPermissionMode(options.sessionId, accessMode)
            : undefined;
        // Hoisted out of the buildArgs call: `buildArgs` appends the tools guidance to the system
        // prompt exactly when this bridge is passed, so the size readout has to ask the same question
        // rather than a similar-looking one. A turn that runs on a box gets no bridge: its URL is this
        // dsh's own web address, which the far side cannot reach, and `dshTools` is per mount while a
        // remote workspace makes a session remote under the local mount (measured on a remote box 2026-09-15:
        // Claude spent its first reply asking for a tool server that was never reachable).
        const mcpBridge = this.mcp && options.sessionId && !options.purpose && this.config.dshTools && !targetHost
            ? {
                url: `${this.mcp.base}${MCP_PATH}/${options.sessionId}`,
                tools: this.mcp.toolsFor?.(options.sessionId),
            }
            : undefined;
        // The Shell choice of the computer this turn runs on, Windows only: elsewhere "PowerShell only"
        // would leave Claude with no shell.
        const onWindows = targetHost ? cli.windows : this.platform === "win32";
        const shell = options.purpose || !onWindows
            ? undefined
            : shellFor(shellChoiceOf(hints[shellKey(targetHost)]), engineConfig);
        // Side calls (title, compaction) carry no card and no workspace of their own, so they measure
        // nothing; leaving `sizes` undefined is what keeps them out of the store. The guidance also
        // rides on `--append-system-prompt`, so a CLI without that flag sends none of it and the row
        // has to read zero rather than the length of text that stayed home.
        const toolsSent = mcpBridge !== undefined &&
            supports(cli.flags, dshSystem === undefined ? "--append-system-prompt" : "--system-prompt");
        const sizes = options.purpose
            ? undefined
            : {
                ...contextSizes(turns, copies),
                tools: toolsSent ? dshToolsGuidance(mcpBridge.tools, cfg.builtinTools, shell).length : 0,
            };
        // The test gate: a local workspace with the gate on in Settings, on a session's own turn. The
        // hook script runs on this box, so a box or a remote workspace never gets it, and neither does
        // a dsh subagent's session: it shares the parent's tree, and every child stop would run the
        // whole suite beside the parent's.
        let subagent = false;
        try {
            if (options.sessionId) {
                subagent = this.ctx.sessions.get(options.sessionId)?.header?.origin === "subagent";
            }
        }
        catch {
            // a session dsh cannot hand back is read as a top-level one: gated if the workspace is
        }
        const testGate = options.purpose || subagent || this.config.sshHost || remoteWorkspaceFor(cwd)
            ? undefined
            : await gateHookFor(STATE_DIR, cwd, options.sessionId, this.config.idleTimeoutMs);
        // Settings → Lighter subagents, read from the box's hints at each spawn. The default instance's file is
        // the one the Settings route writes, so a second instance (an SSH box, a second login) reads it
        // too. Kept for the keeper this turn may start (`keeperSlice`).
        const limits = subagentLimitsFrom(hints);
        this.boxHintsSeen = hints;
        // The MCP choice trims a subagent's servers on this box: the plugin list it switches off is
        // read from the local install, so a box or a remote workspace keeps what it loads, and under
        // `isolate` only the bridge loads already.
        const trimmedMcp = subagent &&
            !options.purpose &&
            !engineConfig.isolate &&
            !this.config.sshHost &&
            !remoteWorkspaceFor(cwd)
            ? mcpAllowSettings(limits.mcp, 
            // The dir this mount's CLI runs against: an account's own config dir has its own plugins.
            limits.mcp === "inherit" ? [] : mcpPluginIds(this.claudeHome))
            : undefined;
        // The plugins switched off name themselves, so they need no local install to read and ride to
        // a box or a remote workspace too; only a side call keeps the plugins its session has.
        const mcpAllow = withPluginsOff(trimmedMcp, subagent && !options.purpose ? limits.pluginsOff : []);
        const args = buildArgs({
            ...options,
            model,
            config: engineConfig,
            session,
            accessMode,
            flags: cli.flags,
            promptText: prompt,
            temporary,
            permissionMode: effectivePermissionMode,
            mcp: mcpBridge,
            dshSystem,
            files,
            testGate,
            mcpAllow,
            untrusted,
            shell,
        });
        // Spec = what a running process was spawned with. `resuming` is deliberately left out: it flips
        // to true after the first turn and must not force a respawn.
        const spec = {
            cwd,
            model,
            effort: options.reasoningEffort ?? null,
            mode: effectivePermissionMode ?? permissionModeFor(this.config, accessMode),
            sessionId: session?.id ?? null,
            temporary,
        };
        // A process keeps the prompt it was started with, so a changed one has to key a new process.
        // Hashed: the spec is saved beside a keeper, and the prompt has no business on disk there.
        if (dshSystem !== undefined) {
            spec.system = createHash("sha256").update(dshSystem).digest("hex").slice(0, 16);
        }
        if (cfg.followToolSet && mcpBridge?.tools) {
            spec.tools = toolSetDigest(mcpBridge.tools);
        }
        const engine = engineDigest(engineConfig);
        if (engine !== undefined) {
            spec.engine = engine;
        }
        // Its environment is fixed at spawn, so isolate rides on the spec the spawner reads.
        if (engineConfig.isolate) {
            spec.isolate = true;
        }
        // The same for the variable that turns Claude Code's own files off: the switch replaces the
        // process on the session's next turn. The files' text does not key one, so an edit or a file
        // dsh finds later never ends a running Claude.
        if (onDshFiles) {
            spec.instructionEnv = CLAUDE_MDS_OFF;
        }
        // The hook list is fixed at spawn too: a gate switched on or off replaces the process on the
        // session's next turn, which resumes the conversation.
        if (testGate) {
            spec.testGate = true;
        }
        // Trust is fixed at spawn as well: a Trust click replaces the process on the next turn.
        if (untrusted) {
            spec.untrusted = true;
        }
        // So are its tools and its prompt: another choice replaces the process on the next turn.
        if (shell) {
            spec.shell = shell;
        }
        // The servers and plugins a process loads are fixed at spawn too: a changed list replaces it.
        if (mcpAllow) {
            spec.mcpAllow = createHash("sha256")
                .update(JSON.stringify(mcpAllow))
                .digest("hex")
                .slice(0, 16);
        }
        // An environment is fixed at spawn, so the switch joins the spec: a session already running
        // when it flips is replaced on its next turn and resumes with the window the switch gives.
        // Local spawns only; the flag does not ride to a box, whose own environment decides.
        if (this.proxyFirstParty && !this.config.sshHost && !remoteWorkspaceFor(cwd)) {
            spec.firstParty = true;
        }
        // The same for a base URL a settings file sets: see `ClaudeProcessSpec.route`.
        if (inForce !== undefined &&
            inForce !== process.env.ANTHROPIC_BASE_URL?.trim() &&
            !this.config.sshHost &&
            !remoteWorkspaceFor(cwd)) {
            spec.route = inForce;
        }
        // On a box it is what keeps the panel login out of a router's hands there (`farEnv`).
        if (via !== undefined) {
            spec.routed = true;
        }
        // And for a window the plugin or the user has to state: see `ClaudeProcessSpec.window`.
        // On an ssh box's own mount the rows are that box's, so its window rides there too, unless
        // the box states one itself. Not for a remote workspace under this box's mount, whose rows
        // are this box's and say nothing about the far model.
        let sized;
        if (here !== undefined) {
            sized = await this.sizedWindow(model, settings);
        }
        else if (this.config.sshHost && far && !far.ownWindow) {
            sized = await this.rowWindow(model);
        }
        if (sized !== undefined) {
            spec.window = sized;
        }
        // Keeper or child joins the spec the same way: a flip of the Settings switch replaces each
        // running process on its session's next turn, never during one. The switch lives in the
        // default instance's hints file, which the Settings route writes, so a second instance (an SSH
        // box, a second login) reads that file too; `readHints` caches by mtime. A Windows box gets the
        // plain child Windows gets here: its Git Bash has no `setsid` or `flock` for a hold.
        const spawnMode = spawnModeFor(this.spawnSetting, hints[KEEPER_OFF] === true, cli.windows ? "win32" : this.platform, headless);
        if (spawnMode !== "keeper") {
            spec.child = spawnMode;
        }
        const promptId = randomUUID();
        return {
            cwd,
            args,
            session,
            spec,
            accessMode,
            input: stdin
                ? buildInput(prompt, images, promptId, this.composedFor(options.sessionId, prompt))
                : null,
            promptId,
            drops,
            copies,
            sizes,
            settingsKey,
            via,
        };
    }
    /** Claude slash commands already registered as dsh commands, name → disposer. */
    bridged = new Map();
    /** Whether this box's Claude Code is proven to talk to a router right now, for a spawn that has
     *  no prepared turn to read it from (the lineup probe, the skill doctor, a one-shot). False when
     *  the route cannot be read, which is the same as before the panel login was ever withheld. */
    async boxRouted() {
        return (await this.route().catch(() => ({ state: "unknown" }))).state === "routed";
    }
    /** Moves hides stored before the key named a box onto this mount's key, once: see
     *  `carriedHides`. Runs at start on the default mount; a store with none is left untouched,
     *  and a failed read or write leaves it for the next start. */
    async carryHides(path = join(STATE_DIR, "hints.json")) {
        try {
            const patch = carriedHides(await readHints(path));
            if (Object.keys(patch).length === 0) {
                return;
            }
            await updateHints(path, patch);
            // The pickers and the Settings rows were built from the store as it was.
            await this.routeChanged();
            this.log("info", `carried ${Object.keys(patch).length / 2} model hides over to this box's keys`);
        }
        catch (error) {
            this.log("warn", `model hides not carried over: ${errorText(error)}`);
        }
    }
    /** Pending rows the command bridge queued, so one edited into plain text can leave the queue. */
    commandRows = new CommandRows();
    /** Sessions already warned that `toolsInline: false` is ignored on a versioned session format. */
    rowsRefused = new Set();
    /** Sessions already warned that dsh had no one to answer an approval. */
    approvalsUnanswered = new Set();
    /** Terminal exchanges the watcher found, by dsh session, each shown as one turn of its own. */
    mirrors = new Map();
    /** Terminal turns being streamed live into an open dsh turn, by dsh session. */
    streaming = new Map();
    /** Whether terminal exchanges are mirrored into dsh at all; the owner's switch, on by default. */
    terminalSync = false;
    /** One transcript watcher per dsh session that finished a turn on this box, by dsh session. */
    watchers = new Map();
    /**
     * This plugin's own commands, which share the `bridged` map so one disposer list covers all of
     * them. They are never Claude's, so the bridge must not register them as passthroughs and the
     * catalog file must not carry them: the catalog is the union of what it held and what was
     * bridged, so once they slipped in, every later boot bridged `/btw` to Claude first and the real
     * handler saw the name taken and stood down (2026-09-08: "/btw isn't available in this environment").
     */
    static OWN_COMMANDS = new Set(["temporary", "btw", "ultracode", "compact"]);
    /** dsh session id → what `/ultracode` last asked for, and what the CLI last said about it.
     *  `confirmed` is absent until a read-back lands. Written to `ultracode.json` on every change, so
     *  a session keeps its setting across a dsh restart and a relaunch of its process. */
    static ultracodeStates = new Map();
    /** One map for every mount: the default one registers the command, the session's own starts the
     *  process. */
    ultracode = ClaudeCodeAdapter.ultracodeStates;
    /** The last write of `ultracode.json`; the next one waits for it. */
    ultracodeSaved = Promise.resolve();
    /** dsh session id → the tool names its last init frame reported; absent until one arrives. */
    sessionTools = new Map();
    /** dsh session id → it is a dsh child agent, with the name dsh gave it when it has one. Recorded
     *  at spawn (`rememberChild`) while dsh still holds the session: dsh disposes an idle child, and
     *  from then neither its session nor its agent answers, so the processes list would show a
     *  finished subagent as an untitled top-level session. Dropped with the process. */
    childKinds = new Map();
    /** dsh session id → the command names the CLI last reported (init or commands_changed); absent
     *  until one arrives. Read by `composedFor`. */
    sessionCommands = new Map();
    /** dsh session id → the config its last turn ran on, set by `prepare` when it is not the
     *  plugin's own (engine mode). The bridge's tool list and the steer writers read it through
     *  `configFor` between turns; absent means the plugin's own config. */
    sessionConfigs = new Map();
    /** The config `sessionId`'s turns run on, as its last `prepare` worked it out; the plugin's own
     *  config before a session's first turn, for a side call, and for a session not in engine mode. */
    configFor(sessionId) {
        return (sessionId ? this.sessionConfigs.get(sessionId) : undefined) ?? this.config;
    }
    /**
     * Reads the session's agent preset and the hints store, records the config its turns run on and
     * returns it (engine-mode.ts decides). A dsh without the preset service, a session it cannot
     * find, a scope already disposed, or an unreadable hints store all read as engine mode off.
     */
    async sessionConfigOf(sessionId) {
        if (!sessionId) {
            return this.config;
        }
        const hints = await readHints(join(STATE_DIR, "hints.json")).catch(() => ({}));
        const cfg = engineOverlay(this.config, hints, presetOfSession(this.ctx, sessionId));
        if (cfg === this.config) {
            this.sessionConfigs.delete(sessionId);
        }
        else {
            this.sessionConfigs.set(sessionId, cfg);
        }
        return cfg;
    }
    /**
     * What Claude Code adds of its own in this session, so dsh's copy is left out. It loads no
     * CLAUDE.md under `isolate` and expands no `/skill` line under `verbatimPrompts`. Which skills it
     * has is asked of this session's own list: the box-wide one is whatever session started last, and
     * a skill that one had and this session's box or folder has not reached Claude as a bare `/name`.
     * Before this session's list has come, only a plain local session goes by the box-wide one.
     */
    copiesFor(sessionId, cfg, onBox, onDshFiles = false) {
        const own = sessionId ? this.sessionCommands.get(sessionId) : undefined;
        return {
            claudeMd: !cfg.isolate && !onDshFiles,
            skills: !cfg.verbatimPrompts && (own ?? (!onBox && !cfg.isolate)),
        };
    }
    /** Whether a stdin line for `sessionId` goes marked as written (`verbatimPrompts`): never for a
     *  slash line naming one of the CLI's commands, which the mark would stop it dispatching. */
    composedFor(sessionId, text) {
        if (!this.configFor(sessionId).verbatimPrompts) {
            return false;
        }
        return !isCliCommandLine(text, sessionId ? this.sessionCommands.get(sessionId) : undefined);
    }
    /** dsh session id → the plugins its last init frame said the CLI failed to load. Absent until an
     *  init frame arrives; a clean load clears it. A session adopted from the keeper after a dsh
     *  restart sees no new init frame, so it reads clean until its next fresh spawn.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    sessionPluginErrors = new Map();
    /** dsh session id → the plugins its last init frame warned about (loaded, but with a complaint:
     *  a shadowed default folder, a suppressed server. Absent until an init frame arrives; a clean
     *  load clears it. reload_plugins carries no warning_count, so unlike errors these refresh only at
     *  the next spawn's init frame, never on a reload.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    sessionPluginWarnings = new Map();
    /** Claude's own live tasks per dsh session (task id → row), from the translator's task frames;
     *  a terminal status removes the row, `forgetSession` and a process exit drop the map. A task
     *  that ends while no turn is reading stays until the next turn drains the queue; Stop on it
     *  then shows the CLI's error. */
    sessionTasks = new Map();
    /** Per session, the running token total of its background work. Kept when the process goes
     *  (reap, eviction, exit) so the total spans the session, not one process: one number per
     *  session this dsh ran, and a dsh session id is never reused. */
    taskTokens = new Map();
    /** Per session, the background tasks a process exit took with it, for the dock card. Kept past
     *  `forgetSession` (an eviction is one such exit); cleared when the next prompt goes out. */
    exitStopped = new Map();
    /** Per session, the untrusted folder its last spawn ran in, for the dock card's Trust action.
     *  Set and cleared by each turn's trust check, and by the Trust click. */
    untrustedFolders = new Map();
    /** The last `HOOK_RUNS_KEPT` hook results per session, newest last, for the Diagnostics tab. */
    hookRuns = new Map();
    /** dsh session id → the model switch its last turn reported (a safety refusal, a primary-model
     *  fallback, or the usage-credit gate), surfaced through `/side-questions` like `loginNeeded`. One
     *  entry per live session, overwritten on each switch; the client reads it at the stop transition.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    sessionFallbacks = new Map();
    /** dsh session id → the prompt this session is waiting on, so a background tab can be told. One
     *  entry per session, set when a prompt opens and cleared when the last one settles. In memory on purpose:
     *  a prompt is live state and a restart re-asks.
     *  ponytail: one entry per live session, dropped by `forgetSession` when its process goes. */
    awaitingInput = new Map();
    /** Every dialog open per session, oldest first; `awaitingInput` names the newest. Two subagents, or
     *  two tools of one step, can each have one open. */
    openInputs = new Map();
    /** Note a dialog that opened, for the waiting mark and the idle watchdog. */
    inputOpened(sessionId, kind, id) {
        const opened = { kind, id, since: Date.now() };
        this.openInputs.set(sessionId, [...(this.openInputs.get(sessionId) ?? []), opened]);
        this.awaitingInput.set(sessionId, opened);
        this.publishAwaiting();
    }
    /** Note that dialog `id` is settled, or with no `id` that none of the session's is open. */
    inputSettled(sessionId, id) {
        const left = (this.openInputs.get(sessionId) ?? []).filter((one) => id !== undefined && one.id !== id);
        const newest = left.at(-1);
        if (newest) {
            this.openInputs.set(sessionId, left);
            this.awaitingInput.set(sessionId, newest);
        }
        else {
            this.openInputs.delete(sessionId);
            this.awaitingInput.delete(sessionId);
        }
        this.publishAwaiting();
    }
    /** Whether dsh serves a user-invocable skill named `name` for this agent, user and project roots
     *  both. False when dsh has no skill service or the lookup fails, so the command refuses as before. */
    async dshServesSkill(agent, name, signal) {
        const skills = this.ctx?.get?.("skills");
        if (!skills) {
            return false;
        }
        try {
            const cwd = await this.ctx?.get?.("workingDirectory")?.ensure(agent, signal);
            const skill = await skills.get(name, { scope: agent, cwd, signal });
            return skill?.invocation.userInvocable === true;
        }
        catch {
            return false;
        }
    }
    /** The agents that already carry the plugin's agent-scoped `/compact`; a disposed agent drops
     *  out on its own, and a session dsh reloads gets a new agent and a new mount. On globalThis
     *  because the registration lives under the agent, not under this instance: after a hot reload
     *  the agent still carries the old one, and a second mount fails with "already registered". */
    compactOwned;
    /** Claude Code compaction summaries dsh has not taken yet, by dsh session id: written when the
     *  CLI compacts during a turn, taken by the next dsh compaction (`compactionFromCli`), dropped
     *  when the next Claude turn starts, since a summary covers nothing after its own turn. */
    pendingCompactions = new Map();
    /** Sessions whose compaction was refused mid-turn, to compact once the agent is idle
     *  (`syncCompaction`); dropped like a pending summary when the next Claude turn starts. */
    owedCompactions = new Set();
    /** Sessions whose CLI ran `/compact` since its last request; cleared when the next one starts. */
    compactedSinceRequest = new Set();
    /** Sessions with a `syncCompaction` waiting or running, so one compaction syncs once. */
    syncingCompactions = new Set();
    /** Sessions where a typed `/compact` is on its way to the CLI as the next turn. dsh's check before
     *  that turn's step is refused, or the CLI would compact twice, the second time a summary of its
     *  own summary; the turn's `compact_boundary` feeds `syncCompaction` instead. Not refused with a
     *  model switch pending: dsh gives up a switch whose compaction fails, so no turn would start and
     *  the mark would stay. Cleared when a new Claude turn starts with no `/compact` waiting behind it, not at a
     *  running turn's next step; one taken out of the queue is forgotten then too. */
    compactQueued = new Set();
    /**
     * Shadow dsh's `/compact` for one Claude session with Claude Code's. dsh's global `/compact`
     * condenses dsh's own copy of the conversation, which Claude never reads, so typed in a Claude
     * session it did nothing for Claude's context (2026-10-29). dsh's command registry layers an
     * agent-scoped command over the global one for that agent only, so this mounts a child plugin
     * under the agent's context that registers `compact` there. On Claude the handler sends
     * `/compact` to the CLI, the way the context card's button does; on any other model, after a
     * switch, it runs dsh's own compaction, so the switch loses nothing. The registration unwinds
     * with the agent. Mounted as dsh creates the agent of a session on this provider
     * (`mountCompactEarly`), so one restored after a dsh restart has it before its first prompt, and
     * on each turn's start and init frame, for a session switched to Claude later.
     */
    mountCompactOverride(agent) {
        if (agent?.ctx?.plugin === undefined || this.compactOwned.has(agent)) {
            return;
        }
        // Not for a dsh child agent. Registering and unwinding each have every open page ask again for
        // the commands of every session it holds: 20 children and a page with six sessions made 240
        // requests, and the page's own waited for seconds (2026-12-22). A child opened in the page never
        // used it: dsh runs no commands there and sends a typed `/compact` as a plain prompt, which the
        // child's Claude compacts on.
        if (this.isSubagentSession(agent.session?.id ?? String(agent.id))) {
            return;
        }
        this.compactOwned.add(agent);
        try {
            agent.ctx.plugin({
                name: "dsh-oh-my-claude-compact",
                inject: ["commands"],
                apply: (child) => {
                    child.effect?.(() => child.commands?.register({
                        name: "compact",
                        description: "Claude Code /compact",
                        // Without it dsh's composer runs the command as soon as it is completed, and sends
                        // `/compact <text>` as a plain prompt.
                        input: { hint: serverText("compactHint") },
                        handler: async ({ agent: target, rawInput, signal, commandId }) => {
                            const instructions = rawInput.trim();
                            // The registration outlives a hot reload of this plugin, so the instance that
                            // made it may be a dead one.
                            const owner = mountedInstance(this.providerId) ?? this;
                            if (owner.notClaude(target, "compact") === undefined) {
                                // Before the line is queued: an idle session's turn starts inside `followup`.
                                const status = target.status;
                                owner.queueCompact(target, instructions);
                                return {
                                    kind: "success",
                                    text: lineReceipt("/compact", status, serverText("compactSent")),
                                };
                            }
                            if (instructions !== "") {
                                return { kind: "error", text: serverText("compactNoArgs") };
                            }
                            const compaction = owner.compactionService(target, child);
                            if (!compaction) {
                                return { kind: "error", text: serverText("compactUnavailable") };
                            }
                            const result = await compaction.compactNow(target, signal, commandId);
                            return {
                                kind: "success",
                                text: result === null
                                    ? serverText("compactNothing")
                                    : serverText("compactDone", {
                                        items: String(result.shadowedSeqs.length),
                                        tokens: String(result.shadowedTokenCount),
                                    }),
                            };
                        },
                    }), "oh-my-claude compact override");
                },
            });
        }
        catch (error) {
            this.log("warn", `compact override: ${errorText(error)}`);
        }
    }
    /** Mount the override on those of `agents` whose session runs on this provider. Never throws: it
     *  runs while dsh creates an agent, which a throw would fail, and while this plugin loads. What
     *  is missed here is mounted on the session's first turn. With `resume: false` there is no such
     *  turn and no Claude session to compact, so dsh's own `/compact` stays. */
    mountCompactEarly(agents) {
        if (!this.config.resume) {
            return;
        }
        try {
            for (const agent of agents()) {
                if (agent && this.sessionProvider(agent.id) === this.providerId) {
                    this.mountCompactOverride(agent);
                }
            }
        }
        catch (error) {
            this.log("warn", `compact override: ${errorText(error)}`);
        }
    }
    /** Queue `/compact`, with any `instructions` for the summary, as the session's next prompt. The
     *  mark goes to the mount that turn runs on, where dsh's check before it asks, and is set first,
     *  since an idle session's turn starts inside `followup`. No mark with `resume: false`, whose
     *  one-shots would never clear it. Throws what `followup` throws, with the mark taken back. Not
     *  remembered in `commandRows`: `compactQueued` already expects this row to run as `/compact`, so
     *  an edit into plain text leaves it in the queue. */
    queueCompact(agent, instructions = "") {
        const provider = this.sessionProvider(agent.id) ?? this.providerId;
        const { compactQueued, config } = mountedInstance(provider) ?? this;
        if (config.resume) {
            compactQueued.add(agent.id);
        }
        try {
            agent.followup(createUserMessage({
                content: [{ type: "text", text: instructions ? `/compact ${instructions}` : "/compact" }],
                source: { kind: "user" },
            }));
        }
        catch (error) {
            compactQueued.delete(agent.id);
            throw error;
        }
    }
    /** Whether a `/compact` still waits behind the turn that starts now; its mark is then kept for its
     *  own turn. False when the agent cannot be read. */
    compactWaits(sessionId) {
        try {
            const inbox = this.ctx?.agents?.get?.(asSessionId(sessionId))?.inbox;
            return inbox?.nextTurn?.some(isCompactLine) ?? false;
        }
        catch {
            return false;
        }
    }
    /** dsh's compaction service for an agent. dsh's web and desktop profiles mount it inside each
     *  agent preset and disable the root one, so the agent's own preset is asked first, the way dsh's
     *  session controller reads a preset service; then `scope`, a context under the agent, and the
     *  root seam (the ACP profile keeps it). */
    compactionService(agent, scope) {
        return ((agent && this.ctx?.get?.("agentPresets")?.serviceFor?.(agent, "compaction")) ??
            scope?.get("compaction") ??
            this.ctx?.get?.("compaction"));
    }
    /** The refusal a command this plugin owns answers with in a session on another provider. */
    notClaude(agent, command) {
        return claudeOnlyRefusal(this.sessionProvider(agent.session?.id ?? String(agent.id)), command);
    }
    /**
     * Put the commands in dsh's menu at boot, where no init frame has come yet: the plugin's own
     * three, then the catalog saved on disk. A box where Claude never ran has no catalog and still
     * needs the three: `/temporary` typed before the first turn went to Claude as a message. The
     * load answers `[]` on any failure; a failed bridge rejects.
     *
     * The catalog goes in from dsh's boot signal, in one tick. dsh lets no page open its event stream
     * before that signal, so the hundreds of `commands/change` reach nobody, and a tab that was open
     * across the restart asks for each session's commands once, when it connects again. Not earlier:
     * every plugin has mounted by then, so a name one of them owns is still seen as taken. A signal
     * that has already fired (the plugin switched on in a running dsh) means a page may be connected,
     * and the names go in spaced.
     */
    restoreCommands() {
        this.registerOwnCommands();
        const restore = async (atOnce) => {
            const names = loadCommandCatalog(this.stateDir);
            if (names.length > 0) {
                await this.bridgeCommands(names, undefined, false, atOnce);
            }
        };
        const appReady = this.ctx?.get("appReady");
        if (!appReady) {
            return restore(false);
        }
        return new Promise((resolve) => {
            let booting = false;
            // dsh calls the listener inside this very call when the signal has already fired.
            appReady.onReady(() => resolve(restore(booting)));
            booting = true;
        });
    }
    /** Register the plugin's own three commands, each once, and answer dsh's command service;
     *  undefined when the bridge is off, on a second mount, or before dsh mounts the service. */
    registerOwnCommands() {
        // Optional service: cordis rejects `ctx.commands` unless it is in `inject`; `get` does not.
        const commands = this.ctx?.get("commands");
        if (!this.config.commandBridge || this.providerId !== "claude-code" || !commands) {
            return undefined;
        }
        this.registerTemporaryCommand(commands);
        this.registerAsideCommand(commands);
        this.registerUltracodeCommand(commands);
        return commands;
    }
    /**
     * Register Claude Code's slash commands (from the CLI's init frame) as dsh `/commands`. The
     * handler hands the line to Claude as the next prompt, where the CLI expands the skill or
     * custom command the way the terminal does; dsh keeps its own command of the same name.
     *
     * Registrations go 25 ms apart. Every `commands.register` makes dsh emit `commands/change`, and
     * each one has an open tab refetch every session's command list and write its store as each
     * fetch settles. Some 200 registrations in one tick made React refuse the nested updates
     * (error #185, every first Claude turn on a freshly booted dsh with a tab open, 2026-12-07);
     * one tick apart was not enough, since the refetches still settled together. 25 ms lets each
     * round settle first, so a full catalog takes about five seconds to reach the menu. The
     * `bridged` check runs after the wait, in the same slice as the register, so an init frame and
     * a `commands_changed` bridging at once cannot both claim a name.
     *
     * `fromFrame` is false for a restore (the saved file, or the catalog a hot reload carried): those
     * names are bridged but not stamped as seen in the saved catalog. `atOnce` drops the spacing, for
     * a caller that knows no page is connected.
     */
    async bridgeCommands(names, agent, fromFrame = true, atOnce = false) {
        // The plugin's own three first: three registrations cannot overrun the tab, and spaced behind
        // a full catalog they would reach the menu seconds after a restart.
        const commands = this.registerOwnCommands();
        if (!commands) {
            return;
        }
        // A plain slot on globalThis, written only here; the slot is optional, so the view is safe.
        const g = globalThis;
        g[COMMAND_CATALOG] = names;
        const failed = [];
        // globalThis carries the catalog across a hot reload; the file carries it across a restart,
        // which adopts the running Claude and so never sees a second init frame. It is written now,
        // from the frame's names, not after the spaced loop below, so a restart or reload inside the
        // loop's five seconds still finds the whole catalog.
        //
        // The file is the union of what it already held and what this frame named, never one frame's
        // own list: `commands_changed` re-sends the catalog mid-session, and a temporary session's
        // Claude carries a catalog of its own; either can name one command, and both once wrote a
        // menu of one over a menu of 152. A name no frame has named for a month drops out of it.
        //
        // Only a frame stamps its names: a restore from the file or a hot reload re-bridges names no
        // frame named just now, and stamping them would keep a gone command alive for good.
        if (fromFrame) {
            void saveCommandCatalog(this.stateDir, names.filter((cmd) => !ClaudeCodeAdapter.OWN_COMMANDS.has(cmd)));
        }
        for (const cmd of names) {
            if (ClaudeCodeAdapter.OWN_COMMANDS.has(cmd) || this.bridged.has(cmd)) {
                continue;
            }
            if (!atOnce) {
                await sleep(25);
            }
            // A reload or toggle during the wait leaves this instance dead: its registrations would
            // throw on the inactive scope, and the instance mounted now bridges for itself.
            if (!this.scopeActive()) {
                return;
            }
            // Another bridge call may have claimed it while this one yielded.
            if (this.bridged.has(cmd)) {
                continue;
            }
            // Claude's own name where dsh has no answer for it: `/llama` reads as the command it is,
            // where `/claude-llama` read as some other command entirely. The prefix is the fallback.
            //
            // Two ways a taken name hurts, so both are guarded. dsh's registry throws when a second host
            // owns a name, which the catch below turns into the prefixed registration. Its menu throws
            // and blanks, all 200 names at once (2026-09-05), when a host command shadows a client
            // contribution the registry cannot see, so those names never take the bare form at all.
            const prefixed = `${BRIDGE_PREFIX}${cmd}`;
            const dshName = CLIENT_COMMANDS.has(cmd) || HOST_COMMANDS.has(cmd) ? prefixed : cmd;
            // dsh's registry lookup (not Array#find): a command another host already owns here.
            const taken = agent ? commands.find(agent, dshName) : undefined;
            if (taken !== undefined) {
                continue;
            }
            const define = (dshCommand) => commands.register({
                name: dshCommand,
                description: `Claude Code /${cmd}`,
                // Attachments are admitted so a skill can be handed a file. They ride in the prompt's
                // content like a typed turn's; dsh-llm turns each file into a path line before any
                // provider sees it, and images reach Claude through imageRefs.
                input: { hint: "<arguments>", attachments: true },
                handler: async ({ agent: target, rawInput, attachments, signal }) => {
                    const refused = this.notClaude(target, dshCommand);
                    // A skill dsh serves under the same name runs on any model: dsh expands the `/name` in the
                    // line once it arrives as the user's turn, which is what the line below sends.
                    if (refused && !(await this.dshServesSkill(target, cmd, signal))) {
                        // A name only Claude Code has still runs, with its instructions read from the file
                        // the CLI would expand, unless the switch is off. Local files only: on an ssh box the
                        // skills live on the far box and this box's `~/.claude` says nothing about them.
                        const own = this.config.sshHost ||
                            (await readHints(join(STATE_DIR, "hints.json"))).claudeSkillsAnywhereOff === true
                            ? undefined
                            : await claudeCommandText(cmd, rawInput, this.sessionCwd(target.session?.id ?? String(target.id)), this.realClaudeHome);
                        if (!own) {
                            return refused;
                        }
                        target.followup(createUserMessage({
                            content: [{ type: "text", text: `/${cmd}${rawInput}` }, ...attachments],
                            source: { kind: "user" },
                        }));
                        // dsh's own skill injection (dsh-tool-skill) writes exactly this source, and the chat
                        // draws it folded.
                        const source = {
                            kind: "skill-invocation",
                            name: cmd,
                            form: "instructions",
                        };
                        target.followup(createUserMessage({
                            content: [{ type: "text", text: skillContent(cmd, own.path, own.body) }],
                            source,
                        }));
                        return { kind: "success", text: serverText("bridgeSkillOwn", { name: cmd }) };
                    }
                    // Off Claude the line reaches the session's own model, which runs dsh's skill.
                    if (refused) {
                        target.followup(createUserMessage({
                            content: [{ type: "text", text: `/${cmd}${rawInput}` }, ...attachments],
                            source: { kind: "user" },
                        }));
                        return { kind: "success", text: serverText("bridgeSkillSent", { name: cmd }) };
                    }
                    const line = `/${cmd}${rawInput}`;
                    const title = renameTitle(cmd, rawInput);
                    // dsh's title goes first: sending the line and then failing would leave Claude renamed
                    // and dsh not, which is the disagreement this bridge exists to close. A host with no
                    // title service is not that failure, and refusing there would leave the user no way to
                    // rename the Claude side at all, so the line still goes and the reply says what it did.
                    const session = target.session;
                    const titles = this.ctx?.get?.("sessionTitle");
                    const renamed = title !== undefined && session !== undefined && titles !== undefined;
                    if (renamed) {
                        try {
                            titles.rename(session, title);
                        }
                        catch (error) {
                            return { kind: "error", text: `/${cmd}: ${errorText(error)}` };
                        }
                    }
                    // The line goes as a user turn, so the transcript shows `/name arguments` as the
                    // bubble the person sent. It went as a plugin-sourced notice before, which dsh draws
                    // as a collapsed context row; the owner found the prompt hard to find in the
                    // transcript that way (2026-09-18). The user form also carries attachment chips.
                    const queued = createUserMessage({
                        content: [{ type: "text", text: line }, ...attachments],
                        source: { kind: "user" },
                    });
                    // Read before the line is queued: on an idle session `followup` starts the turn at
                    // once, and the receipt would call a line that is already running queued.
                    const status = target.status;
                    target.followup(queued);
                    // Remembered so an edit that turns the row into plain text can steer it.
                    this.commandRows.add(queued.id);
                    const receipt = lineReceipt(line, status, `${line} sent to Claude Code`);
                    return {
                        kind: "success",
                        text: renamed ? `${receipt}; dsh session renamed to ${title}` : receipt,
                    };
                },
            });
            try {
                this.bridged.set(cmd, define(dshName));
            }
            catch (error) {
                // The bare name was already someone's. The prefixed one is still worth having: it is what
                // this bridge shipped as, and it cannot collide with a name dsh registered under its own.
                if (dshName === prefixed) {
                    failed.push(`/${cmd}: ${errorText(error)}`);
                    continue;
                }
                try {
                    this.bridged.set(cmd, define(prefixed));
                }
                catch (error_) {
                    failed.push(`/${cmd}: ${errorText(error_)}`);
                }
            }
        }
        if (failed.length > 0) {
            this.log("warn", `command bridge: ${failed.length} of ${names.length} not registered (first: ${failed[0]})`);
        }
    }
    /** What dsh's own services say about a session's access at this moment. Empty when dsh does not
     *  hold the session or mounts none of them. */
    shieldOf(sessionId) {
        const shield = {};
        try {
            const session = this.ctx.sessions.get(asSessionId(sessionId));
            if (!session) {
                return shield;
            }
            // Only the default mount is handed dsh's services; an account or box mount borrows them, or
            // it answered from its last turn's snapshot while dsh had moved on (#409).
            const mounts = [...ClaudeCodeAdapter.mounts(this)];
            const presets = mounts.find((m) => m.permissionPresets)?.permissionPresets;
            const sandbox = mounts.find((m) => m.sandboxPolicy)?.sandboxPolicy;
            const approval = this.ctx.approval;
            shield.preset = presets?.current(session) || undefined;
            shield.approval = approval?.overrideOf?.(session) ?? approval?.config?.policy;
            // Last: it throws for a session whose folder dsh cannot use, and the rest still counts.
            shield.sandbox = sandbox?.resolve({ session }).mode;
        }
        catch {
            // no session yet, or a service is not mounted: what was read so far stands
        }
        return shield;
    }
    /**
     * The access mode a turn runs under. dsh's services answer first: the same line in the messages
     * is a copy of theirs, and a turn after a restart may not carry it, since the context of the turn
     * that was cut is Claude's already and is left out. Before they are mounted a turn waits for
     * them, for at most `SHIELD_WAIT_MS`. A session nobody can answer for then runs read-only.
     */
    async turnAccess(options) {
        const { sessionId } = options;
        if (sessionId === undefined || options.purpose) {
            return accessModeOf(options.messages);
        }
        const ready = [...ClaudeCodeAdapter.mounts(this)].flatMap((m) => m.shieldReady ?? [])[0];
        if (ready) {
            const waited = new AbortController();
            await Promise.race([
                ready,
                sleep(SHIELD_WAIT_MS, undefined, { ref: false, signal: waited.signal }).catch(() => { }),
            ]);
            waited.abort();
        }
        return (accessOf(this.shieldOf(sessionId)) ??
            accessModeOf(options.messages) ??
            (ready ? "read-only" : undefined));
    }
    /** `followShield` for every Claude of this mount: one that outlived a hot reload missed what
     *  moved while no instance was listening. */
    followShields() {
        const own = `${this.providerId}:`;
        for (const key of this.processes.keys()) {
            if (key.startsWith(own)) {
                void this.followShield(key.slice(own.length));
            }
        }
    }
    /** What dsh's services say this session may do now, undefined while they cannot say: the session
     *  is not loaded, or the sandbox policy is not mounted yet. A running Claude is only ever moved
     *  on this answer, never on the access its last turn ran under. */
    liveAccess(sessionId) {
        const mounts = [...ClaudeCodeAdapter.mounts(this)];
        if (mounts.some((m) => m.shieldReady !== undefined) && !mounts.some((m) => m.sandboxPolicy)) {
            return undefined;
        }
        return accessOf(this.shieldOf(sessionId));
    }
    /** Whether dsh answers this session's approvals itself, with nobody asked. */
    asksNobody(sessionId) {
        const { approval } = this.shieldOf(sessionId);
        return approval === undefined ? this.approvalsOff.has(sessionId) : approval === "never";
    }
    /**
     * The session's dsh access mode right now, from dsh's own services when they are mounted (a pick
     * there is live at once), else the one its last turn ran under.
     */
    currentAccessMode(sessionId) {
        return accessOf(this.shieldOf(sessionId)) ?? this.accessModes.get(sessionId) ?? null;
    }
    /** The permission mode a session may use now: its stored override on top of the shield's access mode, with the config default as the floor and every mode up to the ceiling allowed. */
    permissionModeInfo(sessionId) {
        const override = this.permissionModes.get(sessionId) ?? null;
        const accessMode = this.currentAccessMode(sessionId);
        // The shield's mapping is the ceiling; before the first prompt names an access mode the
        // config's own default applies, never the loosest mode.
        const ceiling = permissionModeFor(this.config, accessMode ?? undefined);
        const allowed = isPermissionMode(ceiling) ? modesUpTo(ceiling) : PERMISSION_MODES;
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        const mode = this.getPermissionMode(sessionId, accessMode ?? undefined);
        const unsaved = modeSaves().why(sessionId);
        return {
            mode,
            override,
            accessMode,
            ceiling,
            defaultModes: defaultModesFor(this.config),
            allowed,
            liveMode: proc?.alive ? proc.liveMode : null,
            // The same test `applyPermissionMode` uses to hold Bypass back for the next spawn.
            respawns: proc?.alive === true &&
                mode === "bypassPermissions" &&
                proc.spec.mode !== "bypassPermissions",
            ...(unsaved !== undefined && {
                unsaved: serverText("modeNotSaved", { why: failureShown(unsaved, hostname()) }),
            }),
        };
    }
    /**
     * Store a session's permission mode override (null clears it) and, when that session's Claude
     * process is alive, switch it live with a `set_permission_mode` control request. The CLI reads
     * stdin during a turn; between turns the line is queued and answered when the next turn opens.
     *
     * Bypass is the exception: the CLI answers `Cannot set permission mode to bypassPermissions
     * because the session was not launched with --dangerously-skip-permissions` on any process that
     * did not start in bypass (probed on 2.1.280: a `--permission-mode bypassPermissions` launch
     * counts as the flag). That request is not sent; the stored mode joins the spec key, so the
     * session's next turn respawns in bypass, and the reply says so with `live: false` and a
     * `liveMode` that still names the old mode. Wrong case: a process that was switched out of
     * bypass live would take bypass back live, but its `spec.mode` says bypass so it does; a process
     * launched below bypass can never be switched up live, whatever it was set to since.
     */
    async setPermissionMode(sessionId, mode) {
        const reply = await this.applyPermissionMode(sessionId, mode);
        this.publishPermissionMode(sessionId);
        return reply;
    }
    /** The body of `setPermissionMode` without the publish: every return path, refused or applied,
     *  ends in the same event so the capsule reads the mode the process is really in. */
    async applyPermissionMode(sessionId, mode) {
        let info = this.permissionModeInfo(sessionId);
        if (mode !== null && !isPermissionMode(mode)) {
            return { ...info, live: false, error: `unknown mode "${mode}"` };
        }
        if (mode !== null && !info.allowed.includes(mode)) {
            return {
                ...info,
                live: false,
                error: serverText("modeLooserThanShield", {
                    mode,
                    access: info.accessMode ?? "current",
                    ceiling: info.ceiling,
                }),
            };
        }
        await modeSaves().pick(this.modePick(sessionId, mode));
        info = this.permissionModeInfo(sessionId);
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ...info, live: false };
        }
        if (info.mode === "bypassPermissions" && proc.spec.mode !== "bypassPermissions") {
            return { ...info, live: false };
        }
        // Until dsh has loaded the session, `info` rests on what its last turn ran under, and Claude may
        // have been narrowed since. Only plan is sure not to widen it; any other pick is stored, and
        // `session/created` or the next turn applies it.
        if (info.mode !== "plan" && this.liveAccess(sessionId) === undefined) {
            return { ...info, live: false };
        }
        const reply = await this.askMode(proc, info.mode);
        if (!reply.ok) {
            return { ...info, live: true, error: reply.error };
        }
        return { ...this.permissionModeInfo(sessionId), live: true };
    }
    /** How long until a permission mode the disk did not take is tried again. */
    modeRetryMs = 60_000;
    /** A pick as `modeSaves` takes it. A full disk must not keep a person from holding Claude back, so
     *  one that is no wider than the mode in force counts without being saved. */
    modePick(sessionId, mode) {
        return {
            sessionId,
            mode,
            save: (id, wanted) => savePermissionMode(this.stateDir, id, wanted),
            counts: () => {
                // `ceiling` is what the session gets with no mode of its own.
                const { mode: now, ceiling } = this.permissionModeInfo(sessionId);
                return isPermissionMode(now) && modesUpTo(now).some((m) => m === (mode ?? ceiling));
            },
            apply: () => {
                if (mode === null) {
                    this.permissionModes.delete(sessionId);
                }
                else {
                    this.permissionModes.set(sessionId, mode);
                }
            },
            saved: () => (mountedInstance(this.providerId) ?? this).publishPermissionMode(sessionId),
            retryMs: this.modeRetryMs,
        };
    }
    /** Ask a running Claude for a mode. Without its yes nobody knows where it is, since a late answer
     *  may still move it: `askedMode` is emptied then, so the next pick, report or turn asks again
     *  whatever it wants. One that asked meanwhile has the last word. */
    async askMode(proc, mode) {
        proc.askedMode = mode;
        // 5 s: the CLI answers at once when it reads stdin; a longer wait would only stall the chip.
        const reply = await this.control(proc, { subtype: "set_permission_mode", mode }, 5000);
        if (proc.askedMode === mode) {
            if (reply.ok) {
                proc.liveMode = mode;
            }
            else {
                proc.askedMode = "";
            }
        }
        return reply;
    }
    /**
     * Move a running Claude to the mode the shield stands for now, for a pick made anywhere in dsh:
     * a turn in bypassPermissions asks for nothing, so `decide` never sees that the shield moved.
     * Sent only when the mode dsh wants differs from the one it last asked for, so an event that
     * changes nothing leaves Claude where it is. A plan mode Claude entered by itself is stricter
     * than any shield but read-only and is left alone; the CLI's report that it left (`onMode`) comes
     * back here. Bypass cannot be given to a process not launched in it: the next turn respawns.
     * Every way out tells the windows: what they show moves with the shield, also with no Claude to ask.
     */
    async followShield(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        const allowed = this.liveAccess(sessionId);
        // Before dsh has loaded the session (a kept Claude reports its mode sooner than that after a
        // restart) nobody knows the shield; `session/created` comes back here.
        if (!proc?.alive || allowed === undefined) {
            this.publishPermissionMode(sessionId);
            return;
        }
        const mode = this.getPermissionMode(sessionId, allowed);
        const ownPlan = proc.liveMode === "plan" && proc.askedMode !== "plan";
        if (mode === proc.askedMode ||
            ownPlan ||
            (mode === "bypassPermissions" && proc.spec.mode !== "bypassPermissions")) {
            this.publishPermissionMode(sessionId);
            return;
        }
        const reply = await this.askMode(proc, mode);
        if (!reply.ok) {
            this.log("warn", `permission mode ${mode} not taken by ${sessionId}: ${reply.error}`);
        }
        this.publishPermissionMode(sessionId);
    }
    /**
     * Remember the mode a transcript ran under as the session's override, with no ceiling check and
     * no live switch: the caller is opening a past CLI session in dsh, and `getPermissionMode` clamps
     * the override to dsh's access mode at every spawn, so a bypass transcript opened under a
     * workspace-write shield runs as acceptEdits. An unknown mode is ignored.
     */
    async restorePermissionMode(sessionId, mode) {
        if (!isPermissionMode(mode)) {
            return;
        }
        await modeSaves().pick({ ...this.modePick(sessionId, mode), counts: () => false });
        this.publishPermissionMode(sessionId);
    }
    /**
     * A spec that differs from the live process only by model, effort or mode is switched in place,
     * so the change keeps the process and its MCP bridge instead of a kill and `--resume`: the model
     * with `set_model`, the effort with `apply_flag_settings`, the mode with `set_permission_mode`
     * unless it is bypass, which only a launch gives. Anything else (cwd, session
     * flags) still respawns, and so does a switch the CLI did not make. On success the process
     * carries the new spec and key.
     *
     * The effort is read back with `get_settings` before it is believed: the CLI answers `success`
     * to a level it does not know and changes nothing (probed on 2.1.293 with `bogus`), and on a
     * model without effort levels the setting stays null. A change back to no effort at all
     * respawns: the CLI would take it, but the default it returns to cannot be checked.
     * A CLI older than the request answers with an error and is respawned, as before.
     * ponytail: the keeper's spec.json keeps the old spec; a reattach after a dsh restart sees a key
     * mismatch and respawns with the new flags, which is correct, only one spawn later than ideal.
     */
    async retarget(proc, spec) {
        const { model, effort, mode } = spec;
        if (specKey({ ...proc.spec, model, effort, mode }) !== specKey(spec)) {
            return false;
        }
        if (proc.spec.mode !== mode) {
            // A Claude planning by itself goes back to its launch mode when it is done planning.
            const ownPlan = proc.liveMode === "plan" && proc.askedMode !== "plan";
            if (mode === "bypassPermissions" || ownPlan) {
                return false;
            }
            // Usually there already: `followShield` told it when the shield moved.
            if (proc.askedMode !== mode) {
                const reply = await this.askMode(proc, mode);
                if (!reply.ok) {
                    this.log("warn", `permission mode ${mode} refused: ${reply.error}; respawning`);
                    return false;
                }
            }
        }
        if (proc.spec.model !== spec.model) {
            // The CLI waits up to 15 s for the API to confirm a model (2.1.307, up from 5 s); a cold
            // switch measured 4 s on 2.1.311. Giving up first respawns a process that was about to succeed.
            const reply = await this.control(proc, { subtype: "set_model", model: spec.model ?? null }, 20_000);
            if (!reply.ok) {
                this.log("warn", `set_model ${spec.model ?? "default"} refused: ${reply.error}; respawning`);
                return false;
            }
        }
        if (proc.spec.effort !== spec.effort) {
            // Back to the model's default: the CLI takes a null, but what the default is differs by
            // model, so the read-back has nothing to be checked against. Relaunch without the flag.
            if (spec.effort === null) {
                return false;
            }
            const reply = await this.control(proc, { subtype: "apply_flag_settings", settings: { effortLevel: spec.effort } }, 5000);
            const now = reply.ok ? await this.control(proc, { subtype: "get_settings" }, 5000) : reply;
            const applied = now.ok ? appliedEffort(now.response) : undefined;
            if (!now.ok || applied !== spec.effort) {
                const why = now.ok ? `the CLI is at ${applied ?? "no effort"}` : now.error;
                this.log("warn", `effort ${spec.effort} not applied: ${why}; respawning`);
                return false;
            }
        }
        proc.spec = spec;
        proc.key = specKey(spec);
        return true;
    }
    /** Hand a `control_response` to whoever sent the request; true when someone was waiting. */
    resolveControl(event) {
        if (event.type !== "control_response") {
            return false;
        }
        const id = event.response?.request_id ?? event.request_id;
        const waiter = id === undefined ? undefined : this.controlWaiters.get(id);
        if (id === undefined || !waiter) {
            return false;
        }
        this.controlWaiters.delete(id);
        if (event.response?.subtype === "error") {
            waiter({ ok: false, error: errorText(event.response.error) });
        }
        else {
            waiter({ ok: true, response: toJsonValue(event.response?.response) });
        }
        return true;
    }
    /**
     * Send one control request and wait for its answer. The process hands `control_response` lines
     * to `resolveControl` as they arrive, so this works between turns as well as inside one.
     */
    control(proc, request, timeoutMs = 15_000) {
        // Assigned, not `??=`: a process outlives a server hot reload on globalThis, and the old
        // instance's listener knows none of this instance's waiters. With unclaimed replies consumed
        // on arrival, a stale listener would turn every reply into a timeout.
        proc.controlListener = (event) => this.resolveControl(event);
        const requestId = `omc-${randomUUID()}`;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.controlWaiters.delete(requestId);
                resolve({
                    ok: false,
                    error: `no reply from claude within ${Math.round(timeoutMs / 1000)}s`,
                });
            }, timeoutMs);
            this.controlWaiters.set(requestId, (r) => {
                clearTimeout(timer);
                resolve(r);
            });
            if (!proc.write(controlRequestLine(requestId, request))) {
                clearTimeout(timer);
                this.controlWaiters.delete(requestId);
                resolve({ ok: false, error: "claude process is not accepting input" });
            }
        });
    }
    /** What the steer card shows: typed steers still in the CLI's queue, oldest first, and the ones
     *  taken back for an edit. A call from the card's own read (`touch`, the default) re-arms every
     *  hold's timer, so a hold nobody reads (a closed tab) goes back to Claude unchanged after
     *  `HOLD_IDLE_MS`; a publish passes `touch: false`, since the turn loop publishes at every tool
     *  boundary and would otherwise keep a closed tab's hold alive for the whole turn. `inTool` says
     *  the CLI is inside a dsh tool, which blocks Send now for every row. */
    steersFor(sessionId, touch = true) {
        const holds = this.heldSteers.get(sessionId);
        if (touch) {
            for (const [holdId, hold] of holds ?? []) {
                clearTimeout(hold.timer);
                hold.timer = this.holdTimer(sessionId, holdId);
            }
        }
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        const waiting = proc?.alive
            ? [...proc.steers]
                .map(([id, s]) => {
                // The key is absent, not false, for a stdin steer, so its JSON is what it was.
                const row = { id, text: s.text, at: s.at };
                if (s.relayed) {
                    row.relayed = true;
                }
                if (s.attachments) {
                    row.attachments = s.attachments;
                }
                return row;
            })
                .toSorted((a, b) => a.at - b.at)
            : [];
        const state = {
            waiting,
            held: [...(holds ?? [])].map(([id, h]) => {
                // From the held messages, so a hold its idle timer restores shows the same chips.
                const attachments = h.messages.flatMap((m) => attachmentsOf(m.content));
                return attachments.length > 0 ? { id, text: h.text, attachments } : { id, text: h.text };
            }),
        };
        // Present only while true: the JSON of a session with no relay pending is what it was.
        if (inRelay(proc)) {
            state.inTool = true;
        }
        return state;
    }
    /** The timer that restores a hold its card stopped polling for. */
    holdTimer(sessionId, holdId) {
        const timer = setTimeout(() => {
            void this.releaseHold(sessionId, holdId, "restore").catch(() => { });
        }, HOLD_IDLE_MS);
        timer.unref?.();
        return timer;
    }
    /**
     * Take typed steers back from Claude so someone can edit them, several at once when asked (the
     * card's Edit all, the CLI's up-arrow). Each is cancelled in the CLI first; one the CLI never
     * saw (relayed, or held back for its file or image) skips the cancel and leaves the inbox
     * directly; one the CLI already took is skipped, and one dsh already drew as sent (the park won
     * the race) goes straight back to Claude. The rest leave dsh's inbox too, so nothing delivers
     * them while the edit is open, and wait in a hold until `releaseHold`. When nothing forwarded is
     * left in the CLI's queue the park flag drops, or the next tool result would end the step on an
     * empty inbox.
     */
    async holdSteers(sessionId, ids) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, reason: "gone" };
        }
        const order = ids
            .flatMap((id) => {
            const waiting = proc.steers.get(id);
            return waiting === undefined ? [] : [{ id, waiting }];
        })
            .toSorted((a, b) => a.waiting.at - b.waiting.at);
        if (order.length === 0) {
            return { ok: false, reason: "sent" };
        }
        const inbox = (await this.agentFor(sessionId))?.agent.inbox;
        const messages = [];
        const texts = [];
        let error;
        for (const { id, waiting } of order) {
            if (waiting.uuid === undefined) {
                // Never written to the CLI: dsh's inbox is the only copy. Out of it, or already claimed for
                // the relay result or the park, in which case Claude reads it there and the card says sent.
                // A `boundary` row gives back its count, but only while its record is still here: `order`
                // was read before the awaits, and a park since then has zeroed the count already.
                if (proc.steers.delete(id) && waiting.boundary) {
                    proc.forwarded = Math.max(0, proc.forwarded - 1);
                }
                this.publishAsides(sessionId);
                const message = inbox?.nextStep.find((m) => m.id === id);
                if (!message || !inbox?.remove(id)) {
                    continue;
                }
                messages.push(message);
                texts.push(waiting.text);
                continue;
            }
            const reply = await this.control(proc, { subtype: "cancel_async_message", message_uuid: waiting.uuid }, 5000);
            if (!reply.ok) {
                error = reply.error;
                break;
            }
            proc.steers.delete(id);
            this.publishAsides(sessionId);
            if (!decodeCancelled(reply.response)) {
                continue;
            } // Claude has it now
            proc.forwarded = Math.max(0, proc.forwarded - 1);
            const message = inbox?.nextStep.find((m) => m.id === id);
            if (!message || !inbox?.remove(id)) {
                // dsh already drew it as sent: give Claude its copy back so chat and Claude agree. With the
                // turn over, stdin would start a turn of its own; out of `sent`, dsh's delivery carries it.
                if (proc.busy &&
                    proc.write(
                    // Only a typed steer is on the card, so the resend carries the person's mark.
                    buildInput(waiting.text, [], typedSteerUuid(), this.composedFor(sessionId, waiting.text)))) {
                    proc.forwarded += 1;
                    proc.steerPending = true;
                }
                else {
                    proc.sent.delete(waiting.key);
                }
                continue;
            }
            proc.sent.delete(waiting.key);
            messages.push(message);
            texts.push(waiting.text);
        }
        if (proc.forwarded === 0) {
            proc.steerPending = false;
        }
        const first = messages[0];
        if (!first) {
            return error ? { ok: false, reason: "error", error } : { ok: false, reason: "sent" };
        }
        // A message that is only a file or image adds no blank line to what the editor starts from.
        const text = texts.filter(Boolean).join("\n");
        const holds = this.heldSteers.get(sessionId) ?? new Map();
        this.heldSteers.set(sessionId, holds);
        holds.set(first.id, { messages, text, timer: this.holdTimer(sessionId, first.id) });
        this.publishAsides(sessionId);
        return { ok: true, holdId: first.id, text };
    }
    /**
     * End a hold. `restore` puts every held message back as it was, `drop` discards them, and a text
     * sends one message in their place (the first one's identity, the new words, and every file and
     * image the held messages carried; blank words only while one is left). Going back is dsh's
     * own steer, so a turn still running forwards it to Claude like any steer and an idle session
     * starts a turn for it. When the session cannot be reached the hold stays, for a retry.
     */
    async releaseHold(sessionId, holdId, how) {
        const holds = this.heldSteers.get(sessionId);
        const hold = holds?.get(holdId);
        if (!holds || !hold) {
            return { ok: false, reason: "gone" };
        }
        // A save keeps every file and image the held messages carried; only the words change. Blank
        // words are allowed while one is left, so an image can go without its caption.
        const kept = hold.messages.flatMap((m) => isBlocks(m.content) ? m.content.filter((b) => b.type === "file" || b.type === "image") : []);
        if (how !== "restore" && how !== "drop" && how.text.trim() === "" && kept.length === 0) {
            return { ok: false, reason: "error", error: serverText("steerBlank") };
        }
        clearTimeout(hold.timer);
        holds.delete(holdId);
        if (holds.size === 0) {
            this.heldSteers.delete(sessionId);
        }
        this.publishAsides(sessionId);
        if (how === "drop") {
            return { ok: true };
        }
        const agent = (await this.agentFor(sessionId))?.agent;
        if (!agent?.steer) {
            const back = this.heldSteers.get(sessionId) ?? new Map();
            this.heldSteers.set(sessionId, back);
            back.set(holdId, { ...hold, timer: this.holdTimer(sessionId, holdId) });
            this.publishAsides(sessionId);
            return { ok: false, reason: "error", error: serverText("sessionUnreachable") };
        }
        const first = hold.messages[0];
        const out = how === "restore" || !first
            ? hold.messages
            : [
                {
                    ...first,
                    content: [
                        ...kept,
                        ...(how.text.trim() === "" ? [] : [{ type: "text", text: how.text }]),
                    ],
                },
            ];
        // An edit that turned the steer into a Claude command or skill line: Claude Code expands
        // those only at the start of a turn, so it goes to the queue and waits for this turn to end.
        const name = how === "restore" ? undefined : commandNameOf(how.text);
        const asCommand = name !== undefined && this.bridged.has(name) && !ClaudeCodeAdapter.OWN_COMMANDS.has(name);
        for (const m of out) {
            if (!asCommand) {
                agent.steer(m);
                continue;
            }
            agent.followup(m);
            this.commandRows.add(m.id);
        }
        return { ok: true };
    }
    /**
     * dsh wrote into a session's queue. When the message is a row the command bridge queued and an
     * edit in dsh's queue dock has turned it into plain text, it no longer has to wait for the turn
     * to end: with dsh's busy-Enter preference on steer, where plain text typed mid-turn steers, the
     * row is taken out of the queue and steered, which is what the dock's own Steer button does.
     * With the preference on queue, or unreadable, the row stays. Runs after dsh's own splice has
     * returned, since moving the row inside its event would re-enter the inbox. A failure while
     * moving it is logged and leaves the row queued, where it was.
     */
    editedInQueue(sessionId, inserted) {
        for (const m of inserted) {
            const id = m.id;
            if (!id || !leavesQueue(m, this.commandRows)) {
                continue;
            }
            this.commandRows.delete(id);
            queueMicrotask(() => {
                try {
                    if (busyEnterOf(this.ctx?.get?.("settings")) !== "steer") {
                        return;
                    }
                    const agent = this.ctx?.agents?.get?.(asSessionId(sessionId));
                    const row = agent?.inbox?.nextTurn?.find((queued) => queued.id === id);
                    if (!agent?.steer || !row || agent.status !== "running") {
                        return;
                    }
                    if (!agent.inbox?.remove(id)) {
                        return;
                    }
                    try {
                        agent.steer(row);
                    }
                    catch (error) {
                        // Out of the queue and not steered would lose the message: back where it was.
                        agent.followup(row);
                        throw error;
                    }
                    this.log("info", `queued command row ${id} edited into plain text: steered`);
                }
                catch (error) {
                    this.log("warn", `edited queue row ${id} not steered: ${errorText(error)}`);
                }
            });
        }
    }
    /**
     * Send waiting steers now, the way Claude Code's own send-now key does: take them back from the
     * CLI, cut the running turn short, and put them to the idle agent, which starts a turn for them.
     *
     * The CLI's key (`chat:sendNow`, 2.1.275) interrupts the running turn and lets its queue drain
     * into the next one; nothing about the messages changes, they stop waiting. dsh's
     * `agent.cancel({ keepInbox: true })` is the same cut, and it is what makes the plugin send the
     * CLI its interrupt. The hold comes first so the messages are not in the CLI's own pending list
     * when the interrupt lands, and they go back through `agent.steer` once the agent is idle, which
     * the mirror documents as starting a turn. A dsh without `cancel` (0.1.6 and earlier) gets the
     * steers put back untouched and a refusal that says so. A relay pending refuses with `relayed`:
     * the tool cannot be cut short without killing the CLI.
     *
     * Claude Code's own send-now over stdin is not used, on purpose. `update_queued_message` with
     * `priority: "now"` (2.1.331) answers `unsupported_request` unless the server turns its flag on,
     * and it, the interrupt's `send_now`, and a plain interrupt all end the turn and answer the
     * waiting message in a turn the CLI starts itself (probed on 2.1.332, 2026-11-25). dsh never
     * opened that turn: its answer shows only after it ends, through `wake`, and a dsh tool called
     * inside it is declined. Switch only once such a turn can be adopted into a dsh turn as it
     * starts.
     */
    async sendSteerNow(sessionId, ids) {
        // Inside a dsh tool the cut would abort the tool, reject the relay and kill the CLI on the next
        // turn (the abandon path). Refuse before taking anything back, for every row, since a steer the
        // CLI queued before the tool call is blocked by the same tool.
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (inRelay(proc)) {
            return { ok: false, reason: "relayed" };
        }
        const held = await this.holdSteers(sessionId, ids);
        if (!held.ok) {
            return held;
        }
        const agent = (await this.agentFor(sessionId))?.agent;
        if (!agent?.cancel || !agent.whenIdle) {
            await this.releaseHold(sessionId, held.holdId, "restore");
            return { ok: false, reason: "error", error: serverText("steerNoCut") };
        }
        agent.cancel({ kind: "user" }, { keepInbox: true });
        // A CLI that ignores the interrupt is killed after INTERRUPT_GRACE_MS by the abort path; this
        // waits a little past that rather than for ever, then sends anyway.
        await Promise.race([
            agent.whenIdle(),
            sleep(INTERRUPT_GRACE_MS + 5000, undefined, { ref: false }),
        ]);
        return this.releaseHold(sessionId, held.holdId, "restore");
    }
    /**
     * Rewind a session to one of its user prompts: `rewind_files` (dry run first, from the UI) puts
     * the working tree back, then `rewind_conversation` drops Claude's context after that prompt.
     * dsh's own transcript is not touched.
     */
    async rewind(sessionId, uuid, dryRun) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return {
                ok: false,
                dryRun,
                error: "no live Claude process for this session; send a prompt first",
            };
        }
        const files = await this.control(proc, {
            subtype: "rewind_files",
            user_message_id: uuid,
            dry_run: dryRun,
        });
        if (!files.ok) {
            return { ok: false, dryRun, error: files.error };
        }
        const r = decodeRewindResult(files.response);
        const reply = { ...r, ok: r.canRewind, dryRun };
        if (dryRun || !reply.ok) {
            return reply;
        }
        const conv = await this.control(proc, {
            subtype: "rewind_conversation",
            target_message_uuid: uuid,
        });
        if (!conv.ok) {
            return { ...reply, ok: false, error: serverText("rewindHalf", { error: conv.error }) };
        }
        return reply;
    }
    /**
     * dsh's session-title request, served by the session's live Claude process through the
     * `generate_session_title` control request instead of a second one-shot spawn on `titleModel`.
     * `persist: true` also names Claude's own session, so `claude --resume` shows the same title.
     * Undefined when there is no live process or the CLI declines; the caller then falls back to
     * the one-shot path.
     */
    async titleFromCli(sessionId, description) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive || !description) {
            return undefined;
        }
        const reply = await this.control(proc, { subtype: "generate_session_title", description, persist: true }, 10_000);
        if (!reply.ok) {
            this.log("info", `generate_session_title declined: ${reply.error}; using ${this.config.titleModel}`);
            return undefined;
        }
        return decodeTitle(reply.response);
    }
    /**
     * Ask a freshly spawned process for the CLI's model picker once per boot and hand it to the
     * catalog; the answer arrives before the first prompt is even read. A failure leaves the API
     * and known models in place.
     */
    cliModelsAt = 0;
    /** The Settings control "Proxy reaches Anthropic" (the `proxyFirstParty` pair in the hints
     *  store) resolved against what the endpoint answered, read with the other hints before each
     *  spawn. On auto, which is the default, the endpoint decides; a chosen setting outranks it. */
    proxyFirstParty = false;
    /** The disk seed, awaited by the first listing so a boot never answers from the floor by a race. */
    cliSeed;
    /** Ask a live CLI for its model lineup once per TTL window and cache it, so the listing has rows before the next list_models answers; false when throttled, declined, or empty. */
    async refreshCliModels(proc) {
        if (Date.now() - this.cliModelsAt < CATALOG_TTL_MS) {
            return false;
        }
        this.cliModelsAt = Date.now();
        const asked = this.lineupEpoch;
        const reply = await this.control(proc, { subtype: "list_models" }, 10_000);
        // The routing variables moved while this process was answering: it was started under the
        // old ones, and its lineup would replace the one asked for since.
        if (asked !== this.lineupEpoch) {
            return false;
        }
        if (!reply.ok) {
            this.log("info", `list_models declined: ${reply.error}`);
            return false;
        }
        const models = decodeCliModels(reply.response);
        if (models.length === 0) {
            return false;
        }
        // Default's row is named after its model, so an open picker has to hear of a new lineup.
        const moved = JSON.stringify(models) !== JSON.stringify(this.cliModels);
        this.cliModels = models;
        void this.persistCliModels(models);
        if (moved) {
            this.modelsUpdated();
        }
        return true;
    }
    /**
     * The CLI's lineup is kept on disk, per box, so a fresh dsh-web lists the same rows before any
     * process has answered `list_models`. Without it the first listing lacks every `[1m]` alias, and
     * dsh loads one catalog per host generation: a session bound to `claude-fable-5-1[1m]` then shows
     * the raw id in the composer seat and stays that way until the page reloads.
     */
    cliModelsPath() {
        return join(this.stateDir, "cli-models.json");
    }
    /** Persist the CLI's model list to disk under the state dir; a read-only state dir or full disk is swallowed, since the live answer still serves this boot. */
    async persistCliModels(models) {
        try {
            await writeJson(this.cliModelsPath(), models, { ours: true });
        }
        catch {
            /* read-only state dir or full disk: the live answer still served this boot */
        }
    }
    /** Counts the routing changes seen this boot (`relistCliModels`). An answer to `list_models`
     *  that was asked for under an earlier count is dropped. */
    lineupEpoch = 0;
    /** This boot's one lineup probe, shared by every listing that waits on it. */
    lineupProbe;
    /**
     * Ask the local CLI for its model picker before any session has spawned a process, so a box with
     * no `cli-models.json` yet does not list the built-in floor: without a seed the listing has only
     * that floor and the Models API, and the API read can find no live token (a config dir other than
     * the default `~/.claude` on macOS, whose Keychain login is not read, or a token the CLI has not
     * refreshed lately). One short-lived `claude -p` per boot is sent
     * `list_models` and nothing else, so no model is called and nothing is spent; its answer goes
     * through `refreshCliModels`, so it is decoded, cached and written to disk like a session's.
     * Never on an ssh box, whose first session process is asked as before. Waits at most
     * `LINEUP_PROBE_WAIT_MS`; a CLI that is missing, logged out or slow leaves the listing as it was.
     */
    async probeCliModels() {
        if (this.cliModels.length > 0 || this.config.sshHost) {
            return;
        }
        this.lineupProbe ??= this.askLineup();
        let timer;
        const waited = new Promise((resolve) => {
            timer = setTimeout(resolve, LINEUP_PROBE_WAIT_MS);
        });
        await Promise.race([this.lineupProbe, waited]);
        clearTimeout(timer);
    }
    /** Run the probe's process to its answer and end it; resolves whatever happens and never throws,
     *  logging at info why no lineup came back (the CLI's stderr tail, when it wrote one). A probe
     *  that got no lineup leaves the TTL stamp clear, so the first session still asks. */
    async askLineup() {
        let proc;
        try {
            // Asked the way a session's process would be: behind a proxy that forwards to Anthropic
            // the CLI lists one lineup with its "the proxy is Anthropic" flag and a longer one
            // without, and `proxyFirstParty` is otherwise only as fresh as the last turn (false at
            // boot). Without this the menu would change shape each time the probe ran.
            const hints = await readHints(join(STATE_DIR, "hints.json"));
            this.proxyFirstParty = wantsFirstParty(hints, await detectFirstParty(routeEnvIn(await this.claudeEnv()).baseUrl));
            proc = new ClaudeProcess({
                args: LINEUP_PROBE_ARGS,
                cwd: tmpdir(),
                spec: {
                    cwd: tmpdir(),
                    model: undefined,
                    effort: null,
                    mode: "default",
                    sessionId: null,
                    temporary: true,
                },
                command: this.config.command,
                spawner: this.spawner(undefined, undefined, undefined, await this.boxRouted()),
            });
            const answered = await this.refreshCliModels(proc);
            const why = proc.stderr.trim().slice(-200) || "no lineup in the answer";
            this.log("info", answered ? `lineup probe: ${this.cliModels.length} models` : `lineup probe: ${why}`);
        }
        catch (error) {
            this.log("info", `lineup probe: ${errorText(error)}`);
        }
        finally {
            proc?.kill();
            // No lineup came back: clear the TTL stamp so the first session's process asks at once.
            if (this.cliModels.length === 0) {
                this.cliModelsAt = 0;
            }
        }
    }
    /**
     * Ask the CLI for its lineup again now, past the once-per-TTL stamp and the "already have one"
     * exit: what settings.json tells the CLI about its aliases changed, and the kept lineup was
     * answered under the old file. The same short-lived process as the boot probe, so no model is
     * called. Not on an ssh box. An ask that brings nothing back keeps the old rows and clears the
     * stamp, so the next session's process is asked.
     */
    async relistCliModels() {
        if (this.config.sshHost) {
            return;
        }
        const before = this.cliModels;
        this.lineupEpoch++;
        this.cliModelsAt = 0;
        this.lineupProbe = this.askLineup();
        await this.lineupProbe;
        if (this.cliModels === before) {
            this.cliModelsAt = 0;
        }
    }
    /** Seed from the last answer, unless a process has already answered this boot. */
    async seedCliModels() {
        try {
            const saved = JSON.parse(await readFile(this.cliModelsPath(), "utf8"));
            const rows = decodeCliModels(toJsonValue({ models: saved }));
            if (rows.length > 0 && this.cliModels.length === 0) {
                this.cliModels = rows;
            }
        }
        catch {
            /* no cache yet or unreadable: the API and known models answer until a process does */
        }
    }
    /** The models the advisor and fallback lists offer: Claude's own, without the rows someone added
     *  or the allowlist, but under the names a router gave the aliases, as the picker shows them. */
    async getAdvisorModels() {
        const { aliasNames = {}, aliasModels = {} } = (await this.pickerSettings()) ?? {};
        const models = await getCatalog(fetch, this.cliModels, {
            options: [],
            replaceBuiltInOptions: false,
            aliasNames,
            aliasModels,
        });
        return models.map((m) => ({ id: m.id, name: m.name }));
    }
    /** The MCP servers of a session's live process (`mcp_status`). */
    async mcpStatus(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "mcp_status" }, 10_000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        // `asking` is ours, not the CLI's: `mcp_status` reports connection, never the permission
        // override. Stamped on every row so the panel's button reads the process rather than the memory
        // of the tab that clicked it.
        const servers = decodeMcpStatus(reply.response).map((s) => ({
            ...s,
            asking: proc.mcpAsking.has(s.name),
        }));
        // `mcp_status` does not report tools; the init frame does. Without one the field stays absent,
        // which the panel reads as "unknown" rather than as "this server contributes nothing".
        const tools = this.sessionTools.get(sessionId);
        if (tools === undefined) {
            return { ok: true, servers };
        }
        const byServer = mcpToolsByServer(servers.map((s) => s.name), tools);
        return {
            ok: true,
            servers: servers.map((s) => ({ ...s, tools: byServer.get(s.name) ?? [] })),
        };
    }
    /** Ask a session's live process to reconnect one MCP server (`mcp_reconnect`). */
    async mcpReconnect(sessionId, serverName) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "mcp_reconnect", serverName }, 15_000);
        return reply.ok ? { ok: true } : { ok: false, error: reply.error };
    }
    /** Start an OAuth login for one MCP server (`mcp_authenticate`). The reply carries the page the
     *  browser must open; the CLI's own loopback catches the redirect and stores the token, so the
     *  plugin keeps nothing. The case this gets wrong if written naively: a server whose token is
     *  still good answers success with no page, which is a login that needed nothing rather than a
     *  failure. */
    async mcpAuthenticate(sessionId, serverName) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "mcp_authenticate", serverName }, 20_000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        const url = mcpAuthUrl(reply.response);
        if (url === null) {
            return { ok: false, error: serverText("mcpAuthUrlRefused") };
        }
        if (url !== undefined) {
            return { ok: true, authUrl: url };
        }
        if (mcpAuthNeedsNothing(reply.response)) {
            return { ok: true };
        }
        return { ok: false, error: serverText("mcpNoAuthPage") };
    }
    /** Pin one MCP server's tools back to asking, or clear the pin
     *  (`set_mcp_permission_mode_override`). Tighten-only over this channel: the CLI accepts
     *  `default`, `auto` and null and rejects the rest without changing state, so this offers the two
     *  ends. It lives in the process's own tool-permission context, so it dies with the process, and
     *  it is read only when the session's mode would otherwise auto-allow. */
    async setMcpAsk(sessionId, serverName, ask) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "set_mcp_permission_mode_override", serverName, mode: ask ? "default" : null }, 10_000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        // Recorded only once the process took it, so the panel never lights a button for an override
        // that was refused. This is what `mcpStatus` reads back: without it the lit state would live in
        // whichever tab did the clicking, and a refresh or a second browser would show the server as
        // auto-allowing while it is in fact asking.
        if (ask) {
            proc.mcpAsking.add(serverName);
        }
        else {
            proc.mcpAsking.delete(serverName);
        }
        return { ok: true };
    }
    /** Ask a session's live process to re-read plugins, commands, agents and their MCP servers from
     *  disk (`reload_plugins`), so an enable, uninstall or marketplace change the CLI just wrote to
     *  settings takes effect now instead of at the next spawn. No live process is not a failure: the
     *  write landed and the next spawn will read it, so `live` is false and there is nothing to say. */
    async reloadPlugins(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: true, live: false };
        }
        const reply = await this.control(proc, { subtype: "reload_plugins" }, 15_000);
        // reload_plugins returns a fresh error_count (probe 2026-09-19), not the detailed array and no
        // new init frame. Zero means every load error is gone, so clear the banner now; a non-zero
        // leaves the last init's detail standing until the next spawn carries fresh detail.
        if (reply.ok && numberOf(reply.response, "error_count") === 0) {
            this.sessionPluginErrors.delete(sessionId);
        }
        return reply.ok ? { ok: true, live: true } : { ok: false, live: true, error: reply.error };
    }
    /** Ask a session's live process to re-read skills from disk (`reload_skills`), so a skill just
     *  created, edited or removed applies now. The reply lists the skills and the process emits a
     *  `commands_changed` frame, which the init handler bridges into dsh's slash menu, so a new
     *  skill's `/name` registers live. A dead process is not a failure: the next spawn reads the
     *  file, so `live` is false and there is nothing to say. */
    async reloadSkills(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: true, live: false };
        }
        const reply = await this.control(proc, { subtype: "reload_skills" }, 15_000);
        return reply.ok ? { ok: true, live: true } : { ok: false, live: true, error: reply.error };
    }
    /** One task frame into the session's live list (`applyTaskPatch` holds the rules); the map is
     *  created on the first frame so a session with no tasks owns no entry. */
    noteTask(sessionId, taskId, patch) {
        const tasks = this.sessionTasks.get(sessionId) ?? new Map();
        const gained = applyTaskPatch(tasks, taskId, patch, Date.now());
        this.sessionTasks.set(sessionId, tasks);
        if (gained > 0) {
            this.taskTokens.set(sessionId, (this.taskTokens.get(sessionId) ?? 0) + gained);
        }
        // A token count alone comes with every step of a subagent; the page reads it with the next
        // change that shows.
        if (patch.status !== undefined || patch.backgrounded !== undefined || patch.waiting === true) {
            this.publishTasks(sessionId);
        }
    }
    /** The session's task list to the pages that have it open, for dsh's Session panel. Read from the
     *  mount that owns the session, so an old account's process ending does not send its empty list
     *  over work the session runs on another one. */
    publishTasks(sessionId) {
        if (hub.watched(sessionId)) {
            hub.publish({
                kind: "live-tasks",
                session: sessionId,
                data: { tasks: this.ownerFor(sessionId).liveTasksFor(sessionId) },
            });
        }
    }
    /** Tokens the session's background tasks and subagents used while this dsh ran, ended rows the
     *  list already dropped included. 0 for a session whose tasks never reported a count. */
    taskTokensFor(sessionId) {
        return this.taskTokens.get(sessionId) ?? 0;
    }
    /** Where the CLI on `box` keeps `.claude.json`: inside this mount's config dir when one is
     *  exported (`cliEnvFor`'s rule), else in the home directory.
     *  shortcut: a far box's own CLAUDE_CONFIG_DIR is not asked for, so its file reads as absent and
     *  the folder as untrusted; ask the box (as `box-route.ts` does) if that turns up. */
    async claudeJsonFor(box) {
        if (!box.sshHost && !isCliHome(this.realClaudeHome)) {
            return join(this.realClaudeHome, ".claude.json");
        }
        return join(await homeAt(box), ".claude.json");
    }
    /**
     * Whether a turn in `cwd` runs untrusted (`folderTrust`), on the box the turn runs on. Keeps the
     * session's dock card in step: raised when the folder ships project settings the spawn leaves
     * out (`shippedConfig`), cleared once it is trusted. A check that fails (an ssh box gone)
     * counts as untrusted, the side that runs nothing from the folder.
     */
    async untrustedAt(cwd, sessionId) {
        const ws = remoteWorkspaceFor(cwd);
        const box = { sshHost: boxFor(this.config.sshHost, ws?.host) };
        // The folder the turn runs in, so a shared folder is judged by its path on the box.
        const at = remoteCwdFor(box.sshHost ?? "", cwd);
        let verdict;
        try {
            verdict = await folderTrust(box, at, await this.claudeJsonFor(box));
        }
        catch (error) {
            this.log("warn", `trust check for ${at} failed, running untrusted: ${errorText(error)}`);
            verdict = { trusted: false, repo: at };
        }
        const ships = verdict.trusted
            ? []
            : await shippedConfig(box, at).catch(() => []);
        if (sessionId !== undefined) {
            const owner = this.ownerFor(sessionId);
            const had = owner.untrustedFolders.get(sessionId);
            const home = verdict.trusted ? "" : await homeAt(box).catch(() => "");
            const next = verdict.trusted
                ? undefined
                : {
                    folder: verdict.repo,
                    shown: tildePath(verdict.repo, home),
                    ships: ships.map((path) => shortPath(path, verdict.repo, home)),
                    host: box.sshHost,
                };
            if (JSON.stringify(had) !== JSON.stringify(next)) {
                if (next === undefined) {
                    owner.untrustedFolders.delete(sessionId);
                }
                else {
                    owner.untrustedFolders.set(sessionId, next);
                }
                this.publishAsides(sessionId);
            }
        }
        return { untrusted: !verdict.trusted, ships, repo: verdict.repo };
    }
    /** An adopted process keeps the args it was started with, and the card lived in memory: the
     *  trust check runs now so the card is back at boot rather than after the next turn. That turn's
     *  spec carries `untrusted` as it is now, so a process started under the other answer is
     *  replaced then. Nothing to ask for a process under `isolate`. */
    adoptedTrust(sessionId, spec) {
        if (spec.isolate) {
            return;
        }
        void readHints(join(STATE_DIR, "hints.json"))
            .then((hints) => trustCheckOn(hints)
            ? this.untrustedAt(this.sessionCwd(sessionId) ?? spec.cwd, sessionId)
            : undefined)
            .catch(() => { });
    }
    /** Takes a session's trust card down, without reading anything: the switch went off, or the
     *  session now runs where the check does not apply. */
    dropTrustCard(sessionId) {
        const owner = this.ownerFor(sessionId);
        if (owner.untrustedFolders.delete(sessionId)) {
            this.publishAsides(sessionId);
        }
    }
    /** Whether the session's Claude runs without the person's settings (`isolate`); false for a
     *  session whose folder is not known, which has no engine config to read. */
    async isolatedSession(sessionId) {
        const cwd = this.sessionCwd(sessionId);
        if (cwd === undefined) {
            return false;
        }
        const targetHost = boxFor(this.config.sshHost, remoteWorkspaceFor(cwd)?.host);
        return engineConfigFor(await this.sessionConfigOf(sessionId), targetHost).isolate;
    }
    /** The session's trust state as the dock asks for it when the session opens, before any turn,
     *  so a Trust there lets the first turn load everything. Runs the same check a spawn would,
     *  from the session's cwd and engine config, without spawning; with the switch off, or under
     *  `isolate`, it only takes a card down. */
    async checkTrust(sessionId) {
        // The switch first: off, the only read is the hints file.
        if (!trustCheckOn(await readHints(join(STATE_DIR, "hints.json")))) {
            this.dropTrustCard(sessionId);
            return { ok: true };
        }
        const cwd = this.sessionCwd(sessionId);
        if (cwd === undefined) {
            return { ok: false };
        }
        const targetHost = boxFor(this.config.sshHost, remoteWorkspaceFor(cwd)?.host);
        const cfg = engineConfigFor(await this.sessionConfigOf(sessionId), targetHost);
        if (cfg.isolate) {
            this.dropTrustCard(sessionId);
            return { ok: true };
        }
        await this.untrustedAt(cwd, sessionId);
        return { ok: true };
    }
    /** The dock card's Trust action: adds the folder the session's card names to the plugin's
     *  trust list and clears the card. The folder comes from the card the server raised, never
     *  from the request. A running process keeps its spawn; the next turn starts one that loads
     *  the folder's settings. */
    async trustFolder(sessionId) {
        const card = this.untrustedFolders.get(sessionId);
        if (card === undefined) {
            return { ok: false, error: serverText("trustNoCard") };
        }
        await addTrusted(card.folder, card.host);
        this.untrustedFolders.delete(sessionId);
        this.log("info", `trusted ${card.host ? `${card.host}:` : ""}${card.folder} from session ${sessionId}`);
        this.publishAsides(sessionId);
        return { ok: true };
    }
    /** A process for `sessionId` ended, or is about to: every task on its list that had not ended
     *  is marked stopped and named on the session's card, since the CLI sends no frame for work its
     *  own exit ends. Idempotent: a second call for the same exit finds nothing live. Publishes only
     *  when something stopped. Never keeps a process alive; it runs after the decision to end it.
     *  `byPerson` (their Stop killed the process) still marks the rows but raises no card: the person
     *  asked for the stop and needs no notice of it (owner, 2026-12-02). Only rows started before
     *  `before` are this exit's: a respawn's replacement owns the newer ones. */
    noteExitStopped(sessionId, byPerson = false, before = Infinity) {
        const now = Date.now();
        const names = stopLiveTasks(this.sessionTasks.get(sessionId), now, before);
        if (names.length > 0) {
            this.publishTasks(sessionId);
        }
        if (names.length === 0 || byPerson) {
            return;
        }
        const owner = this.ownerFor(sessionId);
        const next = mergeStopped(owner.exitStopped.get(sessionId), names, now);
        if (next) {
            owner.exitStopped.set(sessionId, next);
        }
        this.log("info", `exit stopped ${names.length} background task(s) in session ${sessionId}`);
        this.publishAsides(sessionId);
    }
    /** Every process's exit callback. Names the background tasks the exit took (none when the
     *  person's own Stop killed it), and when the registry still holds this process, drops it and the
     *  session's task list. On a respawn the replacement is registered before the old process ends
     *  and may already have started tasks in the shared list, so only rows older than the
     *  replacement are the old process's to stop. */
    processExited(sessionId, key, p) {
        const current = this.processes.get(key);
        const replaced = current !== undefined && current !== p;
        this.noteExitStopped(sessionId, p.stoppedByPerson, replaced ? current.startedAt : Infinity);
        if (current === p) {
            if (p.unheardCalls.size > 0) {
                this.unheard.set(sessionId, {
                    calls: p.unheardCalls,
                    failure: { message: this.exitText(p, sessionId), code: "PROVIDER_ERROR" },
                });
            }
            this.processes.delete(key);
            this.publishProcesses();
            this.sessionTasks.delete(sessionId);
            this.publishTasks(sessionId);
            // A dead process has no waiting steers; the card clears now, not at the fallback.
            this.publishAsides(sessionId);
        }
    }
    /** One finished hook into the session's log, dropping the oldest past `HOOK_RUNS_KEPT`. */
    noteHookRun(sessionId, run) {
        const runs = this.hookRuns.get(sessionId) ?? [];
        runs.push(run);
        if (runs.length > HOOK_RUNS_KEPT) {
            runs.splice(0, runs.length - HOOK_RUNS_KEPT);
        }
        this.hookRuns.set(sessionId, runs);
    }
    /** The session's kept hook runs, oldest first. Empty for a session this adapter never ran. */
    hookRunsFor(sessionId) {
        return this.hookRuns.get(sessionId) ?? [];
    }
    /** The session's live tasks, oldest first, for the Tasks tab. Empty without a process. */
    liveTasksFor(sessionId) {
        return [...(this.sessionTasks.get(sessionId)?.values() ?? [])].toSorted((a, b) => a.at - b.at);
    }
    /** Ask the CLI to stop one task. The reply is the CLI's: an error for a task it no longer has.
     *  On success the row goes at once: the `killed` and `stopped` frames that follow reach the
     *  translator only inside a turn, and a Stop clicked between turns would otherwise show a row
     *  the CLI has already ended until the next prompt. */
    async stopTask(sessionId, taskId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "stop_task", task_id: taskId }, 10_000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        this.noteTask(sessionId, taskId, { status: "stopped" });
        return { ok: true };
    }
    /** The tail of one background shell or Monitor task's output (the CLI caps it at 8 KiB). On a
     *  subagent task the CLI answers an error, which is returned as the text. */
    async taskOutput(sessionId, taskId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "get_task_output", task_id: taskId }, 10_000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        return { ok: true, output: decodeTaskOutput(reply.response) };
    }
    /** The plugin load errors this session's last init frame reported, for the panel. */
    pluginErrorsFor(sessionId) {
        return this.sessionPluginErrors.get(sessionId) ?? [];
    }
    /** The plugin warnings this session's last init frame reported, for the panel. */
    pluginWarningsFor(sessionId) {
        return this.sessionPluginWarnings.get(sessionId) ?? [];
    }
    /** The open prompts, keyed by dsh session id, for the browser's background notices. */
    awaitingSnapshot() {
        return Object.fromEntries(this.awaitingInput);
    }
    /** The open prompts across every mount, which is what `/awaiting` and the `awaiting` event
     *  serve: a box's session holds its prompt on the box's instance, so the root's own map alone
     *  would miss it. On a box with one mount this is `awaitingSnapshot()`. */
    awaitingAll() {
        return Object.fromEntries([...ClaudeCodeAdapter.mounts(this)].flatMap((m) => Object.entries(m.awaitingSnapshot())));
    }
    /** The running turn's figures for the status row, read from the session's mount, or the empty
     *  object when no turn is running (the adapter drops the record the moment a turn ends). The
     *  ages are relative to now; the tab adds the time since it received the body. `thinkingMs` is
     *  how long the open thinking burst has run, absent when none is open; `idleMs` is the time
     *  since the last frame of model output; `tool` says a call is in flight; `relayName` and
     *  `relayMs` name the dsh tool a parked turn waits on and for how long. */
    liveTurnReply(sessionId) {
        const live = this.ownerFor(sessionId).liveTurn.get(sessionId);
        if (!live) {
            return {};
        }
        const now = Date.now();
        // When a thinking burst is open: when it started.
        const thinkingAt = live.thinkingOpen === true ? live.thinkingAt : undefined;
        const r = {
            tokens: (live.output ?? 0) + (live.thinking ?? 0),
            // How long the turn has been running. dsh drew its own clock beside the status row up to
            // 0.1.6; 0.1.7 folded it into one sentence inside the turn-process button, which the status
            // line replaces, so the figure comes from the turn record instead of off the page.
            elapsedMs: now - live.at,
            tool: live.tool === true,
            mode: live.mode ?? "requesting",
        };
        if (thinkingAt !== undefined) {
            r.thinkingMs = now - thinkingAt;
        }
        if (live.frameAt !== undefined) {
            r.idleMs = now - live.frameAt;
        }
        if (live.thoughtMs !== undefined) {
            r.thoughtMs = live.thoughtMs;
        }
        if (live.thoughtAt !== undefined) {
            r.thoughtAgoMs = now - live.thoughtAt;
        }
        if (live.effort !== undefined) {
            r.effort = live.effort;
        }
        if (live.relay) {
            r.relayName = live.relay.name;
            r.relayMs = now - live.relay.at;
        }
        if (live.memoryWaitAt !== undefined) {
            r.memoryWaitMs = now - live.memoryWaitAt;
        }
        if (live.compactingAt !== undefined) {
            r.compactingMs = now - live.compactingAt;
        }
        return r;
    }
    /** A session's turn records from its mount, oldest first, with their sums. An empty list is
     *  "no records to hand out right now", which the tab treats as nothing to replace: the buffer
     *  is empty for a moment after a restart until the saved records load. */
    turnsReply(sessionId) {
        const turns = this.ownerFor(sessionId).turnBuffer.get(sessionId) ?? [];
        const total = {
            costUsd: 0,
            durationMs: 0,
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            count: 0,
        };
        for (const t of turns) {
            // A routed turn's figure is the CLI pricing somebody else's model at Claude's rates.
            if (t.via === undefined) {
                total.costUsd += t.costUsd;
            }
            total.durationMs += t.durationMs;
            total.input += t.input;
            total.output += t.output;
            total.cacheRead += t.cacheRead;
            total.cacheWrite += t.cacheWrite;
            total.count += 1;
        }
        return { turns, total };
    }
    /** The aside ring, the login card, the fallback note and the steer card for one session, each
     *  read from the mount that holds it: the ring, the login need and the fallback live on the
     *  session's owner, the waiting steers on whichever mount has its live process (the root when
     *  none is live, since a held steer sits on the mount that took it). */
    asidesReply(sessionId, touch = true) {
        const o = this.ownerFor(sessionId);
        return {
            items: o.sideQuestions.get(sessionId) ?? [],
            loginNeeded: o.loginNeeded.get(sessionId) ?? null,
            acceptNeeded: o.acceptNeeded.get(sessionId) ?? null,
            fallback: o.sessionFallbacks.get(sessionId) ?? null,
            stoppedTasks: o.exitStopped.get(sessionId) ?? null,
            untrusted: o.untrustedFolders.get(sessionId) ?? null,
            steers: (this.ownerIfLive(sessionId) ?? this).steersFor(sessionId, touch),
            suggestion: (this.ownerIfLive(sessionId) ?? this).suggestionFor(sessionId),
        };
    }
    /** The next prompt the CLI predicted after this session's last turn, from the mount that runs
     *  its process; null when there is none, the process is gone, or a prompt went out since. */
    suggestionFor(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        return proc?.alive && proc.suggestion ? proc.suggestion : null;
    }
    /** When the idle watchdog would end the session's process (null: not armed), from the mount
     *  that runs it, with the configured timeout so the tab can draw the countdown. */
    idleReply(sessionId) {
        const owner = this.ownerFor(sessionId);
        return {
            // No deadline while a dialog waits on a person: the watchdog only re-arms then, and a
            // "stopping in 40 s" chip over an approval would count down to nothing.
            deadline: owner.awaitingInput.has(sessionId)
                ? null
                : (owner.idleDeadlineMap.get(sessionId) ?? null),
            timeoutMs: this.config.idleTimeoutMs,
        };
    }
    /** The permission mode info the capsule draws, from the session's mount, with the pickable modes
     *  under the `modes` name the client reads. */
    permissionModeReply(sessionId) {
        const info = this.modeOwnerFor(sessionId).permissionModeInfo(sessionId);
        return { ...info, modes: info.allowed };
    }
    /** Everything a tab needs the moment its event stream opens: the tab-wide awaiting map always,
     *  and for the open session its live turn, asides, idle deadline, turn records and permission
     *  mode. Hints are not here: the tab reads them on mount already. A reconnect gets the same
     *  snapshot in place of a replay, since every kind is a current value. */
    snapshot(sessionId) {
        const out = [{ kind: "awaiting", session: null, data: this.awaitingAll() }];
        if (sessionId === null) {
            return out;
        }
        out.push({ kind: "live-turn", session: sessionId, data: this.liveTurnReply(sessionId) }, { kind: "asides", session: sessionId, data: this.asidesReply(sessionId) }, {
            kind: "live-tasks",
            session: sessionId,
            data: { tasks: this.ownerFor(sessionId).liveTasksFor(sessionId) },
        }, { kind: "second-opinion", session: sessionId, data: opinions.reply(sessionId) }, { kind: "idle", session: sessionId, data: this.idleReply(sessionId) }, { kind: "turns", session: sessionId, data: this.turnsReply(sessionId) }, {
            kind: "permission-mode",
            session: sessionId,
            data: this.permissionModeReply(sessionId),
        });
        return out;
    }
    /** The tab-wide awaiting map to every stream, merged over every mount: a prompt opened or
     *  answered anywhere. A mount publishing only its own map would make a tab forget the root's
     *  prompts on the next box event. */
    publishAwaiting() {
        // A dialog opening or closing changes what `idleReply` answers for its session.
        for (const key of this.idleTargets.keys()) {
            this.publishIdle(key);
        }
        hub.publish({ kind: "awaiting", session: null, data: this.awaitingAll() });
    }
    /** Hand a finished turn or an open prompt to the phone notifier, which sends it after the box's
     *  delay unless the prompt with `requestId` was answered, or a prompt or steer went to the session,
     *  by then. Does nothing while phone notices or this event are off; the notifier reads the
     *  switches itself. `detail` is read at send time and only when the person opted in to it. */
    notifyLater(sessionId, event, { requestId, tool, detail, } = {}) {
        if (!sessionId) {
            return;
        }
        notifier.schedule({
            sessionId,
            event,
            tool,
            detail: maskedDetail(detail, this.redact),
            still: () => requestId === undefined ||
                this.openInputs.get(sessionId)?.some(({ id }) => id === requestId) === true,
            title: () => {
                const titles = this.ctx?.get?.("sessionTitle");
                const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
                return titles && session ? titles.get(session)?.title : undefined;
            },
            cwd: () => this.sessionCwd(sessionId),
            isChild: async () => (await this.subagentLink(sessionId)) !== undefined,
            log: (level, msg) => this.log(level, msg),
        });
    }
    /** The asides body for one session to its streams, read from the session's mount. A publish
     *  does not re-arm hold timers (`touch: false`); only the card's own read does. */
    publishAsides(sessionId) {
        hub.publish({ kind: "asides", session: sessionId, data: this.asidesReply(sessionId, false) });
    }
    /** A session's turn records to its streams. The page reads them only while its stream is down, so
     *  whatever changes them calls this. Nothing is built for a session nobody has open: a boot reads
     *  back every session at once. */
    publishTurns(sessionId) {
        if (hub.watched(sessionId)) {
            hub.publish({ kind: "turns", session: sessionId, data: this.turnsReply(sessionId) });
        }
    }
    /** The idle deadline for one session, coalesced to once a second: the turn loop re-arms the
     *  watchdog on every frame. `key` is the session id, except the aux decide stream's `aux-`
     *  keys, which share the map and reach no tab. */
    publishIdle(key) {
        if (key.startsWith("aux-") || key.startsWith("compact-")) {
            return;
        }
        hub.coalesce(`idle:${key}`, () => ({ kind: "idle", session: key, data: this.idleReply(key) }));
    }
    /** The permission mode state for one session to its streams: after a pick, a restore or a
     *  spawn, which is when `liveMode` changes. */
    publishPermissionMode(sessionId) {
        hub.publish({
            kind: "permission-mode",
            session: sessionId,
            data: this.permissionModeReply(sessionId),
        });
    }
    /** What a second opinion reads for one session: the CLI's diff, a new file's text on the session's
     *  box under the checkout root (the diff names paths relative to it, not to the cwd; asked only
     *  when a new file is read), and dsh's model service. */
    opinionDeps(sessionId) {
        const cwd = this.sessionCwd(sessionId) ?? process.cwd();
        const ws = remoteWorkspaceFor(cwd);
        const box = { sshHost: boxFor(this.config.sshHost, ws?.host) };
        let root;
        return {
            // 60 s, not the Changes tab's 10: the first turn after a spawn waits on MCP servers loading.
            diff: () => this.workspaceDiff(sessionId, 60_000),
            read: async (path) => {
                const top = await (root ??= checkoutRoot(box, remoteCwdFor(box.sshHost ?? "", cwd)));
                const at = join(top, path);
                // A link's target, or a file a linked directory takes out of the checkout, is not sent.
                const bytes = await plainSizeAt(box, top, at);
                if (bytes === "symlink" || bytes === "outside") {
                    return { withheld: bytes };
                }
                if (bytes === null || bytes > NEW_FILE_MAX_BYTES) {
                    return null;
                }
                const text = await readTextAt(box, at);
                // A NUL byte means a binary file the CLI did not flag; it is named, not sent.
                return text === null || text.includes("\u0000") ? null : { text };
            },
            llm: this.ctx.llm,
        };
    }
    /** The CLI's working-tree diff (`get_workspace_diff`) for a session with a live process. */
    async workspaceDiff(sessionId, timeoutMs = 10_000) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "get_workspace_diff" }, timeoutMs);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        return { ok: true, ...decodeWorkspaceDiff(reply.response) };
    }
    /** The permission rules and hooks a session's live process actually loaded
     *  (`list_permission_rules`, `get_hooks_listing`), read-only. Both or neither: the readout is one
     *  section pair and a half-answer would read as an empty half. */
    async permissionReadout(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const [rules, hooks] = await Promise.all([
            this.control(proc, { subtype: "list_permission_rules" }, 10_000),
            this.control(proc, { subtype: "get_hooks_listing" }, 10_000),
        ]);
        if (!rules.ok) {
            return { ok: false, error: rules.error };
        }
        if (!hooks.ok) {
            return { ok: false, error: hooks.error };
        }
        // Both decoders take `undefined` without throwing, so a payload the CLI reshapes reads as an
        // empty list rather than a 500. `// SAFETY:` is for assertions and there are none here.
        return {
            ok: true,
            ...decodePermissionRules(rules.response),
            ...decodeHooksListing(hooks.response),
        };
    }
    /** The model the skill report's one-shot names: the live process's, else `titleModel`, else,
     *  with that left empty, the one the session's log says it runs on here. Undefined leaves the
     *  CLI's own default: a log that cannot be read, or that names no model of this provider. */
    skillReportModel(sessionId) {
        const named = this.processes.get(registryKey(this.providerId, sessionId))?.spec?.model ||
            this.config.titleModel;
        if (named) {
            return named;
        }
        try {
            const { picked, ran } = this.sessionRoutes(sessionId) ?? {};
            return [picked, ran].find((route) => route?.provider === this.providerId)?.model;
        }
        catch {
            return undefined;
        }
    }
    /**
     * The CLI's own context breakdown (`/context` in the TUI) for a session with a live process;
     * answered between turns as well as inside one. 5 s: the CLI replies at once when it reads stdin.
     */
    /** The CLI's own skill report (`/skill-doctor`, the same code path as `/plugin stats`): what each
     *  skill costs in context and how often it has run. A throwaway one-shot in the session's
     *  workspace cwd so project skills show, reading the raw `result` frame; it spends no model tokens
     *  (the command is synthetic, measured 2026-09-19 returning at 2.3 s with no model turn). Not a
     *  control request, and not `prepare`'s purpose branch, which forces a scratch cwd. */
    async skillDoctor(sessionId) {
        const cwd = this.sessionCwd(sessionId) ?? process.cwd();
        const host = boxFor(this.config.sshHost, remoteWorkspaceFor(cwd)?.host);
        const cli = await probeCli(execFile, this.commandFor(host), host);
        if (!cli.flags) {
            return { ok: false, error: serverText("skillReportNoCli") };
        }
        // Without --no-session-persistence a one-shot leaves a transcript under the workspace's project
        // dir; on a CLI too old for the flag, run in a scratch dir instead (user skills only).
        const persist = supports(cli.flags, "--no-session-persistence");
        const runCwd = persist ? cwd : await auxCwd();
        const model = this.skillReportModel(sessionId);
        // buildArgs' session-title purpose returns exactly the arg list a probe confirmed returns the
        // report (-p, stream-json in/out, --verbose, --model, --tools "" --max-turns 1, and
        // --no-session-persistence when supported); `session-title` is a valid purpose, so no new enum.
        // It runs in the workspace, so an untrusted one loads none of its project settings here either,
        // and a CLI that cannot leave them out is not started there at all (fail closed, as `prepare`).
        const trust = runCwd === cwd && trustCheckOn(await readHints(join(STATE_DIR, "hints.json")))
            ? await this.untrustedAt(cwd, undefined)
            : undefined;
        if (trust?.untrusted && trust.ships.length > 0 && !supports(cli.flags, "--setting-sources")) {
            return {
                ok: false,
                error: serverText("untrustedNoFlag", { folder: basename(trust.repo) }),
            };
        }
        const args = buildArgs({
            purpose: "session-title",
            model,
            config: this.config,
            flags: cli.flags,
            untrusted: trust?.untrusted ?? false,
        });
        const proc = new ClaudeProcess({
            args,
            cwd: runCwd,
            spec: {
                cwd: runCwd,
                model: model ?? "",
                effort: null,
                mode: "plan",
                sessionId: null,
                temporary: false,
            },
            command: this.config.command,
            spawner: this.spawner(undefined, undefined, undefined, await this.boxRouted()),
            onExit: () => { },
        });
        proc.write(buildInput("/skill-doctor", []));
        proc.child.stdin.end();
        let timer;
        try {
            return await Promise.race([
                (async () => {
                    for (;;) {
                        const event = await proc.nextEvent();
                        if (event === null || event.type === "result") {
                            return skillDoctorReply(event && event.type === "result" ? event : null, !persist, serverText("skillReportNotStarted", {
                                error: (proc.stderr || proc.stray).trim() || `claude exited ${proc.exitCode}`,
                            }));
                        }
                    }
                })(),
                new Promise((resolve) => {
                    timer = setTimeout(() => resolve({ ok: false, error: serverText("skillReportTimeout") }), 20_000);
                }),
            ]);
        }
        finally {
            if (timer) {
                clearTimeout(timer);
            }
            proc.kill();
        }
    }
    /** The SDK's `initialize` request, once per process this adapter starts or adopts: asks the CLI
     *  to write a one-line progress summary into each subagent's `task_progress`, and, unless the
     *  `promptSuggestionsOff` hint is set, to predict the next prompt after each turn
     *  (`prompt_suggestion` frames, one small cached model call per turn). The reply (the command
     *  catalog the init frame already carries) is not used; a failure is logged and the session
     *  runs as before. Sent after the hints read, so the first prompt may go out first; probed both
     *  orders on 2.1.304 (2026-10-20) and the CLI applies the preference either way, and again on a
     *  second request. A slow boot can outlast the reply timeout and log a warning for a request the
     *  CLI did apply; harmless. A suggestion still arrives only on the CLI's own terms (see
     *  `ClaudeProcess.suggestion`). */
    async sendInitialize(proc) {
        // Resolves once the request is written, not answered: the spawn path awaits it so the request
        // goes out ahead of the first prompt. Sent after the prompt, mid-turn, the CLI took it (the
        // reply said so) and never produced a suggestion for that session (2026-10-21, three fresh
        // sessions); sent before, it suggests from the second turn on. The reply is read in the
        // background for the log.
        let hints = {};
        try {
            hints = await readHints(join(STATE_DIR, "hints.json"));
        }
        catch (error) {
            this.log("warn", `hints unreadable before initialize: ${errorText(error)}`);
        }
        const request = {
            subtype: "initialize",
            agentProgressSummaries: true,
            promptSuggestions: hints.promptSuggestionsOff !== true,
        };
        // `control` answers a failure as `ok: false` rather than throwing; the catch is for anything
        // the trace itself raises, so nothing here becomes an unhandled rejection.
        void this.control(proc, request, 15_000)
            .then((reply) => {
            if (!reply.ok) {
                this.log("warn", `initialize not applied: ${reply.error}`);
            }
            // Diagnostics beside the rest: whether the CLI took the request and what it was asked
            // for, so a session that never shows a suggestion can be read back from resume.log.
            return trace(join(this.stateDir, "resume.log"), `initialize ${proc.spec?.sessionId ?? "?"}: ${reply.ok ? "applied" : `refused (${reply.error})`}, suggestions ${request.promptSuggestions ? "on" : "off"}`);
        })
            .catch((cause) => this.log("warn", `initialize: ${errorText(cause)}`));
    }
    /**
     * Wire the per-process hooks that outlive any one turn: the suggestion traces and the CLI's
     * session name following into dsh. One place for the spawn, adopt and reattach sites, which
     * carried three copies of the suggestion pair before the title hook made it three triples.
     * Not every process is hooked again after a hot reload (an SSH hold, a child of dsh), so each
     * hook asks for the instance mounted at that moment: the one that set it may be gone, and what
     * it remembers of the session is old.
     */
    hookProcess(proc, sessionId) {
        const mounted = () => mountedInstance(this.providerId) ?? this;
        proc.onMode = () => {
            const { askedMode, liveMode } = proc;
            const upTo = (mode) => isPermissionMode(mode) && modesUpTo(mode).some((m) => m === liveMode);
            // An approved plan ends plan mode, for a mode dsh allows or the one that asks for everything.
            const planDone = askedMode === "plan" &&
                (liveMode === "default" ||
                    upTo(modeForAccess(mounted().liveAccess(sessionId) ?? "") ?? ""));
            // Wider than what was asked for: an older request landed after it. Ask again.
            if (!upTo(askedMode) && !planDone) {
                proc.askedMode = "";
            }
            void mounted().followShield(sessionId);
        };
        proc.onSuggestionDropped = (reason) => {
            void trace(join(this.stateDir, "resume.log"), `suggestion ${sessionId}: dropped, ${reason}`);
        };
        proc.onSuggestion = () => {
            void trace(join(this.stateDir, "resume.log"), `suggestion ${sessionId}: ${proc.suggestion?.text ?? ""}`);
            mounted().publishAsides(sessionId);
        };
        proc.onTitle = (title) => {
            void trace(join(this.stateDir, "resume.log"), `title ${sessionId}: Claude says ${title}`);
            mounted().renameDshSession(sessionId, title);
        };
    }
    /**
     * dsh's session takes the name the CLI reported, unless it already has it. Without a title
     * service (a dsh without the bundle) or a live session nothing happens; a rename the service
     * refuses (the session closing under it) is logged, not thrown, since this runs off a readline
     * hook with no caller to answer.
     */
    renameDshSession(sessionId, title) {
        const titles = this.ctx?.get?.("sessionTitle");
        const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
        if (!titles || !session) {
            return;
        }
        try {
            if (titles.get(session)?.title === title) {
                return;
            }
            titles.rename(session, title);
        }
        catch (error) {
            this.log("info", `rename from Claude declined: ${errorText(error)}`);
        }
    }
    /**
     * The other direction, checked at each prompt: a name someone typed into dsh (source `user`,
     * never dsh's generated or fallback title, which would overwrite the CLI's own auto title with
     * the first prompt's words) goes to the CLI as `rename_session` when it differs from the last
     * name this process reported or was sent. `proc.title` is set once the CLI has answered,
     * accepted or refused (a refusal of this name is not worth repeating at every prompt); a
     * request that never gets an answer leaves it unset, so the next prompt tries again. The
     * `session_title_changed` echo that can land before the answer is harmless either way:
     * `renameDshSession` finds dsh already holding that name and changes nothing.
     */
    syncTitleToCli(proc, sessionId) {
        const titles = this.ctx?.get?.("sessionTitle");
        const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
        const snap = titles && session ? titles.get(session) : undefined;
        if (!snap || snap.source.kind !== "user" || snap.title === proc.title) {
            return;
        }
        const title = snap.title;
        void this.control(proc, { subtype: "rename_session", title, source: "host" }, 10_000)
            .then((reply) => {
            proc.title = title;
            return trace(join(this.stateDir, "resume.log"), `title ${sessionId}: sent ${title} to Claude: ${reply.ok ? "ok" : reply.error}`);
        })
            .catch((cause) => this.log("warn", `rename_session: ${errorText(cause)}`));
    }
    /**
     * Send Claude's own `/compact` as the session's next prompt, the way the agent-scoped
     * `/compact` from `mountCompactOverride` does: a user message through the agent, so dsh opens
     * a turn and the transcript shows `/compact` as the bubble you sent. The CLI expands it as the
     * terminal would.
     * Fails when the session cannot be reached (dsh unloaded it and refused the resume).
     */
    async compactNow(sessionId) {
        const found = await this.agentFor(sessionId);
        if (!found) {
            return { ok: false, error: serverText("sessionUnreachable") };
        }
        try {
            this.queueCompact(found.agent);
        }
        catch (error) {
            return { ok: false, error: errorText(error) };
        }
        return { ok: true };
    }
    /** Ask the CLI how many tokens this session's context window holds, bank the figure for dsh's context ring under both the spec and CLI model names, and flag an assumed-behind window when this box runs behind a proxy. */
    async contextUsage(sessionId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return { ok: false, error: "no live Claude process for this session" };
        }
        const reply = await this.control(proc, { subtype: "get_context_usage", detail: "summary" }, 5000);
        if (!reply.ok) {
            return { ok: false, error: reply.error };
        }
        const usage = decodeContextUsage(reply.response);
        // What this session runs at, banked for dsh's context ring. Both spellings are recorded: dsh
        // asks for a window by the id it stored, which is the spec's, while the CLI answers with its
        // own name for the model. `retarget` writes the new spec on a `set_model`, so a model switched
        // mid-session banks under the model it switched to, and the ring follows on the next turn.
        // Not for a process that was told its window (`ClaudeProcessSpec.window`): the figure it
        // reports is the one it was given, for whatever model a router put behind the id. Banked
        // under that id, a local model's 256k became Claude Sonnet 5's window once the router was
        // switched off (2026-11-10).
        // Nor for a turn that went through a router on a Claude id with no stated size (a session
        // kept from before the router came on, or Claude's own rows listed beside it): the CLI's
        // figure there is the router's, and it would be remembered as that Claude model's.
        if (proc.spec?.window === undefined && proc.prep?.via === undefined) {
            noteLiveWindow(proc.spec?.model, usage.maxTokens);
            noteLiveWindow(usage.model, usage.maxTokens);
        }
        // The CLI's guess, when it is one: below the table's window for this model, from one of the
        // two sources the demotion produces (`auto` for Fable, `model-default` for Opus 5 and Sonnet
        // 5; `settings` and `env` are a window the user chose), while this box's base URL is a proxy
        // and the CLI runs on this box: a session on an ssh box or a remote workspace runs under that
        // box's env, which this process cannot see. The popover names the switch that fixes it.
        const known = usage.model
            ? (KNOWN_MODELS.find((m) => m.id === windowKey(usage.model ?? ""))?.contextWindow ?? 0)
            : 0;
        const inForce = routeEnvIn(await this.claudeEnv()).baseUrl;
        const behind = proxyBaseUrl(inForce);
        const guessed = usage.autocompact === "auto" || usage.autocompact === "model-default";
        const local = !this.config.sshHost && !remoteWorkspaceFor(proc.cwd);
        if (behind && local && guessed && usage.maxTokens > 0 && usage.maxTokens < known) {
            usage.assumedBehind = behind;
            // The switch is already on and this process predates it: its next turn replaces it (the
            // spec's `firstParty`), so the note says that instead of naming a switch that is on. Read
            // here, not from `proxyFirstParty`, which only refreshes when some session starts a turn.
            const hints = await readHints(join(STATE_DIR, "hints.json"));
            if (wantsFirstParty(hints, await detectFirstParty(inForce))) {
                usage.followsNext = true;
            }
        }
        return { ok: true, ...usage };
    }
    /**
     * `/temporary`: toggle "keep no Claude transcript" for the current dsh session. Registered here,
     * from the first init frame, because at apply() the commands service is not up yet and the
     * optional lookup returns nothing. The next process for the session starts with
     * --no-session-persistence; a live one is replaced by the spec change.
     */
    registerTemporaryCommand(commands) {
        if (this.bridged.has("temporary")) {
            return;
        }
        try {
            const dispose = commands.register({
                name: "temporary",
                description: serverText("temporaryCommand"),
                handler: ({ agent }) => {
                    const refused = this.notClaude(agent, "temporary");
                    if (refused) {
                        return refused;
                    }
                    const id = String(agent.id);
                    const on = !this.temporary.has(id);
                    if (on) {
                        this.temporary.add(id);
                    }
                    else {
                        this.temporary.delete(id);
                    }
                    return {
                        kind: "success",
                        text: serverText(on ? "temporaryOn" : "temporaryOff"),
                    };
                },
            });
            this.bridged.set("temporary", dispose);
        }
        catch (error) {
            this.log("warn", `/temporary not registered: ${errorText(error)}`);
        }
    }
    /**
     * `/ultracode [on|off|status]`: Claude Code's ultracode for this session, switched inside the
     * running process with `apply_flag_settings` and remembered for the next one. With no argument
     * it flips. dsh's command handler answers at once and cannot wait for the CLI, so the reply
     * says the request went out and `status` reports what the CLI read back: on, off, or that the
     * model does not offer it (the CLI answers `success` there too and changes nothing, probed on
     * 2.1.293 with haiku).
     */
    registerUltracodeCommand(commands) {
        if (this.bridged.has("ultracode")) {
            return;
        }
        try {
            const dispose = commands.register({
                name: "ultracode",
                description: serverText("ultracodeCommand"),
                input: { hint: serverText("ultracodeHint") },
                handler: ({ agent, rawInput }) => {
                    const refused = this.notClaude(agent, "ultracode");
                    if (refused) {
                        return refused;
                    }
                    const id = String(agent.id);
                    const word = rawInput.trim().toLowerCase();
                    const now = this.ultracode.get(id);
                    if (word === "status") {
                        return { kind: "success", text: ultracodeStatus(now) };
                    }
                    if (word !== "" && word !== "on" && word !== "off") {
                        return { kind: "error", text: serverText("ultracodeUsage") };
                    }
                    const on = word === "" ? !(now?.wanted ?? false) : word === "on";
                    this.ultracode.set(id, { wanted: on });
                    // One write at a time, each reading the map when it runs: two commands close together
                    // must not leave the earlier one's list on disk.
                    this.ultracodeSaved = this.ultracodeSaved
                        .then(() => writeJson(join(STATE_DIR, "ultracode.json"), wantedUltracode(this.ultracode)))
                        .catch(() => { });
                    const proc = this.processFor(id);
                    if (proc?.alive) {
                        void this.applyUltracode(proc, id);
                        return { kind: "success", text: serverText(on ? "ultracodeOn" : "ultracodeOff") };
                    }
                    const state = serverText(on ? "ultracodeStateOn" : "ultracodeStateOff");
                    return { kind: "success", text: serverText("ultracodeNext", { state }) };
                },
            });
            this.bridged.set("ultracode", dispose);
        }
        catch (error) {
            this.log("warn", `/ultracode not registered: ${errorText(error)}`);
        }
    }
    /**
     * Send a session's ultracode setting to its process and record what the CLI reads back. A
     * session nobody has set is left alone, so a process keeps whatever its own settings gave it.
     * Never throws: a refusal or a silent CLI leaves the setting unconfirmed, which `status` says.
     */
    async applyUltracode(proc, sessionId) {
        const state = this.ultracode.get(sessionId);
        if (state === undefined) {
            return;
        }
        const sent = await this.control(proc, { subtype: "apply_flag_settings", settings: { ultracode: state.wanted } }, 5000);
        const now = sent.ok ? await this.control(proc, { subtype: "get_settings" }, 5000) : sent;
        const read = now.ok ? appliedUltracode(now.response) : undefined;
        // A newer `/ultracode` may have landed while this one was out; its own call records it.
        if (this.ultracode.get(sessionId) !== state) {
            return;
        }
        if (read === undefined) {
            this.log("warn", `ultracode ${state.wanted ? "on" : "off"} not confirmed: ${now.ok ? "no answer shape" : now.error}`);
            return;
        }
        this.ultracode.set(sessionId, { wanted: state.wanted, confirmed: read });
    }
    /**
     * `/btw <question>` asks Claude a side question over the `side_question` control request, which is
     * answered off the transcript. The pending entry lands in the ring at once so the client bubble
     * can show the question with a spinner; the answer or error fills in when the control response
     * arrives. Fire and forget: the command returns before Claude answers.
     */
    /**
     * The live process behind a dsh session, whichever mount spawned it. The registry is shared by
     * every instance and keyed by provider, and `/btw` is registered once, on the main mount: a
     * session on an SSH box lives under that box's provider id, so the main mount's own key misses it.
     */
    /** The instance whose aside ring the route and the bubble read: the main mount, else this one. */
    asideOwner() {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        return g[ADAPTER_CURRENT]?.get("claude-code") ?? this;
    }
    /**
     * The session's live process, spawned again with `--resume` from its last turn's options when
     * the idle eviction (or a crash) took it, so a side question does not need a turn first. No
     * prompt is written: the process waits on stdin like any settled one. Undefined when this
     * mount never ran a turn for the session since dsh started, when a turn is running (the live
     * process answers then), or when the spawn fails; the failure is logged. `signal` stops a wait
     * in the memory gate; without one the wait gives up after REVIVE_WAIT_MS.
     */
    async revive(sessionId, signal) {
        const live = this.processFor(sessionId);
        // Taken for a side question or a compaction: that is use, as acquire() counts it, so the next
        // sweep does not end an idle process (a finished subagent's, idle after one minute) under it.
        if (live?.alive) {
            live.lastUsed = Date.now();
            return live;
        }
        const options = this.lastTurnOptions.get(sessionId);
        if (options === undefined) {
            return undefined;
        }
        try {
            const { proc, claimedBefore } = await this.acquire({
                ...options,
                // The access an old turn named says nothing about now: dsh answers, or it is read-only.
                messages: options.messages.filter((m) => accessModeOf([m]) === undefined),
                signal: signal ?? AbortSignal.timeout(REVIVE_WAIT_MS),
            });
            // No turn follows a revive, so nothing else would hand the process back to the spawn cap. A
            // claim a turn already held (this revive waited on its spawn) stays the turn's.
            if (proc && !claimedBefore) {
                proc.claimed = false;
            }
            return proc ?? undefined;
        }
        catch (error) {
            // A turn just took the process (a busy refusal while this revive waited on its spawn): the
            // side question is asked of that process as it is, not of one switched or respawned for it.
            // A busy one too, as revive's early return does: asides work mid-turn, and compactOnCli
            // refuses a busy or just-claimed process on its own.
            const taken = this.processFor(sessionId);
            if (taken?.alive) {
                return taken;
            }
            this.log("warn", `revive ${sessionId}: ${errorText(error)}`);
            return undefined;
        }
    }
    /** When the session's live Claude process started, in ms; undefined when none is alive. The
     *  Tasks tab lists only the session crons made since, as the earlier ones died with their process. */
    processStartedAt(sessionId) {
        const proc = this.processFor(sessionId);
        return proc?.alive ? proc.startedAt : undefined;
    }
    /** The live process for a session, by exact registry key, else by the `:sessionId` suffix so a session survives across mounts; undefined when none is alive. */
    processFor(sessionId) {
        const own = this.processes.get(registryKey(this.providerId, sessionId));
        if (own !== undefined) {
            return own;
        }
        for (const [key, proc] of this.processes) {
            if (key.endsWith(`:${sessionId}`)) {
                return proc;
            }
        }
        return undefined;
    }
    /**
     * The mount holding a live process for this session, or undefined. With two, the one whose
     * process is mid-turn (busy, claimed, parked or relaying), so a steer, a relay and the live turn
     * reach the loop that runs the turn; else the one still doing work no turn shows (`workingFor`: a
     * background task or a schedule kept when the session moved accounts), so the Tasks tab, its Stop
     * and its output reach that task; else the one the session's selected model names; else the
     * first found. The cheap half of `ownerFor`: a map walk, no session read. For a poll that only
     * reports on a live process (the steer card, once a second per open session) it is the whole
     * answer, and it spares the event-log snapshot `ownerFor` falls back to for a session with
     * nothing running.
     */
    ownerIfLive(sessionId) {
        return this.liveOwner(sessionId, true);
    }
    /** The live mount `ownerIfLive` picks, with the working-process preference only when `working`.
     *  Without it the answer is the mount whose loop runs the session's turns: the one mid-turn, else
     *  the selected model's. */
    liveOwner(sessionId, working) {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        const mounts = g[ADAPTER_CURRENT];
        const suffix = `:${sessionId}`;
        const live = [];
        for (const [key, proc] of this.processes) {
            if (!key.endsWith(suffix) || !proc.alive) {
                continue;
            }
            const mount = mounts?.get(key.slice(0, key.length - suffix.length));
            if (mount) {
                live.push({ mount, proc });
            }
        }
        if (live.length < 2) {
            return live[0]?.mount;
        }
        // Two mounts run the session (its turns moved to another account or box, and the old process
        // has not ended yet). One still in its turn owns the session until the turn ends.
        const midTurn = live.find(({ proc }) => loadState({
            busy: proc.busy,
            claimed: proc.claimed,
            parked: proc.parked !== undefined,
            relays: proc.relays.size,
            working: false,
        }) !== "idle");
        if (midTurn) {
            return midTurn.mount;
        }
        const busyWith = working
            ? live.find(({ mount, proc }) => mount.workingFor(sessionId, proc))
            : undefined;
        if (busyWith) {
            return busyWith.mount;
        }
        // Otherwise the selected provider's is the one its next turn uses. Only this case pays for the
        // session read, so the once-a-second poll stays a map walk.
        const provider = this.sessionProvider(sessionId);
        return (live.find(({ mount }) => mount.providerId === provider) ?? live[0])?.mount;
    }
    /**
     * The mount whose process the session's turns run on, for the permission mode: the one mid-turn,
     * else the selected model's, else what `ownerFor` answers. Unlike `ownerFor` it skips a process
     * kept on the old account for its background work, whose launch mode says nothing about the next
     * turn: answering from it showed its mode on the shield and sent a pick's live switch to it.
     */
    modeOwnerFor(sessionId) {
        return this.liveOwner(sessionId, false) ?? this.ownerFor(sessionId);
    }
    /** Whether any mount still runs a live Claude process for the session. */
    hasLiveProcess(sessionId) {
        const suffix = `:${sessionId}`;
        for (const [key, proc] of this.processes) {
            if (key.endsWith(suffix) && proc.alive) {
                return true;
            }
        }
        return false;
    }
    /**
     * The mount a session belongs to: the one whose live process it is (the selected model's when
     * two mounts run it), else the one its selected model names, else this one.
     *
     * The panel's routes are registered once, by the default mount, but a session on an SSH box's
     * model runs under that box's instance. A control request written from the wrong instance is
     * never answered. `resolveControl` only knows the waiters of the adapter whose stream loop reads
     * that process, so every route that asks a session's process something has to be dispatched
     * here first, or the panel reports "no live Claude process" for a session that has one.
     */
    ownerFor(sessionId) {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        return (this.ownerIfLive(sessionId) ??
            g[ADAPTER_CURRENT]?.get(this.sessionProvider(sessionId) ?? "") ??
            this);
    }
    /** Record a side question in the session's aside ring (evicting the oldest session when the ring is full) and send it to the CLI through the mount that owns the process; the answer or error is written back onto the ring. A blank `question` with a `quote` asks Claude to explain the passage; the ring keeps the blank. */
    askSideQuestion(sessionId, question, context, quote) {
        const q = question.trim();
        const entry = {
            id: `omc-${randomUUID()}`,
            question: q,
            pending: true,
            at: Date.now(),
        };
        if (quote !== undefined && quote !== "") {
            entry.quote = quote.slice(0, ASIDE_QUOTE_KEEP);
        }
        const ring = this.sideQuestions.get(sessionId) ?? [];
        ring.push(entry);
        if (!this.sideQuestions.has(sessionId) && this.sideQuestions.size >= ASIDE_MAX_SESSIONS) {
            // Map keeps insertion order, so the first key is the oldest session; evict it.
            const oldest = this.sideQuestions.keys().next().value;
            if (oldest !== undefined) {
                this.sideQuestions.delete(oldest);
            }
        }
        this.sideQuestions.set(sessionId, ring.slice(-ASIDE_KEEP));
        this.publishAsides(sessionId);
        // The ring lives on the main mount, but the control request has to be written and awaited by
        // the mount whose stream loop reads that process, else the reply resolves nobody's waiter.
        const owner = this.ownerFor(sessionId);
        // The ring keeps `q`, which is what the bubble and the Asides tab show. `context` (a diff, today)
        // is sent to the CLI and dropped: a persisted ring is not the place for a copy of the tree.
        // A blank question only arrives with a selected passage: Ask sent with nothing typed, "explain this".
        const ask = q === "" ? SELECTION_EXPLAIN : q;
        const asked = context === undefined || context === "" ? ask : `${ask}\n\n${context}`;
        const send = (proc) => owner.control(proc, { subtype: "side_question", question: asked, history: [] }, ASIDE_TIMEOUT_MS);
        // A live process is asked at once; an evicted one is respawned first, and the entry stays
        // pending while `--resume` loads.
        const live = owner.processFor(sessionId);
        // Fire and forget: the caller has its row already, and the answer lands on it.
        void (async () => {
            const proc = live?.alive ? live : await owner.revive(sessionId);
            const reply = proc?.alive
                ? await send(proc)
                : { ok: false, error: NO_PROCESS_FOR_ASIDE };
            entry.pending = false;
            if (!reply.ok) {
                entry.error = reply.error;
            }
            else {
                const text = asideAnswerText(reply.response);
                if (text === undefined) {
                    entry.error = "Claude gave no answer to the side question";
                }
                else {
                    entry.answer = text;
                }
            }
            this.persistAsides(sessionId);
        })();
    }
    /** Save (or clear, when the text is blank) an opening prompt for a session or for `default`. */
    setStarter(key, text) {
        if (text === undefined || text.trim() === "") {
            this.starters.delete(key);
        }
        else {
            this.starters.set(key, text);
        }
        void saveStarter(this.stateDir, key, text);
    }
    /** An answer or a dismissal changed a session's aside ring: save it, so it survives a restart,
     *  eviction or hot reload, and tell the session's tabs, whose own read is 30 s apart. */
    persistAsides(sessionId) {
        const ring = this.sideQuestions.get(sessionId);
        if (ring) {
            this.publishAsides(sessionId);
            void saveAsides(this.stateDir, sessionId, ring);
        }
    }
    /** Inline tool text unless the Settings switch, or failing that the config, asks for rows. */
    toolsInline() {
        if (this.toolMode !== undefined) {
            return this.toolMode === "inline";
        }
        if (this.config.toolsInline !== undefined) {
            return this.config.toolsInline;
        }
        return !this.rowsByDefault;
    }
    /**
     * Whether rows are the default on this dsh, when neither the Settings switch nor the config says.
     * True once the probe has passed: the text streams live between dsh's cards and the announced
     * rows survive a reload, so the plugin looks like every other provider in dsh. False until the
     * probe answers, so the first turns of a process never write rows a dsh cannot load. A
     * dsh that starts refusing the shape locks the probe and this falls back to inline on its own.
     */
    rowsByDefault = false;
    /** What the Settings switch shows: the mode in force, and whether rows are open to it at all. */
    async toolModeInfo() {
        return { mode: this.toolsInline() ? "inline" : "rows", rows: await rowsSupported() };
    }
    /** Set the mode on every mount at once, so a session on a box's model follows the same switch. */
    async setToolMode(mode) {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        for (const mount of g[ADAPTER_CURRENT]?.values() ?? [this]) {
            mount.toolMode = mode;
        }
        this.toolMode = mode;
        await saveToolMode(STATE_DIR, mode);
        return this.toolModeInfo();
    }
    /** The terminal-sync flag for the info route, surfaced to the panel's status line. */
    terminalSyncInfo() {
        return { enabled: this.terminalSync };
    }
    /** What the Settings switch shows beside its hint: the `spawn` key from the plugin config, which
     *  wins over the switch, and whether this platform runs a keeper. Fixed until dsh restarts. */
    spawnModeInfo() {
        return { configured: configuredSpawn(this.spawnSetting), keeper: this.platform !== "win32" };
    }
    /** Turn terminal sync on or off for every mount. Off stops each mount's watchers and drops any
     *  queued mirror; on lets the next sweep pick loaded sessions back up. */
    async setTerminalSync(enabled) {
        // The registry symbol is this plugin's own key on globalThis, typed here once
        const g = globalThis;
        // Always include this mount: at boot or in a test it may not be in the shared registry yet.
        const mounts = new Set([this, ...(g[ADAPTER_CURRENT]?.values() ?? [])]);
        for (const mount of mounts) {
            mount.terminalSync = enabled;
            if (!enabled) {
                for (const w of mount.watchers.values()) {
                    if (w.timer) {
                        clearTimeout(w.timer);
                    }
                    w.fw?.close();
                }
                mount.watchers.clear();
                mount.mirrors.clear();
                for (const s of mount.streaming.values()) {
                    s.done = true;
                    s.wake?.();
                }
                mount.streaming.clear();
            }
        }
        await saveTerminalSync(STATE_DIR, enabled);
        if (enabled) {
            void this.watchLoadedSessions();
        }
        return this.terminalSyncInfo();
    }
    /** What the /tune thinking selector shows: the budget this plugin last set for the session, or
     *  `undefined` when it has set none and the session runs on its own default. */
    thinkingInfo(sessionId) {
        return {
            tokens: this.thinkingBudgets.has(sessionId) ? this.thinkingBudgets.get(sessionId) : undefined,
        };
    }
    /**
     * Set a session's live thinking budget with a `set_max_thinking_tokens` control request: null keeps
     * the session default, 0 turns extended thinking off, any positive integer caps it. The CLI reads
     * stdin during a turn; between turns the line is queued and answered when the next turn opens. The
     * value is stored only after the process accepts it, since a dead process cannot apply it.
     */
    async setThinkingBudget(sessionId, tokens) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive) {
            return {
                ok: false,
                tokens,
                live: false,
                error: "no live Claude process for this session; send a prompt first",
            };
        }
        // 5 s: the CLI answers at once when it reads stdin; a longer wait would only stall the selector.
        const reply = await this.control(proc, { subtype: "set_max_thinking_tokens", max_thinking_tokens: tokens }, 5000);
        if (!reply.ok) {
            return { ok: false, tokens, live: true, error: reply.error };
        }
        this.thinkingBudgets.set(sessionId, tokens);
        return { ok: true, tokens, live: true };
    }
    /** Register the /btw command that asks Claude a quick side question without interrupting the turn; a no-op once that command is already bridged. */
    registerAsideCommand(commands) {
        if (this.bridged.has("btw")) {
            return;
        }
        try {
            const dispose = commands.register({
                name: "btw",
                description: serverText("btwCommand"),
                input: { hint: serverText("btwHint") },
                handler: ({ agent, rawInput }) => {
                    const refused = this.notClaude(agent, "btw");
                    if (refused) {
                        return refused;
                    }
                    const question = rawInput.trim();
                    if (!question) {
                        return { kind: "error", text: serverText("btwUsage") };
                    }
                    this.askSideQuestion(String(agent.id), question);
                    return {
                        kind: "success",
                        text: serverText("btwSent"),
                    };
                },
            });
            this.bridged.set("btw", dispose);
        }
        catch (error) {
            this.log("warn", `/btw not registered: ${errorText(error)}`);
        }
    }
    /** Subagent sessions a wake reached through their parent a moment ago, shared by every adapter
     *  instance in the process (dsh can mount the plugin twice at boot, and each instance adopts the
     *  same keeper). The direct wake is deduplicated by the turn it opens at once (`proc.busy`); this
     *  one resolves the parent and cold-resumes the child first, so two wakes in the same moment would
     *  both get through without it. */
    static wokeThroughParent = new Set();
    /** Two boots closer than this are a crash loop, not a restart. */
    static BOOT_BACKOFF_MS = 60_000;
    /**
     * After a dsh restart, sessions that had a turn running get a prompt to continue, so the user
     * does not have to come back and poke each one. Sessions with a live (adopted) process are a
     * hot reload, not a restart, and are left alone.
     */
    async resumeInterrupted(path = join(this.stateDir, "busy.json")) {
        const log = join(dirname(path), "resume.log"); // beside the busy file, so tests stay in tmp
        if (!this.config.resumeAfterRestart) {
            await this.pickingUp;
            await this.busyAtBoot(); // read before the file is cleared: `restoreWaitingIn` asks next
            const left = await takeInterrupted(path);
            // A session still running or cut keeps its mark, so a second restart finds it.
            for (const id of left) {
                const proc = this.processes.get(registryKey(this.providerId, id));
                if (this.foreignSessions.has(id) || proc?.busy || proc?.cutTurn) {
                    await markBusy(id, true, path);
                }
            }
            await trace(log, `boot: resumeAfterRestart off; left ${JSON.stringify(left)}`);
            return [];
        }
        // Backoff: a boot within a minute of the previous one is a crash loop (14 in a row on
        // 2026-09-05, from a throw in the nudged turn). Leave the busy file alone so a later healthy
        // boot still resumes, and do not nudge now.
        const since = await noteBoot(join(dirname(path), "boot.json"));
        if (since !== undefined && since < ClaudeCodeAdapter.BOOT_BACKOFF_MS) {
            await trace(log, `boot: backoff, previous boot ${since}ms ago; nudge skipped`);
            return [];
        }
        await this.pickingUp;
        const ids = await takeInterrupted(path);
        await trace(log, `boot: interrupted=${JSON.stringify(ids)} live=${JSON.stringify([...this.processes.keys()])}`);
        // Subagents first, so a parent's notice can name the ones continued through it.
        const isChild = new Map();
        for (const id of ids) {
            isChild.set(id, (await this.subagentLink(id)) !== undefined);
        }
        const ordered = ids.toSorted((a, b) => Number(isChild.get(b)) - Number(isChild.get(a)));
        for (const id of ordered) {
            // The other dsh on this box runs this session's keeper or hold: the turn is alive there, and
            // the nudge is that dsh's to send. Put back for its own boot (#241 review).
            if (this.foreignSessions.has(id)) {
                await markBusy(id, true, path);
                await trace(log, `skip ${id}: another dsh's keeper`);
                continue;
            }
            const proc = this.processes.get(registryKey(this.providerId, id));
            if (proc) {
                // A hot reload, or the user already typed since boot: the turn is live, keep it tracked. So
                // is a cut one whose wake is still to come: another restart before it must find the mark.
                if (proc.busy || proc.cutTurn) {
                    await markBusy(id, true, path);
                }
                await trace(log, `skip ${id}: process live (busy=${proc.busy})`);
                continue;
            }
            try {
                // No session here to wake (another dsh's, whose keeper has ended): put it back so the dsh
                // that owns it still sends its nudge at its own boot (#241 round two).
                if (!(await this.wake(id, undefined, RESTART_TEXT))) {
                    await markBusy(id, true, path);
                    await trace(log, `kept ${id}: no session here to wake`);
                    continue;
                }
                await trace(log, `nudged ${id}`);
            }
            catch (error) {
                await trace(log, `nudge ${id} failed: ${errorText(error)}`);
            }
        }
        return ids;
    }
    /** Node's spawn, or dsh's subprocess seam when configured and mounted. */
    /** Where a session's keeper lives: one directory per provider id and dsh session. */
    keeperDir(sessionId) {
        const h = createHash("sha256").update(registryKey(this.providerId, sessionId)).digest("hex");
        return join(this.stateDir, "keepers", h.slice(0, 16));
    }
    /**
     * What this instance adds to a local Claude's environment: its config dir when it has one, this
     * box's panel login as CLAUDE_CODE_OAUTH_TOKEN for the default instance (a second instance keeps
     * its own login, which is what a second instance is for), isolate's set when the spec says so,
     * and the variable that turns its own instruction files off. `instructionEnv` comes off the spec like
     * `isolate`: the environment is fixed at spawn, so the caller reads the decision and the key off
     * one snapshot.
     */
    localEnvOverride(firstParty = this.proxyFirstParty, window, routed = false, isolate = this.config.isolate, instructionEnv) {
        const over = {};
        // Only a dir the CLI would not pick by itself (cliEnvFor's rule). Handed even `~/.claude`, the
        // CLI looks for its macOS Keychain login under `Claude Code-credentials-<hash>`, misses the
        // plain entry `claude auth login` wrote, and every turn ends "Not logged in" while Boxes,
        // reading the plain entry, shows the box logged in (#328).
        if ((this.config.configDir || this.config.ownTranscripts) && !isCliHome(this.claudeHome)) {
            over.CLAUDE_CONFIG_DIR = this.claudeHome;
            // The mirror links the real dir's files, but a Keychain login has no file to link: point
            // the CLI's credential store back at the real dir. Its token refreshes land there too,
            // where a write through the mirror would replace the link with a copy.
            if (this.claudeHome !== this.realClaudeHome) {
                over[SECURE_STORAGE_ENV] = secureStorageDir(this.realClaudeHome);
            }
        }
        const token = this.providerId === "claude-code" ? readSshToken(STATE_DIR, THIS_BOX) : undefined;
        // Not to a router: the token is the Claude account's, and an endpoint that is not Anthropic
        // has no business holding it. The CLI falls back to whatever the router's settings give it.
        if (token && !routed) {
            over.CLAUDE_CODE_OAUTH_TOKEN = token;
        }
        // The bridge key for the `${KEY_ENV}` the `--mcp-config` argument names. Every local spawn
        // gets it, bridged or not: one that passes no bridge never reads it.
        if (this.mcp) {
            over[KEY_ENV] = this.mcp.key;
        }
        // Claude Code 2.1.274 believes a native-1M model holds 200,000 when ANTHROPIC_BASE_URL names
        // any host but api.anthropic.com, and with that guess it either caps the session there (Opus 5,
        // Sonnet 5) or stops compacting altogether (Fable). This is the CLI's own flag for "the proxy
        // is Anthropic"; it changes nothing when no base URL is set. A session's spawner passes its
        // spec's `firstParty`, so the env and the spec that keys the process are one snapshot: the
        // field alone could be flipped by another session's `prepare()` between the two reads, and a
        // process whose spec says one thing and whose env says the other never gets replaced.
        if (firstParty) {
            over[FIRST_PARTY_FLAG] = "1";
        }
        // A window the spec carries (`ClaudeProcessSpec.window`) is told to the CLI both ways it
        // listens: the first sets the size of a model it has never heard of, the second caps one it
        // knows. Measured on 2.1.322 with `get_context_usage`: `sonnet` behind a router reads
        // 1,000,000 with neither, and the number given with the second; an unknown id reads 200,000
        // with neither and the number given with the first.
        // A stated 200K or smaller also turns off the CLI's 1M guess for ids it does not know
        // (`windowEnvPairs`).
        Object.assign(over, Object.fromEntries(windowEnvPairs(window)));
        if (isolate) {
            Object.assign(over, ISOLATED_ENV);
        }
        if (instructionEnv) {
            Object.assign(over, instructionEnv);
        }
        return Object.keys(over).length === 0 ? undefined : over;
    }
    /** Masks the secrets this plugin itself puts in a Claude's environment, which dsh's own does not
     *  hold. Looked up on every use: the bridge starts after the constructor, and a login can change
     *  while a session runs. Every box's token counts, since a workspace on an SSH box runs under the
     *  default mount with that box's login. */
    maskHanded(text) {
        let out = this.mcp?.key ? text.replaceAll(this.mcp.key, `[redacted:${KEY_ENV}]`) : text;
        for (const token of knownSshTokens(STATE_DIR)) {
            out = out.replaceAll(token, "[redacted:CLAUDE_CODE_OAUTH_TOKEN]");
        }
        return out;
    }
    /** What a `claude` started on `host` is handed: the box's panel login, withheld from a turn
     *  proven to go to a router there (as `localEnvOverride` does here), and the spec's window. */
    farEnv(host, routed, window) {
        return { token: routed ? undefined : readSshToken(STATE_DIR, host), window };
    }
    /** The child env a keeper hands Claude: dsh's environment plus the plugin's additions. */
    keeperEnv(firstParty, window, routed, isolate, instructionEnv) {
        return childEnv(process.env, this.localEnvOverride(firstParty, window, routed, isolate, instructionEnv));
    }
    /** What a keeper on this machine is told to run. Writes the prompt file the arguments may name. */
    keeperStart(sessionId, spec, command, args, cwd) {
        return {
            command,
            args: promptArgsFor(args, PROMPT_FILES, spec.instructionEnv !== undefined),
            cwd,
            env: this.keeperEnv(spec.firstParty === true, spec.window, spec.routed === true, spec.isolate === true, spec.instructionEnv),
            sessionId,
            procSpec: spec,
            owner: this.keeperOwner,
            orphanMs: orphanMsFor(this.config.processIdleMs),
        };
    }
    /** Spawner for one session: keeper mode needs the session to place and name the keeper. A spec
     *  with `child` set runs as dsh's child whatever the switch says now: the spec is the decision
     *  `prepare` made for this process. */
    spawnerFor(sessionId, spec) {
        const firstParty = spec.firstParty === true;
        if (spec.child || !sessionId) {
            return this.spawner(firstParty, spec.child, spec.window, spec.routed === true, spec.isolate === true, spec.instructionEnv);
        }
        const boxHost = this.config.sshHost;
        if (boxHost) {
            return (command, args, cwd) => this.holdOn(boxHost, remoteCwdFor(boxHost, cwd), sessionId, spec, command, args);
        }
        return (command, args, cwd) => {
            // A remote-workspace session runs the far `claude` over SSH: held there, like an SSH box's,
            // rather than under a local keeper that would launch claude in the empty placeholder dir.
            const ws = remoteWorkspaceFor(cwd);
            // The far box runs its own `claude`: name it as configured, never this box's absolute path.
            if (ws) {
                return this.holdOn(ws.host, ws.remoteCwd, sessionId, spec, this.configuredCommand, args);
            }
            // One directory per spawn: a respawn must never share a socket, keeper.json or keeper.log
            // with the keeper it replaces (2026-09-06: a shared directory let a dying keeper answer the
            // new attach, and a boot read the wrong keeper.json and dropped the live one).
            const stamp = Date.now().toString(36);
            const dir = `${this.keeperDir(sessionId)}-${stamp}`;
            const unit = `omc-keeper-${basename(dir)}`;
            const slice = this.keeperSlice(sessionId);
            const start = new AbortController();
            const handle = lazyHandle(spawnKeeper(dir, this.keeperStart(sessionId, spec, command, args, cwd), (argv, onGone) => launchKeeper(argv, unit, slice, onGone), KEEPER_START_MS, start.signal), () => start.abort());
            return dropWhenOver(handle, dir, this.stateDir);
        };
    }
    /**
     * Start the far `claude` in a hold on `host` (see hold.ts) and attach to it. The record is what a
     * restart reattaches from, so it is written before the first byte is read; a failed start ends the
     * handle through its stderr and exit, as a local spawn error would.
     */
    holdOn(host, cwd, sessionId, spec, command, args) {
        const holdId = holdName(this.providerId, sessionId);
        const run = this.runnerFor(host);
        const record = {
            sessionId,
            host,
            name: holdId,
            command,
            args,
            cwd,
            procSpec: spec,
            offset: 0,
            ahead: [],
            unsent: [],
            prompted: false,
            startedAt: Date.now(),
        };
        if (this.keeperOwner) {
            record.owner = this.keeperOwner;
        }
        const far = this.farEnv(host, spec.routed, spec.window);
        // Set by a Stop that comes before the box has answered; the session may have a newer hold by the
        // time this one does, whose record must stay.
        let calledOff = false;
        const started = new Promise((resolve, reject) => {
            const s = run(holdStartScript(holdId, cwd, command, args, far));
            let out = "";
            let err = "";
            s.stdin.end(farTokenLine(far));
            s.stdout.on("data", (d) => (out += String(d)));
            s.stderr.on("data", (d) => (err += String(d)));
            // Fire and forget: the executor settles `started` from the far side's answer.
            void (async () => {
                const o = await s.done;
                if (o.exitCode !== 0 || !out.includes(READY_MARK)) {
                    reject(new Error(`hold start on ${host} failed (${o.exitCode}): ${err.trim() || out.trim()}`));
                    return;
                }
                if (!calledOff) {
                    this.keepHold(sessionId, record);
                }
                resolve(this.attachHold(run, record));
            })();
        });
        return lazyHandle(started, () => {
            calledOff = true;
        });
    }
    /** What runs a hold's scripts on `host`: ssh. A field so a test can play the box. */
    runnerFor = sshRunner;
    /** Write a hold's record under `key`. A failure (a full disk here) is logged: unhandled, it would
     *  end dsh, and all it costs is a line shown or sent again after a restart. */
    keepHold(key, record) {
        saveHold(this.stateDir, key, record).catch((cause) => this.log("warn", `holds.json: ${errorText(cause)}`));
    }
    /** Attach to a hold and keep its record current: at once for a message to Claude, which a box out
     *  of reach leaves nowhere else, and at most once a second for the rest. */
    attachHold(run, record) {
        let saveTimer;
        let exited = false;
        const saveSoon = () => {
            if (saveTimer || record.ending || exited) {
                return;
            }
            saveTimer = setTimeout(() => {
                saveTimer = undefined;
                this.keepHold(record.sessionId, record);
            }, 1000);
            saveTimer.unref();
        };
        const hold = holdHandle(run, record.name, record, (position) => {
            Object.assign(record, position);
            saveSoon();
        }, (signal) => {
            exited = true;
            clearTimeout(saveTimer);
            const key = record.ending ? record.name : record.sessionId;
            void dropHold(this.stateDir, key, record.name);
            if (signal === UNREACHED) {
                void trace(join(this.stateDir, "resume.log"), `gave up ending hold ${record.name} on ${record.host}: not reached for 7 days`);
                return;
            }
            // Our own dir on the box, after the exit line: the log of a live cli is never touched.
            const c = run(holdCleanScript(record.name));
            c.stdin.end();
            c.stdout.on("data", () => { });
            c.stderr.on("data", () => { });
        }, record, (added) => (added ? this.keepHold(record.sessionId, record) : saveSoon()));
        return {
            ...hold,
            terminate: () => {
                const first = !record.ending && !exited;
                hold.terminate();
                // On file as well: the kill can wait hours for the network, and past a restart.
                if (first) {
                    clearTimeout(saveTimer);
                    this.keepHold(record.name, record);
                    void dropHold(this.stateDir, record.sessionId, record.name);
                }
            },
        };
    }
    /**
     * At boot, reattach to the holds this instance left on SSH boxes. A hold whose cli has ended
     * delivers its exit line at once and drops itself; one still running is registered like an
     * adopted keeper, with the same wake and bridge reconnect.
     */
    async adoptHolds() {
        // In every mode, not only keeper: a hold left from before the switch went off still runs on its
        // box, and adopting it lets its next turn respawn it as a child and the idle reaper end it.
        const all = await loadHolds(this.stateDir);
        const interrupted = await this.busyAtBoot();
        for (const [sessionId, raw] of Object.entries(all)) {
            const record = asHoldRecord(raw);
            if (!record || (record.ending ? record.name : record.sessionId) !== sessionId) {
                await trace(join(this.stateDir, "resume.log"), `dropping unreadable hold for ${sessionId}`);
                void dropHold(this.stateDir, sessionId);
                continue;
            }
            // The other dsh on this box holds it, and its boot nudge is that dsh's to send.
            if (!ownsKeeper(this.keeperOwner, record.owner)) {
                this.foreignSessions.add(record.sessionId);
                continue;
            }
            if (record.ending) {
                await trace(join(this.stateDir, "resume.log"), `still ending hold ${record.name} for ${record.sessionId} on ${record.host}`);
                const ending = this.attachHold(this.runnerFor(record.host), record);
                ending.stdout.resume();
                ending.stderr.resume();
                ending.terminate();
                continue;
            }
            // An untagged hold takes ours now; attachHold saves this record as its offset moves.
            if (!record.owner && this.keeperOwner) {
                record.owner = this.keeperOwner;
            }
            const key2 = registryKey(this.providerId, sessionId);
            const kept = this.processes.get(key2);
            // A hot reload: the process is already ours. The reload may have turned the switch on.
            if (kept) {
                kept.heldForResume &&= !this.config.resumeAfterRestart;
                continue;
            }
            // The scope ended during the pass: the instance mounted next adopts it, or the next dsh.
            if (!this.scopeActive()) {
                return;
            }
            const run = this.runnerFor(record.host);
            const handed = promptHanded(record);
            const proc = new ClaudeProcess({
                args: record.args,
                cwd: record.cwd,
                spec: record.procSpec,
                command: record.command,
                spawner: () => this.attachHold(run, record),
                onExit: (p) => this.processExited(sessionId, key2, p),
            });
            proc.cutPromptHanded = handed;
            proc.key = specKey(record.procSpec);
            proc.resuming = true;
            this.adoptedTrust(sessionId, record.procSpec);
            this.carryTotals(proc, sessionId);
            void this.seedSchedules(proc, { sshHost: record.host }, record.startedAt);
            // Before the hook: the replay reaches it.
            proc.heldForResume = !this.config.resumeAfterRestart && interrupted.has(sessionId);
            proc.onIdleResult = () => this.wake(sessionId, proc);
            this.hookProcess(proc, sessionId);
            this.processes.set(key2, proc);
            this.publishProcesses();
            // Again on a reattach: the CLI re-applies the preference, and a keeper left by an older
            // plugin never had one.
            void this.sendInitialize(proc);
            await trace(join(this.stateDir, "resume.log"), `adopted hold ${record.name} for ${sessionId} on ${record.host} (offset ${record.offset})`);
            setTimeout(() => void this.reconnectBridge(proc, sessionId), 1500).unref();
            this.reattachWake(proc, sessionId, interrupted);
        }
    }
    /** Whether a keeper directory with a spec and no record belongs to a keeper still coming up:
     *  another dsh's, or one a process of this dsh waits for (a hot reload during its start), or the
     *  server of this same profile (`keeperHolder`). One of a dsh that is gone is not: nobody would send its Claude the prompt. */
    async isStarting(dir, spec) {
        const awaited = !ownsKeeper(this.keeperOwner, spec.owner) ||
            keeperHolder(dir) !== undefined ||
            this.processes.get(registryKey(this.providerId, spec.sessionId))?.starting === true;
        if (!awaited) {
            return false;
        }
        const written = await stat(join(dir, "spec.json")).catch(() => undefined);
        return written !== undefined && Date.now() - written.mtimeMs < KEEPER_START_MS;
    }
    /**
     * At boot, reattach to keepers whose Claude process is still alive (a dsh restart left them
     * running) and register them as this instance's processes. One with output waiting gets a
     * drain turn so what Claude did during the gap shows up without anyone typing. `only` limits the
     * pass to those keeper directories (a retry of ones left to another dsh). Returns the directories
     * left because another live dsh holds them, and on a full pass looks at those again for a minute,
     * in case the holder was a dsh still shutting down for a restart.
     */
    async adoptKeepers(only) {
        if (only) {
            return this.adoptPass(only);
        }
        let release;
        const promise = new Promise((done) => {
            release = done;
        });
        this.pickingUp = promise;
        /** Let waiting turns and the restart notices go; a second call changes nothing. */
        const picked = () => {
            if (this.pickingUp === promise) {
                this.pickingUp = undefined;
            }
            release?.();
        };
        try {
            return await this.adoptPass(undefined, picked);
        }
        finally {
            picked();
        }
    }
    /** The pass itself. `picked` runs once only folders of ended Claudes are left: a busy day leaves
     *  hundreds, and clearing them can take a minute on a loaded computer. */
    async adoptPass(only, picked) {
        const left = new Set();
        const interrupted = await this.busyAtBoot();
        // In every mode, not only keeper: a keeper left from before the switch went off is still running
        // Claude, and adopting it lets its next turn respawn it as a child (the spec key differs) and the
        // idle reaper end it. Returning early here, as this did, left it running with nobody attached.
        const root = join(this.stateDir, "keepers");
        let dirs;
        if (only) {
            dirs = [...only].filter((dir) => existsSync(dir));
        }
        else {
            try {
                dirs = (await readdir(root)).map((d) => join(root, d));
            }
            catch {
                return left;
            }
        }
        // Newest keeper first, so when a session has more than one alive (a respawn raced a
        // shutdown) the current one is adopted and the older one is retired below. The ended ones come
        // after all others; one without a record may be starting and one whose Claude outlived it still
        // has to be stopped, so neither counts as ended.
        const found = dirs.map((dir) => {
            const info = readKeeperInfo(dir);
            return {
                dir,
                startedAt: info?.startedAt ?? 0,
                ended: info !== undefined && !pidAlive(info.pid) && !pidAlive(info.claudePid),
            };
        });
        found.sort((a, b) => Number(a.ended) - Number(b.ended) || b.startedAt - a.startedAt);
        // Sessions adopted by this pass. Only a keeper older than one of these is retired: a process
        // already in the registry before the pass is a hot reload's, attached to its keeper right now.
        const adoptedNow = new Set();
        for (const { dir, ended } of found) {
            if (ended) {
                picked?.();
            }
            const info = readKeeperInfo(dir);
            const spec = readKeeperSpec(dir);
            // Still starting, for another dsh or for this one before a hot reload: it has a spec and no
            // record yet. Without its spec it could not come up.
            if (!info && spec && (await this.isStarting(dir, spec))) {
                // Looked at again, in case the dsh that waits for it is one shutting down.
                if (keeperHolder(dir) !== undefined) {
                    left.add(dir);
                }
                continue;
            }
            if (!info ||
                !spec ||
                info.exit ||
                !pidAlive(info.pid) ||
                !pidAlive(info.claudePid) ||
                !spec.procSpec) {
                // Say why before the evidence goes: the 2026-09-06 00:00 restart lost a keeper that had
                // survived four, and nothing recorded whether Claude exited, was killed, or the keeper died.
                let orphanKilled = false;
                if (info && !pidAlive(info.pid) && pidAlive(info.claudePid)) {
                    try {
                        process.kill(info.claudePid, "SIGTERM");
                    }
                    catch {
                        // Already gone.
                    }
                    setTimeout(() => {
                        try {
                            process.kill(info.claudePid, "SIGKILL");
                        }
                        catch {
                            // The SIGTERM was enough.
                        }
                    }, 3000).unref();
                    orphanKilled = true;
                }
                await dropEndedKeeper(dir, this.stateDir, orphanKilled);
                continue;
            }
            // Another dsh on this box started it and may be attached to it right now: leave it, and its
            // session's boot nudge with it. Its own dsh adopts it, or keeper.ts ends it once nobody has
            // been attached for a while.
            if (!ownsKeeper(this.keeperOwner, spec.owner)) {
                this.foreignSessions.add(spec.sessionId);
                continue;
            }
            // A keeper an older plugin started has no tag. Adopting it is the moment to give it ours, or
            // the other dsh reads it as anyone's until the session respawns. The keeper reads spec.json
            // only at start, so this changes nothing it does.
            if (!spec.owner && this.keeperOwner) 
            // writeJson renames a temp file into place, so a second dsh booting at the same moment never
            // reads a half-written spec and drops a live keeper's directory as unreadable.
            {
                await writeJson(join(dir, "spec.json"), { ...spec, owner: this.keeperOwner }).catch(() => { });
            }
            // Another live dsh process is attached to it: the server this profile runs, while this is a
            // second process booting the same profile (`dsh web --help` does). The keeper takes whoever
            // connects last, so attaching here cut the server's running turns off (2026-11-14 01:34).
            // The owner tag cannot tell the two apart; the attached process can.
            const holder = keeperHolder(dir);
            if (holder !== undefined) {
                this.foreignSessions.add(spec.sessionId);
                left.add(dir);
                if (!only) {
                    await trace(join(this.stateDir, "resume.log"), `left keeper ${basename(dir)} for ${spec.sessionId}: dsh pid ${holder} is attached to it`);
                }
                continue;
            }
            // Its holder is gone since the pass that left it: the session is ours again.
            if (only) {
                this.foreignSessions.delete(spec.sessionId);
            }
            const procSpec = spec.procSpec;
            const key2 = registryKey(this.providerId, spec.sessionId);
            if (this.processes.has(key2) && !adoptedNow.has(spec.sessionId)) {
                // A hot reload: the registry lives on globalThis, so the previous instance's process for
                // this session is still registered and still reading this keeper, maybe mid-turn. Killing
                // its Claude here as an "older keeper" ended the running turn (2026-11-12 23:43, a profile
                // edit: "claude exited -1: no output"). A keeper nobody attaches to ends itself after
                // `orphanMs`, so one that really is stale still goes.
                await trace(join(this.stateDir, "resume.log"), `kept keeper ${basename(dir)} for ${spec.sessionId}: its process outlived a hot reload`);
                // Its hooks still point at the instance that spawned it; this one is the live one now.
                const kept = this.processes.get(key2);
                if (kept) {
                    kept.onIdleResult = () => this.wake(spec.sessionId, kept);
                    kept.heldForResume &&= !this.config.resumeAfterRestart; // the reload may have turned it on
                    this.hookProcess(kept, spec.sessionId);
                }
                continue;
            }
            if (this.processes.has(key2)) {
                // An older keeper for a session adopted a moment ago: nobody will attach to it again.
                try {
                    process.kill(info.claudePid, "SIGKILL");
                }
                catch {
                    // Already gone.
                }
                await trace(join(this.stateDir, "resume.log"), `retiring older keeper ${basename(dir)} for ${spec.sessionId} (claude pid ${info.claudePid} killed)`);
                await rm(dir, { recursive: true, force: true }).catch(() => { });
                continue;
            }
            const proc = new ClaudeProcess({
                args: spec.args,
                cwd: spec.cwd,
                spec: procSpec,
                command: spec.command,
                spawner: () => dropWhenOver(lazyHandle(attachKeeper(dir, 5000)), dir, this.stateDir),
                onExit: (p) => this.processExited(spec.sessionId, key2, p),
            });
            proc.cutPromptHanded = info.prompted;
            proc.unheard = info.unheard;
            proc.key = specKey(procSpec);
            proc.resuming = true;
            this.adoptedTrust(spec.sessionId, procSpec);
            if (info.startedAt > 0) {
                proc.startedAt = info.startedAt;
            }
            this.carryTotals(proc, spec.sessionId);
            void this.seedSchedules(proc, {}, proc.startedAt);
            // Before the hook: the replay reaches it.
            proc.heldForResume = !this.config.resumeAfterRestart && interrupted.has(spec.sessionId);
            proc.onIdleResult = () => this.wake(spec.sessionId, proc);
            this.hookProcess(proc, spec.sessionId);
            this.processes.set(key2, proc);
            // The pass goes on after its scope ended: a turn may wait on it for this very process, and
            // would start a second Claude without it.
            if (this.leftAlone()) {
                proc.holdOpen(false);
            }
            this.publishProcesses();
            adoptedNow.add(spec.sessionId);
            void this.sendInitialize(proc);
            await trace(join(this.stateDir, "resume.log"), `adopted keeper ${basename(dir)} for ${spec.sessionId} (claude pid ${info.claudePid})`);
            // Anything Claude wrote while dsh was away sits in the keeper's buffer and now in our queue;
            // a wake opens a dsh turn that reads it out. The CLI's `dsh` server still points at the
            // bridge URL, which answers again once dsh has the session's agent; reconnectBridge asks the
            // CLI to reconnect only then, and otherwise leaves it owed to the next turn.
            setTimeout(() => void this.reconnectBridge(proc, spec.sessionId), 1500).unref();
            // The first look at 1.5 s found dsh's agent scope still inactive (2026-09-05 23:53: the
            // reply Claude wrote during the restart sat in the queue until the next typed prompt), so
            // keep looking for a minute and stop at the first wake that opened a turn.
            this.reattachWake(proc, spec.sessionId, interrupted);
        }
        if (!only && left.size > 0) {
            void this.readoptLeft(left);
        }
        return left;
    }
    /** Every `everyMs` for `tries` looks, adopt the keepers a boot pass left to another live dsh once
     *  that dsh has exited: a restart whose old server was still shutting down when this one booted.
     *  Stops when this instance's scope is disposed, so a short-lived second dsh (`dsh web --help`)
     *  never comes back for them. Keepers whose holder outlives the minute stay theirs. */
    async readoptLeft(left, everyMs = 5000, tries = 12) {
        let pending = left;
        for (let i = 0; i < tries && pending.size > 0; i++) {
            await sleep(everyMs, undefined, { ref: false });
            if (!this.scopeActive()) {
                return;
            }
            pending = await this.adoptKeepers(pending);
        }
    }
    /** Claude outlived dsh and has written nothing since: what was cut may be a notice that dsh had
     *  queued and not started. Answers whether one was there and runs now. */
    async startWaiting(proc, sessionId) {
        if (!proc.alive || proc.busy || !this.scopeActive()) {
            return false;
        }
        const found = await this.agentFor(sessionId);
        const started = found !== undefined && !proc.busy && startQueuedNotice(found.agent);
        if (started) {
            this.markWaiting(sessionId);
        }
        return started;
    }
    /** Mark a session whose notice was just sent, as its turn will: dsh can go down before that turn
     *  starts, and then only the mark makes the next dsh look at the session again. */
    markWaiting(sessionId) {
        markBusy(sessionId, true, join(this.stateDir, "busy.json")).catch((cause) => this.log("warn", `busy.json: ${errorText(cause)}`));
    }
    /** Take a session's mark out of the busy file: no turn of it is running. */
    markIdle(sessionId) {
        markBusy(sessionId, false, join(this.stateDir, "busy.json")).catch((cause) => this.log("warn", `busy.json: ${errorText(cause)}`));
    }
    /** The busy file as this instance's first adoption found it, read once and kept. The boot resume
     *  takes the file at 10 s, while `readoptLeft` keeps adopting for a minute; a fresh read on a
     *  later pass would find it empty and leave a turn that was running at shutdown un-woken. */
    busyAtBoot() {
        this.bootBusy ??= peekInterrupted(join(this.stateDir, "busy.json")).then((ids) => new Set(ids));
        return this.bootBusy;
    }
    bootBusy;
    /** After a boot reattach: a session whose turn was running when the last dsh went down (its busy
     *  mark is still set) is woken with the reconnect notice to show what it did meanwhile, or with
     *  the restart notice when its Claude never got the prompt. One whose
     *  turn had ended, by a Stop, an abort or on its own, gets no "continue": a wake here opened a
     *  turn nobody asked for (2026-11-16: a subagent its parent had interrupted resumed its cancelled
     *  task). A reply Claude finished on its own in the gap (a background task done, answered) is
     *  still shown, with the background-task notice the live `onIdleResult` wake sends: that wake
     *  also fires on the replay, but before dsh's agent is up, and does not retry. Anything else it
     *  queued is read by the next turn. `interrupted` is read before the boot resume clears the file. */
    reattachWake(proc, sessionId, interrupted) {
        const cut = interrupted.has(sessionId);
        if (cut) {
            proc.cutTurn = true;
            proc.turnOpen = true; // a quiet command in it must not read as idle to the reaper
        }
        if (cut && !this.config.resumeAfterRestart) {
            void trace(join(this.stateDir, "resume.log"), `reattached ${sessionId}: resumeAfterRestart off, left waiting`);
            return;
        }
        if (cut) {
            const drained = proc.unheard
                ? this.drainAdopted(proc, sessionId, undefined, undefined, RESTART_TEXT, () => true, 0)
                : this.drainAdopted(proc, sessionId, undefined, undefined, undefined, undefined, 0);
            this.reattaching.set(sessionId, drained.then((woke) => woke || this.startWaiting(proc, sessionId)));
            return;
        }
        void trace(join(this.stateDir, "resume.log"), `reattached ${sessionId}: no turn was running at shutdown, waking only for a reply of its own`);
        void this.drainAdopted(proc, sessionId, undefined, undefined, WAKE_TEXT, () => proc.hasIdleReply());
    }
    /**
     * dsh threw a session's waiting messages away. When it did so because it is closing the session's
     * agent, on its way down or to unload it, write down which, for the next load. A row a person
     * deleted, or a cancel that means the queue too, finds the agent open and stays thrown away. A
     * steer Claude was handed already is not waiting, and this plugin's own notices are said anew.
     *
     * Messages behind a running turn or a compaction would have run by themselves. Behind a Stop
     * they would not: those are `parked`, and go back without starting anything.
     */
    keepWaiting(sessionId, seq) {
        try {
            const agent = this.ctx.agents.get(asSessionId(sessionId));
            const proc = this.processes.get(registryKey(this.providerId, sessionId));
            // Another provider's session: its mount, if it is ours at all, writes this down.
            if (!agent?.lifetimeSignal?.aborted ||
                (!proc && this.sessionProvider(sessionId) !== this.providerId)) {
                return;
            }
            const running = proc?.compacting === true ||
                (agent.status === "running" && !this.turnSignals.get(sessionId)?.aborted);
            const events = this.ctx.sessions.get(asSessionId(sessionId))?.snapshotEvents() ?? [];
            const ids = canceledMessages(events).flatMap(({ message, seq: at }) => at === seq &&
                (!isOwnSource(message.source) || isLostJobsText(textOf(message.content))) &&
                !proc?.sent.has(steerKey(message) ?? "")
                ? [String(message.id)]
                : []);
            if (ids.length > 0) {
                noteWaiting(this.stateDir, sessionId, ids, !running);
            }
        }
        catch (error) {
            this.log("warn", `messages waiting for ${sessionId} not kept: ${errorText(error)}`);
        }
    }
    /** At boot: put back what waited in each session when dsh went down (`keepWaiting`). */
    async restoreWaiting(everyMs = 5000, tries = 24) {
        this.waitingSwept.add(this.providerId);
        await Promise.all(Object.keys(readWaiting(this.stateDir))
            .filter((sessionId) => !this.foreignSessions.has(sessionId))
            .map((sessionId) => this.restoreWaitingIn(sessionId, everyMs, tries)));
    }
    /** One session's share of `restoreWaiting`: behind the notice that continues its cut turn, once
     *  dsh has its agent. After `tries` looks the entry is left where it is: the session may belong
     *  to another dsh on this state folder, or be archived for now, and its age removes it. A
     *  subagent's agent comes back only through its parent. */
    async restoreWaitingIn(sessionId, everyMs, tries) {
        // Asking dsh for an archived session's agent would open it again.
        if (this.isArchived(sessionId)) {
            return;
        }
        await this.reattaching.get(sessionId);
        const child = await this.subagentLink(sessionId);
        // Cut, and another plugin continues it. None is known to continue a subagent.
        const continued = !this.config.resumeAfterRestart && !child && (await this.busyAtBoot()).has(sessionId);
        for (let i = 0; i < tries; i++) {
            const agent = child
                ? this.ctx.agents.get(asSessionId(sessionId))
                : (await this.agentFor(sessionId))?.agent;
            const events = this.ctx.sessions.get(asSessionId(sessionId))?.snapshotEvents();
            if (!agent || !events) {
                await sleep(everyMs, undefined, { ref: false });
                continue;
            }
            // Nothing awaits between this read of the log and the writes to it, so a second instance that
            // comes here finds the messages queued.
            const entry = readWaiting(this.stateDir)[sessionId];
            // Put back meanwhile: the session's own load and the boot pass can both come here.
            if (!entry) {
                return;
            }
            const ids = new Set(entry.ids);
            const back = canceledMessages(events).filter(({ message }) => ids.has(String(message.id)));
            const last = back.at(-1)?.seq ?? 0;
            // They go back without opening a turn, so that they do not run ahead of the plugin that
            // continues the session. Once a turn has opened, that is settled.
            const early = continued && !events.some(({ type, seq }) => type === "turn/start" && seq > last);
            const parked = early ||
                entry.parked ||
                this.turnSignals.get(sessionId)?.aborted === true ||
                stoppedSince(events, last);
            // As when it was typed (`queueCompact`): dsh's check before its turn must not compact too.
            if (this.config.resume && back.some(({ message }) => isCompactLine(message))) {
                this.compactQueued.add(sessionId);
            }
            for (const { message, target } of back) {
                if (parked && agent.inbox?.append) {
                    agent.inbox.append(target, message);
                }
                else {
                    agent.followup(message);
                }
            }
            forgetWaiting(this.stateDir, sessionId);
            await trace(join(this.stateDir, "resume.log"), `waiting ${sessionId}: put back ${back.length} of ${ids.size} message(s)${parked ? ", parked" : ""}`);
            return;
        }
        await trace(join(this.stateDir, "resume.log"), `waiting ${sessionId}: left, no agent here`);
    }
    /** Keep the list of a session's running dsh jobs (`lost-jobs.ts`) in step with dsh's log. A job
     *  dsh ends because it closes the session stays on it: nobody is told of that one. */
    followJob(sessionId, type, data) {
        const id = stringOf(data.jobId);
        if (id === undefined || data.owner !== sessionId) {
            return;
        }
        try {
            if (type === "job/registered") {
                // Another provider's session is not this plugin's to write to, and with `resumeAfterRestart`
                // off this plugin sends nothing after a restart.
                if (this.config.resumeAfterRestart && this.sessionProvider(sessionId) === this.providerId) {
                    noteJob(this.stateDir, sessionId, id, stringOf(data.label) ?? "");
                }
                return;
            }
            if (jobEnded(data)) {
                forgetJobs(this.stateDir, sessionId, [id]);
            }
            else if (data.cause === "producer") {
                // Ended by a signal. With dsh still up a moment later it was no restart, and its session has
                // had dsh's own notice.
                setTimeout(() => this.forgetKilled(sessionId, id), this.killedJobMs).unref();
            }
        }
        catch (error) {
            this.log("warn", `job ${id} of ${sessionId} not written down: ${errorText(error)}`);
        }
    }
    /** How long dsh has to outlive a job a signal ended before that job counts as reported. */
    killedJobMs = 5000;
    /** Cross off a job a signal ended, unless its session is closing: then it stays to be told. */
    forgetKilled(sessionId, id) {
        try {
            // Throws once the plugin is reloaded or off, and a throw in a timer would end dsh. The job
            // then stays listed, and its log tells the next look (`endedJobs`).
            const agent = this.ctx.agents.get(asSessionId(sessionId));
            if (agent && agent.lifetimeSignal?.aborted !== true) {
                forgetJobs(this.stateDir, sessionId, [id]);
            }
        }
        catch (error) {
            this.log("warn", `job ${id} of ${sessionId} not crossed off: ${errorText(error)}`);
        }
    }
    /** At boot: tell each session which of its dsh jobs went down with the last dsh. */
    async tellLostJobs(everyMs = 5000, tries = 24) {
        await Promise.all(Object.keys(lostJobs(this.stateDir))
            .filter((sessionId) => !this.foreignSessions.has(sessionId))
            .map((sessionId) => this.tellLostJobsIn(sessionId, everyMs, tries)));
    }
    /** One session's share of `tellLostJobs`, behind the notice that continues its cut turn. One that
     *  was stopped gets the message in its queue, where it starts nothing; a stopped subagent dsh has
     *  not loaded gets it at its next load. Told or not, no job is started again. */
    async tellLostJobsIn(sessionId, everyMs, tries) {
        // Shared by every instance, across a hot reload: the message itself loads a subagent, and that
        // load comes back here.
        const shared = globalThis;
        const telling = (shared[TELLING_JOBS] ??= new Set());
        // As in `wake`: a mirrored session is someone's terminal, an archived one would be opened again.
        if (!this.config.resumeAfterRestart ||
            telling.has(sessionId) ||
            this.terminalSync ||
            this.isArchived(sessionId)) {
            return;
        }
        telling.add(sessionId);
        const note = (line) => trace(join(this.stateDir, "resume.log"), `jobs ${sessionId}: ${line}`);
        try {
            await this.reattaching.get(sessionId);
            for (let i = 0; i < tries; i++) {
                const child = await this.subagentLink(sessionId);
                const live = this.ctx.agents.get(asSessionId(sessionId));
                if (child?.stopped && !live) {
                    await note("stopped, told at its next load");
                    return;
                }
                const agent = child ? live : (live ?? (await this.agentFor(sessionId))?.agent);
                const events = this.ctx.sessions.get(asSessionId(sessionId))?.snapshotEvents() ?? [];
                const listed = lostJobs(this.stateDir)[sessionId] ?? [];
                // An end nobody here heard, during a hot reload say, is in the log.
                const ended = child ? child.endedJobs : endedJobs(events);
                const jobs = listed.filter((job) => !ended.has(job.id));
                if (jobs.length === 0) {
                    forgetJobs(this.stateDir, sessionId, listed.map((job) => job.id));
                    return;
                }
                const text = lostJobsText(jobs);
                const ids = listed.map((job) => job.id);
                const stopped = child ? child.stopped : stoppedSince(events, 0);
                if (agent) {
                    const message = createUserMessage({
                        content: [{ type: "text", text }],
                        source: noticeSource(text, false),
                    });
                    if (stopped && agent.inbox?.append) {
                        agent.inbox.append("next-step", message);
                    }
                    else {
                        agent.followup(message);
                    }
                }
                else if (!child ||
                    !(await this.sendThroughParent(sessionId, child.parentId, [text], note))) {
                    await sleep(everyMs, undefined, { ref: false });
                    continue;
                }
                forgetJobs(this.stateDir, sessionId, ids);
                await note(`told of ${jobs.length} lost job(s)${stopped ? ", parked" : ""}`);
                return;
            }
            await note("left, no agent here");
        }
        catch (error) {
            await note(`not told: ${errorText(error)}`);
        }
        finally {
            telling.delete(sessionId);
        }
    }
    /** Every 2 s for a minute: a reply waiting in an adopted process's queue opens a dsh turn, and the
     *  answer says whether a turn took it (that wake, or a prompt that got there first). A
     *  `system` notice on its own is no reply and wakes nobody; the next turn reads it. The one
     *  notice that wakes is `task_notification`, a background task that finished while dsh was away.
     *  `ready` narrows what counts as worth a wake (default: any turn output). `turnsBefore` is the
     *  count of turns this dsh had read from the process: 0 right after a restart, where the idle wake
     *  can be done before the first look. */
    async drainAdopted(proc, sessionId, everyMs = 2000, tries = 30, text = RECONNECT_TEXT, ready = () => proc.hasTurnOutput(), turnsBefore = proc.turnsRead) {
        // On a busy boot dsh's session controller took 56 s, and until then no wake can land. Those
        // looks do not count, up to four times `tries`.
        let early = 0;
        for (let i = 0; i < tries && proc.alive; i++) {
            await sleep(everyMs, undefined, { ref: false });
            if (!this.sessionController && early < tries * 4) {
                early++;
                i--;
            }
            // A prompt or the idle wake got there first: that turn drains the queue itself. It may have
            // started and ended between two looks.
            if (proc.busy || proc.turnsRead !== turnsBefore) {
                return true;
            }
            if (!ready()) {
                continue;
            }
            if (await this.wake(sessionId, proc, text)) {
                return true;
            }
        }
        return false;
    }
    /** Whether the scope `apply` mounted this instance in is still live; false once a hot reload or
     *  a toggle disposed it, while a step it was streaming may still be running. */
    scopeActive() {
        // A profile config edit re-applies the plugin in the same fiber, so `uid` stays set and the
        // context alone reads active: ask the registry too, which names the instance mounted last.
        const now = mountedInstance(this.providerId);
        return contextActive(this.mountedCtx) && (now === undefined || now === this);
    }
    /**
     * A step streaming from this instance died after a hot reload replaced it (see the end of
     * `turn`). Waits for an active instance to be mounted for this provider, a toggle can leave none
     * for a while, and hands the session to it. Past the wait the busy mark stays for the next boot's
     * nudge.
     */
    async resumeAfterReload(sessionId, everyMs = RELOAD_RESUME_EVERY_MS, tries = RELOAD_RESUME_TRIES) {
        for (let i = 0; i < tries; i++) {
            await sleep(everyMs, undefined, { ref: false });
            const next = mountedInstance(this.providerId);
            if (!next || next === this || !next.scopeActive()) {
                continue;
            }
            return next.takeOverReloadedTurn(sessionId);
        }
        await trace(join(this.stateDir, "resume.log"), `reload ${sessionId}: no live instance mounted, left for the next boot`);
        return undefined;
    }
    /**
     * Resume a session whose step a hot reload cut short, on the instance that replaced the one it
     * ran on. A Claude process still alive kept working into its queue (the keeper survives a
     * reload), so it is drained the way an adopted keeper is; a dead one gets the reload notice, and
     * that turn resumes Claude's session from its transcript. A turn already running (someone
     * typed) needs nothing. The busy mark is left alone: the turn that follows sets and clears it.
     */
    async takeOverReloadedTurn(sessionId) {
        const log = join(this.stateDir, "resume.log");
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (proc?.busy) {
            await trace(log, `reload ${sessionId}: a turn already runs`);
            return;
        }
        if (proc?.alive) {
            await trace(log, `reload ${sessionId}: draining the live process`);
            if (proc.hasTurnOutput() && (await this.wake(sessionId, proc, RELOAD_TEXT))) {
                return;
            }
            if (await this.drainAdopted(proc, sessionId, undefined, undefined, RELOAD_TEXT)) {
                return;
            }
            // A minute with nothing from Claude: the dead step had already read all it wrote, or it is
            // quiet in a long tool. Either way the notice goes; the CLI queues it behind a turn it is in,
            // and a process that died meanwhile is replaced by the notice's turn.
            if (proc.busy) {
                return;
            }
        }
        const woke = await this.wake(sessionId, undefined, RELOAD_TEXT);
        await trace(log, `reload ${sessionId}: ${woke ? "nudged" : "nothing here to wake"}`);
    }
    /**
     * After a reattach, the surviving Claude still holds an MCP session against the previous dsh's
     * bridge. The bridge keeps no per-client state, so that session answers again as soon as dsh has
     * a live agent for the session; but a process that called a dsh tool while dsh was down has
     * dropped the server, and only `mcp_reconnect` brings it back. A mount with no bridge of its own
     * (non-default instance) has nothing to reconnect to; on the default one a bridge still mounting
     * is waited for. The reconnect is sent only while dsh has a live agent for the session: before
     * that the bridge answers 404, and a failed `mcp_reconnect` turns a server that was still
     * connected into a failed one that stays failed. While the bridge has a call of the session open
     * (it holds calls until the agent is back, so after a restart the cut turn's call often still
     * is), the reconnect waits: it would close the connection and fail that call. Looks every
     * retryMs for attempts tries, then leaves it owed (`bridgeStale`) to the next turn, which is
     * when an agent exists; a turn that starts while these retries still run reconnects before its
     * prompt. True once reconnected, or when a call left open shows the server is talking to us.
     */
    async reconnectBridge(proc, sessionId, retryMs = 5000, attempts = 12) {
        if (!proc.alive || (!this.mcp && !this.mcpMounting)) {
            return false;
        }
        proc.bridgeStale = true;
        // At boot the keepers are adopted before dsh's web server and tool registry exist, so the
        // bridge is usually not mounted yet when this first runs. Wait for it within the same window
        // the retries below give the web server; returning early here left a process whose `dsh`
        // server dropped during the restart without tools for good.
        if (!this.mcp) {
            let timer;
            await Promise.race([
                this.mcpMounting,
                new Promise((r) => {
                    timer = setTimeout(r, retryMs * attempts);
                    timer.unref?.();
                }),
            ]);
            clearTimeout(timer);
        }
        if (!proc.alive) {
            return false;
        }
        if (!this.mcp) {
            await trace(join(this.stateDir, "resume.log"), `mcp_reconnect dsh for ${sessionId}: bridge not mounted yet, left for the next turn`);
            return false;
        }
        const bridge = this.mcp;
        let last = "";
        for (let i = 0; i < attempts && proc.alive && proc.bridgeStale; i++) {
            if (i > 0) {
                await sleep(retryMs, undefined, { ref: false });
            }
            if (!proc.alive || !proc.bridgeStale) {
                break;
            }
            if (bridge.toolsFor(sessionId) === undefined) {
                last = "no live agent for the session yet";
                continue;
            }
            // A call open on the bridge rides the connection a reconnect closes, and fails with it: a
            // held call of the cut turn, or one it made since. Its server is evidently connected, so
            // the reconnect (it also refreshes the tool list) stays owed to the next prompt.
            const open = bridge.openCalls(sessionId);
            if (open > 0) {
                await trace(join(this.stateDir, "resume.log"), `mcp_reconnect dsh for ${sessionId}: ${open} call(s) open, left for the next prompt (try ${i + 1})`);
                return true;
            }
            const reply = await this.control(proc, { subtype: "mcp_reconnect", serverName: "dsh" }, 10_000);
            if (reply.ok) {
                proc.bridgeStale = false;
                await trace(join(this.stateDir, "resume.log"), `mcp_reconnect dsh for ${sessionId}: ok (try ${i + 1})`);
                return true;
            }
            last = reply.error;
        }
        if (!proc.bridgeStale) {
            return true;
        }
        // A process replaced while this waited (its next turn respawned it) has nothing left to fix.
        if (!proc.alive) {
            return false;
        }
        await trace(join(this.stateDir, "resume.log"), `mcp_reconnect dsh for ${sessionId}: left for the next turn: ${last}`);
        return false;
    }
    /** An owed reconnect is made at a turn boundary, when dsh does have the agent. */
    async reconnectIfStale(proc, sessionId) {
        if (!proc.bridgeStale) {
            return;
        }
        // One try, no wait: the web server is up (this request came through it) and a miss now is a
        // real miss, not the boot race the post-adoption retries cover.
        await this.reconnectBridge(proc, sessionId, 0, 1);
    }
    /** The box a session's turn runs on (an SSH box, or a remote workspace's host), or undefined for a
     * local turn. Mirrors prepare()'s targetHost so a logged-out error names the right machine: a
     * purpose one-shot (title/compaction) always runs on the local claude for the default provider. */
    hostLabelFor(sessionId, purpose) {
        const cwd = sessionId && !purpose ? this.sessionCwd(sessionId) : undefined;
        return boxFor(this.config.sshHost, cwd ? remoteWorkspaceFor(cwd)?.host : undefined);
    }
    /** The function that spawns a session's claude: over SSH for an ssh box, over SSH on the box for a remote-workspace cwd, else the local seam or node spawner with this box's login. `child` picks the seam or node; a one-shot with no session passes none and gets the seam only under `spawn: dsh` in the config, as before the switch existed. */
    spawner(firstParty = this.proxyFirstParty, child = this.config.spawn === "dsh" ? "dsh" : "node", window, routed = false, isolate = this.config.isolate, instructionEnv) {
        // A remote instance drives the far `claude` over SSH; no keeper, no seam, its own remote login.
        // A remote-workspace cwd is a local placeholder here; redirect it to the box's real path.
        if (this.config.sshHost) {
            const host = this.config.sshHost;
            return sshSpawner(host, (cwd) => remoteCwdFor(host, cwd), this.farEnv(host, routed, window));
        }
        const base = child === "dsh" && this.subprocess ? seamSpawner(this.subprocess) : nodeSpawner;
        if (child === "dsh" && !this.subprocess && !this.warnedNoSeam) {
            this.warnedNoSeam = true;
            this.log("warn", "dsh's subprocess seam is not mounted (spawn: dsh, or the keeper switch off); using node spawn");
        }
        // Read per spawn, not once: a login made in the panel applies to the next session started.
        const local = (command, args, cwd) => base(command, promptArgsFor(args, PROMPT_FILES, instructionEnv !== undefined), cwd, this.localEnvOverride(firstParty, window, routed, isolate, instructionEnv));
        // A remote-workspace cwd runs the far `claude` over SSH on its box, even when this provider is
        // local: otherwise the session sits in the empty local placeholder dir.
        return (command, args, cwd) => {
            const ws = remoteWorkspaceFor(cwd);
            if (ws) {
                return sshSpawner(ws.host, () => ws.remoteCwd, this.farEnv(ws.host, routed, window))(
                // The far box's own binary, by the configured name: see `commandFor`.
                this.configuredCommand, args, cwd);
            }
            return local(command, args, cwd);
        };
    }
    /** Let this instance's live processes keep dsh running, or not. */
    holdProcesses(on) {
        for (const [key, proc] of this.processes) {
            if (key.startsWith(`${this.providerId}:`)) {
                // After a code update the registry still holds processes of the version before, whose class
                // may not have the method.
                const kept = proc;
                kept.holdOpen?.(on);
            }
        }
    }
    /** Whether this instance's scope is gone and no other one took its place, so nothing would let go
     *  of a process registered now. */
    leftAlone() {
        const now = mountedInstance(this.providerId);
        return !contextActive(this.mountedCtx) && (!now || now === this || !now.scopeActive());
    }
    /** Kill this instance's live processes and drop them from the shared registry: called when an SSH
     * box is removed from the panel, so its remote `claude` sessions do not outlive the mount. */
    disposeProcesses() {
        for (const [key, proc] of this.processes) {
            if (!key.startsWith(`${this.providerId}:`)) {
                continue;
            }
            proc.kill();
            this.processes.delete(key);
            this.publishProcesses();
            this.forgetSession(this.ownSessionId(key));
        }
        for (const w of this.watchers.values()) {
            if (w.timer) {
                clearTimeout(w.timer);
            }
            w.fw?.close();
        }
        this.watchers.clear();
        this.mirrors.clear();
        for (const s of this.streaming.values()) {
            s.done = true;
            s.wake?.();
        }
        this.streaming.clear();
    }
    /**
     * The one-shot title call, its answer passed through `cleanTitle` before dsh takes the first
     * line of it. The answer is held until the call finishes and goes out as one text block, so
     * every block chunk of the call itself (text and reasoning alike) is dropped, which keeps the
     * new block's index from colliding with one already sent. Other chunks (usage) and the finish
     * pass through; a call that fails sends its finish and no text.
     */
    async *titleOneShot(options) {
        let text = "";
        for await (const c of this.oneShot(options)) {
            if (c.type === "text-delta") {
                text += c.text;
            }
            else if (c.type === "finish") {
                const failed = c.reason.kind === "error" || c.reason.kind === "aborted";
                const title = failed ? "" : cleanTitle(text);
                if (title) {
                    yield* new Translator({ toolActivity: false }).wholeBlock("text", title);
                }
                yield c;
                return;
            }
            else if (!("index" in c)) {
                yield c;
            }
        }
    }
    /** The stream entry point: answer a session-title request directly, run a one-shot when there is no resume path, otherwise delegate to the persistent turn loop. */
    async *stream(options) {
        if (options.purpose === "session-title" && options.sessionId && this.config.titleModel) {
            const title = await this.titleFromCli(options.sessionId, titleInput(options.messages));
            if (title) {
                yield* new Translator({ toolActivity: false }).wholeBlock("text", title);
                yield { type: "finish", reason: { kind: "stop" } };
                return;
            }
        }
        if (options.purpose === "session-title") {
            yield* this.titleOneShot(options);
            return;
        }
        if (options.purpose === "compaction" && options.sessionId) {
            const summary = await this.compactionFromCli(options.sessionId, options.signal);
            if (summary !== undefined) {
                yield* new Translator({ toolActivity: false }).wholeBlock("text", summary);
                yield { type: "finish", reason: { kind: "stop" } };
                return;
            }
        }
        if (options.purpose || !hasSession(options) || !this.config.resume) {
            yield* this.oneShot(options);
            return;
        }
        this.mountCompactOverride(this.ctx?.agents?.get?.(options.sessionId));
        // The persistent path always has a session id, checked just above.
        yield* this.turn(options, false);
    }
    // ── persistent path ──────────────────────────────────────────────────────
    /**
     * Hold a local spawn until the memory gate finds room (only while Settings → Memory is switched
     * on; otherwise it returns at once without reading memory), naming the wait on the turn's status row
     * meanwhile. Throws an LlmError naming free memory and the reserve when the longest wait passes,
     * and an ABORTED one when the turn is stopped while held; either way a status row the wait made
     * is cleared, since no turn started to clear it.
     */
    async admitSpawn(id, signal) {
        /** Push the session's status row to open tabs. */
        const publish = () => hub.flush(`live-turn:${id}`, {
            kind: "live-turn",
            session: id,
            data: this.liveTurnReply(id),
        });
        // Whether the wait made the status row itself: a spawn outside a turn (an aside, a revive) has
        // none, and a row left behind after the wait would read as a turn running.
        let created = false;
        /** Mark the status row waiting or not, making it when no turn has one. */
        const show = (waiting) => {
            const now = Date.now();
            created ||= !this.liveTurn.has(id);
            const cur = this.liveTurn.get(id) ?? { at: now, frameAt: now };
            cur.memoryWaitAt = waiting ? now : undefined;
            this.liveTurn.set(id, cur);
            publish();
        };
        /** Drop the status row when the wait made it; a turn's own row is the turn's to clear. */
        const clear = () => {
            if (!created) {
                return;
            }
            this.liveTurn.delete(id);
            publish();
        };
        // Read per spawn from the hints store Settings writes, so a flip applies to the next spawn.
        // Off unless the switch is on; an unreadable store reads as off.
        const settings = gateSettingsOf(await readHints(join(STATE_DIR, "hints.json")).catch(() => ({})), totalmem());
        let r;
        try {
            r = await this.memoryGate.admit(settings, signal, show);
        }
        catch (error) {
            clear();
            // Only a Stop reads as one: a failure in the gate itself keeps its own error.
            if (!signal?.aborted) {
                throw error;
            }
            throw new LlmError("aborted", "ABORTED");
        }
        if (r.kind === "timeout") {
            clear();
            this.log("warn", `spawn held for memory gave up: ${r.availableMb} MB free`);
            throw LlmError.fromFailure({
                message: serverText("memoryWaitTimeout", {
                    free: String(r.availableMb),
                    reserve: String(settings.reserveMb),
                    child: String(settings.perChildMb),
                    min: String(Math.round(settings.maxWaitMs / 60_000)),
                }),
                code: "PROVIDER_ERROR",
            });
        }
        clear();
    }
    /** Wait until the boot pass has found the Claudes that outlived dsh. A Stop ends the wait and
     *  throws as an aborted turn does. Called only while a pass runs: an await with nothing to wait
     *  for would let a revive slip in between a turn's look at its process and its spawn. */
    async pickedUp(pass, signal) {
        try {
            await untilAbort(pass, signal);
        }
        catch {
            throw new LlmError("aborted", "ABORTED");
        }
    }
    /** Reuse the session's process when its spec still matches; otherwise replace it. */
    async acquire(options, forceFresh) {
        if (this.pickingUp) {
            await this.pickedUp(this.pickingUp, options.signal);
        }
        // The turn's abort signal is dropped: a revive long after this turn must not inherit its abort.
        this.lastTurnOptions.delete(options.sessionId);
        this.lastTurnOptions.set(options.sessionId, { ...options, signal: undefined });
        if (this.lastTurnOptions.size > REVIVE_KEEP) {
            const oldest = this.lastTurnOptions.keys().next().value;
            if (oldest !== undefined) {
                this.lastTurnOptions.delete(oldest);
            }
        }
        // The session's process counts as used from here: `prepare` and a model switch can take
        // seconds, and a finished subagent's idle time is one minute, so the sweep could otherwise end
        // the process this turn is about to take and wipe the config `prepare` just recorded.
        const before = this.processes.get(registryKey(this.providerId, options.sessionId));
        if (before) {
            before.lastUsed = Date.now();
        }
        const prep = await this.prepare(options, { forceFresh });
        if (prep.input === null) {
            return { prep, proc: null };
        } // text-mode CLI: fall back to one-shot semantics
        // The model this workspace last ran, so a new session there opens on it (the client applies
        // it). Keyed by the dsh session's own cwd, the path the client asks with; a temporary session
        // is a side call and does not count.
        const wsHeader = this.ctx?.sessions?.get?.(asSessionId(options.sessionId))?.header;
        const wsCwd = wsHeader?.cwd ?? prep.cwd;
        // Subagent children excluded: they share the parent's cwd (see countsForWorkspaceMemory).
        if (prep.spec.model &&
            countsForWorkspaceMemory({
                model: prep.spec.model,
                temporary: prep.spec.temporary,
                origin: wsHeader?.origin,
                via: prep.via,
            })) {
            // One file write per change, not per turn: a long session on one model writes once.
            // The mount goes with the model: a new session in this workspace opens on both, so a box's
            // Claude comes back as that box's, and a local one as local (dsh 0.1.7 makes its blank
            // sessions ahead of time on the deployment default, so nothing else carries a provider over).
            const written = `${this.providerId}\0${prep.spec.model}\0${prep.spec.effort ?? ""}`;
            if (ClaudeCodeAdapter.workspaceModelWritten.get(wsCwd) !== written) {
                ClaudeCodeAdapter.workspaceModelWritten.set(wsCwd, written);
                void saveWorkspaceModel(STATE_DIR, wsCwd, prep.spec.model, Date.now(), this.providerId, prep.spec.effort ?? undefined).catch(() => { });
            }
        }
        // What dsh's blocks cost on this turn, for the numbers on the Settings card. Same rule as the
        // model above: one write per change, so a workspace whose context is steady writes once rather
        // than once a turn. The key is built in a fixed order, since the measured keys arrive in
        // whatever order the turn's messages did.
        if (prep.sizes && !prep.spec.temporary) {
            const measured = CONTEXT_SIZE_KEYS.filter((k) => prep.sizes?.[k] !== undefined)
                .map((k) => `${k}:${prep.sizes?.[k]}`)
                .join(",");
            if (ClaudeCodeAdapter.contextSizesWritten.get(wsCwd) !== measured) {
                ClaudeCodeAdapter.contextSizesWritten.set(wsCwd, measured);
                void saveContextSizes(STATE_DIR, wsCwd, { ...prep.sizes }).catch(() => { });
            }
        }
        const key = specKey(prep.spec);
        const key2 = registryKey(this.providerId, options.sessionId);
        // A spawn for this session is under way (held in the memory gate, or setting the process up):
        // wait for it and take what it registered. The gate's await sits between the lookup below and
        // the registration, so without this a revive (/btw, a recap, a compaction sync) racing a turn
        // spawned a second Claude and orphaned the first. A Stop ends the wait.
        for (let held = this.spawning.get(key2); held; held = this.spawning.get(key2)) {
            try {
                await untilAbort(held, options.signal);
            }
            catch {
                throw new LlmError("aborted", "ABORTED");
            }
        }
        let proc = this.processes.get(key2);
        // What a wake turn must not mistake for pending input: messages already written live, and the
        // context blocks and native copies the prompt would withhold.
        const pendingFilter = { sent: proc?.sent, drops: prep.drops, copies: prep.copies };
        // A turn is in flight on this session and this caller is not its continuation. A mid-turn
        // relay or steer arrives with `cont.proc` and never reaches here. Killing the process would
        // end that running turn to make room for this one, so the second caller is refused instead;
        // `busy` is cleared in the turn loop's `finally`, so a failed turn does not wedge the session.
        if (proc?.alive && proc.busy) {
            // The plugin's own codes (PROVIDER_BUSY, PROVIDER_ERROR) are not in dsh's built-in list, so
            // they go through fromFailure, dsh's path for a provider-chosen code. No code thrown here is
            // retried: dsh-agent-loop rethrows an error raised by stream() without asking the retry
            // policy, and ends the turn as an error with this message and code. On a terminal error
            // chunk the default retry policy skips any code outside its retryableCodes (dsh-llm-retry;
            // only a provider set to the "always" policy retries every code), and the manual Continue
            // offer (dsh-api-session-controller CONTINUABLE_FAILURES) skips these too, so a second
            // prompt is never sent into a turn that is still running.
            throw LlmError.fromFailure({
                message: serverText("turnAlreadyRunning"),
                code: "PROVIDER_BUSY",
            });
        }
        this.endOnOtherMounts(options.sessionId);
        // The watcher saw a terminal write turns into this session since the process last spoke: its
        // context stops where the transcript did not. Replace it, so the `--resume` below reads the
        // terminal turns back in. Not on a wake turn: that one exists to drain what the live process
        // already holds, and a kill here would lose it.
        const stale = proc?.alive === true && proc.staleContext && !wakeOnlyTurn(options.messages, pendingFilter);
        // A process that still holds output from the gap is not ended for a spec that differs: a wake
        // turn exists only to show that output, so it keeps the process whatever changed since it was
        // spawned (after a restart the stored spec rarely equals the new one: an instructions edit
        // is enough), and the session's next turn replaces it. A spawn-mode flip is kept for any turn
        // with turn frames queued. A respawn here killed an adopted keeper mid-reply and lost what it
        // wrote while dsh was away (#241 review).
        const keepForDrain = !stale &&
            proc?.alive === true &&
            (wakeOnlyTurn(options.messages, pendingFilter) ||
                (flipOnly(proc.key, proc.spec?.child, prep.spec) && proc.hasTurnOutput()));
        // Another caller was just handed this process (it is claimed, its turn not yet marked busy):
        // replacing it would end that turn before it starts, so this caller is refused as if the turn
        // were running. A revive that lands here falls back to the live process (see `revive`).
        if (proc?.alive &&
            proc.claimed &&
            Date.now() - proc.claimedAt < CLAIM_HOLD_MS &&
            (stale || (proc.key !== key && !keepForDrain))) {
            throw LlmError.fromFailure({
                message: serverText("turnAlreadyRunning"),
                code: "PROVIDER_BUSY",
            });
        }
        if (stale) {
            proc?.kill();
            proc = undefined;
        }
        // Replacing the process (a model or effort switch, a dead or stale one, none at all) runs one
        // caller at a time per session, like a spawn: a second caller waits and takes what this one
        // leaves, instead of switching or spawning over it.
        const replacing = !proc?.alive || (proc.key !== key && !keepForDrain);
        let settle;
        // This call spawned the process below (its claim is this call's own).
        let spawnedHere = false;
        if (replacing) {
            this.spawning.set(key2, new Promise((resolve) => {
                settle = resolve;
            }));
        }
        try {
            if (proc?.alive && proc.key !== key && !keepForDrain) {
                await this.retarget(proc, prep.spec);
            }
            if (proc && (!proc.alive || (proc.key !== key && !keepForDrain))) {
                proc.kill();
                proc = undefined;
            }
            if (!proc) {
                spawnedHere = true;
                // Evict first: idle processes past maxProcesses hold memory the gate would otherwise wait on.
                this.evict();
                // Only a local spawn is held for memory: an SSH box's or remote workspace's is not ours.
                if (!this.config.sshHost && !remoteWorkspaceFor(prep.cwd)) {
                    await this.admitSpawn(options.sessionId, options.signal);
                }
                this.rememberChild(options.sessionId);
                const spawner = this.spawnerFor(options.sessionId, prep.spec);
                // Outside the turn: the Claude outlives it, and its handles would keep the session in memory.
                proc = this.outsideTurn(() => new ClaudeProcess({
                    args: prep.args,
                    cwd: prep.cwd,
                    spec: prep.spec,
                    command: this.config.command,
                    spawner,
                    onExit: (p) => this.processExited(options.sessionId, key2, p),
                }));
                proc.key = key;
                proc.resuming = prep.session?.resuming ?? false;
                proc.onIdleResult = () => this.wake(options.sessionId, proc);
                this.hookProcess(proc, options.sessionId);
                proc.claimed = true;
                proc.claimedAt = Date.now();
                this.processes.set(key2, proc);
                // A turn can outlive its scope and spawn after the scope let go of its processes.
                if (this.leftAlone()) {
                    proc.holdOpen(false);
                }
                this.thinkingBudgets.delete(options.sessionId); // a new process starts on its default
                this.publishProcesses();
                // Awaited: the write must precede the first prompt's (see sendInitialize).
                await this.sendInitialize(proc);
                // The shield may have moved since `prepare` read it: a spawn can wait for memory.
                void this.followShield(options.sessionId);
                // The spawn is where `liveMode` changes without a pick.
                this.publishPermissionMode(options.sessionId);
                if (this.config.debug) {
                    this.log("info", `spawn cwd=${prep.cwd} claude ${argsForLog(prep.args)}`);
                }
                void this.refreshCliModels(proc);
                // A session that was set to ultracode keeps it in every process started for it.
                void this.applyUltracode(proc, options.sessionId);
                // Last, after the process is registered, so a second caller during the read finds this
                // process and does not spawn another. Awaited: the first result must find the totals in place, and a result that beat the read
                // would be measured against the stand-in, which is wrong whenever the last process died
                // without writing its totals. One file read on a path that runs once per process.
                if (proc.resuming) {
                    await this.seedTotals(proc, options.sessionId, prep.cwd, prep.session?.id);
                }
            }
        }
        catch (error) {
            // The spawn's setup failed after it registered the process (initialize or the totals read
            // threw): end it and take it out of the registry. A later turn would otherwise reuse a
            // process that never got its initialize, and a claim left on it would keep the reaper off.
            if (spawnedHere && proc) {
                proc.claimed = false;
                proc.kill();
                if (this.processes.get(key2) === proc) {
                    this.processes.delete(key2);
                    this.publishProcesses();
                }
            }
            throw error;
        }
        finally {
            if (replacing) {
                this.spawning.delete(key2);
                settle?.();
            }
        }
        // A reused process is as exposed as a new one until its turn marks it busy; the fresh
        // `lastUsed` keeps the idle reaper off it for the same stretch. `claimedBefore`: another caller
        // (a turn whose spawn this one waited on) holds the claim, which only that caller may hand back.
        const claimedBefore = proc.claimed && !spawnedHere;
        proc.claimed = true;
        proc.claimedAt = Date.now();
        proc.lastUsed = Date.now();
        return { prep, proc, claimedBefore };
    }
    /**
     * Start a handle on a CLI process that is already running from the totals its last recorded turn
     * reported. The process kept counting while dsh restarted; a handle that starts from zero reads
     * its next result, the session so far, as one turn. A session with turns on record but none
     * carrying totals (written before they were kept) is marked unknown instead. Settles once the
     * stored records are loaded, not on return.
     */
    carryTotals(proc, sessionId) {
        // Processes are adopted at boot, before the stored records have been read. Reading "no record"
        // then as "no turns yet" started the handle from zero, and the next result was stored as one
        // turn again ($601.91, 2026-10-07, the day the totals were first kept). So the totals are
        // unknown until the records are in, and are settled then unless a result came first.
        proc.totalsUnknown = true;
        // Fire and forget: the handle is usable now, and the totals settle once the records are in.
        void (async () => {
            await this.turnsLoaded;
            if (!proc.totalsUnknown) {
                return;
            }
            const last = this.turnBuffer.get(sessionId)?.at(-1);
            // No record at all: a process that has not finished a turn, whose total is its first turn's.
            if (last === undefined) {
                proc.totalsUnknown = false;
            }
            if (last?.costTotal === undefined || last.apiTotal === undefined) {
                return;
            }
            proc.totalsUnknown = false;
            proc.costSoFar = last.costTotal;
            proc.apiMsSoFar = last.apiTotal;
        })();
    }
    /**
     * Give a process adopted after a dsh restart the session crons and `/loop` wakes its transcript
     * shows it made, so the idle reaper keeps sparing it: the lines it wrote before the restart are
     * not read again. Only records from `since` on count, the process's own start, since a job made by
     * an earlier process of the session died with it. `box` is where the CLI runs and `proc.cwd` its
     * cwd there. Never rejects; a transcript that cannot be read leaves the holds empty, as before.
     * The adoption paths do not wait on it.
     */
    async seedSchedules(proc, box, since) {
        const id = proc.spec.sessionId;
        if (!id) {
            return;
        }
        let folded;
        // Until the read settles the process counts as holding a wake (bounded), so a sweep that lands
        // first does not end a process whose schedules are still being read back.
        proc.schedules.seedStarted();
        try {
            const home = box.sshHost ? `${await homeAt(box)}/.claude` : this.claudeHome;
            const cwd = await farCwd(box, remoteCwdFor(box.sshHost ?? "", proc.cwd));
            const projects = `${home}/projects`;
            const dir = await transcriptDirName(box, projects, projectDirName(cliPath(home, cwd)), [id]);
            const path = `${projects}/${dir}/${id}.jsonl`;
            // One at a time: a dsh start asks for every session whose Claude still runs, at once.
            folded = await this.scheduleReads(() => foldScheduleCalls(box, path));
        }
        catch (error) {
            this.log("warn", `seed schedules ${id}: ${errorText(error)}`);
            return;
        }
        finally {
            proc.schedules.seedSettled();
        }
        if (!folded) {
            return;
        }
        const { jobs, wakes } = sessionSchedulesFrom(folded);
        // dsh's clock against the CLI's record times: a box's skew gets CLOCK_SLACK_MS.
        const from = since - CLOCK_SLACK_MS;
        proc.schedules.seed({
            jobs: jobs.filter((j) => j.at >= from),
            wakes: wakes.filter((w) => w.at >= from),
        });
    }
    /**
     * Start a newly spawned, resumed process from the totals the CLI reads back: the transcript's
     * last `cost-state` row (see `costStateOf`). Until that is read, and on an SSH box always, the
     * last recorded turn's totals stand in, which is the same figure whenever the previous process
     * exited cleanly. Never throws. The caller awaits it before the process is handed a prompt.
     */
    async seedTotals(proc, sessionId, cwd, claudeId) {
        const last = this.turnBuffer.get(sessionId)?.at(-1);
        proc.costSoFar = last?.costTotal ?? 0;
        proc.apiMsSoFar = last?.apiTotal ?? 0;
        try {
            const where = await this.transcriptLocation(cwd, claudeId);
            // ponytail: read on this box only. A box over SSH keeps the stand-in;
            // read its tail there if a box's totals are ever seen to drift.
            if (where === undefined || where.box.sshHost !== undefined) {
                return;
            }
            const state = await costStateAt(where.path);
            if (state === undefined) {
                return;
            }
            proc.costSoFar = state.costUsd;
            proc.apiMsSoFar = state.apiMs;
        }
        catch {
            // No transcript yet, or one that cannot be read: the stand-in is the best there is.
        }
    }
    /** Where a session's Claude transcript is: on this box under `claudeHome`, or on the SSH box the
     *  turn runs on under that account's `~/.claude`, at the cwd the box really uses. Undefined
     *  without a Claude id or when the box's home cannot be read. */
    async transcriptLocation(cwd, id) {
        if (!id) {
            return undefined;
        }
        const host = boxFor(this.config.sshHost, remoteWorkspaceFor(cwd)?.host);
        if (!host) {
            return {
                box: {},
                path: join(this.claudeHome, "projects", projectDirName(cwd), `${id}.jsonl`),
            };
        }
        const box = { sshHost: host };
        let home;
        try {
            home = await homeAt(box);
        }
        catch (error) {
            this.log("warn", `transcript location on ${host}: ${errorText(error)}`);
            return undefined;
        }
        const projects = `${home}/.claude/projects`;
        const own = projectDirName(cliPath(projects, await farCwd(box, remoteCwdFor(host, cwd))));
        const dir = await transcriptDirName(box, projects, own, [id]);
        return { box, path: `${projects}/${dir}/${id}.jsonl` };
    }
    /** Put every loaded session this instance has run under watch, and poll the ones already
     *  watched, so a session that sits in a tab is followed without having spoken in dsh since dsh
     *  started. The record a turn's end saved says which instance ran it: only that one watches, since
     *  the mirror turns it opens are recognised by that instance alone. A session with no record yet
     *  is watched from its first turn's end. The list is in memory; a watched session costs one
     *  `stat` per sweep, on an SSH box over the shared connection, which is how a box is followed at
     *  all, there being no inotify across ssh. */
    async watchLoadedSessions() {
        if (!this.terminalSync) {
            return;
        }
        let sessions;
        try {
            sessions = this.ctx.sessions.list();
        }
        catch {
            return; // inactive scope: the next sweep runs on the live adapter
        }
        const kept = await loadWatches(this.stateDir);
        for (const s of sessions) {
            const id = String(s.id);
            const cwd = s.header?.cwd;
            if (!cwd) {
                continue;
            }
            if (this.watchers.has(id)) {
                void this.pollTranscript(id);
                continue;
            }
            const record = kept.get(id);
            if (record?.provider !== this.providerId || !record.claudeId) {
                continue;
            }
            await this.watchTranscript(id, cwd, record.claudeId);
        }
    }
    /** One sweep's look at a watched transcript: scan when it grew past the baseline. This is the
     *  only way a remote one is read, and for a local one it catches what inotify could not deliver
     *  (a scan that stood down because the session was archived). */
    async pollTranscript(sessionId) {
        const w = this.watchers.get(sessionId);
        if (!w || w.scanning) {
            return;
        }
        try {
            const size = await sizeAt(w.box, w.path);
            if (size !== null && size > w.seen) {
                await this.scanTranscript(sessionId);
            }
        }
        catch (error) {
            this.log("warn", `transcript poll: ${errorText(error)}`);
        }
    }
    /**
     * Run `start` without the agent whose turn this is. Node hands a turn's async context to every
     * watch, process and timer made in it, and one that outlives the turn then keeps the agent, and
     * the session's whole log, in memory after dsh has closed the session. dsh refuses while its
     * agents service shuts down: `start` runs all the same, as it does with no such service.
     */
    outsideTurn(start) {
        let started = false;
        const run = () => {
            started = true;
            return start();
        };
        try {
            return this.ctx.agents.withoutInitiator(run);
        }
        catch (error) {
            if (started) {
                throw error;
            }
            return start();
        }
    }
    /** Watch the session's transcript from the end of this turn on, so a terminal that picks the
     *  session up (`claude /resume`) is noticed while dsh sits idle. One watcher per session; the
     *  baseline moves only by scans. */
    async watchTranscript(sessionId, cwd, claudeId) {
        if (!this.terminalSync) {
            return;
        }
        const loc = claudeId ? await this.transcriptLocation(cwd, claudeId) : undefined;
        if (!loc || !claudeId) {
            return;
        }
        const { box, path } = loc;
        let size;
        try {
            size = await sizeAt(box, path);
        }
        catch (error) {
            this.log("warn", `transcript watch: ${errorText(error)}`);
            return;
        }
        if (size === null) {
            return;
        } // no file yet (first turn still writing): the next turn's end starts the watch
        const held = this.watchers.get(sessionId);
        if (held && held.path === path) {
            // Rows may have landed in the settle window; the baseline only ever moves by a scan.
            void this.scanTranscript(sessionId);
            return;
        }
        if (held?.timer) {
            clearTimeout(held.timer);
        }
        held?.fw?.close();
        // Where to start: where the last watch of this file left off, else at the newest terminal
        // prompt still being answered, so a watch that starts mid-turn (dsh restarted while someone
        // typed in a terminal) still shows that turn, and never the ones before it.
        // Start at whichever is earliest: where the last watch left off, or the newest exchange's own
        // start. Backing up to the latest exchange means opening a session always re-reads it, so the
        // tab catches up to the latest even when the saved baseline has run past it; the dedup in
        // `scanOnce` drops any exchange the log already shows, so the re-read never doubles one up.
        const kept = (await loadWatches(this.stateDir)).get(sessionId);
        const base = kept?.path === path && kept.seen <= size ? kept.seen : Math.max(0, size - FIRST_WATCH_BYTES);
        const seen = Math.min(base, await this.latestExchangeStart(box, path, size));
        let fw;
        if (!box.sshHost) {
            try {
                const changed = () => {
                    const w = this.watchers.get(sessionId);
                    if (!w) {
                        return;
                    }
                    if (w.timer) {
                        clearTimeout(w.timer);
                    }
                    w.timer = setTimeout(() => void this.scanTranscript(sessionId), TRANSCRIPT_SETTLE_MS);
                    w.timer.unref?.();
                };
                fw = this.outsideTurn(() => watch(path, { persistent: false }, changed));
                fw.on("error", (error) => this.log("warn", `transcript watch: ${errorText(error)}`));
            }
            catch (error) {
                // inotify is a finite resource: a box that has spent its watch budget answers ENOSPC here,
                // and a transcript on a network filesystem may refuse to be watched at all. Carrying on
                // without a watcher leaves the session on the sweep's 30-second poll, which is how a session
                // on an SSH box runs anyway. Returning instead left the mirror silently dead on that machine.
                this.log("warn", `transcript watch failed, polling instead: ${errorText(error)}`);
            }
        }
        this.watchers.set(sessionId, { path, seen, claudeId, box, fw });
        void saveWatch(this.stateDir, sessionId, watchRecord(path, seen, box, this.providerId, claudeId));
        const where = box.sshHost ? `${box.sshHost}:${path}` : path;
        void trace(join(this.stateDir, "resume.log"), `watch ${sessionId}: ${where} from byte ${seen}`);
        if (seen < size) {
            void this.scanTranscript(sessionId);
        }
    }
    /** Byte offset where the newest foreign exchange begins (its prompt), or the end of the file when
     *  the tail holds no foreign prompt. Reading from here re-scans the latest exchange, which is how
     *  opening a session catches its tab up to the latest. */
    async latestExchangeStart(box, path, size) {
        const from = Math.max(0, size - WATCH_LOOKBACK_BYTES);
        let tail;
        try {
            tail = await readFromAt(box, path, from);
        }
        catch {
            return size;
        }
        const cut = from === 0 ? 0 : tail.indexOf("\n") + 1;
        const found = foreignTurns(tail.slice(cut), CHILD_ENV.CLAUDE_CODE_ENTRYPOINT);
        return from + Buffer.byteLength(tail.slice(0, cut)) + found.lastPromptAt;
    }
    /** The text of the last few assistant messages the dsh log holds, joined, so a mirror candidate
     *  whose signature is already in it is not shown twice. Only the tail is read: a re-shown exchange
     *  is always among the most recent, and scanning the whole log on every scan would not scale. */
    dshRecentText(sessionId) {
        try {
            const session = this.ctx.sessions.get(asSessionId(sessionId));
            if (!session) {
                return "";
            }
            const events = session.snapshotEvents();
            const parts = [];
            // Both kinds: a mirrored exchange lands as a user message holding the prompt and an assistant
            // message holding the rendered reply, and the dedup has to find each half where it actually is.
            // Reading only the assistant side left the prompt unfindable, so nothing was ever recognised as
            // already shown and every re-read mirrored the exchange again.
            for (let i = events.length - 1; i >= 0 && parts.length < 40; i--) {
                const e = events[i];
                if (e?.type !== "assistant/message" && e?.type !== "user/message") {
                    continue;
                }
                // SAFETY: dsh event data is JsonValue; the boundary decode reads the text blocks of either
                // shape, an assistant message nests them under `message`, a user message carries them flat.
                const data = e.data;
                const text = assistantMessageText(data.message?.content ?? data.content);
                if (text) {
                    parts.push(text);
                }
            }
            return parts.join("\n");
        }
        catch {
            return ""; // inactive scope or no session: nothing to dedup against, the scan proceeds
        }
    }
    /** The transcript settled after a write: read what landed past the baseline, and when a terminal
     *  finished a turn there, mark the live process stale and open a turn that shows the exchange.
     *  Measured 2026-09-10 on 2.1.268: `--resume` follows the chain the last row belongs to and drops
     *  the other, so once dsh respawns behind a terminal turn its own rows extend that chain; a
     *  terminal that keeps typing forks again, and the next dsh turn takes that fork as the truth. */
    async scanTranscript(sessionId) {
        const w = this.watchers.get(sessionId);
        if (!w) {
            return;
        }
        // Two scans at once (the settle timer and a turn's end) would both read from the same
        // baseline and both move it, so the second waits for the first and then runs once.
        if (w.scanning) {
            w.again = true;
            return;
        }
        w.scanning = true;
        try {
            await this.scanOnce(sessionId, w);
        }
        finally {
            w.scanning = false;
            if (w.again) {
                w.again = false;
                void this.scanTranscript(sessionId);
            }
        }
    }
    /** Scan a session's transcript once for new child turns and mirror them; while a turn streams, only wake the render until the exchange settles instead of re-posting what the render already showed. */
    async scanOnce(sessionId, w) {
        let found;
        try {
            found = foreignTurns(await readFromAt(w.box, w.path, w.seen), CHILD_ENV.CLAUDE_CODE_ENTRYPOINT);
        }
        catch (error) {
            this.log("warn", `transcript scan failed: ${errorText(error)}`);
            return;
        }
        // A turn is streaming from `w.seen`: its render loop owns showing it, so this scan only wakes the
        // render until that exchange settles, which it has once a completed turn stands at the baseline.
        // Asking instead for "nothing running any more" never came true while the owner kept working.
        // Their next prompt is itself a running turn, so the baseline froze, every later scan returned
        // here, and nothing they typed was mirrored until STREAM_MAX_MS forced the stream shut and the
        // completed path re-posted the exchange the stream had already shown.
        // The baseline moves by `firstEnd`, past the streamed exchange alone: `consumed` would jump any
        // exchange that landed behind it. The completed path below must not also queue what was shown.
        const stream = this.streaming.get(sessionId);
        if (stream) {
            if (found.turns.length > 0) {
                stream.done = true;
                w.seen += found.firstEnd;
                void saveWatch(this.stateDir, sessionId, watchRecord(w.path, w.seen, w.box, this.providerId, w.claudeId));
                stream.wake?.();
                // Whatever landed behind the streamed exchange is now ahead of the baseline; scan again so
                // the completed path mirrors it. scanTranscript's re-entry guard runs it after this one.
                void this.scanTranscript(sessionId);
                return;
            }
            stream.wake?.();
            return;
        }
        // An archived session is not opened for this: the baseline stays, and the exchange plays into
        // the tab when the owner opens the session (the sweep's poll finds the file past the baseline).
        if (found.turns.length > 0 && this.isArchived(sessionId)) {
            return;
        }
        w.seen += found.consumed;
        // Drop any exchange the dsh log already shows: opening a session re-reads the latest exchange on
        // purpose, and this is what keeps that re-read from doubling it up.
        const shown = found.turns.length > 0 ? this.dshRecentText(sessionId) : "";
        found.turns = found.turns.filter((t) => !alreadyShown(t, shown, this.config.toolTextLimit));
        void saveWatch(this.stateDir, sessionId, watchRecord(w.path, w.seen, w.box, this.providerId, w.claudeId));
        if (found.turns.length > 0) {
            const m = this.mirrors.get(sessionId) ?? { queue: [] };
            m.queue.push(...found.turns);
            this.mirrors.set(sessionId, m);
            const proc = this.processes.get(registryKey(this.providerId, sessionId));
            if (proc?.alive) {
                proc.staleContext = true;
            }
            await this.pumpMirror(sessionId);
        }
        // A turn still running past the threshold streams live from here, into its own open dsh turn.
        if (found.running &&
            Date.now() - found.running.time >= STREAM_THRESHOLD_MS &&
            !this.isArchived(sessionId)) {
            await this.openStream(sessionId, w);
        }
    }
    /** Open one dsh turn that streams a still-running terminal exchange live: the prompt goes out as a
     *  user message through the followup seam, and the turn loop's `streamMirror` fills its reply as
     *  the transcript grows. One stream per session; the running exchange begins at `w.seen`. */
    async openStream(sessionId, w) {
        if (this.streaming.has(sessionId)) {
            return;
        }
        let running;
        try {
            running = foreignTurns(await readFromAt(w.box, w.path, w.seen), CHILD_ENV.CLAUDE_CODE_ENTRYPOINT).running;
        }
        catch (error) {
            this.log("warn", `stream open read failed: ${errorText(error)}`);
            return;
        }
        if (!running) {
            return;
        }
        const found = await this.agentFor(sessionId);
        if (!found) {
            return;
        }
        const message = createUserMessage({
            content: [{ type: "text", text: running.content.map((b) => b.text).join("\n") }],
            source: { kind: "user" },
        });
        this.streaming.set(sessionId, {
            id: String(message.id),
            path: w.path,
            box: w.box,
            start: w.seen,
            shown: 0,
            done: false,
            startedAt: Date.now(),
        });
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (proc?.alive) {
            proc.staleContext = true;
        }
        try {
            found.agent.followup(message);
        }
        catch (error) {
            this.streaming.delete(sessionId);
            this.log("warn", `stream followup failed: ${errorText(error)}`);
            return;
        }
        void trace(join(this.stateDir, "resume.log"), `stream ${sessionId}: opened (agent ${found.how})`);
    }
    /** The reply half of a streamed mirror turn: re-read the exchange, render its blocks, yield the
     *  ones past what has been shown, then wait for a scan to wake it. Ends when the exchange settles
     *  (`done`, set by `scanOnce`) or the hung-turn guard fires. */
    async *streamMirror(sessionId, stream) {
        const tr = new Translator({ toolActivity: false });
        try {
            for (;;) {
                let turn;
                try {
                    const ft = foreignTurns(await readFromAt(stream.box, stream.path, stream.start), CHILD_ENV.CLAUDE_CODE_ENTRYPOINT);
                    turn = ft.running ?? ft.turns[0];
                }
                catch (error) {
                    this.log("warn", `stream read failed: ${errorText(error)}`);
                }
                if (turn) {
                    const blocks = mirrorReplyBlocks(turn, this.config.toolTextLimit);
                    for (const block of blocks.slice(stream.shown)) {
                        yield* tr.wholeBlock("text", block);
                    }
                    stream.shown = blocks.length;
                }
                if (stream.done || Date.now() - stream.startedAt > STREAM_MAX_MS) {
                    break;
                }
                // Wait for the next scan to wake us, or re-read on our own after the idle window: a write the
                // watcher's debounce has not delivered yet still reaches the turn within the idle interval.
                // A box reached over ssh pays a process per read and has no inotify to wake it, so it waits
                // longer between reads than this PC, where the read is a file handle and a parse of a few ms.
                await new Promise((resolve) => {
                    stream.wake = resolve;
                    setTimeout(resolve, idleFor(stream.box)).unref?.();
                });
                stream.wake = undefined;
            }
        }
        finally {
            this.streaming.delete(sessionId);
        }
    }
    /** Whether dsh's workspace registry lists the session as archived; false when there is no such
     *  service, so a dsh without one behaves as before. Read through `ctx.get`: the service is not in
     *  `inject`, and a direct property read would throw. */
    isArchived(sessionId) {
        try {
            const registry = this.ctx.get?.("workspaceRegistry");
            return registry?.archivedSessionIds.includes(asSessionId(sessionId)) ?? false;
        }
        catch {
            return false;
        }
    }
    /** Open the next mirror turn of a session: one terminal exchange, its prompt as a user message of
     *  its own through the followup seam the wake uses, answered by the turn loop with the reply the
     *  terminal got. One at a time, so each turn is one prompt and one reply; the loop's `finally`
     *  pumps the next. While a turn runs, the exchange waits for that `finally`. */
    async pumpMirror(sessionId) {
        const m = this.mirrors.get(sessionId);
        if (!m) {
            return;
        }
        if (m.inFlight && Date.now() - m.inFlight.at < MIRROR_TURN_TIMEOUT_MS) {
            return;
        }
        if (m.inFlight) {
            m.queue.unshift(m.inFlight.turn);
            m.inFlight = undefined;
        }
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (proc?.busy) {
            return;
        }
        const turn = m.queue.shift();
        if (!turn) {
            return;
        }
        const found = await this.agentFor(sessionId);
        if (!found) {
            m.queue.unshift(turn);
            return;
        }
        const message = createUserMessage({
            content: [{ type: "text", text: turn.content.map((b) => b.text).join("\n") }],
            source: { kind: "user" },
        });
        m.inFlight = { id: String(message.id), turn, at: Date.now() };
        try {
            found.agent.followup(message);
        }
        catch (error) {
            m.queue.unshift(turn);
            m.inFlight = undefined;
            this.log("warn", `mirror followup failed: ${errorText(error)}`);
            return;
        }
        void trace(join(this.stateDir, "resume.log"), `mirror ${sessionId}: followup sent (agent ${found.how})`);
    }
    /** The session's Agent, live or resumed the way a typed prompt resumes it; undefined with a note
     *  in resume.log when neither is possible. */
    async agentFor(sessionId) {
        const note = (line) => trace(join(this.stateDir, "resume.log"), `wake ${sessionId}: ${line}`);
        let agent;
        try {
            agent = this.ctx?.agents?.get?.(asSessionId(sessionId));
        }
        catch (error) {
            // This adapter's cordis scope is gone (plugin hot-reloaded) or not active yet (boot); the
            // caller retries or the next idle reply wakes through the next instance.
            this.log("warn", `wake: adapter scope inactive (${errorText(error)}); skipped`);
            await note(`scope inactive: ${errorText(error)}`);
            return undefined;
        }
        let how = "live";
        if (agent === undefined && this.sessionController) {
            // Idle for minutes: dsh unloaded the Agent. Resume it the way a typed prompt would.
            try {
                agent = resolvedAgent(await this.sessionController.resolveAgent(sessionId));
                how = "resumed";
            }
            catch (error) {
                // dsh refused the stored log. The one session the boot sweep cannot reach is exactly this
                // one (takeInterrupted consumes its id at 10 s, the sweep runs at 15 s), so a refusal the
                // plugin mends is healed here and the resume tried once more.
                const text = errorText(error);
                const path = rawLogPath(text);
                if (path !== undefined && knownRefusal(text) && this.heal) {
                    const { verdict } = await healLog(this.heal, sessionId, path, text);
                    if (verdict !== "healed") {
                        this.log("warn", `wake: could not resume session ${sessionId}: ${text}`);
                        await note(`resume failed: ${text}`);
                        return undefined;
                    }
                    try {
                        agent = resolvedAgent(await this.sessionController.resolveAgent(sessionId));
                        how = "resumed after heal";
                    }
                    catch (error_) {
                        await note(`resume failed after heal: ${errorText(error_)}`);
                        return undefined;
                    }
                }
                else {
                    this.log("warn", `wake: could not resume session ${sessionId}: ${text}`);
                    await note(`resume failed: ${text}`);
                    return undefined;
                }
            }
        }
        if (!agent) {
            this.log("warn", `wake: no agent for session ${sessionId}; reply waits for the next prompt`);
            await this.noteNoAgent(note, sessionId, "no agent");
            return undefined;
        }
        return { agent, how };
    }
    /** Sessions whose wake has said that it waits for dsh's session controller. */
    controllerAwaited = new Set();
    /** Trace a wake that found no agent. Until dsh mounts its session controller (a minute into a busy
     *  boot) that is only a wait, tried again every two seconds: said once per session. */
    async noteNoAgent(note, sessionId, line) {
        if (this.sessionController) {
            await note(line);
        }
        else if (!this.controllerAwaited.has(sessionId)) {
            this.controllerAwaited.add(sessionId);
            await note("waiting for dsh's session controller");
        }
    }
    /** Live processes belonging to this mount; the registry is shared across mounts. */
    ownProcessCount() {
        let n = 0;
        for (const key of this.processes.keys()) {
            if (key.startsWith(`${this.providerId}:`)) {
                n++;
            }
        }
        return n;
    }
    /**
     * Forget everything this adapter remembers about one session, called wherever its process is
     * dropped. Each of these maps used to grow for the life of the process: a session id was added
     * and never removed, so a box that opens a few hundred sessions a week carried every one of them
     * until dsh restarted. Nothing was ever read wrongly, because a dsh session id is not reused, so
     * the cost was memory alone; it is still a leak, and a one-line forget is cheaper than a comment
     * admitting it. `liveTurn` and the idle watchdog are deliberately absent: both are cleared by
     * the turn that owns them, and clearing them from here could drop a turn that is still running.
     */
    forgetSession(sessionId) {
        // Safe to drop with the process: the next turn's `prepare` records the config again before
        // anything reads it.
        this.sessionConfigs.delete(sessionId);
        this.forgetReports(sessionId);
    }
    /** What a session's Claude told this adapter: `forgetSession` without the config, which a
     *  `prepare` still running may have recorded for the process it is about to start. */
    forgetReports(sessionId) {
        this.sessionTools.delete(sessionId);
        this.childKinds.delete(sessionId);
        // A new process reports its own commands; until it does, any `/name` goes as a command, as on
        // a session's first process.
        this.sessionCommands.delete(sessionId);
        this.sessionPluginErrors.delete(sessionId);
        this.sessionPluginWarnings.delete(sessionId);
        this.sessionTasks.delete(sessionId);
        this.publishTasks(sessionId);
        this.hookRuns.delete(sessionId);
        this.sessionFallbacks.delete(sessionId);
        this.permissionAsks.delete(sessionId);
        this.inputSettled(sessionId);
    }
    /** Forget what is left of sessions whose Claude ended by itself (a crash, a kill, out of memory)
     *  or was ended by a turn that failed: no reaper sees those. Not at the exit itself, as the turn
     *  that lost its Claude still reads some of it, and the page reads the rest when it stops. */
    forgetEnded() {
        const told = [
            this.sessionTools,
            this.childKinds,
            this.sessionCommands,
            this.sessionPluginErrors,
            this.sessionPluginWarnings,
            this.sessionTasks,
            this.hookRuns,
            this.sessionFallbacks,
            this.permissionAsks,
        ];
        for (const id of new Set(told.flatMap((map) => [...map.keys()]))) {
            const key = registryKey(this.providerId, id);
            if (!this.processes.has(key) && !this.spawning.has(key) && !this.turnSignals.has(id)) {
                this.forgetReports(id);
            }
        }
    }
    /** The session id inside a registry key this adapter owns. */
    ownSessionId(key) {
        return key.slice(`${this.providerId}:`.length);
    }
    /** Whether Claude is in the middle of a turn that dsh has none open for, as after a restart until
     *  the session is continued: its command may print nothing for minutes. Believed for as long as an
     *  idle process is kept, so an end nobody saw does not keep it for good. */
    inOwnTurn(p) {
        return p.turnOpen && Date.now() - p.lastUsed <= this.config.processIdleMs;
    }
    /**
     * Whether a settled process still does work no turn shows: a background task (a
     * `run_in_background` Bash, a background subagent) runs while the CLI writes nothing, and a
     * pending session cron or `/loop` wake lives only in this process. Ending it ends or loses that
     * work. Wrong for a task whose end frame never reached a turn: it reads as running until a turn
     * clears it.
     */
    workingFor(sessionId, p) {
        return (this.liveTasksFor(sessionId).some((t) => t.endedAt === undefined) ||
            p.schedules.pending() ||
            this.inOwnTurn(p));
    }
    /** Kill this adapter's own processes that are dead, or settled and idle past processIdleMs, and
     *  forget their sessions. Runs before each spawn and on every WATCH_SWEEP_MS tick of `apply`'s
     *  sweep; before #241 it ran only before a spawn, so an idle process lived until another session
     *  started one. A process mid-turn, claimed by a turn still preparing it, waiting on a relayed
     *  tool, parked for a steer, running a background task, holding a session cron or `/loop` wake,
     *  or whose CLI wrote turn output within its idle time is never idle. A dsh
     *  child agent (subagent or team member) gets the minutes set under Settings → Finished
     *  subagents instead (1 by default, read from `boxHintsSeen`): it is done once idle, and a swarm
     *  of 20 finished workers held about 6 GB for the full 30 minutes (2026-12-04). */
    reapIdle() {
        const now = Date.now();
        for (const [key, p] of this.processes) {
            if (!key.startsWith(`${this.providerId}:`)) {
                continue;
            }
            const id = this.ownSessionId(key);
            const working = this.workingFor(id, p);
            // `childKinds` is recorded at spawn, so a child dsh has already disposed still counts.
            const child = this.childKinds.has(id) || this.isSubagentSession(id);
            const idleMs = child ? subagentIdleMs(this.boxHintsSeen) : this.config.processIdleMs;
            // `claimed`: a turn has taken the process and is still preparing it (as `evict` checks).
            if (!p.alive || (isSettled(p) && !p.claimed && !working && now - p.lastUsed > idleMs)) {
                p.kill();
                this.processes.delete(key);
                this.noteExitStopped(id);
                this.forgetSession(id);
                this.publishProcesses();
            }
        }
        this.forgetEnded();
    }
    /** The `refreshBoxHints` read in flight, so a sweep that comes while a slow read is still out
     *  waits on that one instead of starting another. */
    hintsRead;
    /** Read the box's hints again into `boxHintsSeen`, so the sweep's reap follows a Settings change
     *  within one tick rather than at the next turn's `prepare`. One read at a time; rejects when
     *  the read does. */
    refreshBoxHints() {
        this.hintsRead ??= readHints(join(STATE_DIR, "hints.json"))
            .then((hints) => {
            this.boxHintsSeen = hints;
            return undefined;
        })
            .finally(() => {
            this.hintsRead = undefined;
        });
        return this.hintsRead;
    }
    /** Reap the idle, then kill the longest-idle settled processes until a spawn fits under
     *  maxProcesses. Before each spawn only: the cap is room for the next process, not a target. */
    evict() {
        this.reapIdle();
        // Longest idle first, but a process still working in the background (a task, a session cron, a
        // `/loop` wake) only after every one that is not: ending it loses that work.
        const candidates = [];
        for (const [key, p] of this.processes) {
            if (key.startsWith(`${this.providerId}:`) &&
                isSettled(p) &&
                !p.claimed &&
                !this.inOwnTurn(p)) {
                candidates.push({ key, p, working: this.workingFor(this.ownSessionId(key), p) });
            }
        }
        const idle = candidates.toSorted((a, b) => Number(a.working) - Number(b.working) || a.p.lastUsed - b.p.lastUsed);
        while (this.ownProcessCount() >= this.config.maxProcesses && idle.length > 0) {
            const next = idle.shift();
            if (!next) {
                break;
            }
            const { key, p } = next;
            p.kill();
            this.processes.delete(key);
            // An eviction picks settled processes, and a settled one can still run background work.
            this.noteExitStopped(this.ownSessionId(key));
            this.forgetSession(this.ownSessionId(key));
            this.publishProcesses();
        }
    }
    /** `messages` without a prompt that was stopped before it drew a reply. dsh lists it again beside
     *  whatever comes next, and an aside or a terminal's turn must not start that work again. */
    withoutStopped(sessionId, messages) {
        return dropSent(dropSent(messages, this.takenBack.get(sessionId)), this.processes.get(registryKey(this.providerId, sessionId))?.stoppedPrompt);
    }
    /** `messages` with what a Stop took back placed after the last reply, where the next prompt is
     *  read from: Claude's own turn may have spoken before the Stop, and dsh logs that as a reply to
     *  them. A turn dsh opened only to show Claude's output leaves them out, so it does not start the
     *  stopped work. A message no longer in the session (rewound) stays gone. */
    withTakenBack(sessionId, messages) {
        const keys = this.takenBack.get(sessionId);
        if (!keys) {
            return messages;
        }
        const rest = dropSent(messages, keys);
        if (wakeOnlyTurn(rest, {})) {
            return rest;
        }
        const back = (messages ?? []).filter((m) => !rest.includes(m));
        const fresh = afterLastAssistant(rest).length;
        return [...rest.slice(0, rest.length - fresh), ...back, ...rest.slice(rest.length - fresh)];
    }
    /**
     * How this dsh request continues the session's Claude process, if at all:
     * - `relay`: parked on relayed tool call(s) and dsh brought every result: answer them, keep going.
     * - `steer`: parked after a live steer reached Claude mid-turn, or everything dsh delivers now was
     *   already forwarded and the CLI answered it as a turn of its own: keep translating, write nothing
     *   new (or only the messages Claude has not seen).
     * - `abandon`: parked on relays but dsh moved on without their results: reject them, start over.
     * - `prompt`: a normal turn; steers Claude already got live are dropped from the prompt.
     */
    continuationFor(options, forceFresh) {
        const held = this.processes.get(registryKey(this.providerId, options.sessionId));
        const live = held?.alive && !forceFresh ? held : undefined;
        // Output since the last dsh went down proves that turn's messages arrived. Without any, and
        // without a hold's record of handing them over, the prompt may have been lost and goes again.
        if (live?.cutTurn) {
            live.cutTurn = false;
            if (live.cutPromptHanded || live.hasTurnOutput()) {
                const session = this.ctx?.sessions?.get?.(asSessionId(options.sessionId));
                for (const key of keysOfTurnBefore(session?.snapshotEvents() ?? [])) {
                    live.sent.add(key);
                }
            }
        }
        // The prompt a Stop cut before any reply is Claude's already. With nothing beside it, dsh is
        // running that same turn again, and it goes out.
        if (live?.stoppedPrompt) {
            const filter = { sent: live.stoppedPrompt };
            live.stoppedPrompt = undefined;
            if (hasPendingInput(options.messages, filter) || wakeOnlyTurn(options.messages, filter)) {
                for (const key of filter.sent) {
                    live.sent.add(key);
                }
            }
        }
        const fresh = afterLastAssistant(options.messages);
        const onlySent = (live?.sent.size ?? 0) > 0 && fresh.length > 0 && dropSent(fresh, live?.sent).length === 0;
        if (live && live.relays.size > 0) {
            const results = [...live.relays.keys()].map((id) => toolResultFor(options.messages, id));
            return results.some((r) => r === undefined)
                ? { mode: "abandon", proc: live, options }
                : {
                    mode: "relay",
                    proc: live,
                    options,
                    results: results.filter((r) => r !== undefined),
                };
        }
        if (live && (live.parked === "steer" || onlySent)) {
            return { mode: "steer", proc: live, options };
        }
        const messages = withoutOvertakenCompact(this.withTakenBack(options.sessionId, (held?.sent.size ?? 0) > 0 ? dropSent(options.messages, held?.sent) : options.messages) ?? []);
        // A fresh turn: a steer flag left by the last turn's final tool call would park this one at
        // its first tool result for nothing, and re-read the batch after the last assistant message.
        // A busy process owns its flag: it is mid-turn with a steer already on stdin, and this call
        // is about to be refused as "already running".
        if (held && !held.busy) {
            held.steerPending = false;
            forgetSteers(held);
            this.publishAsides(options.sessionId);
        }
        return {
            mode: "prompt",
            options: { ...options, messages, rules: options.rules ?? dshRules(options.messages) },
        };
    }
    /** Remember the id of a message with no sender, so a notice that names it sets `noticesSeen`.
     *  Starts the set over at 200 ids, and ignores an empty id. */
    notePlain(id) {
        if (!id) {
            return;
        }
        if (this.plainMessages.size >= 200) {
            this.plainMessages.clear();
        }
        this.plainMessages.add(id);
    }
    /** Leave a mid-step message in dsh's inbox for the park at the CLI's next tool result, where dsh
     *  draws it with what its pre-step adds and openTurn writes it (`steerLines`): the park flag goes
     *  up, it counts in `forwarded`, and a typed one is listed on the steer card as `boundary`, with
     *  its chips. Skips what Claude already has and a message with neither text nor an attachment. */
    parkOnBoundary(proc, m) {
        const key = steerKey(m);
        if (!key || proc.sent.has(key)) {
            return;
        }
        const text = textOf(m.content);
        if (!text && !(isBlocks(m.content) && m.content.some((b) => b.type !== "text"))) {
            return;
        }
        proc.steerPending = true;
        proc.forwarded += 1;
        // Only what a person typed is theirs to edit; a child's report or a job line is not.
        if (m.source?.kind !== "user" || !m.id) {
            return;
        }
        const steer = { key, text, at: Date.now(), boundary: true };
        const attachments = attachmentsOf(m.content);
        if (attachments.length > 0) {
            steer.attachments = attachments;
        }
        proc.steers.set(m.id, steer);
    }
    /** The messages waiting in a session's next-step inbox; none when the agent cannot be read (a
     *  scope reloading). */
    nextStepInbox(sessionId) {
        try {
            return this.ctx?.agents?.get?.(asSessionId(sessionId))?.inbox?.nextStep ?? [];
        }
        catch {
            return [];
        }
    }
    /** Write one mid-turn line to the CLI's stdin whole, marking each of `keys` sent on a good write
     *  so no later delivery repeats them (a line `steerLines` folded delivers its notices' keys too);
     *  `uuid` names the line for `cancel_async_message`. Answers whether it was written: false for a
     *  message with neither text nor image, and for a dead process. Text the person did not type goes
     *  out `isSynthetic` (`relayedNotTyped`). */
    async writeSteerMessage(m, keys, proc, options, uuid) {
        const local = textOf(m.content);
        const refs = imageRefs([m]);
        if (!local && refs.length === 0) {
            return false;
        }
        // dsh has projected a file into its handle by now; an image is still a block. It is loaded
        // and noted the way a prompt's are (inline bytes, plus the saved-copy line so Claude can
        // read it again later), so a steer deferred by the live path arrives whole. On a box both
        // follow the turn there, under the short cap: the CLI is parked on this line.
        const host = this.hostLabelFor(options.sessionId);
        const text = host
            ? await relayFileHandles(local, (path, farName) => this.onBox(host, path, farName, STEER_COPY_CAP_MS), (level, message) => this.log(level, message))
            : local;
        const images = await this.loadImages(refs, options.signal, host, STEER_COPY_CAP_MS);
        const notes = attachmentNotes([m], images);
        // The CLI refuses an empty text block; an image-only steer whose copy could not be kept has no
        // words at all, so it takes the prompt path's wording for an attachment-only turn. Skipping it
        // would lose it: the next prompt starts after this turn's reply (`selectTurns`).
        const body = [text, notes].filter(Boolean).join("\n\n") || "(see attached)";
        if (!proc.write(buildInput(body, images, uuid, this.composedFor(options.sessionId, body), relayedNotTyped(m.source)))) {
            return false;
        }
        for (const key of keys) {
            proc.sent.add(key);
        }
        notifier.cancel(options.sessionId);
        return true;
    }
    /** Write one line `steerLines` built: the message with the notices folded into it, under the
     *  uuid its own sender gets (a person's carries the typed mark), every key it delivers marked
     *  sent. Answers what `writeSteerMessage` answers. */
    writeLine(line, proc, options, uuid = steerUuidFor(line.message)) {
        return this.writeSteerMessage(line.message, line.keys, proc, options, uuid);
    }
    /** A copy of a mid-turn message with each file block replaced by the `[File …]` text dsh would
     *  send for it, so the message can go over stdin before dsh assembles a request. Undefined when
     *  it cannot: a file on a dsh without `fileRequestText`, or an image with no attachment store to
     *  load it from; that message waits for the boundary instead. */
    withFileHandles(m) {
        if (!isBlocks(m.content)) {
            return m;
        }
        // Called on the runtime, not detached: it reads the attachment store through `this`.
        const llm = this.ctx.llm;
        if (m.content.some((b) => b.type === "image") && !this.ctx.attachments) {
            return undefined;
        }
        const content = [];
        for (const b of m.content) {
            if (b.type !== "file") {
                content.push(b);
            }
            else if (llm?.fileRequestText && isFileRef(b.attachment)) {
                content.push({ type: "text", text: llm.fileRequestText(b.attachment) });
            }
            else {
                return undefined;
            }
        }
        return { ...m, content };
    }
    /** First write of a turn: relay results, unsent steers, or the prompt itself. */
    async openTurn(cont, proc, prep) {
        // dsh claims its whole next-step inbox before it opens a step, so by now everything spliced
        // earlier is drawn, and a park flag left from the step before has nothing left to do. Left set,
        // the CLI's next tool result parked the step into an empty inbox: dsh closed the turn as
        // completed and the CLI ran the rest of its turn with `busy` false, every dsh call declined
        // into the bridge, no card and no text until the next prompt resumed it (owner, 2026-09-16
        // 17:39 and 21:56, a message sent seconds before a dsh tool call both times). A fresh prompt
        // clears the flag in continuationFor; relay and steer mode clear it here. What was spliced
        // after the claim, while dsh's pre-step listeners ran, is still in the inbox and was never
        // written (the process is not busy between a park and this step): it waits for the next park
        // instead of the turn's end. A plain message waits too, though arriving a moment later it
        // would have gone at once; the window is as short as the listeners are quick.
        if (cont.mode !== "prompt") {
            proc.steerPending = false;
            forgetSteers(proc);
            for (const m of this.nextStepInbox(cont.options.sessionId)) {
                this.parkOnBoundary(proc, m);
            }
            this.publishAsides(cont.options.sessionId);
        }
        if (cont.mode === "relay") {
            const relays = [...proc.relays.values()];
            proc.relays.clear();
            this.publishAsides(cont.options.sessionId);
            const live = this.liveTurn.get(cont.options.sessionId);
            if (live) {
                live.relay = undefined;
            }
            // Written before the result, which waits until the CLI has it: the CLI then injects it right
            // after that result, before Claude's next move. Its key lands in `sent`, which keeps its words
            // out of the result below. `relays` is already cleared on purpose: a splice meanwhile is for
            // the CLI's next tool, not this result, and recorded as relayed nothing would deliver it.
            for (const line of steerLines(cont.options.messages, proc.sent, prep.drops, prep.copies)) {
                if (goesByItself(line.message)) {
                    const uuid = steerUuidFor(line.message) ?? randomUUID();
                    if (await this.writeLine(line, proc, cont.options, uuid)) {
                        await untilTaken(proc, uuid, TAKEN_MS);
                    }
                }
            }
            // dsh's notices, and a message that could not be written, ride on the last result
            const extra = stepContextFor(cont.options.messages, prep.drops, proc.sent, prep.copies);
            const typed = typedStepContext(cont.options.messages, prep.drops, proc.sent, prep.copies);
            // An image in dsh's result (read_image) goes back as MCP image content; dropped, Claude
            // would read the text line about the image and never see it. On a box the bridge is off.
            await loadRelayImages(cont.results, this.ctx.attachments, cont.options.signal, (msg) => this.log("warn", msg));
            relays.forEach((relay, i) => {
                const result = cont.results[i];
                if (!result) {
                    return;
                } // cannot happen: results were built from relays.keys()
                if (i !== relays.length - 1) {
                    relay.resolve(result);
                    return;
                }
                const last = { ...result, text: result.text + extra };
                if (typed.length > 0) {
                    last.typed = typed;
                }
                relay.resolve(last);
            });
            return;
        }
        if (cont.mode === "steer") {
            proc.parked = undefined;
            for (const line of steerLines(cont.options.messages, proc.sent, prep.drops, prep.copies)) {
                await this.writeLine(line, proc, cont.options);
            }
            return;
        }
        // Before the prompt, like initialize: a rename typed into dsh since the last turn reaches
        // the CLI ahead of the turn it names.
        this.syncTitleToCli(proc, cont.options.sessionId);
        // The second opinion's before-snapshot: its control request is written here, ahead of the
        // prompt, so the CLI answers it against the tree as the turn found it. Not awaited.
        opinions.turnStarting(cont.options.sessionId, requestText(cont.options.messages), this.opinionDeps(cont.options.sessionId));
        if (prep.input === null || !proc.write(prep.input)) {
            throw LlmError.fromFailure({
                message: serverText("processNotRunning"),
                code: "PROVIDER_ERROR",
            });
        }
        trackPrompt(proc, prep.promptId, new Set(afterLastAssistant(cont.options.messages).flatMap((m) => steerKey(m) ?? [])));
        this.takenBack.delete(cont.options.sessionId);
        this.unheard.delete(cont.options.sessionId);
        proc.promptSentAt = Date.now();
        notifier.cancel(cont.options.sessionId);
        // The guess was for the prompt that just went out; the result that follows brings a new one,
        // and only a frame after that result is stored (see `noteSuggestion`). Published at once: the
        // card's own read runs every 30 s while the stream is up, and the publish before the write
        // carried the old text.
        proc.suggestion = undefined;
        proc.resultSeen = false;
        // The person has moved on since the exit; the card was for the gap before this prompt.
        this.ownerFor(cont.options.sessionId).exitStopped.delete(cont.options.sessionId);
        this.publishAsides(cont.options.sessionId);
    }
    /**
     * Arm the idle watchdog for a stream: `proc` is killed after `timeoutMs` of silence, which
     * defaults to the configured one. Every event re-arms. Not while an approval, a question or a
     * plan review is open for the session (`awaitingInput`, keyed like the main stream): that
     * silence is the person's, and stepping away for an hour killed Claude along with the dialog. Shortly before the kill (60 s, or half the
     * timeout when it is under 120 s) a warning event is queued on the process so the turn loop draws
     * a countdown row; `warn: false` skips that for the aux stream, whose loop has no reasoning lane.
     * A wait longer than a timer holds is cut to the longest one that fits.
     */
    armIdle(key, proc, warn = true, waitMs = this.config.idleTimeoutMs) {
        const timeoutMs = Math.min(waitMs, TIMER_MAX_MS);
        const warnMs = timeoutMs < 120_000 ? Math.round(timeoutMs / 2) : 60_000;
        this.clearIdle(key);
        const deadline = Date.now() + timeoutMs;
        this.idleDeadlineMap.set(key, deadline);
        this.publishIdle(key);
        this.idleTargets.set(key, { proc, warn, timeoutMs });
        this.idleKillTimers.set(key, setTimeout(() => {
            // A dialog is waiting on a person: the CLI is silent because it was asked to wait.
            // Another full timeout, and so on until the dialog is answered or the turn is stopped.
            if (this.awaitingInput.has(key)) {
                return this.armIdle(key, proc, warn, timeoutMs);
            }
            this.idleDeadlineMap.set(key, null);
            this.publishIdle(key);
            proc.idleKilled = true;
            proc.idleKilledAfterMs = timeoutMs;
            proc.kill();
            return undefined;
        }, timeoutMs));
        if (!warn) {
            return;
        }
        this.idleWarnTimers.set(key, setTimeout(() => {
            // No countdown row over a dialog: it is not timed.
            if (this.awaitingInput.has(key)) {
                return;
            }
            proc.inject({
                type: "idle_warning",
                silentSeconds: Math.round((timeoutMs - warnMs) / 1000),
                leftSeconds: Math.round(warnMs / 1000),
            });
        }, timeoutMs - warnMs));
    }
    /** Stop the watchdog for a stream: the turn ended, or a tool is running and silence is expected. */
    clearIdle(key) {
        clearTimeout(this.idleKillTimers.get(key));
        clearTimeout(this.idleWarnTimers.get(key));
        this.idleKillTimers.delete(key);
        this.idleWarnTimers.delete(key);
        this.idleTargets.delete(key);
        this.idleDeadlineMap.delete(key); // a side call's key is never used again
        this.publishIdle(key);
    }
    /** Push a stream's deadline out by one full timeout; false when nothing is armed under `key`. */
    extendIdle(key) {
        const target = this.idleTargets.get(key);
        if (!target || !this.idleDeadlineMap.get(key)) {
            return false;
        }
        this.armIdle(key, target.proc, target.warn, target.timeoutMs);
        return true;
    }
    /** Take a flag the target's CLI rejected out of every later spawn for that binary. True when this
     * is the first refusal of that flag, which is the only time a retry can help: the box the turn
     * ran on is the one whose probe was wrong, so the denial is recorded against that box. */
    dropRejectedFlag(proc, options) {
        const flag = unknownFlagIn(`${proc.stderr}\n${proc.stray}`);
        if (!flag) {
            return false;
        }
        const host = this.hostLabelFor(options.sessionId);
        if (!denyCliFlag(this.commandFor(host), host, flag)) {
            return false;
        }
        this.log("warn", `claude on ${host ?? hostname()} rejected ${flag}; dropping it and retrying`);
        return true;
    }
    /** Ask the CLI to stop what it is running; it answers with a result and stays alive. False when
     *  the request could not be written. With `over`, the CLI has already sent its turn's result: an
     *  idle CLI answers an interrupt with no result at all (probed on 2.1.355), so none is owed, and
     *  waiting for one swallowed the next background reply's wake. */
    interruptCli(proc, over = false) {
        noteInterrupt(proc);
        if (!proc.write(interruptLine(`interrupt-${randomUUID()}`))) {
            return false;
        }
        if (!over) {
            proc.interruptOwed = true;
            proc.interruptMark = proc.queue.lines.length;
        }
        return true;
    }
    /** On a Stop: ask the CLI for this turn's prompt back when Claude has not begun it. An interrupt
     *  stops only what runs, so a prompt just written, or behind a turn of Claude's own, outlived it
     *  and was answered after the Stop (probed on 2.1.250 and 2.1.357). Given up by the CLI, its
     *  messages go out with the next prompt. Nothing happens on a CLI that keeps the prompt: the
     *  interrupt then ends it like any other. */
    takeBackPrompt(sessionId, proc) {
        const { promptId, promptKeys } = proc;
        if (!promptId || proc.promptStarted) {
            return;
        }
        proc.onPromptDropped = () => {
            proc.stoppedPrompt = undefined;
            this.takenBack.set(sessionId, promptKeys);
            // With no turn of its own running, the CLI has nothing left to end and sends no result: the
            // next prompt would wait out the whole grace for one. A turn of its own that has yet to print
            // anything ends within this time.
            setTimeout(() => {
                if (proc.promptId === promptId && !proc.turnOpen) {
                    proc.interruptOwed = false;
                }
            }, NO_RESULT_MS).unref?.();
        };
        void this.control(proc, { subtype: "cancel_async_message", message_uuid: promptId }, 5000);
    }
    /** The finish a step sends: a failure after text is held for the turn's end (`failed-step.ts`). A
     *  refusal reported as a failure is not: that text is never to be shown to a model. */
    finishOf(options, tr, reason) {
        let rule;
        let waiting;
        try {
            if (reason.kind === "error") {
                rule = this.ctx?.llm?.providerRetryPolicy?.(options.provider);
                waiting = this.ctx?.agents?.get?.(asSessionId(options.sessionId))?.inbox?.nextStep.length;
            }
        }
        catch {
            // The mount was taken away while the turn ran: with neither, the failure goes out as it is.
            rule = undefined;
        }
        return endStep(reason, {
            sessionId: options.sessionId,
            saidText: tr.saidText && !tr.refusalEnded,
            waiting,
            rule,
        });
    }
    /** Pass a Stop on to Claude while dsh runs a tool for a turn Claude began on its own: no step reads
     *  then, so `onAbort` is not there to hear it. In a prompt's own turn nothing is sent: Claude waits
     *  for the tool's answer, and the next message brings it. A CLI that does not report where the
     *  prompt stands counts as in the prompt's turn. */
    stopDuringTool({ sessionId, signal }, proc) {
        const onStop = () => {
            const own = proc.promptId === undefined || proc.promptQueued;
            if (!own || proc.relays.size === 0 || abortKind(signal) === "disposed") {
                return;
            }
            // Stopped stays stopped: this turn left a wait standing that a prompt would have ended.
            this.currentLimitWaits().clear(sessionId);
            this.takeBackPrompt(sessionId, proc);
            if (!this.interruptCli(proc)) {
                return;
            }
            // Given up by the CLI, the prompt goes out with the next one (`takeBackPrompt`).
            proc.stoppedPrompt = proc.promptId === undefined ? undefined : proc.promptKeys;
            // The CLI hangs up on the calls as it stops, and that settles them. Left here, the next
            // message would go out as their answer.
            proc.relays.clear();
            this.publishAsides(sessionId);
        };
        signal?.addEventListener("abort", onStop, { once: true });
    }
    /** What a person reads when Claude exited: how to get it back when it is not installed (any more),
     *  with the raw exit in brackets, else the exit alone. */
    exitText(proc, sessionId) {
        const far = this.hostLabelFor(sessionId);
        const host = far ?? hostname();
        const error = (proc.stderr || proc.stray).trim();
        const exited = serverText("claudeExited", {
            code: String(proc.exitCode),
            detail: error || serverText("noOutput"),
        });
        const missing = 
        // A working folder that is gone fails the spawn with the same words.
        (/^spawn .+ ENOENT$/m.test(error) && existsSync(proc.cwd)) ||
            cliProblem({ exit: proc.exitCode, error }, this.commandFor(far))?.kind === "missing";
        return missing
            ? `${serverText("notInstalledError", { host })} (${exited})`
            : withAcceptProgram(exited, host);
    }
    /** Why a turn that neither finished nor parked ended. */
    endReason(proc, options, idle) {
        if (options.signal?.aborted) {
            return { kind: "aborted", failure: { message: "aborted", code: "ABORTED" } };
        }
        if (idle) {
            return {
                kind: "error",
                failure: {
                    message: serverText("idleStopped", {
                        s: String(Math.round((proc.idleKilledAfterMs ?? this.config.idleTimeoutMs) / 1000)),
                    }),
                    code: "IDLE_TIMEOUT",
                },
            };
        }
        this.noteAcceptProgram(options.sessionId, (proc.stderr || proc.stray).trim());
        return {
            kind: "error",
            failure: {
                message: this.exitText(proc, options.sessionId),
                code: "PROVIDER_ERROR",
            },
        };
    }
    /** The persistent turn loop: drive one session's turn end to end. Stream the chunks, relay
     * tool calls, honor interrupts and usage limits, and yield the finish. */
    async *turn(options, forceFresh) {
        if (options.signal) {
            this.turnSignals.set(options.sessionId, options.signal);
        }
        // Before anything reads the session's process: what this turn sends depends on what the Claude
        // from before a restart already has, and that one is not registered until it is picked up.
        if (this.pickingUp) {
            await this.pickedUp(this.pickingUp, options.signal);
        }
        const asides = sideQuestionsIn(options.messages).filter((a) => a.message.source?.rpcId === undefined || !this.asked.has(a.message.source.rpcId));
        if (asides.length > 0) {
            const held = this.processes.get(registryKey(this.providerId, options.sessionId));
            for (const aside of asides) {
                const rpcId = aside.message.source?.rpcId;
                // dsh re-sends the same batch on every step of a turn; one ask per message.
                if (rpcId !== undefined) {
                    this.asked.add(rpcId);
                }
                // The main mount owns the ring the side-questions route reads, so an aside typed in a
                // session on an SSH box is asked there too, not on this box's own instance.
                this.asideOwner().askSideQuestion(options.sessionId, aside.question);
            }
            if (this.asked.size > ASIDE_ASKED_KEEP) {
                for (const id of [...this.asked].slice(0, this.asked.size - ASIDE_ASKED_KEEP)) {
                    this.asked.delete(id);
                }
            }
            const taken = new Set(asides.map((a) => a.message));
            const messages = (options.messages ?? []).filter((m) => !taken.has(m));
            options = { ...options, messages };
            // Nothing else was typed and no step is waiting on us: the aside is the whole turn.
            const midTurn = held?.alive === true && (held.relays.size > 0 || held.parked !== undefined);
            const typed = this.withoutStopped(options.sessionId, messages);
            if (!midTurn && !hasPendingInput(typed, { sent: held?.sent })) {
                yield* new Translator({ toolActivity: false }).wholeBlock("text", `Asked as a side question. The answer opens in the ✻ aside bubble.`);
                yield { type: "finish", reason: { kind: "stop" } };
                return;
            }
        }
        // A streamed mirror turn: the followup openStream sent carries the running terminal exchange's
        // prompt; the reply fills live from the transcript as it grows. Nothing goes to Claude.
        const stream = this.streaming.get(options.sessionId);
        const streamMine = stream && afterLastAssistant(options.messages).find((m) => m.id === stream.id);
        if (stream && streamMine) {
            const messages = (options.messages ?? []).filter((m) => m !== streamMine);
            options = { ...options, messages };
            yield* this.streamMirror(options.sessionId, stream);
            if (!typedAfterMirror(this.withoutStopped(options.sessionId, messages))) {
                yield { type: "finish", reason: { kind: "stop" } };
                setTimeout(() => void this.pumpMirror(options.sessionId), 1000).unref?.();
                return;
            }
        }
        // A mirror turn: the followup pumpMirror sent is the terminal's prompt, shown as a user message
        // of its own; its answer is the reply the terminal already got. Nothing goes to Claude, whose
        // transcript holds both. A prompt typed into the same batch goes on as usual after it.
        const mirror = this.mirrors.get(options.sessionId);
        const flight = mirror?.inFlight;
        const mine = flight && afterLastAssistant(options.messages).find((m) => m.id === flight.id);
        if (mirror && flight && mine) {
            mirror.inFlight = undefined;
            const messages = (options.messages ?? []).filter((m) => m !== mine);
            options = { ...options, messages };
            yield* new Translator({ toolActivity: false }).wholeBlock("text", mirrorReply(flight.turn, this.config.toolTextLimit));
            if (!typedAfterMirror(this.withoutStopped(options.sessionId, messages))) {
                yield { type: "finish", reason: { kind: "stop" } };
                // The next exchange, once dsh has closed this turn: a followup sent while it closes would
                // ride in as a steer. ponytail: a fixed second stands in for a turn/end hook dsh does not
                // give a provider.
                setTimeout(() => void this.pumpMirror(options.sessionId), 1000).unref?.();
                return;
            }
        }
        // First of all, the CLI's answer to the last Stop: it says whether that prompt was taken back,
        // which decides what this one carries. A step that answers a relayed call has no Stop behind it.
        const last = this.processes.get(registryKey(this.providerId, options.sessionId));
        if (!last?.relays.size) {
            await stopSettled(last, options.signal);
        }
        const cont = this.continuationFor(options, forceFresh);
        options = cont.options;
        // dsh brings what its tool answered and nothing else, and the Claude that asked is gone.
        const unheard = this.unheard.get(options.sessionId);
        if (cont.mode === "prompt" && unheard && !hasPendingInput(options.messages)) {
            const fresh = afterLastAssistant(options.messages);
            if ([...unheard.calls].some((id) => toolResultFor(fresh, id))) {
                yield {
                    type: "finish",
                    reason: options.signal?.aborted
                        ? { kind: "aborted", failure: { message: "aborted", code: "ABORTED" } }
                        : { kind: "error", failure: unheard.failure },
                };
                return;
            }
        }
        const goingOn = cont.mode === "prompt" ? this.childrenGoingOn(options) : [];
        if (goingOn.length > 0) {
            options = cont.options = withChildrenLine(options, goingOn);
        }
        // The usage this request reports is what dsh prices next, so a compaction before it is spent.
        this.compactedSinceRequest.delete(options.sessionId);
        // A new Claude turn: a pending summary covers none of it, and dsh's check at its start has
        // already settled what was owed (`compactionFromCli`). An abandoned turn comes back through here
        // as a prompt.
        if (cont.mode === "prompt") {
            if (!this.compactWaits(options.sessionId)) {
                this.compactQueued.delete(options.sessionId);
            }
            this.pendingCompactions.delete(options.sessionId);
            this.owedCompactions.delete(options.sessionId);
        }
        if (cont.mode === "abandon") {
            for (const r of cont.proc.relays.values()) {
                r.reject(new Error("dsh moved on without a result for this tool call"));
            }
            cont.proc.relays.clear();
            cont.proc.kill();
            this.processes.delete(registryKey(this.providerId, options.sessionId));
            this.publishProcesses();
            yield* this.turn(options, true);
            return;
        }
        const { prep, proc } = cont.proc
            ? { prep: requirePrep(cont.proc), proc: cont.proc }
            : await this.acquire(options, forceFresh);
        if (proc === null) {
            yield* this.oneShot(options);
            return;
        }
        // The turn's only waits before it marks the process busy. acquire() claimed the process, and
        // the spawn cap and idle reaper skip a claimed one, so a failure here hands the claim back.
        let rowsOk;
        try {
            rowsOk = (await rowsSupported()).ok;
        }
        catch (error) {
            proc.claimed = false;
            throw error;
        }
        proc.prep = prep;
        if (cont.mode !== "relay") {
            proc.dshIds = new Set(); // ids only need to survive a relay round trip
            proc.dshCalls = new Map();
            proc.relayed = new Set();
            // dsh clears the todo panel at turn/start; re-append the last list now that the turn is
            // open (a todo/write outside an open turn is rejected by dsh's todo invariant).
            this.restoreTodos(options.sessionId);
        }
        // Compute turn/step once per stream from the open session; used by native tool callbacks.
        let turnStep;
        let formatVersion = 0; // session log format; 0 = dsh before 0.1.5
        let firstChunkAt = 0; // when the first stream chunk landed, for time-to-first-token
        const callSeqs = new Map(); // callId → tool/call seq the result must cite
        try {
            const session = this.ctx?.sessions?.get?.(asSessionId(options.sessionId));
            if (session) {
                // The open turn and step are the newest of each kind, so the scan runs from the tail and
                // stops at the first of each: a few events on a long session instead of all of them
                // (Opus audit, 2026-09-18: the forward walk cost two full passes per turn).
                let turn;
                let step;
                const events = session.snapshotEvents();
                for (let i = events.length - 1; i >= 0 && (turn === undefined || step === undefined); i--) {
                    const e = events[i];
                    // turn/start and step/start events carry their number in data.
                    if (e === undefined) {
                        continue;
                    }
                    else if (turn === undefined && e.type === "turn/start") {
                        turn = numberValue(e.data.turn);
                    }
                    else if (step === undefined && e.type === "step/start") {
                        step = numberValue(e.data.step);
                    }
                }
                if (turn !== undefined && step !== undefined) {
                    turnStep = { turn, step };
                }
                formatVersion = session.header.version;
            }
        }
        catch {
            // session unavailable; native rows will fall back to old reasoning blocks
        }
        const rowMode = nativeToolRows({ toolActivity: this.config.toolActivity, toolsInline: this.toolsInline() }, formatVersion, rowsOk);
        if (rowMode.refused && !this.rowsRefused.has(options.sessionId)) {
            this.rowsRefused.add(options.sessionId);
            this.log("warn", `toolsInline: false ignored: dsh session format v${formatVersion} refuses unadvertised tool rows (the log would not load after a migration); rendering tool activity inline`);
        }
        /** Append a native tool's result row citing its tool/call. Rows mode only; the closure is
         *  shared by the translator (a result frame) and the relay boundary (a placeholder for a call
         *  still running when the step must end). Deletes the call from `callSeqs` either way. */
        const appendNativeResult = turnStep && rowMode.rows
            ? (callId, text, isError, meta) => {
                try {
                    const session = this.ctx?.sessions?.get?.(asSessionId(options.sessionId));
                    if (!session) {
                        return;
                    }
                    const callSeq = callSeqs.get(callId);
                    callSeqs.delete(callId);
                    // createToolResultMessage returns dsh's own tool-result message (a user message
                    // holding a tool-result block up to 0.1.6, a `role: "tool"` message from 0.1.7);
                    // session.append validates the shape at runtime either way.
                    const message = createToolResultMessage({
                        callId: asToolCallId(callId),
                        content: [{ type: "text", text }],
                        isError,
                    });
                    const resultEvent = { turn: turnStep.turn, step: turnStep.step, message };
                    session.append("tool/result", meta ? { ...resultEvent, meta } : resultEvent, 
                    // SAFETY: sourceEventSeqs is optional when no call was recorded; invariant allows TOOL_NOT_STARTED as fallback
                    {
                        surfaceOp: "append",
                        sourceEventSeqs: callSeq !== undefined ? [callSeq] : [],
                    });
                }
                catch (error) {
                    this.log("warn", `native tool result append failed: ${errorText(error)}`);
                }
            }
            : undefined;
        // Close every native call still open with a placeholder result. dsh refuses a log whose step
        // ends over a tool/call with no tool/result ("step/end leaves unresolved tool call", a session
        // lost 2026-09-23), and a step ends on every turn exit: a relay boundary, a normal finish, a
        // steer park, or the process dying mid-step (a dsh-web restart, a crash) with parallel native
        // calls in flight. Both exit paths call this: the relay wait below, and the main loop's tail.
        // A no-op on the happy path, where result frames already emptied callSeqs.
        const flushPending = () => {
            for (const callId of callSeqs.keys()) {
                appendNativeResult?.(callId, serverText("resultPending"), false);
            }
        };
        const tr = new Translator({
            toolActivity: this.config.toolActivity,
            continueAfterLimit: this.config.continueAfterLimit,
            throttleDelay: () => this.currentLimitWaits().throttleDelay(options.sessionId),
            refusalAsFailure: this.config.refusalAsFailure,
            timeZone: clientTimeZone(options.messages),
            toolTextLimit: this.config.toolTextLimit,
            relay: this.mcp !== undefined && this.config.dshTools,
            dshIds: proc.dshIds,
            dshCalls: proc.dshCalls,
            relayed: proc.relayed,
            hostLabel: this.hostLabelFor(options.sessionId),
            settingsKey: prep.settingsKey,
            via: prep.via,
            // A 5xx or 529 asks the status page once a minute; the note lands on the next retry line.
            statusNote: () => {
                const known = peekStatus();
                if (known === undefined) {
                    void anthropicStatus();
                }
                return degradedNote(known);
            },
            log: this.log.bind(this),
            onHookRun: (run) => this.noteHookRun(options.sessionId, run),
            onProgress: (p) => {
                const cur = this.liveTurn.get(options.sessionId) ?? {
                    at: Date.now(),
                    // The stall clock counts from the turn's start, as the CLI's does: a slow first byte
                    // tints the line past 10 s. The first stream frame moves it.
                    frameAt: Date.now(),
                    effort: options.reasoningEffort ?? undefined,
                };
                if (p.frame) {
                    cur.frameAt = Date.now();
                }
                if (p.tool !== undefined) {
                    cur.tool = p.tool;
                }
                const modeChanged = p.mode !== undefined && p.mode !== cur.mode;
                if (p.mode !== undefined) {
                    cur.mode = p.mode;
                }
                if (p.relay !== undefined) {
                    cur.relay = { name: p.relay.name, at: Date.now() };
                }
                if (p.compacting !== undefined) {
                    cur.compactingAt = p.compacting ? Date.now() : undefined;
                }
                if (p.thinking !== undefined) {
                    cur.thinking = p.thinking;
                }
                // When the burst began, kept here rather than in the tab: a tab opened mid-think must read
                // the true age of the burst, not the time since it first looked.
                if (p.thinkingOpen !== undefined) {
                    const now = Date.now();
                    if (!p.thinkingOpen && cur.thinkingAt !== undefined) {
                        cur.thoughtMs = now - cur.thinkingAt;
                        cur.thoughtAt = now;
                    }
                    cur.thinkingOpen = p.thinkingOpen;
                    cur.thinkingAt = p.thinkingOpen ? now : undefined;
                }
                // Never lower than what the row already showed: the CLI's own line takes the max of the
                // estimate and the usage figure (its responseLength reducer), so a block whose estimate ran
                // high does not make the count step backwards when the real number lands.
                if (p.output !== undefined) {
                    cur.output = Math.max(p.output, (cur.output ?? 0) + (cur.thinking ?? 0));
                    cur.thinking = undefined;
                }
                this.liveTurn.set(options.sessionId, cur);
                const body = () => ({
                    kind: "live-turn",
                    session: options.sessionId,
                    data: this.liveTurnReply(options.sessionId),
                });
                // A mode change is the sweep flipping direction; a second late it reads as noise. The
                // figures still ride the 1 s coalesce.
                if (modeChanged) {
                    hub.flush(`live-turn:${options.sessionId}`, body());
                }
                else {
                    hub.coalesce(`live-turn:${options.sessionId}`, body);
                }
            },
            onToolCall: turnStep && rowMode.rows
                ? (callId, toolName, args) => {
                    // Claude's own tools and dsh calls that ran inside the bridge are marked apart, so a
                    // rebuilt transcript names each the way Claude called it (`seed.ts`).
                    const { id: announced, name: mapped } = announcementOf(callId, toolName);
                    try {
                        const session = this.ctx?.sessions?.get?.(asSessionId(options.sessionId));
                        // dsh 0.1.7 loads a session only if every tool/call row was announced by a
                        // tool-call block in an assistant message before it, in the same step ("has no
                        // advertised tool lifecycle" otherwise, and the session is refused at the next
                        // restart). Claude runs the tool inside one step and the step's own message
                        // settles after, so the announcement is a message of its own: one tool-call
                        // block, no text, an empty stream like the Import seed writes. Shape checked
                        // against 0.1.7's strict loader on 2026-09-22; 0.1.5's migration wanted the same.
                        // SAFETY: the same row shape the Import seed appends; session.append validates
                        // it at runtime
                        session?.append("assistant/message", {
                            turn: turnStep.turn,
                            step: turnStep.step,
                            message: {
                                role: "assistant",
                                source: { kind: "model", provider: this.providerId, model: options.model },
                                id: announced,
                                content: [{ type: "tool-call", id: callId, name: mapped, arguments: args }],
                            },
                            stream: [],
                        }, { surfaceOp: "append" });
                        // SAFETY: append accepts plain-object data; seq is a number at runtime even though SessionSeq is branded
                        const seq = session?.append("tool/call", {
                            turn: turnStep.turn,
                            step: turnStep.step,
                            callId,
                            name: mapped,
                            arguments: args,
                        })?.seq;
                        if (seq !== undefined) {
                            callSeqs.set(callId, seq);
                        }
                        return seq;
                    }
                    catch (error) {
                        this.log("warn", `native tool call append failed: ${errorText(error)}`);
                        return undefined;
                    }
                }
                : undefined,
            redact: this.redact,
            onTask: (taskId, patch) => {
                if (!options.sessionId) {
                    return;
                }
                this.noteTask(options.sessionId, taskId, patch);
            },
            noteApiKey: () => {
                if (proc.apiKeyNoted) {
                    return false;
                }
                proc.apiKeyNoted = true;
                return true;
            },
            onInit: (names, tools, pluginErrors, pluginWarnings) => {
                // commands_changed re-sends the command catalog alone, so an empty tool list means "not
                // told", not "no tools": overwriting would drop what the init frame established.
                if (options.sessionId && tools.length > 0) {
                    this.sessionTools.set(options.sessionId, tools);
                }
                // An init frame is authoritative for plugin errors (a clean load sends []), so write whenever
                // the array is defined; commands_changed passes undefined and is skipped.
                if (options.sessionId && pluginErrors !== undefined) {
                    this.sessionPluginErrors.set(options.sessionId, pluginErrors);
                }
                // reload_plugins carries no warning_count (probe 2026-09-19), so warnings refresh only from
                // a fresh init frame, never on a reload; a clean load sends [] and clears them.
                if (options.sessionId && pluginWarnings !== undefined) {
                    this.sessionPluginWarnings.set(options.sessionId, pluginWarnings);
                }
                const agent = this.ctx?.agents?.get?.(options.sessionId);
                if (names.length > 0) {
                    if (options.sessionId) {
                        this.sessionCommands.set(options.sessionId, names);
                    }
                    void this.bridgeCommands(names, agent).catch((cause) => this.log("warn", `command bridge: ${errorText(cause)}`));
                }
                this.mountCompactOverride(agent);
            },
            onModel: (rec) => {
                // Bank the switch for the session so the notice and the picker read it at the stop
                // transition. `rec` omits sessionId and at; fill them here (the translator has no clock).
                if (options.sessionId) {
                    this.sessionFallbacks.set(options.sessionId, {
                        ...rec,
                        sessionId: options.sessionId,
                        at: Date.now(),
                    });
                    this.publishAsides(options.sessionId);
                }
            },
            onResult: (summary, end) => {
                // ponytail: ring buffer capped at 50 entries per session; now also persisted to disk so it
                // survives a dsh restart. Upgrade only if per-turn granularity beyond 50 is needed.
                // Time-to-first-token: prompt write to first chunk. Guard against a wake-only turn (no
                // prompt sent) and a clock that ran backwards; reset so the next turn measures its own.
                if (firstChunkAt > 0 && proc.promptSentAt > 0 && firstChunkAt >= proc.promptSentAt) {
                    summary.ttftMs = firstChunkAt - proc.promptSentAt;
                }
                proc.promptSentAt = 0;
                // `total_cost_usd` and `duration_api_ms` arrive as running totals, not this turn's figures.
                // Every reader sums these records: the footer pill, the cost dialog, the /turns route. So
                // the difference is taken here, once, and what is stored is the turn's own.
                const costSoFar = summary.costUsd;
                const apiMsSoFar = summary.apiMs;
                // A process picked up mid-life with no record of its totals: the figure is the session so
                // far and this turn's part of it cannot be told, so the turn counts nothing, once.
                summary.costUsd = proc.totalsUnknown ? 0 : turnDelta(costSoFar, proc.costSoFar);
                summary.apiMs = proc.totalsUnknown ? 0 : turnDelta(apiMsSoFar, proc.apiMsSoFar);
                proc.totalsUnknown = false;
                // A result frame without a figure reads as 0 here. Taken as the new total, it charged the
                // whole session to the next turn, and a restart seeded from it did the same. A total that
                // really is 0 (the CLI's counter after `/clear`) is a figure, and is taken.
                if (summary.noTotals !== true) {
                    proc.costSoFar = costSoFar;
                    proc.apiMsSoFar = apiMsSoFar;
                }
                delete summary.noTotals;
                summary.costTotal = proc.costSoFar;
                summary.apiTotal = proc.apiMsSoFar;
                if (prep.via !== undefined) {
                    summary.via = prep.via;
                }
                const buf = this.turnBuffer.get(options.sessionId) ?? [];
                buf.push(summary);
                if (buf.length > TURN_RING) {
                    buf.shift();
                }
                this.turnBuffer.set(options.sessionId, buf);
                this.publishTurns(options.sessionId);
                void saveTurnRecords(this.stateDir, options.sessionId, buf);
                // Stop pressed in dsh aborts the step, and the CLI still answers with a result: that is the
                // person at the desk, not a turn to tell their phone about.
                if (!options.signal?.aborted) {
                    this.notifyLater(options.sessionId, end.failed ? "failed" : "finished", {
                        detail: () => lastLine(end.reply),
                    });
                }
                // Detached: the review reads the tree after the turn and must never hold up the next one.
                void opinions.turnEnded(options.sessionId);
                // The window this model actually runs at, asked once per model between turns so dsh's
                // context ring is right before anyone opens the breakdown. A model switched mid-session is
                // an id this process has not asked about, so the next result asks again for the model it
                // switched to. A session on the mount's default names no model, which is why the guard is
                // what this process asked rather than what the bank holds: nothing would ever ask for it.
                // A figure read back from `context-windows.json` does not count as asked, so a stored one
                // is refreshed on the first turn after a restart.
                const asking = proc.spec.model ?? "";
                if (proc.windowAskedFor !== asking && (asking === "" || !windowReportedThisBoot(asking))) {
                    proc.windowAskedFor = asking;
                    void this.contextUsage(options.sessionId).catch(() => { });
                }
            },
            onToolResult: appendNativeResult,
        });
        const pending = new Map(); // control request id → AbortController
        // Set once this step starts gathering a relay batch; from then on it ends on that relay.
        let relaying = false;
        let outcome = "ended"; // ended | finished | relayed | parked | retry
        // `options` is the continuation's: messages Claude already got live are dropped from it.
        const wakeOnly = cont.mode === "prompt" &&
            wakeOnlyTurn(options.messages, { drops: prep.drops, copies: prep.copies });
        // Whether the CLI has something of this step's to stop: a new prompt is not with it yet.
        let opened = cont.mode !== "prompt" || wakeOnly;
        const onAbort = () => {
            // A dsh shutdown in keeper mode: leave Claude alone. It finishes the turn into the keeper's
            // buffer and the next boot drains it (2026-09-05: the interrupt here cancelled the reply that
            // followed a restart command, so the drain had nothing to show).
            const kind = abortKind(options.signal);
            // The process's own mode, not the switch: one started under a keeper stays one until its
            // next turn respawns it, and a shutdown must leave it running. `?.` as in sendInitialize:
            // the suite's fake processes carry no spec, and read as a keeper, the old default.
            const spawnMode = proc.spec?.child ?? "keeper";
            const interrupt = interruptOnAbort(kind, spawnMode);
            // Evidence for the keeper deaths seen with a tool running at shutdown (2026-09-06): which
            // abort reached the turn and what it did about it.
            void trace(join(this.stateDir, "resume.log"), `abort ${options.sessionId}: kind=${kind ?? "none"} spawn=${spawnMode} interrupt=${interrupt} toolPending=${tr.toolPending}`);
            if (!interrupt) {
                return undefined;
            }
            // Ask the CLI to stop; it answers with a result and stays alive for the next turn. Kill only
            // if it does not.
            tr.aborting = true;
            // Any abort but dsh's own shutdown is a person's Stop.
            const byPerson = kind !== "disposed";
            if (byPerson) {
                // Stopped stays stopped: a usage reset does not start the session again.
                this.currentLimitWaits().clear(options.sessionId);
            }
            // No turn of this step's is running: its prompt has not gone out, or its result was read, or
            // that result is queued behind the ones the turn still has to skip.
            const over = !opened || tr.finished || (proc.countStaleResults?.() ?? 0) > proc.staleResults;
            // Claude has yet to start, so it has read nothing and hears no interrupt: call the start off
            // and give the prompt out with the next one.
            if (proc.starting) {
                if (proc.promptKeys.size > 0) {
                    this.takenBack.set(options.sessionId, proc.promptKeys);
                }
                proc.stoppedByPerson = byPerson;
                return proc.kill();
            }
            this.takeBackPrompt(options.sessionId, proc);
            if (!this.interruptCli(proc, over)) {
                proc.stoppedByPerson = byPerson;
                return proc.kill();
            }
            // From the write on, the prompt is Claude's; one held back by this Stop goes out next time.
            if (cont.mode === "prompt" && opened && !wakeOnly) {
                proc.stoppedPrompt = proc.promptKeys;
            }
            // A process that ignores the interrupt is killed after a grace period, except under a keeper:
            // there the idle watchdog already ends a hung process, and a kill here cost a respawn on
            // every model switch (2026-09-06 21:08: abort kind=none, kill at +5 s, "claude exited 143").
            if (!killAfterGrace(spawnMode)) {
                return undefined;
            }
            // `interruptOwed` and not this step's `tr.finished` alone: dsh can close the step before the
            // CLI's answer arrives, and the answer then lands with no turn reading. The process had
            // obeyed, yet it was killed here, and a prompt sent inside the grace died with it.
            const fallback = setTimeout(() => {
                if (!tr.finished && proc.interruptOwed) {
                    proc.stoppedByPerson = byPerson;
                    proc.kill();
                }
            }, INTERRUPT_GRACE_MS);
            fallback.unref?.();
            return undefined;
        };
        options.signal?.addEventListener("abort", onAbort, { once: true });
        // Stopped during the waits above, before there was a listener to hear it.
        if (options.signal?.aborted && opened) {
            onAbort();
        }
        proc.busy = true;
        proc.heldForResume = false;
        proc.turnsRead++;
        this.publishProcesses();
        if (cont.mode === "prompt") {
            void this.withdrawDrainNotices(options.sessionId);
        }
        proc.claimed = false;
        proc.lastUsed = Date.now();
        // A prompt, our own notice too, takes the place of the wait. A turn that only shows what Claude
        // wrote by itself does not: it may have nothing to show and end at once.
        const waits = this.currentLimitWaits();
        const waitedUntil = wakeOnly ? waits.until(options.sessionId) : waits.clear(options.sessionId);
        this.childrenNamed(options.sessionId, goingOn);
        markBusy(options.sessionId, true, join(this.stateDir, "busy.json")).catch((cause) => this.log("warn", `busy.json: ${errorText(cause)}`));
        const handleControl = this.handleControl.bind(this);
        // A tool call is silence the CLI owes us nothing during: a build, a test run or an MCP server
        // that thinks about it for a while. Clearing the watchdog for it left a call that never returns
        // with no deadline at all, so the turn sat there until someone noticed. It gets a longer
        // deadline instead, re-armed by every event the way the base one is.
        const armToolIdle = () => this.armIdle(options.sessionId, proc, true, this.config.idleTimeoutMs * TOOL_IDLE_FACTOR);
        /** Push the base deadline out while a relay batch gathers: the stream is live, so the longer
         *  tool deadline its first tool_use armed no longer applies. */
        const rearmIdle = () => this.armIdle(options.sessionId, proc);
        const resolveControl = this.resolveControl.bind(this);
        /** One CLI event. Returns what the loop should do next. */
        // The generator below is a plain function, so the adapter is reached through this closure.
        const noteLogin = (r) => this.noteTurnLogin(options.sessionId, r);
        /** Look up what `finishReason` says about a model only a router serves. Asked when a turn has
         *  failed, since it reads files and a turn that works has no use for it. */
        const noteRouterOnly = async () => {
            tr.routerOnly = await this.routerOnly(prep.spec.model).catch(() => undefined);
        };
        const publishAsidesFor = () => this.publishAsides(options.sessionId);
        /** Tell this session's tabs its context was just compacted (`publishCompacted`). */
        const publishCompacted = () => this.publishCompacted(options.sessionId);
        // Bound here: `dispatch` is a plain generator function, so `this` is not the adapter inside it.
        const compactSummary = async (preTokens) => {
            const summary = await this.compactSummary(prep.cwd, prep.session?.id, preTokens);
            if (summary !== undefined && this.config.cliCompaction) {
                this.pendingCompactions.set(options.sessionId, summary);
                void this.syncCompaction(options.sessionId);
            }
            return summary;
        };
        /** The event's chunks, with the finish of a failed turn put as `finishOf` says. */
        const translated = (event) => tr
            .translate(event)
            .map((c) => c.type === "finish" ? { ...c, reason: this.finishOf(options, tr, c.reason) } : c);
        const dispatch = async function* (event) {
            if (event.type === "idle_warning") {
                yield* tr.wholeBlock("reasoning", `⏳ Idle watchdog: no output for ${event.silentSeconds}s, stopping in ${event.leftSeconds}s`);
                return "continue";
            }
            if (event.type === "control_request") {
                yield* handleControl(event, options, prep, proc, pending, tr);
                return "continue";
            }
            if (event.type === "control_cancel_request") {
                pending.get(event.request_id)?.abort();
                return "continue";
            }
            if (event.type === "control_response") {
                resolveControl(event);
                return "continue";
            }
            if (event.type === "timeout") {
                return "continue";
            }
            // The stopped prompt was given up before Claude began it: no result may follow.
            if (event.type === "command_lifecycle" &&
                event.state === "cancelled" &&
                event.command_uuid === proc.promptId &&
                tr.aborting) {
                return "ended";
            }
            if (isStaleResume(event) && proc.resuming && !forceFresh) {
                return "retry";
            }
            // The CLI's text for a failure comes just before that turn's result. Looked up here and not at
            // the result: a Stop during a wait there found a turn neither running nor finished, and an
            // interrupt no idle CLI answers was left owed.
            if (event.type === "assistant" &&
                event.is_api_error_message === true &&
                !event.parent_tool_use_id) {
                await noteRouterOnly();
            }
            const stale = proc.staleResults > 0;
            // After a Stop the next result ends the step, whichever turn it stopped.
            if (event.type === "result" &&
                (stale || (!tr.aborting && proc.promptQueued && event.origin))) {
                // End of a turn Claude ran on its own, before the prompt was written (see
                // ClaudeProcess.countStaleResults) or ahead of answering it (see ClaudeProcess.promptQueued).
                // Its text already streamed into this step. On a wake-only turn the last one ends the
                // turn; under a real prompt, draw a rule and keep reading for the real reply.
                if (stale) {
                    proc.staleResults--;
                }
                if (wakeOnly && proc.staleResults === 0) {
                    yield* translated(event);
                    return "finished";
                }
                // Its first chunk was not the reply's.
                firstChunkAt = 0;
                yield* tr.drawFailureText();
                // A leftover task's notice can end without a word from Claude: nothing to set apart.
                if (event.num_turns !== 0) {
                    yield* tr.wholeBlock("text", "\n\n---\n\n");
                }
                return "continue";
            }
            if (firstChunkAt === 0 && (event.type === "stream_event" || event.type === "assistant")) {
                firstChunkAt = Date.now();
            }
            yield* translated(event);
            // The CLI's compaction summary never rides the stream; it is in the transcript by the time
            // the boundary frame lands, or a moment after. Folded under the ✓ line the way dsh's own
            // compaction row expands to its summary.
            if (event.type === "system" && event.subtype === "compact_boundary") {
                publishCompacted();
                const pre = event.compact_metadata?.pre_tokens;
                const summary = await compactSummary(Number.isFinite(pre) ? Number(pre) : undefined);
                if (summary !== undefined) {
                    yield* tr.wholeBlock("reasoning", `${serverText("compactSummaryHead")}\n\n${summary}`);
                }
            }
            if (event.type === "result") {
                noteLogin(event);
            }
            if (tr.toolPending) {
                armToolIdle();
            } // tool running: silence is expected, but not forever
            if (tr.finished) {
                forgetSteers(proc);
                publishAsidesFor();
                return "finished";
            }
            // Not while a dialog is open: this result belongs to one call of a batch, another call of it
            // is still waiting on a person, and ending the step would abort that dialog in `finally`.
            // The CLI takes the steer once the whole batch has answered, so the answered call's own
            // result comes next and the step parks there. If none ever comes, the steer is handled as
            // one that never met a tool result is: at the turn's end.
            // Nor once a relay batch is being gathered: the step is already ending, on that relay, and a
            // park from inside the batch left through its "turn ended under us" exit, which rejected the
            // relayed calls although nothing had ended. dsh draws the steer when it opens the next step,
            // and that step drops this flag.
            // Nor while a call of the message is still out: the CLI takes the steer
            // only once the whole batch has answered. A park on the first of two results closed the
            // slower call with a placeholder row, left a dsh call of the same message to run without
            // its card, and a nested agent's inner result parked the step under the agent itself.
            // Nor at a user frame of the CLI's own text (a slash command's output, a compaction
            // summary): it is no tool result, so nothing has been handed the steer. The CLI marks the
            // frames it writes in the user's place `isSynthetic` (meta text such as a skill body or a
            // hook's added context, the compaction summary, a Stop hook's block reason like the test
            // gate's), even when the text comes in an array; a message typed meanwhile waits for a turn
            // of its own (probed on 2.1.332), so none of them parks. The plugin's own relayed lines go out
            // `isSynthetic` too; without `--replay-user-messages` the CLI echoes none of them, and it takes
            // them at the tool result, which carries no mark (probed on 2.1.333).
            if (proc.steerPending &&
                event.type === "user" &&
                event.isSynthetic !== true &&
                Array.isArray(event.message?.content) &&
                pending.size === 0 &&
                !relaying &&
                !tr.callsOutstanding()) {
                // Tool results are in; the CLI injects the forwarded steer next. End the dsh step here
                // so dsh draws the steer now, then resume this same Claude turn on the next call. The CLI
                // takes its whole queue at one tool result (probed 2026-09-22), so no steer stays editable.
                proc.steerPending = false;
                forgetSteers(proc);
                publishAsidesFor();
                proc.parked = "steer";
                return "parked";
            }
            return "continue";
        };
        /** Claude fires parallel dsh calls as separate MCP requests: gather the batch (one per
         *  outstanding dsh tool_use block), end this step with those tool-calls, keep Claude parked on
         *  its requests, and resolve them when dsh calls back. A dialog still open for another call of
         *  the message holds the step until a person answers it. Returns the turn outcome: "relayed", or
         *  whatever ended the turn under us (its calls are then rejected). */
        const relayBatch = async function* (first) {
            relaying = true;
            const calls = [first];
            // Set once every call is parked on the process, which is where dsh's answer finds it.
            let parkedAll = false;
            try {
                const abandon = (outcomeUnderUs) => {
                    for (const c of calls) {
                        c.reject(new Error("claude turn ended before dsh could run the tool"));
                    }
                    return outcomeUnderUs;
                };
                // Claude Code starts a call the moment its tool_use block stops, while the model may still
                // be writing the next block of the same message. Counting only the blocks seen so far, the
                // batch closed on the first call, the step ended, and the sibling's request then found no
                // live turn and ran inside the bridge. So the gather lasts until the message is complete,
                // and then until every call it holds has arrived or the window passes.
                while (tr.messageOpen || calls.length < tr.relayableIds().length) {
                    const more = await proc.nextEvent(RELAY_BATCH_MS);
                    if (more === null) {
                        return abandon("ended");
                    }
                    if (more.type === "timeout") {
                        if (tr.messageOpen) {
                            continue;
                        }
                        break;
                    }
                    if (more.type !== "idle_warning") {
                        rearmIdle();
                    }
                    if (more.type === "dsh_relay") {
                        calls.push(more);
                        continue;
                    }
                    const what = yield* dispatch(more);
                    if (what !== "continue") {
                        return abandon(what);
                    }
                }
                // Claude's own Bash or Read fired beside the dsh call, and its result reaches us from the
                // CLI a moment after the relay. dsh refuses a log whose step ends with a tool/call and no
                // tool/result ("step/end leaves unresolved tool call", a session lost 2026-09-23), so wait
                // for those results here, bounded, and close any still running with a placeholder row so
                // the step ends valid. Wrong case: a Bash longer than the wait gets the placeholder, and
                // its real output shows in the next step as text under a "result" line.
                // Run flushPending on every exit from the wait below, including the two that end the turn
                // under us (pr-review #99): a step that ends with a tool/call and no tool/result is the
                // corruption this guards against whether the turn ended for a relay or because the process
                // died mid-step, and the session log outlives the process, so the append is valid either way.
                //
                // A dialog still open (an approval, a question, a plan review) belongs to another call of
                // this same message, and ending the step aborts it in `finally`: the person's approval came
                // back "cancelled before anyone answered" and the call was refused, before they could click.
                // So the relay waits for every open dialog first, with no deadline of its own: the idle
                // watchdog bounds it exactly as it bounds a dialog in a step without a relay. The stream
                // keeps flowing meanwhile. A settled dialog queues no event,
                // hence the short timed reads. The bounded wait for native results starts once no dialog is
                // open, since a call approved a moment ago has only just begun.
                let waitUntil = Date.now() + NATIVE_RESULT_WAIT_MS;
                while (pending.size > 0 || callSeqs.size > 0) {
                    const asking = pending.size > 0;
                    if (asking) {
                        waitUntil = Date.now() + NATIVE_RESULT_WAIT_MS;
                    }
                    const left = asking ? DIALOG_POLL_MS : waitUntil - Date.now();
                    if (left <= 0) {
                        break;
                    }
                    const more = await proc.nextEvent(left);
                    if (more === null) {
                        flushPending();
                        return abandon("ended");
                    }
                    if (more.type === "timeout") {
                        if (asking) {
                            continue;
                        }
                        break;
                    }
                    if (more.type === "dsh_relay") {
                        calls.push(more);
                        continue;
                    }
                    const what = yield* dispatch(more);
                    if (what !== "continue") {
                        flushPending();
                        return abandon(what);
                    }
                }
                flushPending();
                tr.claimRelayed(calls.map((c) => c.toolUseId));
                for (const call of calls) {
                    yield* relayBlocks(tr, call);
                    proc.relays.set(call.id, call);
                }
                publishAsidesFor();
                tr.onProgress?.({ relay: { name: first.name } });
                parkedAll = true;
                return "relayed";
            }
            finally {
                // A Stop ends the step with `return()` at whichever yield the gather is on, which runs
                // none of the exits above. A call gathered and not yet parked would never be answered and
                // its MCP request would stay open, so it is refused here. Rejecting one already rejected
                // by `abandon` does nothing.
                if (!parkedAll) {
                    for (const c of calls) {
                        if (!proc.relays.has(c.id)) {
                            c.reject(new Error("dsh stopped the turn before the tool ran"));
                        }
                    }
                }
            }
        };
        try {
            // A relay dsh never answered would otherwise hand its figures to the next turn.
            if (cont.mode === "prompt") {
                trackPrompt(proc, undefined);
                this.liveTurn.delete(options.sessionId);
                hub.flush(`live-turn:${options.sessionId}`, {
                    kind: "live-turn",
                    session: options.sessionId,
                    data: {},
                });
            }
            // A fresh prompt: anything already queued is output from a turn Claude ran while dsh was
            // idle (background task finished). Relay/steer modes are mid-turn; their queue is live. On a
            // wake-only turn, a turn Claude is still running on its own counts too: the early wake
            // (`noteIdleStart`) opened this turn to stream it, nothing is written, and it reads up to
            // that turn's result. Never under a typed prompt: written mid-turn, the CLI folds the
            // prompt into the running turn at a tool result and ends both with one result, which an
            // extra count would take as stale and then wait for a second one that never comes.
            proc.staleResults =
                cont.mode === "prompt"
                    ? (proc.countStaleResults?.() ?? 0) + (wakeOnly && proc.idleTurnOpen?.() ? 1 : 0)
                    : 0;
            // Our own wake notice opened this turn: nothing to send, only that queued output to show.
            // If a user prompt already drained it, there is nothing to do at all.
            if (wakeOnly && proc.staleResults === 0) {
                outcome = "finished";
                yield { type: "finish", reason: { kind: "stop" } };
                return;
            }
            // Before the prompt, never inside a turn: a reconnect is a control request on the same stdin.
            if (cont.mode === "prompt" && !wakeOnly) {
                await this.reconnectIfStale(proc, options.sessionId);
            }
            // Stopped before the prompt went out (the process was still starting or reconnecting). An
            // abort that came before the listener above was added fires nothing, so the prompt used to be
            // written all the same: Claude began a turn nobody wanted and the process was then killed.
            // A dsh shutdown is not a Stop: its prompt still goes out for the next boot to pick up.
            const stopped = options.signal?.aborted && abortKind(options.signal) !== "disposed";
            if (stopped && cont.mode === "prompt" && !wakeOnly) {
                outcome = "finished";
                yield { type: "finish", reason: this.endReason(proc, options, false) };
                return;
            }
            opened = true;
            if (!wakeOnly) {
                await this.openTurn(cont, proc, prep);
            }
            this.armIdle(options.sessionId, proc);
            for (;;) {
                const event = await proc.nextEvent();
                if (event === null) {
                    break;
                }
                if (event.type !== "idle_warning") {
                    this.armIdle(options.sessionId, proc);
                }
                if (event.type === "dsh_relay") {
                    outcome = yield* relayBatch(event);
                    break;
                }
                const what = yield* dispatch(event);
                if (what === "continue") {
                    continue;
                }
                outcome = what;
                break;
            }
            const refused = tr.limitResetAt !== undefined || tr.limitRefused;
            if (refused && !tr.aborting && this.config.continueAfterLimit) {
                this.currentLimitWaits().refused(options.sessionId, tr.limitResetAt, waitedUntil);
            }
            else if (!refused && tr.throttled) {
                if (!tr.aborting && this.config.continueAfterLimit) {
                    this.currentLimitWaits().throttled(options.sessionId);
                }
            }
            else if (!refused && outcome === "finished") {
                this.currentLimitWaits().answered(options.sessionId);
            }
            // What this step spent, once, just before the chunk that closes it. A step that streamed
            // nothing yields nothing here: dsh would rather show no pill than one it cannot prove.
            if (outcome !== "retry") {
                yield* tr.takeStepUsage();
            }
            if (outcome === "relayed") {
                this.stopDuringTool(options, proc);
                yield { type: "finish", reason: { kind: "tool-calls" } };
            }
            else if (outcome === "parked") {
                yield { type: "finish", reason: { kind: "stop" } };
            }
            else if (outcome === "retry") {
                if (prep.session) {
                    await rememberStarted(prep.session.id, false);
                }
            }
            else if (outcome === "finished") {
                if (prep.session) {
                    await rememberStarted(prep.session.id, true);
                }
            }
            else if (this.dropRejectedFlag(proc, options)) {
                // Last branch of the chain: nothing above claimed the turn, so the process died under it.
                // The CLI refused a flag the probe credited it with, exiting on argv before its first
                // frame. Nothing streamed, so running the turn again without that flag is a recovery, not
                // a repeat. Placed here rather than under a test on `outcome` because "died under us" is
                // exactly what reaching this branch means.
                outcome = "retry";
                // Same bookkeeping the stale-resume retry does: the CLI died on argv, so the session it was
                // told to start does not exist and must not be remembered as started.
                if (prep.session) {
                    await rememberStarted(prep.session.id, false);
                }
            }
            else {
                const reason = this.endReason(proc, options, proc.idleKilled);
                yield { type: "finish", reason: this.finishOf(options, tr, reason) };
            }
        }
        finally {
            // The step is over, whichever way it ended, and dsh writes step/end the moment this
            // generator settles. Close any native call the loop left open first, so that step/end never
            // lands over an unresolved tool/call. This runs in `finally`, not after the loop: a user
            // Stop makes dsh call return() on this generator at whatever yield it is parked on, and code
            // after the loop never runs (a session lost 2026-09-23 13:01 to exactly that, with #100's
            // after-the-loop flush in place). The relay path flushes its own exits, and this is a no-op
            // when result frames already emptied callSeqs.
            flushPending();
            // The turn is over, whichever way, unless the step only parked the CLI on a dsh tool or a
            // steer: dsh calls back within the same turn, and the row keeps its figures and names the
            // wait meanwhile. Every other outcome drops them.
            if (!keepsLiveTurn(outcome)) {
                this.liveTurn.delete(options.sessionId);
                hub.flush(`live-turn:${options.sessionId}`, {
                    kind: "live-turn",
                    session: options.sessionId,
                    data: {},
                });
            }
            this.clearIdle(options.sessionId);
            // A refused reply ended the turn as a failure: the session's Claude transcript, refusal
            // and all, is dropped, so the next turn on this route starts a new Claude session from dsh's
            // log instead of resuming one whose last word was the refusal.
            if (tr.refusalEnded && prep.session) {
                this.refused.set(options.sessionId, this.dropRefused(proc, prep.cwd, prep.session.id));
            }
            options.signal?.removeEventListener("abort", onAbort);
            for (const c of pending.values()) {
                c.abort();
            }
            // Backstop: the clears above run when a decision settles, which needs the answerer to honour
            // the abort. A stranded controller is harmless; a stranded awaiting entry announces a prompt
            // that no longer exists, on every reload.
            this.inputSettled(options.sessionId);
            proc.busy = false;
            proc.dropStoppedTail?.();
            this.publishProcesses();
            proc.lastUsed = Date.now();
            void this.watchTranscript(options.sessionId, prep.cwd, prep.session?.id);
            void this.pumpMirror(options.sessionId);
            // A dsh shutdown aborts the stream with a "disposed" reason. Clearing the busy mark then
            // leaves nothing for the boot resume to nudge (2026-09-05, third restart of the day), so the
            // mark stays for that one case and the next boot picks the session up.
            // A hot reload replaced this instance while the step streamed and the step then died: no
            // finished result, no Stop, no dsh shutdown. dsh does not abort that stream and does not
            // know the turn was cut short, so nothing would resume it. The mark stays and the instance
            // now mounted picks the session up (resumeAfterReload).
            const orphaned = outcome === "ended" && !tr.aborting && !options.signal?.aborted && !this.scopeActive();
            if (abortKind(options.signal) === "disposed") {
                void trace(`kept busy ${options.sessionId}: stream aborted by disposal`);
            }
            else if (orphaned) {
                void trace(join(this.stateDir, "resume.log"), `kept busy ${options.sessionId}: the step died after a hot reload replaced this instance`);
                void this.resumeAfterReload(options.sessionId);
            }
            else if (isSettled(proc) || !this.turnSignals.has(options.sessionId)) {
                this.markIdle(options.sessionId);
            }
            // Else dsh runs a tool for this turn (a `job_output` can wait for an hour) and calls again
            // with its result: the turn goes on, and `turn/end` clears the mark.
            if (outcome === "retry" || outcome === "ended") {
                // A dsh shutdown ends the stream with a "disposed" abort; in keeper mode the process must
                // outlive it (that is the point of the keeper), so leave it for the next boot to adopt.
                const disposing = abortKind(options.signal) === "disposed";
                if (!proc.spec?.child && disposing) {
                    void trace(join(this.stateDir, "resume.log"), `kept keeper process for ${options.sessionId}: dsh disposing`);
                }
                else if (tr.aborting && proc.alive) {
                    // A user Stop: the interrupt went out and the CLI answers it with a result and stays
                    // in the session for the next prompt, which is what the interrupt is for. Killing it
                    // here cost a respawn on every Stop and, on a stopped compaction, left the CLI's
                    // "Compaction canceled." queued in the transcript to replay into the next turn
                    // (2026-10-29). A CLI that never answers is the idle watchdog's (keeper) or the grace
                    // timer's (node, dsh) to end.
                    void trace(join(this.stateDir, "resume.log"), `kept process for ${options.sessionId}: interrupted, awaiting the CLI's answer`);
                }
                else if (orphaned && proc.alive) {
                    // The step died on this instance's dead scope, not on Claude, which is still working:
                    // its output is what the resume drains.
                    void trace(join(this.stateDir, "resume.log"), `kept process for ${options.sessionId}: alive past a hot reload`);
                }
                else {
                    proc.kill();
                    this.processes.delete(registryKey(this.providerId, options.sessionId));
                    this.publishProcesses();
                }
            }
        }
        if (outcome === "retry") {
            yield* this.turn(options, true);
        }
    }
    /** dsh's todo projection resets to null on every `turn/start`, so the panel empties each message.
     *  Called at the top of an open turn (dsh's invariant rejects a `todo/write` outside one), this
     *  re-appends the last todo list so it persists across messages and, because it reads persisted
     *  session events, across a restart too. Source-agnostic: works for dsh's own todo tool.
     *  Scans from the tail and stops at the newest list, so a long session pays a few events, not all. */
    restoreTodos(sessionId) {
        if (!this.config.persistTodos || !sessionId) {
            return;
        }
        try {
            const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
            if (!session) {
                return;
            }
            let todos;
            const events = session.snapshotEvents();
            for (let i = events.length - 1; i >= 0; i--) {
                const e = events[i];
                if (e?.type === "todo/write") {
                    todos = e.data.todos;
                    break;
                }
            }
            if (!Array.isArray(todos) || todos.length === 0) {
                return;
            }
            // A list whose every item is done is, to the person reading the panel, no list at all:
            // re-appending it painted a finished plan onto each new message and dsh cleared it again a
            // moment later, which is the flicker. Only work still outstanding is worth restoring.
            if (!hasPendingTodo(todos)) {
                return;
            }
            session.append("todo/write", { todos });
        }
        catch (error) {
            this.log("warn", `todo restore: ${errorText(error)}`);
        }
    }
    /** The subagents that go on by themselves, when a prompt came before this lead's own notice after a
     *  usage limit, or after the API throttled them and not their lead. The first thing a lead hears
     *  then is that they failed, and it would hand out their work again. */
    childrenGoingOn(options) {
        const { sessionId } = options;
        const waits = this.currentLimitWaits();
        if (wakeOnlyTurn(options.messages)) {
            return [];
        }
        const inLine = waits.childrenInLine(sessionId);
        if (waits.until(sessionId) === undefined) {
            return inLine;
        }
        const continued = ClaudeCodeAdapter.continuedChildren.get(sessionId) ?? [];
        return [...new Set([...continued, ...inLine])];
    }
    /** The lead's prompt is on its way with `childIds` named, so no later notice names them again. Not
     *  sooner: a prompt that found no Claude goes out a second time and has to name them too. */
    childrenNamed(leadId, childIds) {
        const continued = ClaudeCodeAdapter.continuedChildren.get(leadId);
        const waits = this.currentLimitWaits();
        for (const id of childIds) {
            continued?.delete(id);
            waits.name(id);
        }
        if (continued?.size === 0) {
            ClaudeCodeAdapter.continuedChildren.delete(leadId);
        }
    }
    /** The waits of the instance mounted now. A step can outlive a reload, and a wait armed on the
     *  replaced instance would never end. */
    currentLimitWaits() {
        return (mountedInstance(this.providerId) ?? this).limitWaits;
    }
    /** What the waits for a usage reset ask of this adapter (`LimitWaits`). */
    limitHost() {
        return {
            active: () => this.scopeActive(),
            elsewhere: (sessionId) => {
                const provider = this.sessionProvider(sessionId);
                return (provider !== undefined &&
                    provider !== this.providerId &&
                    mountedInstance(provider) !== undefined);
            },
            parentOf: async (sessionId) => (await this.subagentLink(sessionId))?.parentId,
            proceed: (sessionId, holds) => this.continueAfterLimit(sessionId, undefined, holds),
            standing: async (sessionId, model, near) => limitStanding(await this.usageForLimit(sessionId), this.limitModel(sessionId) ?? model, near),
            modelOf: (sessionId) => this.limitModel(sessionId),
            save: (sessionId, wait) => {
                saveLimitWait(this.stateDir, sessionId, wait).catch(() => { });
            },
            note: (line) => {
                void trace(join(this.stateDir, "resume.log"), `limit wait ${line}`);
            },
        };
    }
    /** The plan usage of the box a session runs on, read at most once a minute for all of them. */
    usageForLimit(sessionId) {
        const host = this.hostLabelFor(sessionId);
        const kept = this.limitUsage.get(host ?? "");
        // Either way round: a clock set back must not keep an old answer.
        if (kept && Math.abs(Date.now() - kept.at) < 60_000) {
            return kept.reply;
        }
        const read = () => readUsage(fetch, this.config.configDir ? this.claudeHome : undefined, host);
        const reply = read().then(async (first) => {
            if (first.ok || !first.ranOut) {
                return first;
            }
            // Nobody works while all wait, so nobody else renews it.
            const renewed = await this.renewLogin(sessionId);
            void trace(join(this.stateDir, "resume.log"), `login ran out, renewed=${renewed}`);
            return read();
        });
        this.limitUsage.set(host ?? "", { at: Date.now(), reply });
        return reply;
    }
    /** Have Claude renew the login of the box this session runs on. */
    async renewLogin(sessionId) {
        try {
            const cwd = this.sessionCwd(sessionId);
            const aux = await auxCwd();
            // Never with the token the panel stored: it is not the login that ran out, and a router must
            // not get it.
            const spawn = this.spawner(undefined, undefined, undefined, true);
            // A remote workspace's directory is what sends the spawner to its box.
            return await renewLogin((args) => spawn(this.config.command, args, cwd && remoteWorkspaceFor(cwd) ? cwd : aux));
        }
        catch {
            return false;
        }
    }
    /** The model the session's next request runs on; undefined when dsh has not loaded it. */
    limitModel(sessionId) {
        try {
            const routes = this.sessionRoutes(sessionId);
            return routes?.picked?.model ?? routes?.ran?.model;
        }
        catch {
            return undefined;
        }
    }
    /** The wait fired. Two things may have changed meanwhile: the session may have been rerouted
     *  to another provider (then the notice would reach a model the limit never touched), and the
     *  account may still be capped (another window, another login, a moved reset). Check both
     *  before the notice goes out; a probe that cannot answer lets the wake try. Extra usage turned
     *  on meanwhile needs no detection: a prompt cancels the wait, and once Claude runs, its own
     *  rate_limit_event says whether credits cover the overflow. */
    async continueAfterLimit(sessionId, probe = () => this.usageForLimit(sessionId), holds = () => true) {
        const log = join(this.stateDir, "resume.log");
        if (!this.config.continueAfterLimit || this.isArchived(sessionId)) {
            await trace(log, `limit wait ${sessionId}: switched off or archived, notice dropped`);
            return "gone";
        }
        // After a restart dsh has not loaded the session yet, and only then says where it runs now.
        if (this.sessionProvider(sessionId) === undefined) {
            await this.agentFor(sessionId);
        }
        const provider = this.sessionProvider(sessionId);
        if (provider !== undefined && provider !== this.providerId) {
            await trace(log, `limit wait ${sessionId}: session now on ${provider}, notice dropped`);
            return "gone";
        }
        // The box may have been switched to a router meanwhile. The wake's turn would run there, and
        // a local model would get the "continue" meant for Claude; the wait is dropped, not re-armed,
        // since nothing says when the router goes off again.
        if ((await this.route().catch(() => ({ state: "unknown" }))).state === "routed") {
            await trace(log, `limit wait ${sessionId}: box is routed now, notice dropped`);
            return "gone";
        }
        const usage = await probe();
        // A message was typed and answered while the figures were read.
        if (!holds()) {
            return "gone";
        }
        // Before the reset only figures that show room let it go on: a failed reading does not, nor does
        // extra usage, which would spend money nobody asked for. A wait without a printed reset has no
        // such time, so with extra usage on a window that is still full holds it.
        const near = this.limitWaits.near(sessionId);
        const model = this.limitModel(sessionId);
        const standing = limitStanding(usage, model, near);
        const full = () => usage.ok && stillLimitedUntil({ ...usage, extraUsage: undefined }, Date.now(), model);
        const held = standing === "unknown" ? (near?.resetAt ?? (full() || undefined)) : standing;
        const until = held === "open" ? undefined : held;
        if (until !== undefined) {
            await trace(log, `limit wait ${sessionId}: still at the cap, re-armed`);
            this.limitWaits.arm(sessionId, until);
            return "waits";
        }
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (proc?.busy) {
            return "busy";
        }
        const throttled = this.limitWaits.isThrottled(sessionId);
        /** The session's log, read only for a throttled turn. */
        const events = () => this.ctx?.sessions?.get?.(asSessionId(sessionId))?.snapshotEvents() ?? [];
        // dsh or another plugin tried the turn again meanwhile, on this model or another.
        if (throttled && !lastTurnFailed(events())) {
            await trace(log, `limit wait ${sessionId}: went on without us, notice dropped`);
            return "gone";
        }
        const sent = await this.wake(sessionId, proc, throttled ? THROTTLE_TEXT : LIMIT_TEXT);
        await trace(log, `limit wait ${sessionId}: fired, notice ${sent ? "sent" : "not sent"}`);
        return sent ? "sent" : "unsent";
    }
    /** The provider a session runs on, resolved the way dsh's session controller does: the newest
     *  pick in its log, else the provider its last request ran on, else the box's default model.
     *  Undefined when the session cannot be read; the default is not guessed then, because
     *  `continueAfterLimit` would drop every limit notice on a dsh without the read. The log read is
     *  deprecated in dsh 0.1.6, and a dsh that drops it would answer undefined for every session,
     *  which routes remote workspaces to the local mount instead of failing. Too quiet to debug from
     *  the symptom, so it says so once. */
    sessionProvider(sessionId) {
        const unreadable = (why) => {
            if (!this.warnedNoSessionRead) {
                this.warnedNoSessionRead = true;
                this.log("warn", `session read unavailable, provider routing falls back: ${why}`);
            }
            return undefined;
        };
        if (!this.ctx?.sessions?.get) {
            return unreadable("no session service");
        }
        let logged;
        try {
            const routes = this.sessionRoutes(sessionId);
            if (!routes) {
                return undefined;
            }
            logged = routes.picked?.provider ?? routes.ran?.provider;
        }
        catch (error) {
            return unreadable(errorText(error));
        }
        // Outside the try: a failing default read is not a session read and must not use up its warning.
        return logged ?? this.ctx?.get?.("agentDefaultModel")?.currentSelection().provider;
    }
    /** A session's pick no request has run on yet, and the route its last request ran on: the one
     *  read of its log both `sessionProvider` and `modelSwitchPending` make. Undefined without the
     *  session; throws when it cannot be read. */
    sessionRoutes(sessionId) {
        const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
        if (!session) {
            return undefined;
        }
        return {
            picked: pendingSelection(session.snapshotEvents()),
            ran: session.requestHeader()?.config,
        };
    }
    /** Claude Code's summary for the compaction whose boundary reported `preTokens`, read from the
     *  transcript the CLI writes it into (`src/compact-summary.ts`). Read twice, 700 ms apart: the
     *  boundary frame can reach stdout before the row is flushed. Undefined with no transcript, no
     *  matching row after both reads, or a box that cannot be read, which is logged. */
    async compactSummary(cwd, claudeId, preTokens) {
        const loc = await this.transcriptLocation(cwd, claudeId);
        if (!loc) {
            return undefined;
        }
        for (let attempt = 0; attempt < 2; attempt++) {
            if (attempt > 0) {
                await sleep(700);
            }
            try {
                const found = await readCompactSummary(loc.box, loc.path, preTokens);
                if (found !== undefined) {
                    return found;
                }
            }
            catch (error) {
                this.log("warn", `compaction summary: ${errorText(error)}`);
                return undefined;
            }
        }
        return undefined;
    }
    /** The systemd slice a new keeper for `sessionId` starts in: the Settings → Lighter subagents slice for a
     *  dsh subagent's session, read from the hints the last `prepare` saw (the turn that spawns the
     *  keeper), undefined for a top-level one or when no slice is set. Left out of
     *  the process spec on purpose: a slice only places a keeper as it starts, and moving a running
     *  Claude would mean killing its turn, so a changed slice applies from the next spawn. */
    keeperSlice(sessionId) {
        return ((this.isSubagentSession(sessionId) && subagentLimitsFrom(this.boxHintsSeen).slice) ||
            undefined);
    }
    /** A dsh child agent's session: a subagent or a team member. dsh settles and disposes it as soon
     *  as it is idle, so nothing is scheduled on it then (`syncCompaction`). */
    isSubagentSession(sessionId) {
        try {
            return this.ctx?.sessions?.get?.(asSessionId(sessionId))?.header?.origin === "subagent";
        }
        catch {
            return false;
        }
    }
    /** A model picked since the session's last request that is not the one it ran on. */
    modelSwitchPending(sessionId) {
        try {
            const routes = this.sessionRoutes(sessionId);
            const { picked, ran } = routes ?? {};
            return (picked !== undefined && (picked.provider !== ran?.provider || picked.model !== ran?.model));
        }
        catch {
            return false;
        }
    }
    /** dsh's compaction summary for a Claude session, from Claude Code's own compaction: the one it
     *  made since dsh last compacted, or a `/compact` run now. Undefined hands the request to the
     *  one-shot summarizer; a refusal throws, which dsh logs before it carries on with the step. */
    async compactionFromCli(sessionId, signal) {
        const live = this.processFor(sessionId);
        const mirror = this.mirrors.get(sessionId);
        const switchPending = this.modelSwitchPending(sessionId);
        const route = compactionRoute({
            enabled: this.config.cliCompaction,
            pending: this.pendingCompactions.get(sessionId),
            provider: this.sessionProvider(sessionId),
            ownProvider: this.providerId,
            exchange: this.streaming.has(sessionId) ||
                mirror?.inFlight !== undefined ||
                (mirror?.queue.length ?? 0) > 0,
            stale: live?.alive === true && live.staleContext,
            reachable: live?.alive === true || this.lastTurnOptions.has(sessionId),
            midTurn: live?.alive === true && cliMidTurn(live),
            justCompacted: this.compactedSinceRequest.has(sessionId),
            switchPending,
        });
        const note = (line) => trace(join(this.stateDir, "resume.log"), `compaction ${sessionId}: ${line}`);
        if (this.compactQueued.has(sessionId) && !switchPending) {
            await note("refused: a typed /compact runs on the CLI in this turn");
            throw LlmError.fromFailure({ message: serverText("compactTyped"), code: "PROVIDER_ERROR" });
        }
        if (route.kind === "fallback") {
            await note(`one-shot, ${route.why}`);
            return undefined;
        }
        if (route.kind === "reuse") {
            this.pendingCompactions.delete(sessionId);
            await note("reused the CLI's own compaction");
            return route.summary;
        }
        if (route.kind === "refuse") {
            const owed = route.owe && !this.isSubagentSession(sessionId);
            await note(`refused${owed ? ", owed until idle" : ""}: ${route.why}`);
            if (owed) {
                this.owedCompactions.add(sessionId);
                void this.syncCompaction(sessionId);
            }
            // `why` is the log's wording; the row dsh draws reads the person's language.
            throw LlmError.fromFailure({ message: serverText(route.say), code: "PROVIDER_ERROR" });
        }
        const startedAt = Date.now();
        const summary = await this.compactOnCli(sessionId, signal);
        await note(signal?.aborted
            ? "aborted while /compact ran on the CLI"
            : summary === undefined
                ? "one-shot, /compact on the CLI gave no summary"
                : `ran /compact on the CLI in ${Date.now() - startedAt} ms`);
        return summary;
    }
    /** Compact dsh's copy once the agent is idle, after a compaction Claude Code made during a turn
     *  (answered from the pending summary, so no model runs) or one refused mid-turn (answered with
     *  `/compact` on the CLI). Never on a child agent: dsh settles it when it is idle and the parent
     *  waits on that; the child's next turn compacts at its start instead. */
    async syncCompaction(sessionId, retries = 1) {
        const agent = this.ctx?.agents?.get?.(asSessionId(sessionId));
        const compaction = this.compactionService(agent);
        const note = (line) => trace(join(this.stateDir, "resume.log"), `compaction ${sessionId}: sync ${line}`);
        if (this.syncingCompactions.has(sessionId)) {
            return;
        }
        if (!agent?.whenIdle || !compaction) {
            if (this.pendingCompactions.has(sessionId) || this.owedCompactions.has(sessionId)) {
                await note(`skipped, ${!agent?.whenIdle ? "no live agent" : "no compaction service"}`);
            }
            return;
        }
        if (this.isSubagentSession(sessionId)) {
            return;
        }
        this.syncingCompactions.add(sessionId);
        let busy = false;
        try {
            await agent.whenIdle();
            if (!this.pendingCompactions.has(sessionId) && !this.owedCompactions.has(sessionId)) {
                return;
            }
            const result = await compaction.compactNow(agent, new AbortController().signal);
            await note(result === null ? "ran, dsh had nothing to compact" : "ran");
            if (result === null) {
                this.pendingCompactions.delete(sessionId);
            }
            this.owedCompactions.delete(sessionId);
        }
        catch (error) {
            busy = error instanceof Error && "code" in error && error.code === "busy";
            if (!busy) {
                this.pendingCompactions.delete(sessionId);
                this.owedCompactions.delete(sessionId);
                this.log("warn", `compaction sync ${sessionId}: ${errorText(error)}`);
                await note(`failed: ${errorText(error)}`);
            }
        }
        finally {
            this.syncingCompactions.delete(sessionId);
        }
        // New work beat the sync to the agent: try once more after it. Bounded, since an idle agent
        // with queued work answers `busy` at once; past that, the next Claude turn drops what is left
        // and dsh's check at its start compacts if it still has to.
        if (busy && retries > 0) {
            void this.syncCompaction(sessionId, retries - 1);
        }
    }
    /** Run `/compact` on the session's idle Claude Code, started on the last turn's spec when it is
     *  not running, and read back its summary. Undefined when the CLI could not or did not compact. */
    async compactOnCli(sessionId, signal) {
        const held = this.processFor(sessionId);
        const proc = await this.revive(sessionId, signal);
        if (!proc || takenFromCompaction(proc)) {
            return undefined;
        }
        const { cwd, sessionId: claudeId } = proc.spec;
        const started = claudeId !== null &&
            (proc.resuming ||
                (await loadStarted()).has(claudeId) ||
                (await claudeSessionExists(this.claudeHome, cwd, claudeId)));
        // A Claude session that never finished a turn has nothing to compact, and a prompt would start it.
        if (!started) {
            if (proc !== held) {
                proc.kill();
            }
            return undefined;
        }
        // Asked again: a terminal's turn or a dsh turn can arrive while the transcript is looked up.
        if (takenFromCompaction(proc)) {
            return undefined;
        }
        let compacted = false;
        let preTokens;
        let failed = false;
        const idleKey = `compact-${sessionId}`;
        const onAbort = () => {
            if (!this.interruptCli(proc)) {
                // A cancelled compaction is a person's Stop too.
                proc.stoppedByPerson = true;
                proc.kill();
            }
        };
        proc.busy = true;
        proc.turnsRead++;
        this.publishProcesses();
        proc.compacting = true;
        proc.lastUsed = Date.now();
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
            if (!proc.write(buildInput("/compact", []))) {
                return undefined;
            }
            this.armIdle(idleKey, proc, false);
            for (;;) {
                const event = await proc.nextEvent();
                if (event === null || event.type === "result") {
                    break;
                }
                this.armIdle(idleKey, proc, false);
                if (event.type === "control_request") {
                    proc.write(controlErrorLine(event.request_id, "not supported while compacting"));
                }
                else if (event.type === "system" && event.subtype === "compact_boundary") {
                    compacted = true;
                    const pre = Number(event.compact_metadata?.pre_tokens);
                    preTokens = Number.isFinite(pre) ? pre : undefined;
                }
                else if (event.type === "system" && event.compact_result === "failed") {
                    failed = true;
                }
            }
        }
        finally {
            this.clearIdle(idleKey);
            signal?.removeEventListener("abort", onAbort);
            proc.busy = false;
            this.publishProcesses();
            proc.compacting = false;
            proc.lastUsed = Date.now();
        }
        if (compacted && !failed) {
            this.compactedSinceRequest.add(sessionId);
            this.publishCompacted(sessionId);
        }
        if (!compacted || failed || signal?.aborted) {
            return undefined;
        }
        return this.compactSummary(cwd, claudeId, preTokens);
    }
    /** The line naming the background tasks an idle reply answers, from the notifications still
     *  queued on `proc`, each by the description the session's task list kept for it. Undefined
     *  when none waits there: Claude replied for another reason, or there is no process. */
    finishedTasksLine(sessionId, proc) {
        const known = this.sessionTasks.get(sessionId);
        const tasks = (proc?.finishedTasks?.() ?? []).flatMap(({ taskId, status, summary }) => {
            const name = known?.get(taskId)?.description || summary || taskId;
            return name ? [{ name, status }] : [];
        });
        return tasks.length > 0 ? finishedTasksText(tasks) : undefined;
    }
    /** Claude finished a turn of its own (a background task it launched completed) while dsh was
     *  idle. Drop a notice into the session's inbox so dsh opens a turn now and the reply shows,
     *  instead of riding on top of the user's next prompt. */
    async wake(sessionId, proc, text = WAKE_TEXT) {
        if (proc?.busy) {
            return false;
        }
        // Not while the terminal mirror is on, whatever the notice would say. Every wake opens a real
        // turn, and a real turn runs the model against the session's context, which, for a mirrored
        // session, is a conversation someone is holding in a terminal. Measured here on 2026-09-11: a
        // restart nudged one, it read the terminal's discussion of a feature as its own instructions,
        // wrote the feature, committed it, and switched the branch of a checkout two other sessions were
        // working in. The background-task wake reaches the model by the same path, and the terminal is
        // already showing that reply anyway, so neither is dsh's to send here.
        if (this.terminalSync) {
            await trace(`wake ${sessionId}: terminal mirror on, leaving a terminal-owned session alone`);
            return false;
        }
        const note = (line) => trace(join(this.stateDir, "resume.log"), `wake ${sessionId}: ${line}`);
        if (text === RESTART_TEXT) {
            await trace(`wake ${sessionId}: start`);
        }
        const finished = text === WAKE_TEXT ? this.finishedTasksLine(sessionId, proc) : undefined;
        const child = await this.subagentLink(sessionId);
        if (child) {
            return this.wakeThroughParent(sessionId, child, text, finished);
        }
        const found = await this.agentFor(sessionId);
        if (!found) {
            return false;
        }
        const { agent, how } = found;
        if (text === RESTART_TEXT || text === RELOAD_TEXT || isLimitNotice(text)) {
            // A notice from a previous boot or reload may still sit in the durable inbox: do not stack
            // another (the old instance's idle wake and the new one's takeover can both reach here).
            try {
                const session = this.ctx?.sessions?.get?.(asSessionId(sessionId));
                if (session &&
                    // Only a notice that continues the session holds this one back, not one that merely shows
                    // output or names lost jobs.
                    hasPendingNotice(session.snapshotEvents(), "", CONTINUATIONS)) {
                    const again = startQueuedNotice(agent);
                    if (again) {
                        this.markWaiting(sessionId);
                    }
                    await trace(`wake ${sessionId}: restart notice already pending, ${again ? "sent again" : "not stacking another"}`);
                    return true;
                }
            }
            catch (error) {
                this.log("warn", `wake: pending-notice check failed: ${errorText(error)}`);
            }
            await trace(`wake ${sessionId}: agent ${how}, sending followup`);
        }
        // Subagents this process already continued through this session: its notice names them once.
        const continued = isContinuation(text)
            ? ClaudeCodeAdapter.continuedChildren.get(sessionId)
            : undefined;
        const extra = continued?.size ? childrenContinuedText([...continued]) : finished;
        try {
            this.log("info", `wake: idle reply in session ${sessionId} (agent ${how})`);
            // Restart and reconnect notices stand in for the owner who configured hands-free resume, so
            // when the session has an active goal they carry the user source: dsh accepts goal resume
            // only from a direct human turn, and the notice asks the model to rearm its goal. With no
            // goal there is nothing to rearm, and the plugin `notice` form draws as a collapsed context
            // row instead of a user bubble (owner, 2026-09-06).
            let goalActive = false;
            try {
                // `goals` is dsh's optional goal service, absent in some profiles.
                goalActive = this.ctx?.goals?.get(agent)?.phase === "active";
            }
            catch {
                // no goal service or inactive scope: plain notice
            }
            const notice = createUserMessage({
                // The extra line rides in a block of its own, so the notice block stays exactly `text`
                // and the pending-notice check still knows it.
                content: [
                    { type: "text", text },
                    ...(extra ? [{ type: "text", text: extra }] : []),
                ],
                // The producer-owned kind, which src/dsh.ts declares on MessageSourceMap.
                source: noticeSource(text, goalActive),
            });
            agent.followup(notice);
            if (isContinuation(text)) {
                this.markWaiting(sessionId);
            }
            if (text === WAKE_TEXT || text === RECONNECT_TEXT) {
                const ids = ClaudeCodeAdapter.drainNotices.get(sessionId) ?? new Set();
                ClaudeCodeAdapter.drainNotices.set(sessionId, ids.add(String(notice.id)));
            }
        }
        catch (error) {
            this.log("warn", `wake after idle reply failed: ${errorText(error)}`);
            await note(`followup failed: ${errorText(error)}`);
            return false;
        }
        if (continued?.size) {
            ClaudeCodeAdapter.continuedChildren.delete(sessionId);
            await note(`told it about continued subagents ${[...(continued ?? [])].join(", ")}`);
        }
        await note(`followup sent (agent ${how})`);
        if (text === RESTART_TEXT) {
            // 2026-09-05: with no browser attached, the restart notice was spliced but no turn started
            // until the next typed prompt. Record the agent's phase after the followup so the next
            // occurrence says whether the loop was idle (driver never kicked) or busy (maintenance).
            // dsh's Agent exposes `status` as a getter ("idle" | "running"); some builds expose a
            // method. Read it defensively: a throw inside setTimeout would take the whole dsh process
            // down (2026-09-05: 14 crash-loop restarts from `a.status()` on a string).
            // SAFETY: only read, never called; any value stringifies, a getter that throws is caught
            const a = agent;
            const phase = () => {
                try {
                    const v = a.status;
                    if (v === undefined) {
                        return "unknown";
                    }
                    // A string phase as it is; anything else by its kind (`[object Function]` for a method).
                    return (stringOf(v) ?? Object.prototype.toString.call(v)).slice(0, 40);
                }
                catch (error) {
                    return `error:${errorText(error)}`;
                }
            };
            for (const delayMs of [2000, 15_000]) {
                setTimeout(() => {
                    void trace(`wake ${sessionId}: phase ${phase()} at +${delayMs}ms`);
                }, delayMs);
            }
        }
        return true;
    }
    /**
     * A prompt turn is starting on `sessionId`: it reads everything the process queued, so drain
     * notices still pending for that output have nothing left to show. Taken out of dsh's inbox they
     * open no turn; left there, each became an empty turn of its own after the one that drew the
     * output (2026-11-15: a restart's background-task wake and reconnect notice landed while the turn
     * for a waiting subagent message was starting, and showed as two blank turns after it). The
     * notice that opened this turn is no longer pending, so `remove` passes over it.
     */
    async withdrawDrainNotices(sessionId) {
        const ids = ClaudeCodeAdapter.drainNotices.get(sessionId);
        if (!ids) {
            return;
        }
        ClaudeCodeAdapter.drainNotices.delete(sessionId);
        let withdrawn = 0;
        for (const id of ids) {
            try {
                // The session's agent now: one dsh reloaded since holds none of these ids, and remove
                // answers false for each.
                if (this.ctx?.agents?.get?.(asSessionId(sessionId))?.inbox?.remove(id)) {
                    withdrawn++;
                }
            }
            catch (error) {
                this.log("warn", `withdraw drain notice: ${errorText(error)}`);
            }
        }
        if (withdrawn > 0) {
            await trace(join(this.stateDir, "resume.log"), `wake ${sessionId}: withdrew ${withdrawn} drain notice(s), this turn draws the output`);
        }
    }
    /** The parent of a subagent's session, and whether a restart notice already waits in its inbox;
     *  undefined for any other session (a fork carries a parent too, but dsh resumes it like any
     *  root). Read from the live session when dsh holds it, else from the log without loading it. */
    async subagentLink(sessionId) {
        try {
            const live = this.ctx?.sessions?.get?.(asSessionId(sessionId));
            if (live) {
                return subagentLinkOf(live.header, () => live.snapshotEvents());
            }
        }
        catch {
            // sessions service unavailable in this scope: read the log instead
        }
        let lease;
        try {
            lease = await this.ctx?.get?.("sessionQuery")?.observeSession(asSessionId(sessionId), {
                projectionMode: "none",
            });
            return lease ? subagentLinkOf(lease.header, () => lease?.events ?? []) : undefined;
        }
        catch {
            // no log to read (a session of another dsh, or none at all): not a subagent's for this wake
            return undefined;
        }
        finally {
            lease?.[Symbol.dispose]();
        }
    }
    /** Wake a subagent's session through its parent. dsh resumes a subagent only through subagent
     *  routing (`resolveAgent` refuses one: "owned by subagent routing"), so the notice goes as a
     *  message from the exact live parent, which cold-resumes the child from its log on the child's
     *  own model and preset. The child reports back to that parent when it finishes, as it would
     *  have without the restart. `extra`, when given, rides as a second text block in the same
     *  message (the finished-task line beside a wake notice). */
    async wakeThroughParent(sessionId, child, text, extra) {
        const note = (line) => trace(join(this.stateDir, "resume.log"), `wake ${sessionId}: ${line}`);
        const continuation = isContinuation(text);
        const waking = ClaudeCodeAdapter.wokeThroughParent;
        if (waking.has(sessionId)) {
            await note("a wake through its parent is already on its way");
            return true;
        }
        // A subagent that is not at work does not start for what an earlier dsh queued. The message sent
        // now starts it, and dsh hands it both in one turn.
        const running = this.ctx?.agents?.get?.(asSessionId(sessionId))?.status === "running";
        if (continuation && child.noticePending && running) {
            await note("restart notice already pending, not stacking another");
            return true;
        }
        // Claimed before the first await: a second wake in the same moment stops at the check above.
        waking.add(sessionId);
        // Read before the send: the turn it starts ends the wait that knows.
        const named = this.currentLimitWaits().isNamed(sessionId);
        const blocks = extra ? [text, extra] : [text];
        const sent = await this.sendThroughParent(sessionId, child.parentId, blocks, note);
        if (sent && continuation) {
            this.markWaiting(sessionId);
        }
        if (!sent) {
            waking.delete(sessionId);
            return false;
        }
        // By now the child's turn has started; a later wake is a new one.
        setTimeout(() => waking.delete(sessionId), WAKE_THROUGH_PARENT_HOLD_MS).unref?.();
        if (continuation && !named) {
            const set = ClaudeCodeAdapter.continuedChildren.get(child.parentId) ?? new Set();
            ClaudeCodeAdapter.continuedChildren.set(child.parentId, set.add(sessionId));
        }
        await note(`followup sent through parent ${child.parentId}`);
        return true;
    }
    /** Send `texts` to a subagent's session as a message from its parent, one text block each,
     *  loading the parent first when dsh had dropped it. False, with the reason noted, when it could
     *  not be sent. */
    async sendThroughParent(sessionId, parentId, texts, note) {
        const subagents = this.ctx?.get?.("subagents");
        if (!subagents) {
            await note("no subagent service to reach a subagent's session through");
            return false;
        }
        let parent;
        try {
            parent = this.ctx.agents.get(asSessionId(parentId));
            if (!parent && this.sessionController) {
                parent = resolvedAgent(await this.sessionController.resolveAgent(parentId));
            }
        }
        catch (error) {
            // A parent that is a subagent itself is refused too ("owned by subagent routing"): only its
            // own parent reaches it, one level deeper than this wake goes.
            await note(`parent ${parentId} unavailable: ${errorText(error)}`);
            return false;
        }
        if (!parent) {
            await this.noteNoAgent(note, sessionId, `no agent for parent ${parentId}`);
            return false;
        }
        try {
            const content = texts.map((text) => ({ type: "text", text }));
            await subagents.sendMessage(parent, asSessionId(sessionId), content, {
                signal: AbortSignal.timeout(30_000),
            });
            return true;
        }
        catch (error) {
            this.log("warn", `wake through parent failed: ${errorText(error)}`);
            await note(`message through parent ${parentId} failed: ${errorText(error)}`);
            return false;
        }
    }
    /** Offer a dsh tool call from the MCP bridge to the session's live turn. Undefined when no turn
     *  can take it (idle process, a relay already pending); the bridge then executes it directly. */
    relay(sessionId, toolName, args, signal, toolUseId) {
        const proc = this.processes.get(registryKey(this.providerId, sessionId));
        if (!proc?.alive || !proc.busy || proc.relays.size > 0) {
            // Why a dsh tool ran in the bridge instead of dsh's loop; goal tools refuse the bridge path.
            void trace(join(this.stateDir, "resume.log"), `relay ${toolName} for ${sessionId} declined: alive=${String(proc?.alive)} busy=${String(proc?.busy)} pending=${proc?.relays.size ?? 0} toolUse=${toolUseId ?? "?"}`);
            return undefined;
        }
        return new Promise((resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("relay aborted")), { once: true });
            const call = {
                type: "dsh_relay",
                id: randomUUID(),
                name: toolName,
                args,
                resolve,
                reject,
            };
            if (toolUseId !== undefined) {
                call.toolUseId = toolUseId;
            }
            proc.inject(call);
        });
    }
    /** Answer a CLI control request. Permission prompts and questions become dsh dialogs; the answer is written back on stdin. */
    async *handleControl(event, options, prep, proc, pending, tr) {
        const request = event.request ?? {};
        const requestId = event.request_id;
        if (request.subtype === "elicitation") {
            yield* this.elicit(request, requestId, options, proc, pending, tr);
            return;
        }
        if (request.subtype !== "can_use_tool") {
            proc.write(controlErrorLine(requestId, `${request.subtype ?? "unknown"} is not supported by dsh-oh-my-claude`));
            return;
        }
        const toolName = request.tool_name ?? "tool";
        const input = request.input ?? {};
        const toolUseId = request.tool_use_id ?? requestId;
        const controller = new AbortController();
        pending.set(requestId, controller);
        const awaitKind = toolName === "AskUserQuestion"
            ? "question"
            : toolName === "ExitPlanMode"
                ? "plan"
                : "approval";
        this.inputOpened(options.sessionId, awaitKind, requestId);
        this.notifyLater(options.sessionId, awaitKind, {
            requestId,
            tool: toolName,
            // The question Claude asked; an approval or a plan carries none (a command or a plan body
            // is too likely to hold a path or a secret for a lock screen).
            detail: awaitKind === "question" ? () => questionOf(input) : undefined,
        });
        const signal = options.signal
            ? AbortSignal.any([options.signal, controller.signal])
            : controller.signal;
        const agent = this.ctx?.agents?.get?.(options.sessionId);
        const label = toolName === "AskUserQuestion" ? "❓ question" : `⚑ approval: ${toolName}`;
        yield* tr.wholeBlock("reasoning", `${label} ${permissionReason(toolName, input, request)}`);
        // Decide asynchronously so the stream keeps flowing while the user thinks; the CLI waits on stdin.
        const reply = (line) => {
            if (leftForNextBoot(options.signal, proc)) {
                return;
            }
            if (!proc.write(line)) {
                this.log("warn", `control response for ${toolName} dropped: claude process already exited`);
            }
        };
        this.decide({
            toolName,
            input,
            request,
            toolUseId,
            agent,
            signal,
            accessMode: prep.accessMode,
            liveMode: proc.liveMode,
        })
            .then((result) => reply(controlResponseLine(requestId, result)))
            .catch((cause) => reply(controlErrorLine(requestId, errorText(cause))))
            .finally(() => {
            pending.delete(requestId);
            this.inputSettled(options.sessionId, requestId);
        });
    }
    /**
     * An MCP server's elicitation, shown through dsh's question UI: one question per top-level
     * schema property, the answers sent back as the accept content. A `url` mode (the server wants
     * a browser) and a schema dsh cannot present are declined with a reasoning line saying so.
     */
    async *elicit(request, requestId, options, proc, pending, tr) {
        const who = request.display_name ?? request.mcp_server_name ?? "MCP server";
        const reply = (line) => {
            if (leftForNextBoot(options.signal, proc)) {
                return;
            }
            if (!proc.write(line)) {
                this.log("warn", `elicitation response for ${who} dropped: claude process already exited`);
            }
        };
        if (request.mode === "url") {
            yield* tr.wholeBlock("reasoning", `❓ ${who} wants a browser step, declined: ${request.url ?? "(no url)"}`);
            reply(controlResponseLine(requestId, { action: "decline" }));
            return;
        }
        const questions = elicitationQuestions(request, requestId);
        const userQuestions = this.ctx?.userQuestions;
        if (!questions || !userQuestions) {
            yield* tr.wholeBlock("reasoning", `❓ ${serverText("inputDeclined", { who })}`);
            reply(controlResponseLine(requestId, { action: "decline" }));
            return;
        }
        yield* tr.wholeBlock("reasoning", `❓ ${who} asks: ${request.message ?? questions[0]?.question ?? ""}`);
        const controller = new AbortController();
        pending.set(requestId, controller);
        this.inputOpened(options.sessionId, "question", requestId);
        this.notifyLater(options.sessionId, "question", {
            requestId,
            detail: () => request.message ?? questions[0]?.question,
        });
        const signal = options.signal
            ? AbortSignal.any([options.signal, controller.signal])
            : controller.signal;
        const agent = this.ctx?.agents?.get?.(options.sessionId);
        userQuestions
            .ask({ questions, agent, signal })
            .then((response) => reply(controlResponseLine(requestId, elicitationResult(request, response, requestId))))
            .catch(() => reply(controlResponseLine(requestId, { action: "cancel" })))
            .finally(() => {
            pending.delete(requestId);
            this.inputSettled(options.sessionId, requestId);
        });
    }
    /** Answer one of Claude's tool permission requests. AskUserQuestion and ExitPlanMode go to dsh's
     *  question dialog, full access allows everything else (but refuses what auto mode could not
     *  check), and the rest go to dsh's approval prompt. A dialog that cannot be shown, or is cancelled, answers deny with the reason. */
    async decide({ toolName, input, request, toolUseId, agent, signal, accessMode, liveMode, }) {
        if (toolName === "AskUserQuestion") {
            const questions = parseQuestions(input, toolUseId);
            if (!questions || !this.ctx?.userQuestions) {
                return denyResult(toolUseId, "dsh could not present this question");
            }
            try {
                const response = await this.ctx.userQuestions.ask({ questions, agent, signal });
                // Claude Code 2.1.321 denies a host's answer that sets `afkTimeoutMs`, a field Claude may
                // put on the call itself; echoed back untouched it would refuse the person's answer.
                const updated = {
                    ...input,
                    answers: answersFor(questions, response),
                    afkTimeoutMs: undefined,
                };
                return allowResult(toolUseId, updated);
            }
            catch (error) {
                return denyResult(toolUseId, `question cancelled: ${errorText(error)}`);
            }
        }
        if (toolName === "ExitPlanMode") {
            // Claude's plan arrives as a permission request with input.plan (markdown). Present it the
            // way dsh presents its own exit_plan_mode, so the native Plan review panel renders it.
            const plan = stringOf(input.plan) ?? "";
            if (plan !== "") {
                const id = `plan-review:${toolUseId}`;
                // One label for the button and the check below: the stored language may be Chinese.
                const approveLabel = serverText("planApprove");
                try {
                    const response = await this.ctx.userQuestions.ask({
                        questions: [
                            {
                                id,
                                header: serverText("planHeader"),
                                question: serverText("planQuestion"),
                                detail: plan,
                                options: [
                                    { label: approveLabel, description: serverText("planApproveDetail") },
                                    { label: serverText("planKeep"), description: serverText("planKeepDetail") },
                                ],
                                intent: { kind: "plan-review", approve: approveLabel },
                                multiSelect: false,
                            },
                        ],
                        agent,
                        signal,
                    });
                    const item = (response.answers ?? []).find((a) => a.id === id);
                    const feedback = item?.custom ?? "";
                    if (item?.selected?.length === 1 &&
                        item.selected[0] === approveLabel &&
                        feedback === "") {
                        return allowResult(toolUseId, input);
                    }
                    return denyResult(toolUseId, feedback === ""
                        ? "The user chose to keep planning; revise the plan and present it again."
                        : `The user chose to keep planning; their feedback: ${feedback}`);
                }
                catch (error) {
                    return denyResult(toolUseId, `plan review cancelled: ${errorText(error)}`);
                }
            }
        }
        // A pick on the shield is live at once, so a turn that began on full access asks from the moment
        // the shield leaves it; one that began narrower keeps asking until its next turn.
        const askedFor = agent?.session?.id;
        const shield = askedFor === undefined ? null : this.currentAccessMode(askedFor);
        if (accessMode === "danger-full-access" && (shield ?? accessMode) === accessMode) {
            // Since 2.1.337 auto mode asks, where it used to refuse, about an action its safety check
            // could not judge. Full access allowing that ask would run exactly the unchecked actions, and
            // full access never asks, so it is refused as before 2.1.337. Bypass mode never asks at all.
            if (liveMode === "auto") {
                return denyResult(toolUseId, AUTO_UNCHECKED_REFUSAL);
            }
            return allowResult(toolUseId, input);
        }
        const approval = this.ctx?.approval;
        if (!approval || !agent) {
            return denyResult(toolUseId, "dsh approval is unavailable for this session");
        }
        let outcome;
        try {
            outcome = await approval.request({
                agent,
                toolName,
                // dsh's ACP bridge (DSH Desktop) answers only a request that names its tool call; without
                // it the waterfall falls through and every ask settles "unavailable" in a millisecond (#202).
                callId: toolUseId,
                reason: permissionReason(toolName, input, request),
                signal,
            });
        }
        catch (error) {
            return denyResult(toolUseId, `approval failed: ${errorText(error)}`);
        }
        // What this request would have taken as a rule, for the Tune tab's chips. Kept in memory only:
        // it is a prompt, not a record, and a restart is allowed to forget it.
        const sessionId = agent.session?.id;
        if (sessionId !== undefined) {
            const rule = suggestRule(toolName, input);
            const asks = this.permissionAsks.get(sessionId)?.filter((r) => r !== rule) ?? [];
            asks.push(rule);
            this.permissionAsks.set(sessionId, asks.slice(-ASK_SUGGESTIONS));
        }
        if (outcome === "allowed-once") {
            return allowResult(toolUseId, input);
        }
        // "unavailable" means dsh found nobody to ask (#202: DSH Desktop skipped every request that
        // named no tool call). Claude is told nobody was asked; the log says where, once a session.
        if (outcome === "unavailable" && !this.approvalsUnanswered.has(sessionId ?? "")) {
            this.approvalsUnanswered.add(sessionId ?? "");
            this.log("warn", `approval settled "unavailable": dsh had no one to answer ${toolName} in session ${sessionId ?? "?"} (call ${toolUseId})`);
        }
        // Under dsh's "never" policy every ask comes back rejected without anyone seeing it, and "the
        // user denied" would send Claude arguing with a person who was never asked.
        if (outcome === "rejected" && sessionId !== undefined && this.asksNobody(sessionId)) {
            return denyResult(toolUseId, "dsh auto-denied this action: approval prompts are disabled in this session, so nobody was asked. The user can re-enable approvals in dsh or pick the Bypass permission mode.");
        }
        return denyResult(toolUseId, OUTCOME_MESSAGE[outcome]);
    }
    // ── one-shot path (aux calls, text-mode CLI, no session id) ──────────────
    /** Run one request on a fresh CLI process that exits after its answer, for side calls such as a
     *  session title. No tool activity is shown, and a permission or control request is refused
     *  rather than asked, since nobody is watching a side call. */
    async *oneShot(options) {
        const { cwd, args, session, input, spec } = await this.prepare(options);
        const proc = new ClaudeProcess({
            args: args.filter((a, i) => !(a === "--permission-prompt-tool" || args[i - 1] === "--permission-prompt-tool")),
            cwd,
            spec: {
                cwd,
                model: options.model ?? "",
                effort: null,
                mode: "plan",
                sessionId: null,
                temporary: false,
            },
            command: this.config.command,
            spawner: this.spawner(undefined, undefined, undefined, await this.boxRouted(), undefined, spec.instructionEnv),
            onExit: () => { },
        });
        if (this.config.debug) {
            this.log("info", `one-shot cwd=${cwd} claude ${argsForLog(proc.args)}`);
        }
        if (input !== null) {
            proc.write(input);
            proc.child.stdin.end();
        }
        else {
            proc.child.stdin.end();
        }
        const tr = new Translator({
            toolActivity: false,
            timeZone: clientTimeZone(options.messages),
            toolTextLimit: this.config.toolTextLimit,
            hostLabel: this.hostLabelFor(options.sessionId, options.purpose),
            log: this.log.bind(this),
        });
        const onAbort = () => proc.kill();
        options.signal?.addEventListener("abort", onAbort, { once: true });
        const idleKey = `aux-${randomUUID()}`;
        this.armIdle(idleKey, proc, false);
        try {
            for (;;) {
                const event = await proc.nextEvent();
                if (event === null) {
                    break;
                }
                this.armIdle(idleKey, proc, false);
                if (event.type === "control_request") {
                    proc.write(controlErrorLine(event.request_id, "not supported in one-shot mode"));
                    continue;
                }
                yield* tr.translate(event);
                if (tr.finished) {
                    break;
                }
            }
            if (tr.finished) {
                if (session) {
                    await rememberStarted(session.id, true);
                }
                return;
            }
            const reason = options.signal?.aborted
                ? { kind: "aborted", failure: { message: "aborted", code: "ABORTED" } }
                : {
                    kind: "error",
                    failure: {
                        message: proc.idleKilled
                            ? `claude produced no output for ${Math.round((proc.idleKilledAfterMs ?? this.config.idleTimeoutMs) / 1000)}s and was stopped`
                            : this.exitText(proc, options.sessionId),
                        code: proc.idleKilled ? "IDLE_TIMEOUT" : "PROVIDER_ERROR",
                    },
                };
            if (reason.kind === "error" && !proc.idleKilled) {
                this.noteAcceptProgram(options.sessionId, proc.stderr || proc.stray);
            }
            yield { type: "finish", reason };
        }
        finally {
            this.clearIdle(idleKey);
            options.signal?.removeEventListener("abort", onAbort);
            proc.kill();
        }
    }
}
//# sourceMappingURL=class.js.map