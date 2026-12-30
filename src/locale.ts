import { isRec, stringOf } from "./decode.js";
// The strings the server writes that a person reads: the plan review dialog, the "not logged in"
// tag on the provider name, the login failure and the other turn and session errors shown in the
// chat (a turn already running, a stopped process, a removed remote workspace, a compaction that
// waits for the turn's end), and the descriptions of the plugin's own slash commands. Everything
// else the server writes is read by Claude (prompts, notices) or matched by code, or goes to a log
// (resume.log), and stays English.
//
// The language is the one the client last said it shows (`setClientLocale`, posted by
// src/client/report-locale.ts on load and on every switch), so a browser that never picked one and
// follows its own Chinese gets Chinese here too. Before any client has spoken, it is the one stored
// under dsh's Settings → General (`locale.preference`, read through dsh's settings service).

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
  }): ReadonlyArray<{ ns?: unknown; value?: unknown }>;
}

/** The stored language tag, or undefined when dsh has none or offers no read. */
const preferenceOf = (read: LocaleSettingsReader): string | undefined => {
  for (const entry of read.describe?.({ redactSecrets: true }) ?? []) {
    if (entry.ns !== "locale") {
      continue;
    }

    // The descriptor's value is the entry's live config, which for dsh-client-locale is
    // `{ preference }`; anything else reads as no preference.
    const preference = isRec(entry.value) ? stringOf(entry.value.preference) : undefined;

    if (preference !== undefined) {
      return preference;
    }
  }

  return undefined;
};

