# Remote boxes and accounts

How to run more than one login, reach more than one machine, and drive a `claude` that lives on a box with no dsh. Back to the [README](../README.md). The plugin runs Claude Code as a child of dsh, so by default everything is on the machine that runs `dsh web`; [Where things live](how-it-works.md#where-things-live) says which binary, config dir and login that is.

## Several accounts

Add a second Claude Code login on this box from Settings → Oh My Claude → Boxes. Add account, under This box, takes a name and a config dir; an empty dir means `~/.claude-<name>`, the name lower-cased with dashes for spaces (Work Team gives `~/.claude-work-team`). The account mounts at once as `claude-code-<name>`, with no dsh restart and no config edit. It shows in the model picker under its name, and its row in Boxes has Log in, Log out and Remove.

Log in runs `claude auth login` with `CLAUDE_CONFIG_DIR` set to the account's dir, so the login lands in that dir, or on macOS in a Keychain entry Claude Code names after that dir. This box's login is not touched. Log out logs only that account out and stops only its sessions. Remove stops its sessions and takes it out of the picker; it deletes nothing, so the dir with its login and the plugin's state for it stay, and adding the same name back picks up where it was.

Accounts are saved in `~/.local/state/dsh-oh-my-claude/accounts.json`, and each keeps its own state in `~/.local/state/dsh-oh-my-claude/<providerId>/` (sessions, busy log, resume trace). A session on an account gets dsh's tools, the same as one on This box. Its skills, agents and settings come from the account's own config dir, so anything shared has to be copied there. The session browser lists This box's and SSH boxes' sessions, not an account's.

A mount written by hand in the profile's `cordis.patch.yml` still loads, and Boxes lists it as a read-only row with Log in and Log out. Such a mount gets no dsh tools. To move one into Settings, delete its row from `cordis.patch.yml`, restart dsh, then add an account with the same name and config dir: the provider id is the same, so its sessions carry over. The hand-written form, for reference:

```yaml
- insert:
    - id: oh-my-claude-work
      name: dsh-oh-my-claude
      config:
        providerId: claude-code-work
        providerName: Work
        configDir: ~/.claude-work
```

Move a hand-written mount into Settings before you update the plugin from dsh's Plugins page. Update removes the old version first, then reloads the profile. The hand-written row still names `dsh-oh-my-claude`, which is not installed at that moment, so dsh reports "Could not remove" with the old version's number, stops there, and leaves the plugin uninstalled. This was seen on dsh 0.2.2-rc.5. An account added from Settings has no row in the patch, and the same update goes through. If an update already failed this way, install `dsh-oh-my-claude` again from Add plugin and choose Enable now. The hand-written mount, its login and its sessions come back with it.

Each box tints its Claude model names in its own colour: a shade of the accent until you pick one from the swatch beside its name in Boxes or under Settings → Oh My Claude → Claude look → Customize → Box colours.

An account and an SSH box share one list of names: both mount as `claude-code-<name>`, so Work can be one or the other.

Same box, several clients (laptop, phone, another PC on the LAN): run `dsh web --host <that box's LAN address>` where Claude Code is logged in and open the URL it prints on the other devices. Without `--host`, dsh answers only on the box itself.

## Several boxes

For the Boxes list the plugin does not ssh: a wrapper named `claude` that did would run the model elsewhere while the panel still read local transcripts and settings. Instead, install dsh and this plugin on each box that has Claude Code, and list the others under Settings → Oh My Claude → Boxes (name, URL, optional dsh token). To drive one remote `claude` directly, with no dsh on the far side, see [A box over SSH](#a-box-over-ssh); that is a different trade, and its panels reach less far.

Each row is probed from this dsh: host, `claude` version, who is logged in, plugin version (a mismatch is flagged). Open jumps the browser to that box; sessions and logins stay where they are. The token is that box's dsh launch token, needed only when this browser has never logged into it; a proxy that injects the token needs none. Saved in `~/.local/state/dsh-oh-my-claude/boxes.json`, routes `GET`/`PUT /dsh-oh-my-claude/boxes` and `GET /dsh-oh-my-claude/boxes/status`, behind dsh's login.

Every row in Boxes offers Log in and Log out for that box; [Login](how-it-works.md#where-things-live) describes the flow.

## Remote through dsh's own seam

dsh separates *what runs a process* from *who asks*: `ctx.subprocess` is a seam, and a community provider can mount a remote one. With `spawn: dsh` this plugin starts `claude` through that seam instead of node's `spawn`, so a workspace that such a provider routes to another machine runs Claude Code there, with that machine's login and transcripts, and no ssh code in this plugin.

Caveats: the seam's environment is dsh's scrubbed one (credentials come from the remote login); the MCP bridge URL points at this dsh's port, which a remote process cannot reach unless forwarded, so `dshTools` is best off for such workspaces; the session browser and settings editor stay local. The seam contract is covered by `src/adapter.test.ts`; a live remote run needs such a provider mounted. From a Windows dsh, a system prompt over 16 KB is handed over as a file on this computer ([Configuration](configuration.md)), which the far CLI cannot read: it stops with "Append system prompt file not found", or "System prompt file not found" under `systemPrompt: dsh`.

## A box over SSH

When there is no dsh on the far box and no remote subprocess provider, `sshHost` drives its `claude` from here directly. With the Settings switch "Keep Claude running across dsh restarts" on, the default, the far `claude` is held in a session of its own on the box, its stdin a FIFO and its stdout a file under `~/.local/state/dsh-oh-my-claude/hold/` there. A dsh restart here reattaches from the byte the last one read, and a dropped ssh reconnects without the session noticing. Nothing runs on the box but the CLI. With the switch off, or on a Windows box, the far `claude` runs on the ssh connection and ends with it, as a local one ends with dsh.

### Adding a box

The Boxes tab does this for you: give a box a name and `user@host` (or an `~/.ssh/config` alias) and the plugin mounts a `claude-code-<name>` instance from its own `ssh-boxes.json`, at boot and on each change, so no config edit and no restart is needed. When a box does not answer, the row says which of seven things it is (name not found, unreachable, host key, key refused, tailnet policy, shell error, needs Git Bash) and what to do about each, plus "no claude" for a box that answers but has nothing to run.

A box on a tailnet or behind WireGuard is the same box: `sshHost` takes the MagicDNS name, the Tailscale IP or the WireGuard address as it is, and the Boxes tab has Tailscale and WireGuard as box kinds. Tailscale shows whether this PC is on a tailnet and joins it from a Connect button. With Tailscale's own service the approval link opens in your browser; with a self-hosted Headscale you type its URL as the login server and, if you made one with `headscale preauthkeys create`, a pre-auth key, and it joins with no browser at all (the same `tailscale up --login-server … --authkey …` Headscale documents). Peers are then a pick. WireGuard lists the peers of any tunnel that is up, with its last handshake, and the tunnel address is the host.

By hand, mount an instance the way [Several accounts](#several-accounts) does, give it a `providerId` starting `claude-code-`, and set `sshHost` to the host:

```yaml
- name: dsh-oh-my-claude
  id: claude-nova
  config:
    providerId: claude-code-nova
    providerName: Nova
    sshHost: nova
    dshTools: false
```

### Workspaces on a box

Adding a workspace on a box goes through dsh's own sidebar "+". While at least one SSH box is saved, that button opens this plugin's copy of dsh's Select Workspace Directory dialog (`src/client/browser.tsx`, ported from dsh 0.1.5 because dsh does not export it: same header with the breadcrumb and the pencil that turns it into a typed path, the same two-pane Miller view, nested New folder, truncated and loading notices, footer bar and copy, on dsw tokens) with one addition: a box dropdown first in the footer bar, dsh's `Menu` on a selector trigger, This box by default. A remote box lists over ssh through `GET /dsh-oh-my-claude/box-dirs` and creates folders through its POST; Open on a remote path pins a dsh workspace to it through `POST /dsh-oh-my-claude/remote-workspaces`. With no SSH box saved, dsh's own dialog is untouched.

This box lists through dsh's own directory listing. Where dsh's adaptive directory picker chose its native backend (DSH Desktop on macOS or Windows, or Linux with a display and zenity, on a loopback bind), dsh can only open the OS chooser and refuses to list, so the dialog lists this box through `/box-dirs` with an empty host instead. On this box the route splits paths by the host's own rules and sends the breadcrumb with the listing, so a Windows drive and backslash paths show as they are; a box's POSIX path the dialog splits itself. Leave dsh's `directory-picker` row as it ships: on dsh 0.3 only its adaptive picker fills the Add workspace slots, so a profile that disables it and pins `directory-picker-browse` loses every Add workspace entry while no SSH box is saved.

A remote workspace is two records. dsh's own workspace registry holds the workspace, pinned to an empty stand-in folder under the plugin's state dir (`remote-workspaces/<box>__<path>`), and that record is what the sidebar draws. The plugin's `remote-workspaces.json` holds the rest: which box and which folder there the stand-in points at. The registry decides what exists. The file is checked against it when the registry mounts and every time the Settings card reads it, and a row whose workspace dsh no longer has is dropped with its stand-in folder, so a workspace deleted from the sidebar's own menu is gone from the card too. The card follows dsh's workspace list while it is open, so an add, a delete or a box removal shows without a reload.

Removing a box removes the workspaces pinned to it, and its row says how many before the click. Their sessions keep their logs, as dsh's delete leaves them: dsh lists them under Ungrouped, and a message sent in one is refused with a note saying its workspace was removed, since there is no box left to run it on. Pin the same folder on the same box again and they come back under the workspace and run there. A workspace dsh refuses to delete stays in the card with the error, since the sidebar still lists it.

dsh's Files panel lists the stand-in folder, which is empty by design. The session's files are on the box.

A file or image attached to a message in a session that runs on a box is copied there first, over the same ssh, into `~/.local/state/dsh-oh-my-claude/attachments/` on the box. dsh saves an attachment on this PC and writes that path into the `[File …]` handle Claude reads; the plugin swaps in the path on the box, and does the same for the saved copy an image's note names. A file that cannot be copied keeps its original handle, and Claude reports the path as unreadable; an image that cannot be copied still reaches Claude inline, with no saved-copy path to read it from again. The copy on the box takes its name only once it holds every byte, so a transfer cut short leaves nothing behind under that name. Copies on the box are never cleaned up by the plugin.

### Shared folders

A folder that this PC and a box both open, such as a NAS share or an sshfs mount, often has a different path on each. A session in it that runs on the box looks for this PC's path there, does not find it, and starts in the box's home. **Shared folders** on the box's row in Boxes names the pair once: `/mnt/nas/code` here is `/srv/code` there. A session in that folder, or in any folder under it, then starts in the same folder on the box, and the panel's memory, instructions, skills and project settings are read and saved there. The folder-trust check looks at the folder on the box too.

The list offers folders it finds mounted on both machines, or served by one to the other. It reads `mount`, so when dsh runs on Windows it does not know that computer's mapped drives, and it misses a server the two machines call by different names; type the two paths in those cases. A folder that does not exist on its machine is refused. The deepest rule wins when one folder is inside another.

Both folders are saved under their real paths, which is how dsh names a workspace and Claude Code files a chat: a link becomes its target, and a Windows drive letter such as `Z:` becomes the share's network name.

Rules are saved with the box in `ssh-boxes.json`. A new rule applies to the next Claude started there: one already running stays in its folder until it ends, then its chat goes on in the new one with its history.

### What runs where

Every turn runs `ssh <host> claude -p --input-format stream-json …`; the remote shell inherits none of this box's environment, so the invocation carries the workspace directory and the CLI's env with it (including any of Claude Code's privacy switches set here: `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, `DISABLE_AUTOUPDATER`, `DISABLE_BUG_COMMAND`, `DO_NOT_TRACK`), and the stream-json wire flows through the pipe untouched, so translator, approvals and control requests all behave as if local.

The far side uses its own `~/.claude`, so log in there (`ssh <host>`, then `claude auth login` in that terminal; it needs a browser), or use Log in on the box's row. The status and diagnostics panels probe over the same ssh and report that box's binary, version and login, not this one's, and they follow the *session's* mount, not whichever instance registered the routes: pick a box's model in the picker and Diagnostics (including its `claude doctor` button) reports that box from the moment the session exists, before any prompt. It resolves the session's provider from dsh's own per-session model directory, since a session header carries no provider and a remote workspace path can equal a local one.

A model on a box also works in a plain local workspace. If the box has no folder at that path, Claude runs in the box's home folder, and the panel reads that session's history, memory and instructions from there. A project skill needs a workspace on the box.

A box's settings files are read and written over the same ssh (`src/remote-fs.ts`): the diagnostics config-file list, the settings editor, the scope list, the plugin list, the feature switches and every Tune row act on that box's `~/.claude/settings.json`. The Instructions tab walks the same ssh: the CLAUDE.md list, the `@` imports it follows and the editor behind a row all read that box's disk, from its own `$HOME`. A remote read answers the file's mtime and its text in one round trip, and distinguishes a missing file from an unreachable box; a remote write creates the parent, keeps a `.bak` and lands through a temp file, so a dropped connection cannot leave half a settings file behind. `homeAt` asks the box for its `$HOME` rather than assuming this PC's, since the account there is usually a different one.

A router belongs to the box it runs on. Each box is asked where its own Claude Code sends its requests (`src/adapter/box-route.ts`), so a router such as CC Switch on this PC changes this PC's model menu and leaves a box's alone, and one on a box changes only that box's. A turn that ran through a box's router is recorded with the router's address and kept out of the Claude cost totals, the box's panel login is not handed to that turn, and the window set for a router's model in Settings rides to the box unless the box's own settings state one. A session in a remote workspace opened under this PC's provider still shows this PC's menu, because a model menu belongs to a provider and not to a folder; pick the box's own rows there to see its names.

What does not cross yet: the dsh MCP bridge (its URL is this box's port), transcript search, and the workspace and box scopes of history search. Those read this box's disk only. SSH auth is `BatchMode` only, so a working key or agent must already reach the host. `shq`, `sshArgs`, `sshInvocation` and `sshSpawner` are in `src/process.ts`, covered by `src/ssh.test.ts`.

## Windows computers

A Windows PC works as an SSH box when its OpenSSH server starts Git Bash. Windows starts cmd or PowerShell by default, and the plugin's commands need a POSIX shell. On the PC:

1. Install [Git for Windows](https://git-scm.com/download/win) and Claude Code.
2. In PowerShell as administrator, make Git Bash the shell ssh starts: `New-ItemProperty -Path HKLM:\SOFTWARE\OpenSSH -Name DefaultShell -Value 'C:\Program Files\Git\bin\bash.exe' -Force`.
3. Put the folder that holds `claude.exe` on the machine's `PATH` and restart the `sshd` service, or give the box's `command` the full path.

A box that still answers with cmd or PowerShell says "needs Git Bash" on its row, with the command from step 2.

Claude runs there as a child of the ssh connection, whatever "Keep Claude running across dsh restarts" says: Git Bash has no `setsid` or `flock`, which holding it on the box needs. A dsh restart ends an answer that is being written there, and the next message continues the conversation.

### Shell

On Windows, Claude Code has two shell tools, Bash and PowerShell. The **Shell** dropdown on a computer's row in Settings → Oh My Claude → Boxes says which one Claude keeps there. Each computer has its own. It is greyed out on a computer that is not Windows, and on a box that has not answered yet. A second account on this computer follows the row of This box.

| Choice              | What it does                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automatic (default) | Nothing: Claude Code decides which of the two it offers.                                                                                                                                          |
| Bash only           | Starts Claude without the PowerShell tool (`--disallowedTools PowerShell`).                                                                                                                       |
| PowerShell only     | Starts Claude without the Bash tool (`--disallowedTools Bash`) and with `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`: without that variable Claude Code drops PowerShell along with Bash. |

Bash needs Git for Windows; without it, Bash only leaves Claude no shell. A choice takes a tool away, not a program: with Bash only, Claude can still start `powershell.exe` from Bash. Claude Code asks for approval before some harmless PowerShell commands, and a session with approvals off, such as a headless run, denies them.

The choice is `claudeShell` in `hints.json` for this computer and `claudeShell:<host>` for a box (1 Bash only, 2 PowerShell only), so it holds for every dsh profile here. It is read at the start of each turn, and a session whose choice changed gets a new Claude process that resumes the conversation. It does nothing where the config or engine mode already leaves out one of the two shells (`builtinTools`, `disallowedTools`). It does not read the permission rules in the computer's own `settings.json`: a rule there that denies all of Bash, with Bash only picked, leaves no shell.
