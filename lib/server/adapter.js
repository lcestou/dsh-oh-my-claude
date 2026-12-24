// dsh LLM adapter that drives the Claude Code CLI (`claude -p --input-format stream-json --output-format stream-json`).
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { accountIdentity, readHints, readSshBoxes, registerSessionRoutes } from "./sessions.js";
import { hub } from "./events.js";
import { registerUsageRoute } from "./usage.js";
import { registerMcpBridge } from "./mcp.js";
import { ADAPTER_CURRENT, COMMAND_CATALOG, RESUME_TIMER, WATCH_SWEEP } from "./dsh.js";
import { CLAUDE_HOME, loadStarted, STATE_DIR, trace } from "./state.js";
import { errorText } from "./process.js";
import { bindServerLocale } from "./locale.js";
import { loadClientLocale } from "./client-locale.js";
export { markBusy, takeInterrupted } from "./state.js";
export { forkTranscriptText } from "./transcript.js";
export { Translator, } from "./translator.js";
import { lateSnapshot } from "./adapter/late-snapshot.js";
import { DSH_VERSION, setRemoteWorkspaces } from "./adapter/config.js";
// The entry keeps its export list while the split runs.
export { boxFor, Config, isOrphanedStandIn, localConfig, remoteCwdFor, remoteWorkspaceFor, setRemoteWorkspaces, } from "./adapter/config.js";
// The entry keeps its export list while the split runs.
export { keepsLiveTurn, registryKey, skillDoctorReply, } from "./adapter/types.js";
// The entry keeps its export list while the split runs.
export { EFFORTS_ALL, getCatalog, KNOWN_MODELS, liveWindowFor, mergeCatalog, modelFromApi, noteLiveWindow, parseCatalogCache, proxyBaseUrl, resolveModelInfo, stableModelId, } from "./adapter/catalog.js";
import { NO_PROCESS_FOR_ASIDE, selectionContext } from "./adapter/asides.js";
// The entry keeps its export list while the split runs.
export { asideAnswerText, selectionContext } from "./adapter/asides.js";
import { claudeSessionId, projectDirName } from "./adapter/transcript-watch.js";
// The entry keeps its export list while the split runs.
export { claudeSessionId, projectDirName } from "./adapter/transcript-watch.js";
// The entry keeps its export list while the split runs.
export { attachmentNotes, attachmentsOf, buildPrompt, clientTimeZone, contextSizes, contextSourceOf, relayFileHandles, selectTurns, TOOL_TEXT_CAP, steerKey, withoutNativeInstructions, } from "./adapter/prompt.js";
import { forgetCliProbe } from "./adapter/cli.js";
// The entry keeps its export list while the split runs.
export { accessModeOf, approvalsDisabled, buildArgs, buildInput, commandNames, denyCliFlag, dshToolsGuidance, forgetCliProbe, mcpToolsByServer, NATIVE_TOOL_MAP, permissionModeFor, defaultModesFor, probeCli, renameTitle, supports, unknownFlagIn, usesStdin, } from "./adapter/cli.js";
import { diffContext, RESUME_DELAY_MS, WATCH_SWEEP_MS } from "./adapter/turn.js";
// The entry keeps its export list while the split runs.
export { afterLastAssistant, diffContext, dropSent, finishReason, forgetSteers, hasPendingTodo, interruptOnAbort, isLoginFailure, isOwnSource, isStaleResume, killAfterGrace, LIMIT_TEXT, THROTTLE_TEXT, nativeToolRows, noteInterrupt, noticeSource, OUTCOME_MESSAGE, OWN_SOURCE_KIND, RECONNECT_TEXT, relayBlocks, resolvedAgent, RESTART_TEXT, sideQuestionsIn, stepContextFor, typedStepContext, forkPoint, toolResultFor, ultracodeStatus, userPromptCount, WAKE_TEXT, finishedTasksText, wakeOnlyTurn, hasPendingInput, wantedUltracode, } from "./adapter/turn.js";
import { probeLogin, reconcileSshBoxes } from "./adapter/ssh-boxes.js";
import { localMountsOf, reconcileAccounts, serialAccounts } from "./adapter/accounts.js";
import { readAccounts } from "./routes/accounts.js";
import { ClaudeCodeAdapter } from "./adapter/class.js";
import { opinions } from "./adapter/second-opinion.js";
// The entry keeps its export list while the split runs.
export { ClaudeCodeAdapter } from "./adapter/class.js";
/** Plugin name identifier. */
export const name = "dsh-oh-my-claude";
/** Services injected into the plugin by the dsh runtime. */
export const inject = ["llm", "sessions", "attachments", "agents", "approval", "userQuestions"];
// Re-exported so tests that import from adapter.ts can reach it too.
export { ADAPTER_CURRENT };
/** The entry point dsh calls: build the adapter, register its provider and adapter, probe the login, and pin the instance on globalThis so a re-instantiation at boot shares the one already running. */
export function apply(ctx, config) {
    // Looked up on every read: `settings` is not in `inject`, so at apply it may not be mounted yet, and
    // a reference taken now stays undefined for the life of the process (every header wrote English).
    bindServerLocale({
        describe: (options) => ctx.get("settings")?.describe?.(options) ?? [],
    });
    void loadClientLocale(STATE_DIR);
    const adapter = new ClaudeCodeAdapter(ctx, config);
    const claudeHome = adapter.claudeHome;
    ctx.llm.registerConfigurableProviders([
        {
            provider: adapter.providerId,
            displayName: adapter.displayName,
            settingsNs: adapter.settingsNs,
            settingsPath: [],
        },
    ]);
    adapter.registration = ctx.llm.registerAdapter([adapter.providerId], adapter);
    void opinions.prime();
    probeLogin(adapter);
    // dsh drops a session's Agent out of `ctx.agents` after a few idle minutes; the controller's
    // resolveAgent() cold-resumes it, which is what a wake after a long idle needs.
    ctx.inject?.(["sessionController"], (host) => {
        // SAFETY: cordis hands services untyped; this key holds dsh's session controller
        adapter.sessionController = host.sessionController;
    });
    // One timer per dsh process, never tied to this cordis scope: dsh re-instantiates the plugin
    // when settings apply at boot, and a scope-bound timer was disposed before it fired.
    // The two symbols are this plugin's own keys on globalThis, typed here once
    const g = globalThis;
    (g[ADAPTER_CURRENT] ??= new Map()).set(adapter.providerId, adapter);
    // Transcripts of loaded sessions go under watch now and on a timer, one per process like the
    // resume timer, reading the newest adapters at each tick.
    const sweep = () => {
        for (const a of g[ADAPTER_CURRENT]?.values() ?? []) {
            void a
                .watchLoadedSessions()
                .catch((cause) => a.log("warn", `watch sweep: ${errorText(cause)}`));
            // The idle reaper rides the same tick; before #241 it ran only when a session spawned. The
            // hints are read first, so a changed Finished subagents time applies at this tick; a failed
            // read reaps with the ones seen last.
            void a
                .refreshBoxHints()
                .catch((cause) => a.log("warn", `hints for the reaper: ${errorText(cause)}`))
                .finally(() => a.reapIdle());
        }
    };
    setTimeout(sweep, 5000).unref?.();
    if (!g[WATCH_SWEEP]) {
        g[WATCH_SWEEP] = setInterval(sweep, WATCH_SWEEP_MS);
        g[WATCH_SWEEP].unref?.();
    }
    void adapter
        .adoptKeepers()
        .catch((cause) => adapter.log("warn", `keeper adoption: ${errorText(cause)}`));
    void adapter
        .adoptHolds()
        .catch((cause) => adapter.log("warn", `hold adoption: ${errorText(cause)}`));
    // A hot reload disposes the previous instance's command registrations with its scope and
    // brings no new init frame; re-bridge from the catalog the last one saw.
    if (g[COMMAND_CATALOG]) {
        void adapter
            .bridgeCommands(g[COMMAND_CATALOG], undefined, false)
            .catch((cause) => adapter.log("warn", `command bridge: ${errorText(cause)}`));
    }
    // A restart has no globalThis to read and adopts the keeper it finds, so no init frame follows:
    // the last catalog on disk is the only thing that puts the bridged commands back in the menu.
    // It waits on the commands service: at plugin load that service is not mounted yet, and
    // bridgeCommands answers nothing at all without it, which left the menu empty after a restart.
    else {
        // Fire and forget: the inject callback is synchronous and nothing waits on the menu.
        ctx.inject?.(["commands"], () => {
            void adapter
                .restoreCommands()
                .catch((cause) => adapter.log("warn", `command bridge: ${errorText(cause)}`));
        });
    }
    if (!g[RESUME_TIMER]) {
        g[RESUME_TIMER] = setTimeout(() => {
            // Resume every mounted instance over its own busy file.
            for (const inst of g[ADAPTER_CURRENT]?.values() ?? []) {
                inst
                    .resumeInterrupted(join(inst.stateDir, "busy.json"))
                    .then(() => Promise.all([inst.restoreWaiting(), inst.tellLostJobs()]))
                    .catch((cause) => trace(`resume after restart failed: ${errorText(cause)}`));
            }
        }, RESUME_DELAY_MS);
        g[RESUME_TIMER].unref?.();
        void trace("timer armed");
    }
    // Optional: the subprocess seam (stock dsh mounts a local provider; a community one can be remote).
    ctx.inject?.(["subprocess"], (host) => {
        // SAFETY: cordis hands services untyped; dsh's subprocess seam is what this key holds
        adapter.subprocess = host.subprocess;
    });
    // Each of the two services that tell the shield may come last, and the account and box mounts read
    // them through this one.
    const followAll = () => {
        for (const inst of g[ADAPTER_CURRENT]?.values() ?? []) {
            inst.followShields();
        }
    };
    ctx.inject?.(["permissionPresets"], (host) => {
        adapter.permissionPresets = host.permissionPresets;
        followAll();
    });
    if (ctx.inject) {
        adapter.shieldReady = new Promise((resolve) => {
            ctx.inject?.(["sandboxPolicy"], (host) => {
                adapter.sandboxPolicy = host.sandboxPolicy;
                resolve();
                followAll();
            });
        });
    }
    // Routes, MCP bridge, usage route and the client panel are registered once per process: only
    // the default instance owns them. A non-default mount logs an info line and skips registration.
    if (adapter.providerId !== "claude-code") {
        adapter.log("info", "panel/routes/usage belong to the default claude-code instance");
    }
    else {
        // The SSH boxes the default instance mounts. `sshMounts` is scope-local (rebuilt each apply, since
        // a hot reload disposes the registrations); `sshAdapters` is the shared registry the resume walks.
        const sshMounts = new Map();
        const sshAdapters = (g[ADAPTER_CURRENT] ??= new Map());
        // The accounts beside this box's login, the same scope-local way; they share this mount's bridge.
        const accountMounts = new Map();
        const accountsPath = join(STATE_DIR, "accounts.json");
        /** Mount or withdraw the saved accounts, one call at a time, each on the file as it is then; the
         *  bridge is read at call time, so a late one is seen. */
        const onAccounts = serialAccounts(() => readAccounts(accountsPath, homedir(), CLAUDE_HOME), (accounts) => reconcileAccounts(ctx, config, accounts, accountMounts, sshAdapters, { mcp: () => adapter.mcp, mounting: () => adapter.mcpMounting }, (level, msg) => adapter.log(level, msg)));
        adapter.mcpMounting = registerMcpBridge(ctx, {
            keyFile: join(STATE_DIR, "mcp.key"),
            log: (level, msg) => adapter.log(level, msg),
            version: "0.9.0",
            // The bridge is mounted once; a session on a box's model runs under that box's instance, so
            // the offer has to reach that mount's live turn (see ownerFor).
            relay: (sessionId, toolName, args, signal, toolUseId) => adapter.ownerFor(sessionId).relay(sessionId, toolName, args, signal, toolUseId),
            // The live process's mode, else the one its next spawn would get.
            mode: (sessionId) => {
                const info = adapter.modeOwnerFor(sessionId).permissionModeInfo(sessionId);
                return info.liveMode ?? info.mode;
            },
            // Which file tools the session's CLI has of its own, from the mount that runs it.
            builtins: (sessionId) => adapter.ownerFor(sessionId).configFor(sessionId).builtinTools,
            dshLoading: (sessionId) => adapter.ownerFor(sessionId).configFor(sessionId).toolLoading === "dsh",
            // A Claude process still running for a session dsh has no agent for (a keeper that outlived
            // a restart): dsh brings the agent back when the turn is continued.
            awaitsAgent: (sessionId) => adapter.hasLiveProcess(sessionId),
        }).then((mcp) => {
            adapter.mcp = mcp;
            // An account mounted before the bridge came up gets it now.
            for (const mount of accountMounts.values()) {
                mount.adapter.mcp = mcp;
            }
            return mcp;
        }, (cause) => adapter.log("warn", `mcp bridge unavailable: ${errorText(cause)}`));
        // Build a provider→box lookup from the registry so the usage route reads the right login: a
        // second local instance's own dir, or an ssh box's own `~/.claude` over ssh.
        const usageBoxFor = (providerId) => {
            const other = g[ADAPTER_CURRENT]?.get(providerId);
            return other
                ? {
                    home: other.claudeHome,
                    sshHost: other.config.sshHost || undefined,
                    realHome: other.realClaudeHome,
                    command: other.config.command,
                }
                : undefined;
        };
        // The same registry answers the session routes: a request that names its session's mount reads
        // that mount's box, so a session on an SSH box stops being reported as this one.
        // The same registry by host, for a read about a remote workspace: its files are on its box
        // whichever model the session runs, so the box is found by hostname rather than by provider id.
        const instanceForHost = (host) => {
            for (const other of g[ADAPTER_CURRENT]?.values() ?? []) {
                if (other.config.sshHost === host) {
                    return { configDir: other.claudeHome, command: other.config.command, sshHost: host };
                }
            }
            return undefined;
        };
        const instanceFor = (providerId) => {
            const other = providerId === null ? undefined : g[ADAPTER_CURRENT]?.get(providerId);
            if (other === undefined) {
                return undefined;
            }
            return {
                configDir: other.claudeHome,
                command: other.config.command,
                sshHost: other.config.sshHost,
                systemPrompt: other.config.systemPrompt,
                loginKey: other.loginKey,
            };
        };
        registerUsageRoute(ctx, (level, msg) => adapter.log(level, msg), (home, sshHost) => accountIdentity(adapter.config.command, home, sshHost ?? adapter.config.sshHost), {
            home: claudeHome,
            realHome: adapter.realClaudeHome,
            /** Read per request: a `claude` installed after load is found again (`localConfig`). */
            get command() {
                return adapter.config.command;
            },
            boxFor: usageBoxFor,
            /** Whether that provider's box, or the default one, sends its traffic to a router. An
             *  unknown route (a box that has not answered, a cloud provider flag) counts as not
             *  routed. */
            routed: (providerId) => ((providerId && g[ADAPTER_CURRENT]?.get(providerId)) || adapter)
                .route()
                .then((r) => r.state === "routed"),
        });
        registerSessionRoutes(ctx, {
            log: (level, msg) => adapter.log(level, msg),
            onHeal: (heal) => {
                adapter.heal = heal;
            },
            // With the transcript switch on, `claudeHome` is the plugin's own mirror: its `projects/` is
            // where dsh-started sessions land, and the real `~/.claude/projects` is read alongside it so
            // a session started from a terminal is still listed and still opens.
            projectDir: (cwd) => [...new Set([claudeHome, adapter.realClaudeHome])].map((home) => join(home, "projects", projectDirName(cwd))),
            projectsDir: [...new Set([claudeHome, adapter.realClaudeHome])].map((home) => join(home, "projects")),
            startedIds: loadStarted,
            claudeIdOf: claudeSessionId,
            settingsPath: join(claudeHome, "settings.json"),
            configDir: claudeHome,
            boxesPath: join(STATE_DIR, "boxes.json"),
            importedDir: join(STATE_DIR, "imported"),
            sshBoxesPath: join(STATE_DIR, "ssh-boxes.json"),
            onSshBoxes: (boxes) => reconcileSshBoxes(ctx, config, boxes, sshMounts, sshAdapters, (level, msg) => adapter.log(level, msg)),
            accounts: {
                path: accountsPath,
                onChange: onAccounts,
                localMounts: () => localMountsOf(g[ADAPTER_CURRENT]?.values() ?? []),
                mounted: () => new Set(accountMounts.keys()),
            },
            remoteWorkspacesPath: join(STATE_DIR, "remote-workspaces.json"),
            onRemoteWorkspaces: setRemoteWorkspaces,
            command: adapter.config.command,
            commandNow: () => adapter.config.command,
            boxCommand: adapter.configuredCommand,
            sshHost: adapter.config.sshHost,
            instanceFor,
            instanceForHost,
            onLoginStatus: (id, loggedIn, problem) => g[ADAPTER_CURRENT]?.get(id ?? adapter.providerId)?.setLoggedIn(loggedIn, problem),
            turnRecords: adapter.turnBuffer,
            dshVersion: DSH_VERSION,
            liveTurn: adapter.liveTurn,
            events: {
                hub,
                snapshot: (session) => adapter.snapshot(session),
                late: (session) => lateSnapshot({
                    starters: adapter.starters,
                    stateDir: STATE_DIR,
                    hints: () => readHints(join(STATE_DIR, "hints.json")),
                    ctx,
                    mounts: () => [...(g[ADAPTER_CURRENT]?.entries() ?? [])].map(([id, a]) => [id, a.config.systemPrompt]),
                }, session),
                replies: {
                    liveTurn: (sessionId) => adapter.liveTurnReply(sessionId),
                    turns: (sessionId) => adapter.turnsReply(sessionId),
                    asides: (sessionId) => adapter.asidesReply(sessionId),
                    idle: (sessionId) => adapter.idleReply(sessionId),
                    permissionMode: (sessionId) => adapter.permissionModeReply(sessionId),
                },
            },
            idle: {
                deadlineFor: (session) => adapter.ownerFor(session).idleDeadlineMap.get(session) ?? null,
                extend: (session) => adapter.ownerFor(session).extendIdle(session),
                timeoutMs: adapter.config.idleTimeoutMs,
            },
            toolMode: {
                info: () => adapter.toolModeInfo(),
                set: (mode) => adapter.setToolMode(mode),
            },
            spawnMode: { info: () => adapter.spawnModeInfo() },
            terminalSync: {
                info: () => adapter.terminalSyncInfo(),
                set: (enabled) => adapter.setTerminalSync(enabled),
            },
            // Everything below is about one session's own process or its own state, so it runs on the
            // mount that owns that session rather than on this one: these routes are registered once,
            // by the default mount, and a session on a box's model lives under the box's instance.
            permissionModes: {
                info: (sessionId) => adapter.modeOwnerFor(sessionId).permissionModeInfo(sessionId),
                set: (sessionId, mode) => adapter.modeOwnerFor(sessionId).setPermissionMode(sessionId, mode),
                restore: (sessionId, mode) => adapter.ownerFor(sessionId).restorePermissionMode(sessionId, mode),
            },
            contextUsage: (sessionId) => adapter.ownerFor(sessionId).contextUsage(sessionId),
            skillDoctor: (sessionId) => adapter.ownerFor(sessionId).skillDoctor(sessionId),
            trustFolder: (sessionId) => adapter.ownerFor(sessionId).trustFolder(sessionId),
            checkTrust: (sessionId) => adapter.ownerFor(sessionId).checkTrust(sessionId),
            mountIds: () => [...(g[ADAPTER_CURRENT]?.keys() ?? [])],
            claudeSession: (sessionId) => g[ADAPTER_CURRENT]?.has(adapter.sessionProvider(sessionId) ?? "") ?? false,
            providerOf: (sessionId) => {
                const provider = adapter.sessionProvider(sessionId);
                return provider !== undefined && g[ADAPTER_CURRENT]?.has(provider) ? provider : undefined;
            },
            isolated: (sessionId) => adapter.ownerFor(sessionId).isolatedSession(sessionId),
            workspaceDiff: (sessionId) => adapter.ownerFor(sessionId).workspaceDiff(sessionId),
            permissionReadout: (sessionId) => adapter.modeOwnerFor(sessionId).permissionReadout(sessionId),
            hookRuns: (sessionId) => adapter.ownerFor(sessionId).hookRunsFor(sessionId),
            mcp: {
                status: (sessionId) => adapter.ownerFor(sessionId).mcpStatus(sessionId),
                reconnect: (sessionId, serverName) => adapter.ownerFor(sessionId).mcpReconnect(sessionId, serverName),
                ask: (sessionId, serverName, ask) => adapter.ownerFor(sessionId).setMcpAsk(sessionId, serverName, ask),
                authenticate: (sessionId, serverName) => adapter.ownerFor(sessionId).mcpAuthenticate(sessionId, serverName),
            },
            rewind: (sessionId, uuid, dryRun) => adapter.ownerFor(sessionId).rewind(sessionId, uuid, dryRun),
            permissionAsks: adapter.permissionAsks,
            // Once a second per open session: a live process names its mount; without one there are no
            // waiting steers, and a held one sits on the mount that took it, which is this one when
            // nothing else is live.
            steersFor: (sessionId) => (adapter.ownerIfLive(sessionId) ?? adapter).steersFor(sessionId),
            holdSteers: (sessionId, ids) => adapter.ownerFor(sessionId).holdSteers(sessionId, ids),
            sendSteerNow: (sessionId, ids) => adapter.ownerFor(sessionId).sendSteerNow(sessionId, ids),
            releaseHold: (sessionId, holdId, how) => adapter.ownerFor(sessionId).releaseHold(sessionId, holdId, how),
            askAside: async (sessionId, question, seed) => {
                const owner = adapter.ownerFor(sessionId);
                // Liveness is settled here, not left to askSideQuestion, which would write its own error into
                // the ring: a recap nobody typed must not leave an error bubble on a session with no process
                // and nothing to respawn one from. An evicted process is respawned now, so the diff below
                // has a process to ask. The Ask control shows the error in its own note line instead.
                if (!(await owner.revive(sessionId))?.alive) {
                    return { ok: false, error: NO_PROCESS_FOR_ASIDE };
                }
                let context;
                if (seed.withDiff) {
                    const diff = await owner.workspaceDiff(sessionId);
                    if (!diff.ok) {
                        return { ok: false, error: diff.error };
                    }
                    context = diffContext(diff, seed.path);
                }
                else if (seed.quote !== "") {
                    context = selectionContext(seed.quote);
                }
                owner.askSideQuestion(sessionId, question, context, seed.quote);
                return { ok: true };
            },
            sideQuestions: adapter.sideQuestions,
            loginNeeded: adapter.loginNeeded,
            acceptProgram: (sessionId, list) => adapter.runAcceptProgram(sessionId, list),
            sessionFallbacks: adapter.sessionFallbacks,
            boxOfSession: (sid) => {
                const label = adapter.hostLabelFor(sid);
                return { host: label ?? "", label: label ?? hostname() };
            },
            claudeUpdated: forgetCliProbe,
            loginDone: (host) => adapter.loginDone(host),
            logoutDone: (host) => adapter.logoutBox(host),
            liveCount: (host) => adapter.liveCount(host),
            persistAsides: (sessionId) => adapter.persistAsides(sessionId),
            starters: adapter.starters,
            setStarter: (key, text) => {
                adapter.setStarter(key, text);
            },
            thinking: {
                info: (sessionId) => adapter.ownerFor(sessionId).thinkingInfo(sessionId),
                set: (sessionId, tokens) => adapter.ownerFor(sessionId).setThinkingBudget(sessionId, tokens),
            },
            models: () => adapter.getAdvisorModels(),
            offeredModels: (provider) => adapter.offeredModels(provider),
            pickerModels: () => adapter.pickerBoxes(),
            modelsUpdated: () => adapter.modelsUpdated(),
            setCustomModels: (provider, models) => adapter.setCustomModels(provider, models),
            providerId: adapter.providerId,
            reloadPlugins: (sessionId) => adapter.ownerFor(sessionId).reloadPlugins(sessionId),
            reloadSkills: (sessionId) => adapter.ownerFor(sessionId).reloadSkills(sessionId),
            pluginErrors: (sessionId) => adapter.ownerFor(sessionId).pluginErrorsFor(sessionId),
            pluginWarnings: (sessionId) => adapter.ownerFor(sessionId).pluginWarningsFor(sessionId),
            liveTasks: (sessionId) => adapter.ownerFor(sessionId).liveTasksFor(sessionId),
            taskTokens: (sessionId) => adapter.ownerFor(sessionId).taskTokensFor(sessionId),
            processStartedAt: (sessionId) => adapter.ownerFor(sessionId).processStartedAt(sessionId),
            load: {
                sources: () => adapter.loadSources(),
                end: (sessionId, force) => adapter.endProcess(sessionId, force),
                endIdle: () => adapter.endIdleProcesses(),
            },
            stopTask: (sessionId, taskId) => adapter.ownerFor(sessionId).stopTask(sessionId, taskId),
            taskOutput: (sessionId, taskId) => adapter.ownerFor(sessionId).taskOutput(sessionId, taskId),
            compactNow: (sessionId) => adapter.ownerFor(sessionId).compactNow(sessionId),
            awaiting: () => adapter.awaitingAll(),
            continueAfterLimit: adapter.config.continueAfterLimit,
        });
        // Mount the saved SSH boxes at boot; `sshMounts` is scope-local so a hot reload rebuilds them.
        void readSshBoxes(join(STATE_DIR, "ssh-boxes.json"))
            .then((boxes) => reconcileSshBoxes(ctx, config, boxes, sshMounts, sshAdapters, (l, m) => adapter.log(l, m)))
            .catch((cause) => adapter.log("warn", `ssh boxes: ${errorText(cause)}`));
        // And the saved accounts.
        onAccounts().catch((cause) => adapter.log("warn", `accounts: ${errorText(cause)}`));
        // The remote-workspace redirects are fed by the routes above (`onRemoteWorkspaces`), seed read
        // included: one feed on one chain, so a row the reconcile dropped cannot be read back in here.
    }
}
//# sourceMappingURL=adapter.js.map