const EN = {
  notLoggedIn: "not logged in",
  mcpAuthUrlRefused: "the server's sign-in link is not an http(s) page, so it was not opened",
  planHeader: "Plan review",
  planQuestion: "Approve this plan and leave plan mode?",
  planApprove: "Approve",
  planApproveDetail: "Leave plan mode and carry the plan out.",
  planKeep: "Keep planning",
  planKeepDetail: "Stay in plan mode; your feedback goes to Claude.",
  loginFailure:
    "Claude Code is not logged in on {host}. Use Log in above the composer or under Settings, Oh My Claude, Boxes, then send your message again. ({detail})",
  loggedOutError: "not logged in on {host}. Log in under Settings, Oh My Claude, Boxes",
  notInstalled: "Claude Code not found",
  cliBroken: "Claude Code cannot start",
  cliBrokenError:
    "Claude Code is installed on {host} but cannot start: {detail}. An npm install needs `node` on the PATH dsh runs with. Settings → Oh My Claude → Boxes has the native installer command to copy, which does not; run it once, then press Refresh there.",
  notInstalledError:
    "Claude Code is not installed on {host}, or not where dsh can find it. Open Settings → Oh My Claude → Boxes, copy the install command shown there, run it once, then press Refresh there.",
  diskFull:
    "The disk of {host} is full and nothing can be saved. Free some space there, then try again. ({detail})",
  modeNotSaved: "This mode is in force, but not saved yet; dsh keeps trying. {why}",
  loginNotStarted: "login did not start",
  loginNotCompleted: "login did not complete",
  loginNotRunning: "no login in progress; start again",
  loginBadCode: "invalid code",
  acceptProgram:
    "Claude Code will not run a program that moved or was newly installed until it is accepted. Press Accept on the card above the composer to accept it on {host}, then send your message again. ({detail})",
  accountName: "Give the account a name of up to 40 characters, with a letter or digit in it.",
  accountTaken: "{name} is already the name of a box or an account.",
  projectSkillNotOnBox:
    "A project skill on an SSH box needs a workspace on that box. Add one from Add workspace, or make it a user skill.",
  workspaceFolderMissing:
    "{folder} is not on {host}. Project files cannot be saved until that folder is there.",
  managedSettingsReadOnly: "managed settings are read-only",
  settingsNotOnBox: "project and local settings do not reach an SSH box yet",
  settingsNeedDir: "project and local settings need a directory a dsh session is open in",
  marketplaceSource: "a source is a URL, a path or a GitHub owner/repo",
  notTranscript: "not a Claude Code transcript",
  skillName: "A skill name is lowercase letters, digits and hyphens, e.g. my-skill.",
  skillNeedsWorkspace: "project skills need a workspace open",
  skillExistsUser: "A skill called {name} already exists in user skills.",
  skillExistsProject: "A skill called {name} already exists in project skills.",
  skillNotListed: "not a listed skill",
  skillNotSkillMd: "not a SKILL.md",
  pluginSkillEdit: "Plugin skills are read-only; edit them where the plugin ships them.",
  pluginSkillRemove: "Plugin skills are read-only; remove them where the plugin ships them.",
  instructionsNotLoaded: "not a loaded instructions file",
  instructionsManaged: "the managed file is read-only",
  instructionsMarkdown: "only markdown instructions files are editable",
  absoluteDir: "The path must be an absolute directory.",
  mcpName: "a name is letters, digits, dashes and underscores, and does not start with a dash",
  mcpCommand: "a stdio server needs a command",
  mcpEnvLine: "each env line reads KEY=value",
  mcpHeaderLine: "each header line reads Name: value",
  mcpUrl: "a url starts with http:// or https://",
  scopeLocal: "local",
  scopeProject: "project",
  scopeNeedsDir: "{scope} scope needs a session open in a directory",
  noSessionDir: "no session open in a directory",
  mcpNotOnBox: "MCP server changes do not reach an SSH box yet",
  pluginsNotOnBox: "plugin changes do not reach an SSH box yet",
  accountProfile:
    "{provider} is already set up in cordis.patch.yml. Use that row, or remove it there first.",
  accountDir: "{dir} is not a config dir. Start it with ~/ or /.",
  accountDirHome: "{dir} is a whole home folder. Pick a folder inside it, such as ~/.claude-work.",
  accountDirDefault: "{dir} is this box's own login. Pick another folder.",
  accountDirTaken: "{dir} is already used by {name}.",
  accountsMax: "At most {n} accounts.",
  accountUnknown: "No account {provider} on this box.",
  accountLogoutFailed: "{name} is still logged in after Log out: {error}",
  accountsUnreadable:
    "{path} cannot be read as a list of accounts, so nothing was saved. Fix or move the file, then try again.",
  temporaryCommand: "Oh My Claude: keep no Claude transcript for this session (toggle)",
  temporaryOn:
    "Temporary: on. Claude keeps no transcript for this session from the next turn. A dsh restart turns this off: type /temporary again after one.",
  temporaryOff: "Temporary: off. The next turn starts a Claude session that is kept again.",
  btwCommand: "Oh My Claude: ask Claude a quick side question without interrupting the turn",
  btwHint: "<your question>",
  ultracodeCommand: "Oh My Claude: turn Claude Code's ultracode on or off for this session",
  ultracodeHint: "on | off | status",
  ultracodeUsage:
    "Usage: /ultracode on, /ultracode off or /ultracode status. With nothing after it, it flips.",
  ultracodeOn: "Ultracode: on, sent to Claude Code. /ultracode status says whether it took.",
  ultracodeOff: "Ultracode: off, sent to Claude Code. /ultracode status says whether it took.",
  ultracodeNext:
    "Ultracode: {state}. It is applied when this session's next message starts Claude Code.",
  ultracodeStatusOn: "Ultracode is on: Claude Code confirmed it.",
  ultracodeStatusOff: "Ultracode is off: Claude Code confirmed it.",
  ultracodeStatusUnavailable:
    "Ultracode is asked for, but the model this session runs on does not offer it.",
  ultracodeStatusUnknown: "Ultracode is set to {state}; Claude Code has not confirmed it yet.",
  ultracodeStatusUnset:
    "Ultracode has not been set for this session; Claude Code uses its own setting.",
  ultracodeStateOn: "on",
  ultracodeStateOff: "off",
  // Tool header words, written into the chat as each tool runs. dsh keeps Bash, Grep and Glob in
  // English on its own cards, so those are not here; the rest follow dsh's own card labels.
  toolRead: "Read",
  toolWrite: "Write",
  toolEdit: "Edit",
  toolNotebookEdit: "Notebook edit",
  toolWebFetch: "Web fetch",
  toolWebSearch: "Web search",
  toolTodoWrite: "Todo write",
  toolTask: "Task",
  toolExitPlanMode: "Exit plan mode",
  toolEnterPlanMode: "Enter plan mode",
  toolSlashCommand: "Slash command",
  toolBashOutput: "Bash output",
  toolKillShell: "Kill shell",
  toolResult: "Result",
  toolError: "Error",
  // Status lines the translator writes into the chat as a turn runs.
  moreLines: "… {n} more lines",
  limitSession: "5-hour limit",
  limitWeekly: "weekly limit",
  limitOpus: "Opus limit",
  limitSonnet: "Sonnet limit",
  limitFable: "Fable limit",
  limitCredit: "usage credit limit",
  limitUsage: "usage limit",
  compacting: "⟳ Claude Code is compacting its context…",
  compactFailed: "⚠ Compaction failed: {error}",
  logRefused: "dsh refuses this session's stored log: {reason}",
  noTranscriptToReseed:
    "No Claude Code transcript with a completed turn was found for this session, so there is nothing to reseed from.",
  unknownReason: "unknown reason",
  taskLine: "Task {status}: {detail}",
  taskEnded: "Task {status}",
  taskPaused: "… paused",
  taskWaiting: "… waiting on its agents",
  apiKeyBilling:
    "⚠ Claude Code is using the ANTHROPIC_API_KEY from dsh's environment, so this session bills that key, not your Claude subscription. Unset it where dsh starts (its .env or service file) to use the login.",
  taskCompleted: "completed",
  modelNeedsCliUpdate: "Newer than the installed Claude Code; update the CLI to unlock it.",
  keyRefused:
    "{host} refused the key Claude Code sent ({detail}). That key is set in a settings file's env, as a router or gateway does, and is not your Claude login, so logging in again will not help. Check that the router or gateway is running and is the one this address belongs to.",
  routerRefused:
    "The router at {host} refused this turn: {detail}. That is the router's own answer, not Claude's. Check which provider it is set to send to, or switch its routing off to go back to Claude.",
  keyRefusedSplit:
    "The address comes from {address} and the key from {key}. A workspace's own settings outrank the box's, so the two no longer belong together: remove ANTHROPIC_BASE_URL from one of them, or open the session in another workspace.",
  settingsScopeUser: "the box's settings.json",
  settingsScopeProject: "this workspace's .claude/settings.json",
  settingsScopeLocal: "this workspace's .claude/settings.local.json",
  settingsScopeManaged: "the managed settings file",
  settingsScopeEnvironment: "the environment dsh was started with",
  modelNeedsRouter:
    "{model} only answers through a router, and Claude Code on this box is talking to Anthropic right now. Switch the router on, or pick another model for this session.",
  taskFailed: "failed",
  taskKilled: "killed",
  taskDone: "done",
  modelFallback: "Model fallback",
  modelSwitched: "Model switched",
  requestBlocked: "Request blocked",
  refusedReply: "Claude declined to answer{why}{said}",
  requestBlockedOn: "Request blocked on {from}",
  denied: "Denied {tool}",
  resets: "resets {when}",
  networkDown: "network is down",
  apiError: "API error",
  retryingIn: "Retrying in {s}s",
  retryingInMid: "retrying in {s}s",
  attempt: "attempt {n}/{max}",
  tokensBefore: "{n} tokens before",
  tokensAfter: "{n} after",
  compactManual: "manual",
  compactAuto: "auto",
  compacted: "Context compacted by Claude Code ({parts})",
  listSep: ", ",
  deniedCallsOne:
    "Claude Code denied {n} tool call that needed approval. Switch Access mode to Full access to allow them.",
  deniedCallsOther:
    "Claude Code denied {n} tool calls that needed approval. Switch Access mode to Full access to allow them.",
  autoBlockedOne:
    "Auto mode blocked {n} tool call ({reasons}). To allow such a call, add a rule for its tool in the Tune tab; Bypass mode skips this check.",
  autoBlockedOther:
    "Auto mode blocked {n} tool calls ({reasons}). To allow such calls, add a rule for their tool in the Tune tab; Bypass mode skips this check.",
  continuingAtReset: "continuing automatically when it resets",
  continuingIn: "continuing automatically in about {min} min",
  hitLimit: "You've hit your {name}",
  subagent: "subagent",
  attemptFailed: "{who} attempt{count} failed",
  ranInBridge: "{tool} (ran in bridge)",
  dshTool: "dsh tool",
  resultPending: "(still running when dsh took over this step; the output shows in the next step)",
  noResultRecorded: "No result recorded: the session ended here.",
  seededSystemPrompt:
    "No system prompt recorded: these turns were restored from a Claude Code transcript, and Claude Code ran them with its own prompt.",
  noReply: "(no reply)",
  mirrorCut: "… cut here; the whole exchange is in the transcript.",
  btwUsage: "Usage: /btw <your question>",
  bridgeSkillSent: "Sent; dsh runs its {name} skill on this session's model.",
  bridgeSkillOwn: "Sent, with Claude Code's /{name} instructions, to this session's model.",
  compactSent: "/compact sent to Claude Code",
  bridgeQueued: "{line} added to the queue, for when this turn ends",
  compactSummaryHead: "Claude Code's compaction summary:",
  compactHint: "[instructions for the summary]",
  compactNoArgs:
    "/compact takes instructions only on Claude models. Send it with nothing after it to compact this session.",
  compactUnavailable: "dsh has no compaction backend mounted",
  compactNothing: "No compactable history yet.",
  compactDone: "Compacted {items} history items (~{tokens} tokens).",
  claudeOnly:
    "/{command} works in Claude Code sessions. This session runs on {provider}; pick a Claude model to use it.",
  btwSent: "Side question sent. The answer opens in the ✻ aside bubble.",
  idleStopped: "claude produced no output for {s}s and was stopped",
  orphanedWorkspace:
    "This session belongs to a remote workspace that was removed ({folder}), so it has no box to run on. Add the same folder on the same box again from the sidebar's Add workspace, and the session continues there.",
  turnAlreadyRunning: "A turn is already running in this session.",
  untrustedNoFlag:
    "Claude Code has not trusted the folder {folder}, and this Claude Code cannot start without its project settings (it has no --setting-sources). Trust the folder from the card above the composer, or update Claude Code.",
  trustNoCard: "This session has no untrusted folder to trust.",
  trustUnavailable: "Folder trust is not available here.",
  trustSessionRequired: "Trust needs a session.",
  acceptSessionRequired: "Accepting a program needs a session.",
  acceptNothing: "There is nothing to accept for this session.",
  processNotRunning:
    "The Claude Code process for this session is not running. Send the message again to start a new one.",
  processNoTurnState:
    "The Claude Code process for this session lost its turn state. Send the message again.",
  compactAfterTurn:
    "Claude Code is mid-turn. It compacts this session with its own /compact as soon as the turn ends.",
  compactAlreadyDone:
    "Claude Code already compacted this session. dsh's figure updates after the next request.",
  compactTyped: "The /compact you typed runs in Claude Code this turn.",
  memoryWaitTimeout:
    "Claude Code was not started: the box has {free} MB of free memory, and starting it (counted at {child} MB) would leave less than the {reserve} MB reserve. That did not change in {min} min. Close other sessions or programs and send the message again, or lower the numbers in Settings → Oh My Claude, under Wait for free memory before starting Claude.",
  testGateFixing: "Tests failed, Claude is fixing them ({attempt}/{tries})",
  claudeExited: "claude exited {code}: {detail}",
  noOutput: "no output",
  inputDeclined: "{who} asked for input dsh cannot present, declined",
  customModelId:
    "A model id is 1 to 200 characters with no spaces, does not start with a dash, and is not `default`.",
  customModelName: "A name is at most 100 characters.",
  customModelWindow: "A context window is a whole number of tokens, from 1,000 to 10,000,000.",
  customModelTwice: "{model} is already in the list.",
  customModelMany: "A box keeps at most {max} added models.",
  customModelBox: "No Claude Code box answers to {provider}.",
  customModelUnread: "That list of models could not be read.",
  notifyFinished: "Claude finished its turn.",
  notifyFailed: "Claude's turn ended with an error.",
  notifyApproval: "Claude is waiting for your approval to run {tool}.",
  notifyQuestion: "Claude asked you a question.",
  notifyPlan: "Claude has a plan ready for your review.",
  notifyTest: "Test from Oh My Claude. Phone notices are set up.",
  notifyUntitled: "Claude Code session",
  notifyBadUrl: "A webhook address starts with http:// or https://.",
  notifyLongUrl: "A webhook address can be at most 2,000 characters.",
  notifyBadDevice: "This browser sent a subscription the box cannot use.",
  notifyTooManyDevices: "This box already sends to {max} devices. Delete one first.",
  modeLooserThanShield:
    "{mode} is looser than dsh's {access} access ({ceiling}); change the shield first",
  // Refusals and failures a route answers with, shown where the person pressed.
  boxesMax: "at most {n} boxes",
  boxNameLength: "each box needs a name (1-40 chars)",
  boxAddress: '"{name}": the address must start with http:// or https://',
  boxTokenLong: '"{name}": the token is too long (200 characters at most)',
  boxAddressTwice: '"{name}": another box already has this address',
  sshBoxesMax: "at most {n} SSH boxes",
  sshBoxNameLength: "each SSH box needs a name (1-40 chars)",
  boxNameLetters: '"{name}": name needs a letter or digit',
  boxNameTwice: '"{name}": another box already uses that name',
  boxHostLength: '"{name}": host is required (1-200 chars)',
  boxHostChars: '"{name}": host has invalid characters',
  boxHostTwice: '"{name}": another box already uses the host {host}',
  boxGone: "This box is not in the list any more. Press Refresh and try again.",
  boxFoldersList: "shared folders must be a list",
  boxFoldersMax: "at most {n} shared folders per box",
  boxFolderHere: "the folder on this PC needs its full path",
  boxFolderThere: "the folder on the box needs its full path (start with /)",
  boxFolderChars: "a folder path is too long or has invalid characters",
  boxFolderTwice: "{folder} is already in the list",
  boxNeedsToken: "login required: add this box's dsh token",
  boxNeedsPlugin: "dsh-oh-my-claude missing or too old on this box",
  boxStatus: "the box answered with an error (HTTP {status})",
  boxNotPlugin: "the box answered, but not the way Oh My Claude does. Check its address",
  boxReplyBig: "the box's reply was larger than {mb} MB, so it was not read",
  boxNoAnswer: "the box did not answer ({detail})",
  boxSessionsUnread: "the box's session list could not be read",
  boxNoScriptAnswer: "the box ran the command but printed no answer",
  boxSshExited: "ssh to the box ended with code {code}",
  remoteName: "name is required (1-40 chars)",
  remoteHost: "a valid ssh host is required",
  remotePath: "remote path is required",
  remotePathChars: "remote path has invalid characters",
  remotePathAbsolute: "remote path must be absolute (start with /)",
  noFolder: "{dir}: no such directory",
  noFolderOn: "{dir}: no such directory on {host}",
  folderName: '"{name}" is not a folder name',
  workspacesUnavailable: "This dsh cannot add workspaces.",
  workspaceNotCreated: "The workspace could not be created: {error}",
  workspaceStuck: "dsh refused to delete {name}, so it is still in the sidebar. Try again.",
  tailscaleServer: "login server must be an http(s) URL",
  reachDns:
    "The name does not resolve here. On a tailnet or VPN, check the tunnel is up (tailscale status, wg show); otherwise check the spelling or use the IP.",
  reachRoute:
    "No route to the box, or it did not answer in time. Check it is on and reachable (ping it); a WireGuard or Tailscale box needs its tunnel up on both ends.",
  reachHostkey:
    "The box's host key changed or is unknown. Run `ssh <host>` once in a terminal to accept it, or fix ~/.ssh/known_hosts.",
  reachAuth:
    "The box refused the key. Copy one with `ssh-copy-id <host>`, or on a tailnet turn on Tailscale SSH so no key is needed.",
  reachPolicy:
    "Tailscale SSH is on for this box but the tailnet's policy does not let you in. Allow ssh in the tailnet ACL (Headscale: an `ssh` rule in the policy file; Tailscale: the admin console), or run `tailscale set --ssh=false` on the box to use its plain sshd.",
  reachShell:
    "ssh connected but the command failed on the box. Run `ssh <host> true` in a terminal to see what the login shell says.",
  reachNoCli:
    "ssh works but the box has no `claude` on the login PATH. Install Claude Code there, or set the box's `command` to its full path.",
  reachGitBash: String.raw`This Windows box answers ssh with cmd or PowerShell, and Oh My Claude needs Git Bash there. Install Git for Windows on it, then run this in PowerShell as administrator: New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value 'C:\Program Files\Git\bin\bash.exe' -Force`,
  tailscaleKey: "that does not look like a pre-auth key",
  tailscaleNoLink: "no approval link within 15 s",
  tailscaleEnded: "tailscale login ended",
  tailscaleRun: "{error}. Run `sudo tailscale login` in a terminal.",
  tailscaleRunOn: "{error}. Run `sudo tailscale login` in a terminal on {host}.",
  fileChanged: "{path} changed since it was opened; reopen it and redo the edit",
  transcriptNotFound: "transcript not found",
  transcriptNoTurn: "transcript has no completed turn",
  noRefusedLog: "no refused log recorded for this session",
  sessionNotListed: "dsh does not list this session",
  sessionNotFound: "session not found",
  searchLocalOnly: "search runs on this box only",
  historyLocalOnly: "history runs on this box only",
  searchRunning: "a search is already running",
  starterLong: "The text is too long. {max} characters at most.",
  steerBlank: "There is nothing left to send.",
  sessionUnreachable: "dsh could not open this session. Reload the page and try again.",
  steerNoCut: "this dsh cannot cut a turn short",
  rewindHalf: "files rewound, conversation not: {error}",
  mcpNoAuthPage: "Claude Code gave no sign-in page for this server",
  skillReportNoCli: "skill report failed to start: no claude binary on this box",
  skillReportNotStarted: "skill report failed to start: {error}",
  skillReportFailed: "skill report failed: {error}",
  skillReportTimeout: "the skill report timed out",
  subagentNoTranscript: "no such subagent transcript",
  usageNeedsLogin: "needs a Claude Code login",
  usageLoginRanOut:
    "Claude's login has to be renewed first. Claude does that with your next message",
  usageBoxSilent: "the box did not answer",
  usageLoginExpired: "login expired: log in again under Settings, Oh My Claude, Boxes",
  usageLimited: "Anthropic limits how often usage can be read. Try again in a few minutes",
  usageStatus: "Anthropic answered with an error (HTTP {status})",
  usageBreakdownNone: "usage breakdown unavailable",
} as const;

