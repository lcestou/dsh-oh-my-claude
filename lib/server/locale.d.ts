/**
 * The server's reach into dsh's settings: only the locale namespace, as dsh-client-locale stores
 * it, read through `describe`, a list of every mounted plugin's live config. Optional here, so a
 * dsh without it reads as English rather than throwing.
 */
export interface LocaleSettingsReader {
    /** `redactSecrets` is the name dsh-settings reads; it ignores any other, and then answers
     *  with every plugin's secret fields in the clear. */
    describe?(options?: {
        redactSecrets?: boolean;
    }): ReadonlyArray<{
        ns?: unknown;
        value?: unknown;
    }>;
}
declare const EN: {
    readonly notLoggedIn: "not logged in";
    readonly mcpAuthUrlRefused: "the server's sign-in link is not an http(s) page, so it was not opened";
    readonly planHeader: "Plan review";
    readonly planQuestion: "Approve this plan and leave plan mode?";
    readonly planApprove: "Approve";
    readonly planApproveDetail: "Leave plan mode and carry the plan out.";
    readonly planKeep: "Keep planning";
    readonly planKeepDetail: "Stay in plan mode; your feedback goes to Claude.";
    readonly loginFailure: "Claude Code is not logged in on {host}. Use Log in above the composer, or run `claude auth login` in a terminal there, then send your message again. ({detail})";
    readonly loggedOutError: "not logged in on {host}. Log in under Settings, Oh My Claude, Boxes";
    readonly notInstalled: "Claude Code not found";
    readonly cliBroken: "Claude Code cannot start";
    readonly cliBrokenError: "Claude Code is installed on {host} but cannot start: {detail}. An npm install needs `node` on the PATH dsh runs with. Settings → Oh My Claude → Boxes has the native installer command to copy, which does not; run it once, then press Refresh there.";
    readonly notInstalledError: "Claude Code is not installed on {host}, or not where dsh can find it. Open Settings → Oh My Claude → Boxes, copy the install command shown there, run it once, then press Refresh there.";
    readonly loginNotStarted: "login did not start";
    readonly loginNotCompleted: "login did not complete";
    readonly loginNotRunning: "no login in progress; start again";
    readonly loginBadCode: "invalid code";
    readonly acceptProgram: "Claude Code will not run a program that moved or was newly installed until it is accepted. Press Accept on the card above the composer to accept it on {host}, then send your message again. ({detail})";
    readonly accountName: "Give the account a name of up to 40 characters, with a letter or digit in it.";
    readonly accountTaken: "{name} is already the name of a box or an account.";
    readonly projectSkillNotOnBox: "A project skill on an SSH box needs a workspace on that box. Add one from Add workspace, or make it a user skill.";
    readonly absoluteDir: "The path must be an absolute directory.";
    readonly mcpName: "a name is letters, digits, dashes and underscores, and does not start with a dash";
    readonly mcpCommand: "a stdio server needs a command";
    readonly mcpEnvLine: "each env line reads KEY=value";
    readonly mcpHeaderLine: "each header line reads Name: value";
    readonly mcpUrl: "a url starts with http:// or https://";
    readonly scopeLocal: "local";
    readonly scopeProject: "project";
    readonly scopeNeedsDir: "{scope} scope needs a session open in a directory";
    readonly noSessionDir: "no session open in a directory";
    readonly mcpNotOnBox: "MCP server changes do not reach an SSH box yet";
    readonly pluginsNotOnBox: "plugin changes do not reach an SSH box yet";
    readonly accountProfile: "{provider} is already set up in cordis.patch.yml. Use that row, or remove it there first.";
    readonly accountDir: "{dir} is not a config dir. Start it with ~/ or /.";
    readonly accountDirHome: "{dir} is a whole home folder. Pick a folder inside it, such as ~/.claude-work.";
    readonly accountDirDefault: "{dir} is this box's own login. Pick another folder.";
    readonly accountDirTaken: "{dir} is already used by {name}.";
    readonly accountsMax: "At most {n} accounts.";
    readonly accountUnknown: "No account {provider} on this box.";
    readonly accountLogoutFailed: "{name} is still logged in after Log out: {error}";
    readonly accountsUnreadable: "{path} cannot be read as a list of accounts, so nothing was saved. Fix or move the file, then try again.";
    readonly temporaryCommand: "Oh My Claude: keep no Claude transcript for this session (toggle)";
    readonly temporaryOn: "Temporary: on. Claude keeps no transcript for this session from the next turn. A dsh restart turns this off: type /temporary again after one.";
    readonly temporaryOff: "Temporary: off. The next turn starts a Claude session that is kept again.";
    readonly btwCommand: "Oh My Claude: ask Claude a quick side question without interrupting the turn";
    readonly btwHint: "<your question>";
    readonly ultracodeCommand: "Oh My Claude: turn Claude Code's ultracode on or off for this session";
    readonly ultracodeHint: "on | off | status";
    readonly ultracodeUsage: "Usage: /ultracode on, /ultracode off or /ultracode status. With nothing after it, it flips.";
    readonly ultracodeOn: "Ultracode: on, sent to Claude Code. /ultracode status says whether it took.";
    readonly ultracodeOff: "Ultracode: off, sent to Claude Code. /ultracode status says whether it took.";
    readonly ultracodeNext: "Ultracode: {state}. It is applied when this session's next message starts Claude Code.";
    readonly ultracodeStatusOn: "Ultracode is on: Claude Code confirmed it.";
    readonly ultracodeStatusOff: "Ultracode is off: Claude Code confirmed it.";
    readonly ultracodeStatusUnavailable: "Ultracode is asked for, but the model this session runs on does not offer it.";
    readonly ultracodeStatusUnknown: "Ultracode is set to {state}; Claude Code has not confirmed it yet.";
    readonly ultracodeStatusUnset: "Ultracode has not been set for this session; Claude Code uses its own setting.";
    readonly ultracodeStateOn: "on";
    readonly ultracodeStateOff: "off";
    readonly toolRead: "Read";
    readonly toolWrite: "Write";
    readonly toolEdit: "Edit";
    readonly toolNotebookEdit: "Notebook edit";
    readonly toolWebFetch: "Web fetch";
    readonly toolWebSearch: "Web search";
    readonly toolTodoWrite: "Todo write";
    readonly toolTask: "Task";
    readonly toolExitPlanMode: "Exit plan mode";
    readonly toolEnterPlanMode: "Enter plan mode";
    readonly toolSlashCommand: "Slash command";
    readonly toolBashOutput: "Bash output";
    readonly toolKillShell: "Kill shell";
    readonly toolResult: "Result";
    readonly toolError: "Error";
    readonly moreLines: "… {n} more lines";
    readonly limitSession: "5-hour limit";
    readonly limitWeekly: "weekly limit";
    readonly limitOpus: "Opus limit";
    readonly limitSonnet: "Sonnet limit";
    readonly limitFable: "Fable limit";
    readonly limitCredit: "usage credit limit";
    readonly limitUsage: "usage limit";
    readonly compacting: "⟳ Claude Code is compacting its context…";
    readonly compactFailed: "⚠ Compaction failed: {error}";
    readonly logRefused: "dsh refuses this session's stored log: {reason}";
    readonly noTranscriptToReseed: "No Claude Code transcript with a completed turn was found for this session, so there is nothing to reseed from.";
    readonly unknownReason: "unknown reason";
    readonly taskLine: "Task {status}: {detail}";
    readonly taskEnded: "Task {status}";
    readonly taskPaused: "… paused";
    readonly taskWaiting: "… waiting on its agents";
    readonly apiKeyBilling: "⚠ Claude Code is using the ANTHROPIC_API_KEY from dsh's environment, so this session bills that key, not your Claude subscription. Unset it where dsh starts (its .env or service file) to use the login.";
    readonly taskCompleted: "completed";
    readonly modelNeedsCliUpdate: "Newer than the installed Claude Code; update the CLI to unlock it.";
    readonly keyRefused: "{host} refused the key Claude Code sent ({detail}). That key is set in a settings file's env, as a router or gateway does, and is not your Claude login, so logging in again will not help. Check that the router or gateway is running and is the one this address belongs to.";
    readonly routerRefused: "The router at {host} refused this turn: {detail}. That is the router's own answer, not Claude's. Check which provider it is set to send to, or switch its routing off to go back to Claude.";
    readonly keyRefusedSplit: "The address comes from {address} and the key from {key}. A workspace's own settings outrank the box's, so the two no longer belong together: remove ANTHROPIC_BASE_URL from one of them, or open the session in another workspace.";
    readonly settingsScopeUser: "the box's settings.json";
    readonly settingsScopeProject: "this workspace's .claude/settings.json";
    readonly settingsScopeLocal: "this workspace's .claude/settings.local.json";
    readonly settingsScopeManaged: "the managed settings file";
    readonly settingsScopeEnvironment: "the environment dsh was started with";
    readonly modelNeedsRouter: "{model} only answers through a router, and Claude Code on this box is talking to Anthropic right now. Switch the router on, or pick another model for this session.";
    readonly taskFailed: "failed";
    readonly taskKilled: "killed";
    readonly taskDone: "done";
    readonly modelFallback: "Model fallback";
    readonly modelSwitched: "Model switched";
    readonly requestBlocked: "Request blocked";
    readonly refusedReply: "Claude declined to answer{why}{said}";
    readonly requestBlockedOn: "Request blocked on {from}";
    readonly denied: "Denied {tool}";
    readonly resets: "resets {when}";
    readonly networkDown: "network is down";
    readonly apiError: "API error";
    readonly retryingIn: "Retrying in {s}s";
    readonly retryingInMid: "retrying in {s}s";
    readonly attempt: "attempt {n}/{max}";
    readonly tokensBefore: "{n} tokens before";
    readonly tokensAfter: "{n} after";
    readonly compactManual: "manual";
    readonly compactAuto: "auto";
    readonly compacted: "Context compacted by Claude Code ({parts})";
    readonly listSep: ", ";
    readonly deniedCallsOne: "Claude Code denied {n} tool call that needed approval. Switch Access mode to Full Access to allow them.";
    readonly deniedCallsOther: "Claude Code denied {n} tool calls that needed approval. Switch Access mode to Full Access to allow them.";
    readonly autoBlockedOne: "Auto mode blocked {n} tool call ({reasons}). A Bash permission rule in Claude Code's settings allows such a call; permissionMode bypassPermissions skips the classifier.";
    readonly autoBlockedOther: "Auto mode blocked {n} tool calls ({reasons}). A Bash permission rule in Claude Code's settings allows such a call; permissionMode bypassPermissions skips the classifier.";
    readonly continuingAtReset: "continuing automatically when it resets";
    readonly hitLimit: "You've hit your {name}";
    readonly subagent: "subagent";
    readonly attemptFailed: "{who} attempt{count} failed";
    readonly ranInBridge: "{tool} (ran in bridge)";
    readonly dshTool: "dsh tool";
    readonly resultPending: "(still running when dsh took over this step; the output shows in the next step)";
    readonly noResultRecorded: "No result recorded: the session ended here.";
    readonly seededSystemPrompt: "No system prompt recorded: these turns were restored from a Claude Code transcript, and Claude Code ran them with its own prompt.";
    readonly noReply: "(no reply)";
    readonly mirrorCut: "… cut here; the whole exchange is in the transcript.";
    readonly btwUsage: "Usage: /btw <your question>";
    readonly bridgeSkillSent: "Sent; dsh runs its {name} skill on this session's model.";
    readonly bridgeSkillOwn: "Sent, with Claude Code's /{name} instructions, to this session's model.";
    readonly compactSent: "/compact sent to Claude Code";
    readonly bridgeQueued: "{line} added to the queue, for when this turn ends";
    readonly compactSummaryHead: "Claude Code's compaction summary:";
    readonly compactNoArgs: "/compact takes no arguments";
    readonly compactUnavailable: "dsh has no compaction backend mounted";
    readonly compactNothing: "No compactable history yet.";
    readonly compactDone: "Compacted {items} history items (~{tokens} tokens).";
    readonly claudeOnly: "/{command} works in Claude Code sessions. This session runs on {provider}; pick a Claude model to use it.";
    readonly btwSent: "Side question sent. The answer opens in the ✻ aside bubble.";
    readonly idleStopped: "claude produced no output for {s}s and was stopped";
    readonly orphanedWorkspace: "This session belongs to a remote workspace that was removed ({folder}), so it has no box to run on. Add the same folder on the same box again from the sidebar's Add workspace, and the session continues there.";
    readonly turnAlreadyRunning: "A turn is already running in this session.";
    readonly untrustedNoFlag: "Claude Code has not trusted the folder {folder}, and this Claude Code cannot start without its project settings (it has no --setting-sources). Trust the folder from the card above the composer, or update Claude Code.";
    readonly trustNoCard: "This session has no untrusted folder to trust.";
    readonly trustUnavailable: "Folder trust is not available here.";
    readonly trustSessionRequired: "Trust needs a session.";
    readonly acceptSessionRequired: "Accepting a program needs a session.";
    readonly acceptNothing: "There is nothing to accept for this session.";
    readonly processNotRunning: "The Claude Code process for this session is not running. Send the message again to start a new one.";
    readonly processNoTurnState: "The Claude Code process for this session lost its turn state. Send the message again.";
    readonly compactAfterTurn: "Claude Code is mid-turn. It compacts this session with its own /compact as soon as the turn ends.";
    readonly compactAlreadyDone: "Claude Code already compacted this session. dsh's figure updates after the next request.";
    readonly compactTyped: "The /compact you typed runs in Claude Code this turn.";
    readonly memoryWaitTimeout: "Claude Code was not started: the box has {free} MB of free memory, and starting it (counted at {child} MB) would leave less than the {reserve} MB reserve. That did not change in {min} min. Close other sessions or programs and send the message again, or lower the numbers in Settings → Oh My Claude, under Wait for free memory before starting Claude.";
    readonly testGateFixing: "Tests failed, Claude is fixing them ({attempt}/{tries})";
    readonly claudeExited: "claude exited {code}: {detail}";
    readonly noOutput: "no output";
    readonly inputDeclined: "{who} asked for input dsh cannot present, declined";
    readonly customModelId: "A model id is 1 to 200 characters with no spaces, does not start with a dash, and is not `default`.";
    readonly customModelName: "A name is at most 100 characters.";
    readonly customModelWindow: "A context window is a whole number of tokens, from 1,000 to 10,000,000.";
    readonly customModelTwice: "{model} is already in the list.";
    readonly customModelMany: "A box keeps at most {max} added models.";
    readonly customModelBox: "No Claude Code box answers to {provider}.";
    readonly customModelUnread: "That list of models could not be read.";
    readonly notifyFinished: "Claude finished its turn.";
    readonly notifyFailed: "Claude's turn ended with an error.";
    readonly notifyApproval: "Claude is waiting for your approval to run {tool}.";
    readonly notifyQuestion: "Claude asked you a question.";
    readonly notifyPlan: "Claude has a plan ready for your review.";
    readonly notifyTest: "Test from Oh My Claude. Phone notices are set up.";
    readonly notifyUntitled: "Claude Code session";
    readonly notifyBadUrl: "A webhook address starts with http:// or https://.";
    readonly notifyLongUrl: "A webhook address can be at most 2,000 characters.";
    readonly notifyBadDevice: "This browser sent a subscription the box cannot use.";
    readonly notifyTooManyDevices: "This box already sends to {max} devices. Delete one first.";
    readonly modeLooserThanShield: "{mode} is looser than dsh's {access} access ({ceiling}); change the shield first";
};
/** A key of the server's own strings. */
export type ServerKey = keyof typeof EN;
/** Record the language a client shows, or forget it with undefined. Two tabs in two languages
 *  share one server, so the last tab to load or switch decides the server's text. */
export declare function setClientLocale(tag: string | undefined): void;
/** Point the server strings at dsh's settings service; without one (a test, an older dsh) they stay
 *  English. Returns the disposer that forgets it. */
export declare function bindServerLocale(settings: LocaleSettingsReader | undefined): () => void;
/** Whether the server's text should be Chinese: the language a client reported, else the stored
 *  preference; any `zh…` tag counts. A read that throws (the namespace not registered yet) reads
 *  as English. */
export declare function serverIsChinese(read?: LocaleSettingsReader | undefined, client?: string | undefined): boolean;
/** The server string for `key` in the language `serverIsChinese` picks, `{name}` placeholders filled. */
export declare function serverText(key: ServerKey, params?: Record<string, string>): string;
/** Why a `local` or `project` write was refused with no session directory to put it in. */
export declare const scopeNeedsDirText: (scope: "user" | "local" | "project") => string;
export {};