/** A key of the server's own strings. */
export type ServerKey = keyof typeof EN;

const ZH = {
  notLoggedIn: "未登录",
  mcpAuthUrlRefused: "该服务器的登录链接不是 http(s) 页面，因此未打开",
  planHeader: "计划审阅",
  planQuestion: "同意执行这份计划并退出计划模式？",
  planApprove: "同意执行",
  planApproveDetail: "退出计划模式，按计划执行。",
  planKeep: "继续规划",
  planKeepDetail: "留在计划模式；你的反馈会发给 Claude。",
  loginFailure:
    "Claude Code 在 {host} 上未登录。请点击输入框上方的登录，或在 设置 → Oh My Claude → 主机 中登录，然后重新发送消息。（{detail}）",
  loggedOutError: "在 {host} 上未登录。请在 设置 → Oh My Claude → 主机 中登录",
  notInstalled: "未找到 Claude Code",
  cliBroken: "Claude Code 无法启动",
  cliBrokenError:
    "{host} 上已安装 Claude Code，但无法启动：{detail}。通过 npm 安装的版本需要 dsh 运行时的 PATH 里有 `node`。设置 → Oh My Claude → 主机 里有可复制的原生安装命令，它不需要 node；运行一次后在那里点击刷新。",
  notInstalledError:
    "{host} 上没有安装 Claude Code，或者 dsh 找不到它。打开 设置 → Oh My Claude → 主机，复制那里显示的安装命令并运行一次，然后在那里点击刷新。",
  diskFull: "{host} 的磁盘已满，无法保存任何内容。请你在那里腾出一些空间，然后再试一次。({detail})",
  modeNotSaved: "此模式已生效，但尚未保存；dsh 会继续尝试。{why}",
  loginNotStarted: "登录没有启动",
  loginNotCompleted: "登录没有完成",
  loginNotRunning: "没有正在进行的登录，请重新开始",
  loginBadCode: "代码无效",
  acceptProgram:
    "Claude Code 不会运行被移动或新安装的程序，除非先确认它。请点击输入框上方卡片里的确认，在 {host} 上确认它，然后重新发送消息。（{detail}）",
  accountName: "账号名称最多 40 个字符，且需包含字母或数字。",
  accountTaken: "{name} 已被某个主机或账号使用。",
  projectSkillNotOnBox:
    "在 SSH 主机上创建项目技能需要该主机上的工作区。请通过添加工作区添加一个，或改为用户技能。",
  workspaceFolderMissing: "{host} 上没有 {folder}。该文件夹出现之前，无法保存项目文件。",
  managedSettingsReadOnly: "托管设置为只读",
  settingsNotOnBox: "暂时无法更改 SSH 主机上的项目和本地设置",
  settingsNeedDir: "项目和本地设置需要一个已打开 dsh 会话的目录",
  marketplaceSource: "来源应为 URL、路径或 GitHub 的 owner/repo",
  notTranscript: "不是 Claude Code 会话记录",
  skillName: "技能名称只能包含小写字母、数字和连字符，例如 my-skill。",
  skillNeedsWorkspace: "项目技能需要一个打开的工作区",
  skillExistsUser: "用户技能中已有名为 {name} 的技能。",
  skillExistsProject: "项目技能中已有名为 {name} 的技能。",
  skillNotListed: "该技能不在列表中",
  skillNotSkillMd: "不是 SKILL.md 文件",
  pluginSkillEdit: "插件技能为只读；请在插件的来源处编辑。",
  pluginSkillRemove: "插件技能为只读；请在插件的来源处移除。",
  instructionsNotLoaded: "不是已加载的指令文件",
  instructionsManaged: "托管文件为只读",
  instructionsMarkdown: "只能编辑 Markdown 指令文件",
  absoluteDir: "路径必须是绝对目录。",
  mcpName: "名称只能包含字母、数字、短横线和下划线，且不能以短横线开头",
  mcpCommand: "stdio 服务器需要一个命令",
  mcpEnvLine: "每行环境变量的格式为 KEY=value",
  mcpHeaderLine: "每行请求头的格式为 Name: value",
  mcpUrl: "URL 须以 http:// 或 https:// 开头",
  scopeLocal: "本地",
  scopeProject: "项目",
  scopeNeedsDir: "{scope}范围需要一个在目录中打开的会话",
  noSessionDir: "没有在目录中打开的会话",
  mcpNotOnBox: "暂时无法更改 SSH 主机上的 MCP 服务器",
  pluginsNotOnBox: "暂时无法更改 SSH 主机上的插件",
  accountProfile: "{provider} 已在 cordis.patch.yml 中设置。请使用该条目，或先在那里移除。",
  accountDir: "{dir} 不是配置目录。请以 ~/ 或 / 开头。",
  accountDirHome: "{dir} 是整个主目录。请选其中的一个文件夹，例如 ~/.claude-work。",
  accountDirDefault: "{dir} 是本机自己的登录。请换一个文件夹。",
  accountDirTaken: "{dir} 已被 {name} 使用。",
  accountsMax: "最多 {n} 个账号。",
  accountUnknown: "本机没有账号 {provider}。",
  accountLogoutFailed: "退出登录后 {name} 仍处于登录状态：{error}",
  accountsUnreadable: "{path} 无法读取为账号列表，因此没有保存任何内容。请修复或移走该文件后重试。",
  temporaryCommand: "Oh My Claude：此会话不保留 Claude 记录（开关）",
  temporaryOn:
    "临时：已开启。从下一轮起，Claude 不保留此会话的记录。dsh 重启后会失效：重启后请再次输入 /temporary。",
  temporaryOff: "临时：已关闭。下一轮会启动一个重新保留记录的 Claude 会话。",
  btwCommand: "Oh My Claude：向 Claude 快速提一个旁问，不打断当前回合",
  btwHint: "<你的问题>",
  ultracodeCommand: "Oh My Claude：为此会话开启或关闭 Claude Code 的 ultracode",
  ultracodeHint: "on | off | status",
  ultracodeUsage: "用法：/ultracode on、/ultracode off 或 /ultracode status。后面不写则切换。",
  ultracodeOn: "Ultracode：已开启，已发送给 Claude Code。用 /ultracode status 查看是否生效。",
  ultracodeOff: "Ultracode：已关闭，已发送给 Claude Code。用 /ultracode status 查看是否生效。",
  ultracodeNext: "Ultracode：{state}。此会话下一条消息启动 Claude Code 时生效。",
  ultracodeStatusOn: "Ultracode 已开启：Claude Code 已确认。",
  ultracodeStatusOff: "Ultracode 已关闭：Claude Code 已确认。",
  ultracodeStatusUnavailable: "已请求 Ultracode，但此会话使用的模型不支持。",
  ultracodeStatusUnknown: "Ultracode 设为{state}；Claude Code 尚未确认。",
  ultracodeStatusUnset: "此会话尚未设置 Ultracode；Claude Code 使用它自己的设置。",
  ultracodeStateOn: "开启",
  ultracodeStateOff: "关闭",
  toolRead: "读取",
  toolWrite: "写入",
  toolEdit: "编辑",
  toolNotebookEdit: "编辑笔记本",
  toolWebFetch: "网页获取",
  toolWebSearch: "网页搜索",
  toolTodoWrite: "更新任务清单",
  toolTask: "子智能体",
  toolExitPlanMode: "退出计划模式",
  toolEnterPlanMode: "进入计划模式",
  toolSlashCommand: "指令",
  toolBashOutput: "Bash 输出",
  toolKillShell: "结束 Shell",
  toolResult: "输出",
  toolError: "失败",
  moreLines: "… 其余 {n} 行",
  limitSession: "5 小时额度",
  limitWeekly: "每周额度",
  limitOpus: "Opus 额度",
  limitSonnet: "Sonnet 额度",
  limitFable: "Fable 额度",
  limitCredit: "用量额度上限",
  limitUsage: "用量上限",
  compacting: "⟳ Claude Code 正在压缩自己的上下文…",
  compactFailed: "⚠ 压缩失败：{error}",
  logRefused: "dsh 拒绝加载该会话的存储日志：{reason}",
  noTranscriptToReseed: "没有找到这个会话的已完成 Claude Code 转录，无法重新生成。",
  unknownReason: "未知原因",
  taskLine: "任务{status}：{detail}",
  taskEnded: "任务{status}",
  taskPaused: "… 已暂停",
  taskWaiting: "… 正在等待它的子智能体",
  apiKeyBilling:
    "⚠ Claude Code 正在使用 dsh 环境里的 ANTHROPIC_API_KEY，此会话按该密钥计费，而不是你的 Claude 订阅。在 dsh 启动处（.env 或服务文件）去掉该变量即可改用登录账号。",
  taskCompleted: "已完成",
  modelNeedsCliUpdate: "比已安装的 Claude Code 更新；更新 CLI 后即可使用。",
  keyRefused:
    "{host} 拒绝了 Claude Code 发送的密钥（{detail}）。该密钥来自某个设置文件的 env（由路由或网关写入），不是你的 Claude 登录，重新登录没有用。请确认路由或网关正在运行，并且这个地址确实属于它。",
  routerRefused:
    "{host} 上的路由拒绝了这一轮：{detail}。这是路由自己的回答，不是 Claude 的。请检查它当前转发到哪个供应商，或关闭路由以回到 Claude。",
  keyRefusedSplit:
    "地址来自{address}，密钥来自{key}。工作区自己的设置优先于主机的设置，所以两者已不再配套：请从其中一处移除 ANTHROPIC_BASE_URL，或在其他工作区打开会话。",
  settingsScopeUser: "主机的 settings.json",
  settingsScopeProject: "此工作区的 .claude/settings.json",
  settingsScopeLocal: "此工作区的 .claude/settings.local.json",
  settingsScopeManaged: "托管设置文件",
  settingsScopeEnvironment: "dsh 启动时的环境变量",
  modelNeedsRouter:
    "{model} 只能通过路由工具使用，而这台主机上的 Claude Code 目前直连 Anthropic。请打开路由，或为此会话另选一个模型。",
  taskFailed: "失败",
  taskKilled: "已终止",
  taskDone: "已完成",
  modelFallback: "已切换到备用模型",
  modelSwitched: "已切换模型",
  requestBlocked: "请求被拦截",
  refusedReply: "Claude 拒绝回答{why}{said}",
  requestBlockedOn: "请求在 {from} 上被拦截",
  denied: "已拒绝 {tool}",
  resets: "{when} 重置",
  networkDown: "网络已断开",
  apiError: "API 错误",
  retryingIn: "{s} 秒后重试",
  retryingInMid: "{s} 秒后重试",
  attempt: "第 {n}/{max} 次尝试",
  tokensBefore: "压缩前 {n} token",
  tokensAfter: "压缩后 {n}",
  compactManual: "手动",
  compactAuto: "自动",
  compacted: "Claude Code 已压缩上下文（{parts}）",
  listSep: "，",
  deniedCallsOne: "Claude Code 拒绝了 {n} 次需要批准的工具调用。将访问模式切换为完全权限即可允许。",
  deniedCallsOther:
    "Claude Code 拒绝了 {n} 次需要批准的工具调用。将访问模式切换为完全权限即可允许。",
  autoBlockedOne:
    "自动模式拦截了 {n} 次工具调用（{reasons}）。如需允许，请在“调校”标签页为该工具添加规则；绕过模式会跳过此检查。",
  autoBlockedOther:
    "自动模式拦截了 {n} 次工具调用（{reasons}）。如需允许，请在“调校”标签页为相应工具添加规则；绕过模式会跳过此检查。",
  continuingAtReset: "重置后将自动继续",
  continuingIn: "约 {min} 分钟后将自动继续",
  hitLimit: "已达到{name}",
  subagent: "子智能体",
  attemptFailed: "{who} 第{count} 次尝试失败",
  ranInBridge: "{tool}（在桥接中运行）",
  dshTool: "dsh 工具",
  resultPending: "（dsh 接管此步骤时仍在运行；输出将显示在下一步骤中）",
  noResultRecorded: "未记录结果：会话在此结束。",
  seededSystemPrompt:
    "未记录系统提示：这些轮次从 Claude Code 会话记录恢复，由 Claude Code 自带的提示驱动。",
  noReply: "（无回复）",
  mirrorCut: "… 在此截断；完整对话在会话记录中。",
  btwUsage: "用法：/btw <你的问题>",
  bridgeSkillSent: "已发送；dsh 会用此会话的模型运行它的 {name} 技能。",
  bridgeSkillOwn: "已发送，并附上 Claude Code 的 /{name} 指令，交给此会话的模型。",
  compactSent: "已将 /compact 发送给 Claude Code",
  bridgeQueued: "{line} 已加入队列，等本轮结束",
  compactSummaryHead: "Claude Code 的压缩摘要：",
  compactHint: "[摘要要求]",
  compactNoArgs: "只有使用 Claude 模型时，/compact 才能附带要求。要压缩此会话，请只发送 /compact。",
  compactUnavailable: "dsh 未挂载压缩后端",
  compactNothing: "暂无可压缩的历史。",
  compactDone: "已压缩 {items} 条历史记录（约 {tokens} 个 token）。",
  claudeOnly:
    "/{command} 只能在 Claude Code 会话中使用。此会话使用的是 {provider}；请先选择一个 Claude 模型。",
  btwSent: "旁问已发送。回答会显示在 ✻ 旁问气泡中。",
  idleStopped: "claude 连续 {s} 秒没有输出，已停止",
  orphanedWorkspace:
    "此会话属于一个已移除的远程工作区（{folder}），没有可运行的机器。请在侧边栏的“添加工作区”中，在同一台机器上重新添加同一个文件夹，会话就会在那里继续。",
  turnAlreadyRunning: "此会话已有一轮正在运行。",
  untrustedNoFlag:
    "Claude Code 尚未信任文件夹 {folder}，而这个版本的 Claude Code 无法在不加载项目设置的情况下启动（不支持 --setting-sources）。请在输入框上方的卡片中信任此文件夹，或更新 Claude Code。",
  trustNoCard: "此会话没有需要信任的文件夹。",
  trustUnavailable: "此处无法信任文件夹。",
  trustSessionRequired: "信任文件夹需要指定会话。",
  acceptSessionRequired: "接受程序需要指定会话。",
  acceptNothing: "此会话没有需要接受的程序。",
  processNotRunning: "此会话的 Claude Code 进程未在运行。请重新发送消息以启动新进程。",
  processNoTurnState: "此会话的 Claude Code 进程丢失了本轮状态。请重新发送消息。",
  compactAfterTurn: "Claude Code 正在处理这一轮。这一轮结束后，它会用自己的 /compact 压缩此会话。",
  compactAlreadyDone: "Claude Code 已经压缩过此会话。dsh 的用量会在下一次请求后更新。",
  compactTyped: "你输入的 /compact 会在这一轮由 Claude Code 执行。",
  memoryWaitTimeout:
    "Claude Code 未启动：本机空闲内存为 {free} MB，启动它（按 {child} MB 计）后会低于 {reserve} MB 的预留值，{min} 分钟内也没有变化。请关闭其他会话或程序后重新发送消息，或在 设置 → Oh My Claude 的“启动 Claude 前等待空闲内存”下调低这些数值。",
  testGateFixing: "测试失败，Claude 正在修复（{attempt}/{tries}）",
  claudeExited: "claude 已退出（{code}）：{detail}",
  noOutput: "无输出",
  inputDeclined: "{who} 请求了 dsh 无法显示的输入，已拒绝",
  customModelId: "模型 ID 为 1 到 200 个字符，不含空格，不以短横线开头，且不能是 `default`。",
  customModelName: "名称最多 100 个字符。",
  customModelWindow: "上下文窗口是 1,000 到 10,000,000 之间的整数 token 数。",
  customModelTwice: "{model} 已在列表中。",
  customModelMany: "每台主机最多保存 {max} 个添加的模型。",
  customModelBox: "没有名为 {provider} 的 Claude Code 主机。",
  customModelUnread: "无法读取这份模型列表。",
  notifyFinished: "Claude 已完成本轮。",
  notifyFailed: "Claude 本轮因出错而结束。",
  notifyApproval: "Claude 正在等你批准运行 {tool}。",
  notifyQuestion: "Claude 向你提了一个问题。",
  notifyPlan: "Claude 的计划已就绪，等你审阅。",
  notifyTest: "来自 Oh My Claude 的测试。手机通知已设置好。",
  notifyUntitled: "Claude Code 会话",
  notifyBadUrl: "Webhook 地址须以 http:// 或 https:// 开头。",
  notifyLongUrl: "Webhook 地址最多 2000 个字符。",
  notifyBadDevice: "此浏览器发送的订阅无法在本机使用。",
  notifyTooManyDevices: "本机已向 {max} 台设备发送通知。请先删除一台。",
  modeLooserThanShield: "{mode} 比 dsh 当前的{access}权限（{ceiling}）更宽松；请先调整防护设置",
  boxesMax: "最多 {n} 台主机",
  boxNameLength: "每台主机都需要一个名称（1 到 40 个字符）",
  boxAddress: "“{name}”：地址须以 http:// 或 https:// 开头",
  boxTokenLong: "“{name}”：令牌过长（最多 200 个字符）",
  boxAddressTwice: "“{name}”：已有主机使用此地址",
  sshBoxesMax: "最多 {n} 台 SSH 主机",
  sshBoxNameLength: "每台 SSH 主机都需要一个名称（1 到 40 个字符）",
  boxNameLetters: "“{name}”：名称需包含字母或数字",
  boxNameTwice: "“{name}”：已有主机使用此名称",
  boxHostLength: "“{name}”：需要填写主机地址（1 到 200 个字符）",
  boxHostChars: "“{name}”：主机地址包含无效字符",
  boxHostTwice: "“{name}”：已有主机使用地址 {host}",
  boxGone: "这台主机已不在列表中。请点击刷新后重试。",
  boxFoldersList: "共享文件夹必须是列表",
  boxFoldersMax: "每台主机最多 {n} 个共享文件夹",
  boxFolderHere: "本机上的文件夹需要填写完整路径",
  boxFolderThere: "主机上的文件夹需要填写完整路径（以 / 开头）",
  boxFolderChars: "文件夹路径过长或包含无效字符",
  boxFolderTwice: "{folder} 已在列表中",
  boxNeedsToken: "需要登录：请添加这台主机的 dsh 令牌",
  boxNeedsPlugin: "这台主机上没有 dsh-oh-my-claude，或版本过旧",
  boxStatus: "主机返回了错误（HTTP {status}）",
  boxNotPlugin: "主机有响应，但不是 Oh My Claude 的响应。请检查地址",
  boxReplyBig: "主机的响应超过 {mb} MB，因此没有读取",
  boxNoAnswer: "主机没有响应（{detail}）",
  boxSessionsUnread: "无法读取主机的会话列表",
  boxNoScriptAnswer: "主机执行了命令，但没有输出结果",
  boxSshExited: "到主机的 ssh 连接已结束（代码 {code}）",
  remoteName: "需要填写名称（1 到 40 个字符）",
  remoteHost: "需要填写有效的 ssh 主机",
  remotePath: "需要填写远程路径",
  remotePathChars: "远程路径包含无效字符",
  remotePathAbsolute: "远程路径必须是绝对路径（以 / 开头）",
  noFolder: "{dir}：没有这个目录",
  noFolderOn: "{dir}：{host} 上没有这个目录",
  folderName: "“{name}”不是有效的文件夹名称",
  workspacesUnavailable: "这个 dsh 无法添加工作区。",
  workspaceNotCreated: "无法创建工作区：{error}",
  workspaceStuck: "dsh 拒绝删除 {name}，因此它仍在侧边栏中。请重试。",
  tailscaleServer: "登录服务器必须是 http(s) 地址",
  reachDns:
    "这里无法解析该名称。如果用 tailnet 或 VPN，请确认隧道已连接（tailscale status、wg show）；否则请检查拼写或改用 IP。",
  reachRoute:
    "无法连接到这台机器，或它没有及时响应。请确认它已开机且可访问（ping 一下）；WireGuard 或 Tailscale 机器需要两端的隧道都已连接。",
  reachHostkey:
    "这台机器的主机密钥已更改或未知。请在终端里运行一次 `ssh <host>` 来接受它，或修正 ~/.ssh/known_hosts。",
  reachAuth:
    "这台机器拒绝了密钥。请用 `ssh-copy-id <host>` 复制一个密钥，或在 tailnet 上开启 Tailscale SSH，这样就不需要密钥。",
  reachPolicy:
    "这台机器开启了 Tailscale SSH，但 tailnet 的策略不允许你登录。请在 tailnet ACL 中允许 ssh（Headscale：策略文件里的 `ssh` 规则；Tailscale：管理控制台），或在那台机器上运行 `tailscale set --ssh=false` 改用普通的 sshd。",
  reachShell:
    "ssh 已连接，但命令在那台机器上失败了。请在终端里运行 `ssh <host> true`，看看登录 shell 的提示。",
  reachNoCli:
    "ssh 可用，但那台机器的登录 PATH 里没有 `claude`。请在那里安装 Claude Code，或把该机器的 `command` 设为完整路径。",
  reachGitBash: String.raw`这台 Windows 机器用 cmd 或 PowerShell 响应 ssh，而 Oh My Claude 需要那边是 Git Bash。请在上面安装 Git for Windows，然后以管理员身份在 PowerShell 中运行：New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value 'C:\Program Files\Git\bin\bash.exe' -Force`,
  tailscaleKey: "这看起来不是预授权密钥",
  tailscaleNoLink: "15 秒内没有出现批准链接",
  tailscaleEnded: "tailscale 登录已结束",
  tailscaleRun: "{error}。请在终端中运行 `sudo tailscale login`。",
  tailscaleRunOn: "{error}。请在 {host} 的终端中运行 `sudo tailscale login`。",
  fileChanged: "{path} 在打开后已被更改；请重新打开并重做修改",
  transcriptNotFound: "未找到会话记录",
  transcriptNoTurn: "会话记录中没有已完成的轮次",
  noRefusedLog: "没有此会话被拒绝的日志记录",
  sessionNotListed: "dsh 的列表中没有此会话",
  sessionNotFound: "未找到会话",
  searchLocalOnly: "搜索只能在本机上运行",
  historyLocalOnly: "历史记录只能在本机上查看",
  searchRunning: "已有一个搜索正在运行",
  starterLong: "文本过长。最多 {max} 个字符。",
  steerBlank: "没有可发送的内容。",
  sessionUnreachable: "dsh 无法打开此会话。请刷新页面后重试。",
  steerNoCut: "这个 dsh 无法提前结束一轮",
  rewindHalf: "文件已回退，但对话没有：{error}",
  mcpNoAuthPage: "Claude Code 没有给出此服务器的登录页面",
  skillReportNoCli: "技能报告无法启动：这台主机上没有 claude 程序",
  skillReportNotStarted: "技能报告无法启动：{error}",
  skillReportFailed: "技能报告失败：{error}",
  skillReportTimeout: "技能报告超时",
  subagentNoTranscript: "没有这个子智能体的会话记录",
  usageNeedsLogin: "需要登录 Claude Code",
  usageLoginRanOut: "需要先更新 Claude 的登录。你下次发送消息时 Claude 会自动更新",
  usageBoxSilent: "主机没有响应",
  usageLoginExpired: "登录已过期：请在 设置 → Oh My Claude → 主机 中重新登录",
  usageLimited: "Anthropic 限制了读取用量的频率。请几分钟后重试",
  usageStatus: "Anthropic 返回了错误（HTTP {status}）",
  usageBreakdownNone: "无法获取用量明细",
} satisfies Record<ServerKey, string>;

let reader: LocaleSettingsReader | undefined;

/** How long one read of dsh's settings answers for the stored language. */
const PREFERENCE_KEEP_MS = 1000;

/** The last stored language each reader gave, and when. */
const preferences = new WeakMap<LocaleSettingsReader, { at: number; tag: string | undefined }>();

/** `preferenceOf`, read at most once a second per reader. `describe` walks every plugin's settings
 *  (about 25 ms a call in a scratch dsh, 2026-12-04), and a dsh no tab has reported a language to
 *  asks for it on every server string: three of them for each command the plugin registers. A
 *  language picked in Settings shows within the second. */
const keptPreference = (read: LocaleSettingsReader): string | undefined => {
  const now = Date.now();
  const kept = preferences.get(read);

  if (kept !== undefined && now - kept.at < PREFERENCE_KEEP_MS) {
    return kept.tag;
  }

  const tag = preferenceOf(read);
  preferences.set(read, { at: now, tag });

  return tag;
};

/** The language tag a client last reported, box-wide; undefined until one has. */
let clientTag: string | undefined;

/** Record the language a client shows, or forget it with undefined. Two tabs in two languages
 *  share one server, so the last tab to load or switch decides the server's text. */
export function setClientLocale(tag: string | undefined): void {
  clientTag = tag;
}

/** Point the server strings at dsh's settings service; without one (a test, an older dsh) they stay
 *  English. Returns the disposer that forgets it. */
export function bindServerLocale(settings: LocaleSettingsReader | undefined): () => void {
  reader = settings;

  return () => {
    if (reader === settings) {
      reader = undefined;
    }
  };
}

/** Whether the server's text should be Chinese: the language a client reported, else the stored
 *  preference; any `zh…` tag counts. A read that throws (the namespace not registered yet) reads
 *  as English. */
export function serverIsChinese(
  read: LocaleSettingsReader | undefined = reader,
  client: string | undefined = clientTag,
): boolean {
  if (client !== undefined) {
    return client.toLowerCase().startsWith("zh");
  }

  try {
    if (read === undefined) {
      return false;
    }

    return keptPreference(read)?.toLowerCase().startsWith("zh") ?? false;
  } catch {
    return false;
  }
}

/** The server string for `key` in the language `serverIsChinese` picks, `{name}` placeholders filled. */
export function serverText(key: ServerKey, params?: Record<string, string>): string {
  const text: string = serverIsChinese() ? ZH[key] : EN[key];

  return params
    ? text.replaceAll(/\{(\w+)\}/g, (whole, name: string) => params[name] ?? whole)
    : text;
}

/** A failed request's error as a person reads it: a full disk with what to do and the raw code in
 *  brackets, anything else as it came. For the reply only; a log keeps the raw text. */
export const failureShown = (detail: string, host: string): string =>
  detail.startsWith("ENOSPC") ? serverText("diskFull", { host, detail }) : detail;

/** Why a `local` or `project` write was refused with no session directory to put it in. */
export const scopeNeedsDirText = (scope: "user" | "local" | "project"): string =>
  serverText("scopeNeedsDir", {
    scope: scope === "user" ? scope : serverText(scope === "local" ? "scopeLocal" : "scopeProject"),
  });
